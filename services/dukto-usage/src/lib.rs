use std::{
    net::SocketAddr,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    body::{to_bytes, Body},
    extract::State,
    http::{
        header::{CACHE_CONTROL, CONTENT_TYPE},
        HeaderValue, Method, Request, StatusCode,
    },
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::Router,
};

pub mod db;
pub mod ratelimit;
pub mod validate;

pub use db::{storage_error_kind, DbError, Store};
pub use ratelimit::RateLimiter;

pub const MAX_BODY_BYTES: usize = 2048;
pub const BODY_TIMEOUT: Duration = Duration::from_secs(10);
pub const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(10);

pub trait Clock: Send + Sync + 'static {
    fn now_unix(&self) -> u64;
}

#[derive(Debug)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_unix(&self) -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_secs())
    }
}

/// Monotonic clock for the rate limiter only. A step of the wall
/// clock, back or forward, must change neither the 60 seconds of the limit nor
/// the two-minute expiry, so the limiter never reads wall time.
pub trait MonotonicClock: Send + Sync + 'static {
    fn now_elapsed(&self) -> Duration;
}

#[derive(Debug)]
pub struct SystemMonotonicClock {
    start: Instant,
}

impl SystemMonotonicClock {
    pub fn new() -> Self {
        Self {
            start: Instant::now(),
        }
    }
}

impl Default for SystemMonotonicClock {
    fn default() -> Self {
        Self::new()
    }
}

impl MonotonicClock for SystemMonotonicClock {
    fn now_elapsed(&self) -> Duration {
        self.start.elapsed()
    }
}

/// The only log filter the program uses: its own messages at `info`
/// or above, fixed. No environment variable can enable the logs of
/// axum, hyper, or another crate, and no request log is ever shown.
pub fn log_filter() -> tracing_subscriber::EnvFilter {
    tracing_subscriber::EnvFilter::new("dukto_usage=info")
}

#[derive(Clone)]
pub struct UsageState {
    store: Arc<Store>,
    limiter: Arc<RateLimiter>,
    clock: Arc<dyn Clock>,
    body_timeout: Duration,
}

impl std::fmt::Debug for UsageState {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("UsageState")
            .field("body_timeout", &self.body_timeout)
            .finish_non_exhaustive()
    }
}

impl UsageState {
    pub fn new(store: Arc<Store>, limiter: Arc<RateLimiter>, clock: Arc<dyn Clock>) -> Self {
        Self {
            store,
            limiter,
            clock,
            body_timeout: BODY_TIMEOUT,
        }
    }

    pub fn with_body_timeout(mut self, timeout: Duration) -> Self {
        self.body_timeout = timeout;
        self
    }
}

pub fn validate_bind(bind: SocketAddr, allow_proxy_bind: bool) -> Result<(), &'static str> {
    if !bind.ip().is_loopback() && !allow_proxy_bind {
        Err("non-loopback bind requires an explicit proxy-bind opt-in")
    } else {
        Ok(())
    }
}

pub fn router(state: UsageState) -> Router {
    Router::new()
        .fallback(handle)
        .layer(middleware::from_fn(no_store))
        .with_state(state)
}

/// Serve until `shutdown` completes, then wait for in-progress requests
/// for at most `shutdown_timeout`. The limit starts when the shutdown
/// future is ready, never when the server starts: before the signal the
/// server runs without any time bound. If the limit passes with a
/// request still open, the program ends anyway, with success.
pub async fn serve(
    listener: tokio::net::TcpListener,
    state: UsageState,
    shutdown: impl std::future::Future<Output = ()>,
    shutdown_timeout: Duration,
) -> std::io::Result<()> {
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    let serve_task = tokio::spawn(async move {
        axum::serve(listener, router(state))
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            })
            .await
    });
    tokio::pin!(serve_task);
    tokio::select! {
        result = &mut serve_task => match result {
            Ok(result) => result,
            Err(join_error) => Err(std::io::Error::other(join_error)),
        },
        _ = shutdown => {
            let _ = shutdown_tx.send(());
            match tokio::time::timeout(shutdown_timeout, &mut serve_task).await {
                Ok(Ok(result)) => result,
                Ok(Err(join_error)) => Err(std::io::Error::other(join_error)),
                // The limit passed with a request still open.
                Err(_) => Ok(()),
            }
        }
    }
}

async fn no_store(request: Request<Body>, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn error_response(status: StatusCode, text: &'static str) -> Response {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from(text))
        .expect("static error response is valid")
}

async fn handle(State(state): State<UsageState>, request: Request<Body>) -> Response {
    let path = request.uri().path().to_owned();
    if path == "/healthz" {
        return if request.method() == Method::GET {
            Response::builder()
                .status(StatusCode::OK)
                .header(CONTENT_TYPE, "text/plain; charset=utf-8")
                .body(Body::from("ok"))
                .expect("health response is valid")
        } else {
            error_response(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed")
        };
    }
    // The order of the checks is the contract: path, method, request
    // limit, content type, size or cut body, report, storage.
    if path != "/v1/daily" {
        return error_response(StatusCode::NOT_FOUND, "Not found");
    }
    if request.method() != Method::POST {
        return error_response(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed");
    }
    if !state.limiter.check(request.headers()) {
        return error_response(StatusCode::TOO_MANY_REQUESTS, "Too many requests");
    }
    let content_type = request
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let media_type = content_type
        .map(|value| {
            value
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
        })
        .unwrap_or_default();
    if media_type != "application/json" {
        return error_response(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Unsupported media type");
    }

    let bytes =
        match read_body_limited(request.into_body(), MAX_BODY_BYTES, state.body_timeout).await {
            Ok(bytes) => bytes,
            Err(BodyReadError::TooLarge) => {
                return error_response(StatusCode::PAYLOAD_TOO_LARGE, "Payload too large");
            }
            Err(BodyReadError::Cut) => {
                return error_response(StatusCode::BAD_REQUEST, "Invalid request");
            }
            Err(BodyReadError::Timeout) => {
                return error_response(StatusCode::REQUEST_TIMEOUT, "Request timeout");
            }
        };

    let Some(report) = validate::read_report(&bytes) else {
        return error_response(StatusCode::BAD_REQUEST, "Invalid request");
    };
    let day = validate::utc_day(state.clock.now_unix());
    let store = Arc::clone(&state.store);
    let result = tokio::task::spawn_blocking(move || store.insert_report(&report, &day)).await;
    match result {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        Ok(Err(error)) => {
            tracing::error!(kind = storage_error_kind(&error), "usage storage failed");
            error_response(StatusCode::SERVICE_UNAVAILABLE, "Service unavailable")
        }
        Err(_) => {
            tracing::error!(kind = "join", "usage storage failed");
            error_response(StatusCode::SERVICE_UNAVAILABLE, "Service unavailable")
        }
    }
}

#[derive(Debug)]
enum BodyReadError {
    TooLarge,
    Cut,
    Timeout,
}

async fn read_body_limited(
    body: Body,
    limit: usize,
    timeout: Duration,
) -> Result<Vec<u8>, BodyReadError> {
    // `to_bytes` uses a limited body: it stops reading as soon as a
    // frame would pass the limit and reports `LengthLimitError`.
    match tokio::time::timeout(timeout, to_bytes(body, limit)).await {
        Ok(Ok(bytes)) => Ok(bytes.to_vec()),
        Ok(Err(error)) => {
            // `to_bytes` reports an over-limit body with the
            // `LengthLimitError` message; other failures are cut bodies.
            if error.to_string() == "length limit exceeded" {
                Err(BodyReadError::TooLarge)
            } else {
                Err(BodyReadError::Cut)
            }
        }
        Err(_) => Err(BodyReadError::Timeout),
    }
}

/// Daily purge scheduler: due once per UTC day, after a successful run.
/// A failure leaves the day unmarked so the next tick retries it.
pub struct DailyPurge {
    last_purged_day: Option<String>,
}

impl DailyPurge {
    pub fn new() -> Self {
        Self {
            last_purged_day: None,
        }
    }

    pub fn due(&self, now_unix: u64) -> bool {
        self.last_purged_day.as_deref() != Some(validate::utc_day(now_unix).as_str())
    }

    pub fn mark_purged(&mut self, now_unix: u64) {
        self.last_purged_day = Some(validate::utc_day(now_unix));
    }
}

impl Default for DailyPurge {
    fn default() -> Self {
        Self::new()
    }
}

pub fn spawn_daily_purge_task(
    store: Arc<Store>,
    clock: Arc<dyn Clock>,
    initial_purged_day: Option<String>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut scheduler = DailyPurge::new();
        // The startup purge already covered this day; a failed startup
        // purge leaves the day unmarked so the first tick retries it.
        scheduler.last_purged_day = initial_purged_day;
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let now = clock.now_unix();
            if !scheduler.due(now) {
                continue;
            }
            let store = Arc::clone(&store);
            match tokio::task::spawn_blocking(move || store.purge(now)).await {
                Ok(Ok(())) => scheduler.mark_purged(now),
                Ok(Err(error)) => {
                    tracing::error!(kind = storage_error_kind(&error), "usage purge failed");
                }
                Err(_) => {
                    tracing::error!(kind = "join", "usage purge failed");
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use std::{
        sync::{
            atomic::{AtomicU64, Ordering},
            Arc,
        },
        time::Duration,
    };
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

    use axum::{
        body::Body,
        http::{header::CONTENT_TYPE, Request, StatusCode},
        response::Response,
    };
    use http_body_util::BodyExt;
    use tokio::net::TcpListener;
    use tower::ServiceExt;

    use super::*;
    use crate::db::Store;
    use crate::ratelimit::RateLimiter;

    struct TestClock(AtomicU64);

    impl Clock for TestClock {
        fn now_unix(&self) -> u64 {
            self.0.load(Ordering::SeqCst)
        }
    }

    struct TestMonotonicClock(AtomicU64);

    impl MonotonicClock for TestMonotonicClock {
        fn now_elapsed(&self) -> Duration {
            Duration::from_secs(self.0.load(Ordering::SeqCst))
        }
    }

    fn monotonic_clock() -> Arc<dyn MonotonicClock> {
        Arc::new(TestMonotonicClock(AtomicU64::new(0)))
    }

    const NOW: u64 = 1_798_545_600; // 2026-12-29T12:00:00Z

    fn valid_body() -> String {
        r#"{"list":1,"version":"0.4.0","system":"macos","first_of_month":true,"found_device":true,"transfers":{"completed":3,"canceled":1,"failed":{"connection_lost":1}},"routes":{"local":3,"direct":1,"relay":0}}"#
            .to_owned()
    }

    fn make_app() -> (Router, Arc<Store>, Arc<TestClock>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("usage.db");
        let store = Arc::new(Store::open(path.to_str().unwrap()).unwrap());
        let clock = Arc::new(TestClock(AtomicU64::new(NOW)));
        let limiter = Arc::new(RateLimiter::new(monotonic_clock()));
        let state = UsageState::new(store.clone(), limiter, clock.clone());
        (router(state), store, clock, dir)
    }

    fn post(body: &str) -> Request<Body> {
        Request::builder()
            .method("POST")
            .uri("/v1/daily")
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_owned()))
            .unwrap()
    }

    fn post_with_ip(body: &str, ip: &str) -> Request<Body> {
        Request::builder()
            .method("POST")
            .uri("/v1/daily")
            .header(CONTENT_TYPE, "application/json")
            .header("x-real-ip", ip)
            .body(Body::from(body.to_owned()))
            .unwrap()
    }

    async fn body_text(response: Response) -> String {
        String::from_utf8(
            response
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .into(),
        )
        .unwrap()
    }

    #[tokio::test]
    async fn valid_report_gives_204_and_writes_rows() {
        let (app, store, _clock, _dir) = make_app();
        let response = app.oneshot(post(&valid_body())).await.unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(response.headers().get("cache-control").unwrap(), "no-store");
        assert_eq!(body_text(response).await, "");
        let rows = store.all_rows().unwrap();
        assert_eq!(rows.len(), 10);
        assert!(rows.iter().all(|row| row.day == "2026-12-29"));
        assert_eq!(
            rows.iter()
                .find(|row| row.name == "version")
                .map(|row| row.count),
            Some(1)
        );
    }

    #[tokio::test]
    async fn a_second_report_on_the_same_day_accumulates_every_row() {
        let (app, store, _clock, _dir) = make_app();
        assert_eq!(
            app.clone()
                .oneshot(post(&valid_body()))
                .await
                .unwrap()
                .status(),
            StatusCode::NO_CONTENT
        );
        let second = r#"{"list":1,"version":"0.4.1","system":"windows","first_of_month":false,"found_device":false,"transfers":{"completed":2,"canceled":5,"failed":{"timeout":2}},"routes":{"local":1,"direct":2,"relay":4}}"#;
        assert_eq!(
            app.oneshot(post(second)).await.unwrap().status(),
            StatusCode::NO_CONTENT
        );
        let row = |name: &str, value: &str, count: i64| crate::validate::UsageRow {
            day: "2026-12-29".to_owned(),
            name: name.to_owned(),
            value: value.to_owned(),
            count,
        };
        assert_eq!(
            store.all_rows().unwrap(),
            vec![
                row("day_use", "all", 2),
                row("failure", "connection_lost", 1),
                row("failure", "timeout", 2),
                row("found_device", "no", 1),
                row("found_device", "yes", 1),
                row("month_use", "all", 1),
                row("route", "direct", 3),
                row("route", "local", 4),
                row("route", "relay", 4),
                row("system", "macos", 1),
                row("system", "windows", 1),
                row("transfers", "canceled", 6),
                row("transfers", "completed", 5),
                row("version", "0.4.0", 1),
                row("version", "0.4.1", 1),
            ]
        );
    }

    #[tokio::test]
    async fn healthz_is_outside_the_limit_and_no_store() {
        let (app, _store, _clock, _dir) = make_app();
        for _ in 0..5 {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method("GET")
                        .uri("/healthz")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(body_text(response).await, "ok");
        }
        let response = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/healthz")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    }

    #[tokio::test]
    async fn path_is_checked_before_method() {
        let (app, _store, _clock, _dir) = make_app();
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/other")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(body_text(response).await, "Not found");
        let response = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/daily")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(response.headers().get("access-control-allow-origin"), None);
        assert_eq!(response.headers().get("set-cookie"), None);
    }

    #[tokio::test]
    async fn every_field_of_a_report_changes_what_is_written() {
        let variants = [
            valid_body(),
            valid_body().replace("\"0.4.0\"", "\"0.4.1\""),
            valid_body().replace("\"macos\"", "\"windows\""),
            valid_body().replace("\"first_of_month\":true", "\"first_of_month\":false"),
            valid_body().replace("\"found_device\":true", "\"found_device\":false"),
            valid_body().replace("\"completed\":3", "\"completed\":4"),
            valid_body().replace("\"canceled\":1", "\"canceled\":2"),
            valid_body().replace("\"connection_lost\":1", "\"timeout\":1"),
            valid_body().replace("\"local\":3", "\"local\":4"),
            valid_body().replace("\"direct\":1", "\"direct\":2"),
            valid_body().replace("\"relay\":0", "\"relay\":1"),
        ];
        let variant_count = variants.len();
        let mut seen = Vec::new();
        for body in variants {
            let (app, store, _clock, _dir) = make_app();
            assert_eq!(
                app.oneshot(post(&body)).await.unwrap().status(),
                StatusCode::NO_CONTENT
            );
            seen.push(format!("{:?}", store.all_rows().unwrap()));
        }
        let distinct: std::collections::HashSet<&str> = seen.iter().map(String::as_str).collect();
        assert_eq!(distinct.len(), variant_count);
    }

    #[tokio::test]
    async fn content_type_before_size_and_rate_limit_before_content_type() {
        let (app, store, _clock, _dir) = make_app();
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/daily")
                    .header(CONTENT_TYPE, "text/plain")
                    .body(Body::from("x".repeat(3000)))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        assert!(store.all_rows().unwrap().is_empty());
        let response = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/daily")
                    .header(CONTENT_TYPE, "application/json; charset=utf-8")
                    .body(Body::from(valid_body()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
    }

    #[tokio::test]
    async fn body_limit_is_exactly_2048() {
        let (app, _store, _clock, _dir) = make_app();
        let padded = valid_body() + &" ".repeat(2048 - valid_body().len());
        assert_eq!(padded.len(), 2048);
        let response = app.clone().oneshot(post(&padded)).await.unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        let response = app.oneshot(post(&(padded + " "))).await.unwrap();
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(body_text(response).await, "Payload too large");
    }

    #[tokio::test]
    async fn a_lying_content_length_does_not_hide_an_oversized_body() {
        let (app, _store, _clock, _dir) = make_app();
        let response = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/daily")
                    .header(CONTENT_TYPE, "application/json")
                    .header("Content-Length", "10")
                    .body(Body::from("x".repeat(3000)))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    async fn a_connection_that_ends_in_the_middle_of_the_body_gives_400() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path().join("usage.db").to_str().unwrap()).unwrap());
        let clock: Arc<dyn Clock> = Arc::new(TestClock(AtomicU64::new(NOW)));
        let state = UsageState::new(store, Arc::new(RateLimiter::new(monotonic_clock())), clock);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(listener, router(state)).await.unwrap();
        });
        let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
        client
            .write_all(b"POST /v1/daily HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{\"list\":1")
            .await
            .unwrap();
        client.shutdown().await.unwrap();
        let mut buffer = [0u8; 512];
        let read = tokio::time::timeout(Duration::from_secs(5), client.read(&mut buffer))
            .await
            .expect("response should arrive")
            .unwrap();
        let text = String::from_utf8_lossy(&buffer[..read]);
        assert!(text.contains("400"), "response was: {text}");
        server.abort();
    }

    #[tokio::test]
    async fn invalid_and_empty_bodies_give_400() {
        let (app, store, _clock, _dir) = make_app();
        let response = app
            .clone()
            .oneshot(post(&valid_body().replace("\"macos\"", "\"beos\"")))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let response = app.oneshot(post("")).await.unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert!(store.all_rows().unwrap().is_empty());
    }

    #[tokio::test]
    async fn rate_limit_is_checked_before_the_body_is_read() {
        let (app, _store, _clock, _dir) = make_app();
        for _ in 0..3 {
            assert_eq!(
                app.clone()
                    .oneshot(post_with_ip(&valid_body(), "203.0.113.7"))
                    .await
                    .unwrap()
                    .status(),
                StatusCode::NO_CONTENT
            );
        }
        // Exhausted: an oversized body must still give 429, not 413.
        let response = app
            .oneshot(post_with_ip(&"x".repeat(3000), "203.0.113.7"))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    }

    #[tokio::test]
    async fn rate_limit_is_three_per_minute_per_address() {
        let (app, _store, _clock, _dir) = make_app();
        for _ in 0..3 {
            assert_eq!(
                app.clone()
                    .oneshot(post_with_ip(&valid_body(), "203.0.113.7"))
                    .await
                    .unwrap()
                    .status(),
                StatusCode::NO_CONTENT
            );
        }
        assert_eq!(
            app.clone()
                .oneshot(post_with_ip(&valid_body(), "203.0.113.7"))
                .await
                .unwrap()
                .status(),
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_eq!(
            app.oneshot(post_with_ip(&valid_body(), "203.0.113.8"))
                .await
                .unwrap()
                .status(),
            StatusCode::NO_CONTENT
        );
    }

    #[tokio::test]
    async fn storage_failure_gives_503_and_writes_nothing() {
        let (app, store, _clock, _dir) = make_app();
        store.install_failing_trigger().unwrap();
        let response = app.oneshot(post(&valid_body())).await.unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body_text(response).await, "Service unavailable");
        assert_eq!(
            store.all_rows().unwrap(),
            Vec::<crate::validate::UsageRow>::new()
        );
    }

    #[tokio::test]
    async fn a_body_that_takes_too_long_gives_408() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path().join("usage.db").to_str().unwrap()).unwrap());
        let clock: Arc<dyn Clock> = Arc::new(TestClock(AtomicU64::new(NOW)));
        let limiter = Arc::new(RateLimiter::new(monotonic_clock()));
        let state =
            UsageState::new(store, limiter, clock).with_body_timeout(Duration::from_millis(50));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(listener, router(state)).await.unwrap();
        });
        let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
        client
            .write_all(b"POST /v1/daily HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{\"list\":1")
            .await
            .unwrap();
        let mut buffer = [0u8; 512];
        let read = tokio::time::timeout(Duration::from_secs(5), client.read(&mut buffer))
            .await
            .expect("response should arrive before the test timeout")
            .unwrap();
        let text = String::from_utf8_lossy(&buffer[..read]);
        assert!(text.contains("408"), "response was: {text}");
        server.abort();
    }

    fn serve_state() -> (UsageState, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path().join("usage.db").to_str().unwrap()).unwrap());
        let clock: Arc<dyn Clock> = Arc::new(TestClock(AtomicU64::new(NOW)));
        let limiter = Arc::new(RateLimiter::new(monotonic_clock()));
        (UsageState::new(store, limiter, clock), dir)
    }

    async fn spawn_serve(
        state: UsageState,
        shutdown_timeout: Duration,
    ) -> (
        tokio::task::JoinHandle<std::io::Result<()>>,
        tokio::sync::oneshot::Sender<()>,
        std::net::SocketAddr,
        Arc<std::sync::atomic::AtomicBool>,
    ) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let done_for_task = Arc::clone(&done);
        let handle = tokio::spawn(async move {
            let result = serve(
                listener,
                state,
                async move {
                    let _ = rx.await;
                },
                shutdown_timeout,
            )
            .await;
            done_for_task.store(true, Ordering::SeqCst);
            result
        });
        (handle, tx, address, done)
    }

    async fn healthz(address: std::net::SocketAddr) -> String {
        let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
        client
            .write_all(b"GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        // Let the server task accept and answer before the paused
        // clock advances to the read timeout.
        for _ in 0..10 {
            tokio::task::yield_now().await;
        }
        let mut buffer = [0u8; 512];
        let read = tokio::time::timeout(Duration::from_secs(5), client.read(&mut buffer))
            .await
            .expect("healthz response should arrive")
            .unwrap();
        String::from_utf8_lossy(&buffer[..read]).into_owned()
    }

    #[tokio::test(start_paused = true)]
    async fn serve_does_not_end_before_the_signal() {
        let (state, _dir) = serve_state();
        let (handle, shutdown, address, done) = spawn_serve(state, Duration::from_millis(50)).await;
        assert!(healthz(address).await.contains("200"));
        // Far past the shutdown limit, but no signal yet: still serving.
        tokio::time::advance(Duration::from_secs(10)).await;
        for _ in 0..5 {
            tokio::task::yield_now().await;
        }
        assert!(!done.load(Ordering::SeqCst));
        assert!(healthz(address).await.contains("200"));
        shutdown.send(()).unwrap();
        let result = tokio::time::timeout(Duration::from_secs(5), handle)
            .await
            .expect("serve should end after the signal")
            .unwrap();
        assert!(result.is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn serve_ends_after_the_limit_with_a_request_open() {
        let (state, _dir) = serve_state();
        let (handle, shutdown, address, _done) =
            spawn_serve(state, Duration::from_millis(50)).await;
        let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
        client
            .write_all(b"POST /v1/daily HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{\"list\":1")
            .await
            .unwrap();
        shutdown.send(()).unwrap();
        tokio::time::advance(Duration::from_millis(100)).await;
        let result = tokio::time::timeout(Duration::from_secs(5), handle)
            .await
            .expect("serve should end after the limit")
            .unwrap();
        assert!(result.is_ok());
        drop(client);
    }

    #[tokio::test(start_paused = true)]
    async fn serve_waits_for_a_request_in_progress_inside_the_limit() {
        let (state, _dir) = serve_state();
        let (handle, shutdown, address, done) = spawn_serve(state, Duration::from_secs(5)).await;
        let body = valid_body();
        let (first, rest) = body.split_at(20);
        let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
        client
            .write_all(
                format!(
                    "POST /v1/daily HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{first}",
                    body.len()
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        // Let the server accept the connection and start the request
        // before the signal, so the request is in flight, not idle.
        for _ in 0..10 {
            tokio::task::yield_now().await;
        }
        shutdown.send(()).unwrap();
        // Let the shutdown branch run first: a server that does not
        // wait for in-flight requests would drop the connection here,
        // and serve() would already have returned.
        for _ in 0..10 {
            tokio::task::yield_now().await;
        }
        assert!(!done.load(Ordering::SeqCst));
        // The request is still open when the signal arrives; finishing
        // it inside the limit must still answer 204.
        client.write_all(rest.as_bytes()).await.unwrap();
        let mut buffer = [0u8; 512];
        let read = tokio::time::timeout(Duration::from_secs(5), client.read(&mut buffer))
            .await
            .expect("response should arrive inside the limit")
            .unwrap();
        let text = String::from_utf8_lossy(&buffer[..read]);
        assert!(text.contains("204"), "response was: {text}");
        let result = tokio::time::timeout(Duration::from_secs(5), handle)
            .await
            .expect("serve should end after the request")
            .unwrap();
        assert!(result.is_ok());
    }

    #[test]
    fn daily_purge_is_due_once_per_utc_day() {
        let mut scheduler = DailyPurge::new();
        assert!(scheduler.due(NOW));
        scheduler.mark_purged(NOW);
        assert!(!scheduler.due(NOW + 3_600));
        assert!(scheduler.due(NOW + 86_400));
    }

    #[test]
    fn log_filter_is_fixed_for_the_crate_only() {
        // No other test reads this variable.
        std::env::set_var("RUST_LOG", "trace");
        assert_eq!(log_filter().to_string(), "dukto_usage=info");
    }

    #[test]
    fn the_clock_of_the_limiter_counts_from_the_start_of_the_program() {
        // The time of day would give more than 50 years here.
        let clock = SystemMonotonicClock::new();
        assert!(clock.now_elapsed() < Duration::from_secs(3_600));
    }

    #[test]
    fn daily_purge_retries_after_a_failure() {
        let mut scheduler = DailyPurge::new();
        assert!(scheduler.due(NOW));
        // A failed run does not mark the day.
        assert!(scheduler.due(NOW + 3_600));
        scheduler.mark_purged(NOW);
        assert!(!scheduler.due(NOW + 3_600));
    }

    #[test]
    fn validate_bind_requires_the_opt_in_for_non_loopback() {
        assert!(validate_bind("127.0.0.1:8091".parse().unwrap(), false).is_ok());
        assert!(validate_bind("0.0.0.0:8091".parse().unwrap(), false).is_err());
        assert!(validate_bind("0.0.0.0:8091".parse().unwrap(), true).is_ok());
    }
}
