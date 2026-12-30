//! Sending the daily usage totals, at most once per UTC day.
//!
//! Only a published release build sends. The consent answer is read just
//! before the request, so a person who said no never sends. Today is saved
//! as the last day sent before the request, so a crash or a failed save
//! after it can never send the day twice; a retryable answer puts the
//! previous value back and keeps the totals. A final answer, a timeout,
//! or any failure after the request may have left subtracts the snapshot.
//! Nothing is shown to the person, and the only log line is a debug one
//! with no totals.

use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use super::{utc_day_from_unix_secs, FailureReason, UsageSnapshot};
use crate::state::app_state::AppState;

pub const USAGE_REPORT_URL: &str = "https://usage.dukto.app/v1/daily";
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const CHECK_INTERVAL: Duration = Duration::from_secs(5 * 60);

/// The body `services/dukto-usage/src/validate.ts` accepts: exactly these
/// seven keys, in this order of definition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DailyReport {
    pub list: u32,
    pub version: String,
    pub system: String,
    pub first_of_month: bool,
    pub found_device: bool,
    pub transfers: DailyTransfers,
    pub routes: DailyRoutes,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DailyTransfers {
    pub completed: u32,
    pub canceled: u32,
    pub failed: BTreeMap<FailureReason, u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DailyRoutes {
    pub local: u32,
    pub direct: u32,
    pub relay: u32,
}

/// Whether this build may send at all: a release build, without the `e2e`
/// feature, with the published identifier. One function decides it.
pub fn build_allows_sending(debug_build: bool, e2e_build: bool, identifier: &str) -> bool {
    !debug_build && !e2e_build && identifier == "app.dukto"
}

pub fn system_name(os: &str) -> Option<&'static str> {
    match os {
        "macos" => Some("macos"),
        "windows" => Some("windows"),
        "linux" => Some("linux"),
        "android" => Some("android"),
        "ios" => Some("ios"),
        _ => None,
    }
}

pub fn is_first_of_month(last_sent_day: Option<&str>, today: &str) -> bool {
    match last_sent_day {
        None => true,
        Some(day) => day.get(..7) != today.get(..7),
    }
}

pub fn build_report(
    snapshot: &UsageSnapshot,
    version: &str,
    system: &str,
    first_of_month: bool,
    has_other_peer: bool,
) -> DailyReport {
    DailyReport {
        list: 1,
        version: version.to_owned(),
        system: system.to_owned(),
        first_of_month,
        found_device: snapshot.totals.found_device || has_other_peer,
        transfers: DailyTransfers {
            completed: snapshot.totals.transfers.completed,
            canceled: snapshot.totals.transfers.canceled,
            failed: snapshot.totals.transfers.failed.clone(),
        },
        routes: DailyRoutes {
            local: snapshot.totals.routes.local,
            direct: snapshot.totals.routes.direct,
            relay: snapshot.totals.routes.relay,
        },
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Schedule {
    /// Send on this check.
    SendNow,
    /// Wait this long, then decide again with the clock of the system.
    Wait(Duration),
    /// A report for today already exists (or one for a later day does).
    /// Decide again after a check interval, for the next day.
    DoneForToday,
}

/// From the clock, the start of the app, `since`, the last day sent, and a
/// random number in `[0, 1)`: when to send. Totals of an earlier day go
/// 1 to 3 random minutes after the app opens; no earlier totals go 10
/// minutes after it opens. An app already open when the UTC day changed
/// sends at a random moment in the first 60 minutes of the new day, so
/// all devices do not send at midnight. A last day sent on or after
/// today means this day already has a report, so a clock going back
/// never sends it again.
pub fn schedule(
    now_secs: u64,
    started_secs: u64,
    since: Option<&str>,
    last_sent_day: Option<&str>,
    random: f64,
) -> Schedule {
    let today = utc_day_from_unix_secs(now_secs);
    if last_sent_day.is_some_and(|day| day >= today.as_str()) {
        return Schedule::DoneForToday;
    }
    let random = if random.is_finite() {
        random.clamp(0.0, 0.999_999)
    } else {
        0.0
    };
    if utc_day_from_unix_secs(started_secs) < today {
        let day_start = now_secs / 86_400 * 86_400;
        let target = day_start + (random * 3_600.0) as u64;
        if now_secs >= target {
            Schedule::SendNow
        } else {
            Schedule::Wait(Duration::from_secs(target - now_secs))
        }
    } else if since.is_some_and(|day| day < today.as_str()) {
        let target = started_secs + 60 + (random * 120.0) as u64;
        if now_secs >= target {
            Schedule::SendNow
        } else {
            Schedule::Wait(Duration::from_secs(target - now_secs))
        }
    } else {
        let target = started_secs + 600;
        if now_secs >= target {
            Schedule::SendNow
        } else {
            Schedule::Wait(Duration::from_secs(target - now_secs))
        }
    }
}

/// The wait after a retryable failure: 60 to 120 random minutes.
pub fn retry_delay(random: f64) -> Duration {
    let random = if random.is_finite() {
        random.clamp(0.0, 0.999_999)
    } else {
        0.0
    };
    Duration::from_secs(3_600 + (random * 3_600.0) as u64)
}

pub fn random_unit() -> f64 {
    use ring::rand::SecureRandom;
    let mut bytes = [0_u8; 8];
    let _ = ring::rand::SystemRandom::new().fill(&mut bytes);
    u64::from_be_bytes(bytes) as f64 / u64::MAX as f64
}

/// One random number per day: the same value is reused while the cache
/// holds this day, and a new one is drawn when the day changes, so the
/// moment in the first hour stays evenly random.
fn day_random(cache: &mut Option<(String, f64)>, today: &str, draw: impl FnOnce() -> f64) -> f64 {
    if let Some((day, value)) = cache {
        if day == today {
            return *value;
        }
    }
    let value = draw();
    *cache = Some((today.to_owned(), value));
    value
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

/// A client with the given timeouts, no redirects, and no `User-Agent`.
/// Android trusts only the built-in Mozilla roots, reused from the
/// rendezvous client.
pub fn build_client(
    connect_timeout: Duration,
    request_timeout: Duration,
) -> Result<reqwest::Client, ()> {
    #[cfg(target_os = "android")]
    {
        crate::internet::rendezvous::HttpRendezvousTransport::android_builder_with_timeouts(
            connect_timeout,
            request_timeout,
        )
        .map_err(|_| ())?
        .build()
        .map_err(|_| ())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = rustls::crypto::ring::default_provider().install_default();
        reqwest::Client::builder()
            .connect_timeout(connect_timeout)
            .timeout(request_timeout)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| ())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    /// Subtract the snapshot: a 204, a final answer, or a failure after
    /// the request may have left.
    Accepted,
    /// Put the previous last day back and keep the totals: a 429, a 5xx,
    /// or a failure before the request left.
    Retry,
}

fn classify_response(status: reqwest::StatusCode) -> Outcome {
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
        Outcome::Retry
    } else {
        Outcome::Accepted
    }
}

fn classify_error(error: &reqwest::Error) -> Outcome {
    // A connect failure (DNS, TLS, refused) means the request never
    // left. A timeout, or any other failure, may have left it, so the
    // day counts as sent rather than risking a second report.
    if error.is_connect() {
        Outcome::Retry
    } else {
        Outcome::Accepted
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttemptOutcome {
    Accepted,
    Retry,
    /// The person had not accepted, or the system is unknown.
    Skipped,
    /// A report for today already exists.
    AlreadySentToday,
}

pub struct UsageSender {
    url: String,
    client: reqwest::Client,
}

impl UsageSender {
    pub fn new(url: impl Into<String>, client: reqwest::Client) -> Self {
        Self {
            url: url.into(),
            client,
        }
    }

    /// One attempt for the day of `now_secs`, reading everything from
    /// `state`: the answer, the last day sent, the devices, and the
    /// totals. Today is saved before the request; a retryable answer
    /// puts the previous value back.
    pub async fn attempt(&self, state: &AppState, now_secs: u64) -> AttemptOutcome {
        // The answer is read again just before the request.
        if !state.usage_sharing().enabled {
            return AttemptOutcome::Skipped;
        }
        let today = utc_day_from_unix_secs(now_secs);
        let previous = state.usage_last_sent_day();
        if previous.as_deref().is_some_and(|day| day >= today.as_str()) {
            return AttemptOutcome::AlreadySentToday;
        }
        let Some(system) = system_name(std::env::consts::OS) else {
            return AttemptOutcome::Skipped;
        };
        // Save today before the request, so a crash after it cannot send
        // the day twice. If the save fails, do not send at all.
        if !state.record_usage_sent_day(&today) {
            return AttemptOutcome::Retry;
        }
        let snapshot = state.usage.snapshot();
        let report = build_report(
            &snapshot,
            env!("CARGO_PKG_VERSION"),
            system,
            is_first_of_month(previous.as_deref(), &today),
            state.has_other_peer(),
        );
        let outcome = match self.client.post(&self.url).json(&report).send().await {
            Ok(response) => classify_response(response.status()),
            Err(error) => {
                tracing::debug!("Usage report request failed");
                classify_error(&error)
            }
        };
        if outcome == Outcome::Retry {
            // Put the previous value back and keep the totals. If this
            // save fails, the day is lost: accepted.
            state.restore_usage_last_sent_day(previous);
            return AttemptOutcome::Retry;
        }
        // No consent check after the request: the day is already saved,
        // and `subtract_sent` does nothing while the store is off.
        state.usage.subtract_sent(&snapshot);
        tracing::debug!("Usage report accepted");
        AttemptOutcome::Accepted
    }
}

/// Start the background sender, only in a published release build. The
/// loop decides again with the system clock at least every 5 minutes,
/// waits after a retry on a monotonic instant (so a clock going back
/// cannot delay it), and draws one random number per day.
#[cfg(feature = "app-common")]
pub fn start(handle: tauri::AppHandle) {
    use tauri::Manager;
    if !build_allows_sending(
        cfg!(debug_assertions),
        cfg!(feature = "e2e"),
        handle.config().identifier.as_str(),
    ) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let Some(client) = build_client(CONNECT_TIMEOUT, REQUEST_TIMEOUT).ok() else {
            tracing::debug!("Usage report client could not be built");
            return;
        };
        let sender = UsageSender::new(USAGE_REPORT_URL, client);
        let started = now_secs();
        let mut retry_until: Option<tokio::time::Instant> = None;
        let mut random_cache: Option<(String, f64)> = None;
        loop {
            if let Some(until) = retry_until {
                let now = tokio::time::Instant::now();
                if now < until {
                    tokio::time::sleep(Duration::min(
                        CHECK_INTERVAL,
                        until.saturating_duration_since(now),
                    ))
                    .await;
                    continue;
                }
            }
            let now = now_secs();
            let today = utc_day_from_unix_secs(now);
            let random = day_random(&mut random_cache, &today, random_unit);
            let state = handle.state::<AppState>();
            let snapshot = state.usage.snapshot();
            match schedule(
                now,
                started,
                snapshot.since.as_deref(),
                state.usage_last_sent_day().as_deref(),
                random,
            ) {
                Schedule::DoneForToday => tokio::time::sleep(CHECK_INTERVAL).await,
                Schedule::Wait(delay) => {
                    tokio::time::sleep(Duration::min(delay, CHECK_INTERVAL)).await
                }
                Schedule::SendNow => {
                    let state = handle.state::<AppState>();
                    match sender.attempt(&state, now).await {
                        AttemptOutcome::Retry => {
                            retry_until =
                                Some(tokio::time::Instant::now() + retry_delay(random_unit()));
                        }
                        AttemptOutcome::Accepted => {
                            retry_until = None;
                        }
                        AttemptOutcome::Skipped | AttemptOutcome::AlreadySentToday => {
                            tokio::time::sleep(CHECK_INTERVAL).await;
                        }
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::device::DeviceIdentity;
    use crate::usage::{TransfersTotals, UsageRoute};
    use std::net::SocketAddr;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    // 2026-12-29 12:00:00 UTC.
    const NOW: u64 = 1_798_502_400 + 43_200;

    fn temp_dir(suffix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "duto-usage-send-{}-{}",
            suffix,
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_the_published_release_build_sends() {
        assert!(build_allows_sending(false, false, "app.dukto"));
        assert!(!build_allows_sending(true, false, "app.dukto"));
        assert!(!build_allows_sending(false, true, "app.dukto"));
        assert!(!build_allows_sending(true, true, "app.dukto"));
        assert!(!build_allows_sending(false, false, "app.dukto.e2e"));
        assert!(!build_allows_sending(false, false, ""));
    }

    #[test]
    fn system_names_match_the_service_list() {
        for (os, expected) in [
            ("macos", "macos"),
            ("windows", "windows"),
            ("linux", "linux"),
            ("android", "android"),
            ("ios", "ios"),
        ] {
            assert_eq!(system_name(os), Some(expected));
        }
        assert_eq!(system_name("freebsd"), None);
    }

    #[test]
    fn first_of_month_only_when_the_last_day_is_in_another_month() {
        assert!(is_first_of_month(None, "2026-12-29"));
        assert!(!is_first_of_month(Some("2026-12-01"), "2026-12-29"));
        assert!(is_first_of_month(Some("2026-11-30"), "2026-12-29"));
        assert!(is_first_of_month(Some("2025-12-29"), "2026-12-29"));
        for damaged in ["bad", "éééé"] {
            assert!(is_first_of_month(Some(damaged), "2026-12-29"));
        }
    }

    #[test]
    fn schedule_waits_a_day_already_reported_or_in_the_future() {
        assert_eq!(
            schedule(NOW, NOW - 600, Some("2026-12-28"), Some("2026-12-29"), 0.5),
            Schedule::DoneForToday
        );
        // The clock went back after a report for tomorrow.
        assert_eq!(
            schedule(NOW, NOW - 600, None, Some("2026-12-30"), 0.5),
            Schedule::DoneForToday
        );
    }

    #[test]
    fn schedule_sends_earlier_totals_one_to_three_minutes_after_open() {
        let started = NOW;
        assert_eq!(
            schedule(started, started, Some("2026-12-28"), None, 0.0),
            Schedule::Wait(Duration::from_secs(60))
        );
        assert_eq!(
            schedule(started + 59, started, Some("2026-12-28"), None, 0.0),
            Schedule::Wait(Duration::from_secs(1))
        );
        assert_eq!(
            schedule(started + 60, started, Some("2026-12-28"), None, 0.0),
            Schedule::SendNow
        );
        assert_eq!(
            schedule(started, started, Some("2026-12-28"), None, 0.5),
            Schedule::Wait(Duration::from_secs(120))
        );
        assert_eq!(
            schedule(started + 179, started, Some("2026-12-28"), None, 0.99),
            Schedule::SendNow
        );
    }

    #[test]
    fn schedule_sends_no_earlier_totals_ten_minutes_after_open() {
        let started = NOW;
        assert_eq!(
            schedule(started, started, None, None, 0.5),
            Schedule::Wait(Duration::from_secs(600))
        );
        assert_eq!(
            schedule(started + 599, started, None, None, 0.5),
            Schedule::Wait(Duration::from_secs(1))
        );
        assert_eq!(
            schedule(started + 600, started, None, None, 0.5),
            Schedule::SendNow
        );
        // Totals of today are not earlier totals.
        assert_eq!(
            schedule(started, started, Some("2026-12-29"), None, 0.5),
            Schedule::Wait(Duration::from_secs(600))
        );
    }

    #[test]
    fn schedule_spreads_an_app_open_at_midnight_over_the_first_hour() {
        let started = NOW - 86_400 - 600;
        // 2026-12-29 00:10, random 0.5 targets 00:30.
        let ten = 1_798_502_400 + 600;
        assert_eq!(
            schedule(ten, started, None, None, 0.5),
            Schedule::Wait(Duration::from_secs(1_200))
        );
        let thirty = 1_798_502_400 + 1_800;
        assert_eq!(
            schedule(thirty, started, None, None, 0.5),
            Schedule::SendNow
        );
        // Sleeping past the window catches up at once.
        assert_eq!(
            schedule(1_798_502_400 + 7_200, started, None, None, 0.5),
            Schedule::SendNow
        );
        // Earlier totals do not change the midnight rule.
        assert_eq!(
            schedule(ten, started, Some("2026-12-28"), None, 0.5),
            Schedule::Wait(Duration::from_secs(1_200))
        );
    }

    #[test]
    fn retry_delay_is_sixty_to_one_twenty_minutes() {
        assert_eq!(retry_delay(0.0), Duration::from_secs(3_600));
        assert!(retry_delay(0.5) >= Duration::from_secs(5_400));
        assert!(retry_delay(0.999_999) < Duration::from_secs(7_200));
    }

    #[test]
    fn one_random_per_day_is_reused_until_the_day_changes() {
        let mut cache = None;
        let draws = AtomicUsize::new(0);
        let draw = || {
            draws.fetch_add(1, Ordering::SeqCst);
            0.42
        };
        assert_eq!(day_random(&mut cache, "2026-12-29", draw), 0.42);
        assert_eq!(day_random(&mut cache, "2026-12-29", draw), 0.42);
        assert_eq!(draws.load(Ordering::SeqCst), 1);
        assert_eq!(day_random(&mut cache, "2026-12-30", draw), 0.42);
        assert_eq!(draws.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn classify_response_only_retries_429_and_5xx() {
        for status in [204_u16, 200, 400, 404, 405, 413, 415, 418, 301] {
            assert_eq!(
                classify_response(reqwest::StatusCode::from_u16(status).unwrap()),
                Outcome::Accepted,
                "{status}"
            );
        }
        for status in [429_u16, 500, 502, 503] {
            assert_eq!(
                classify_response(reqwest::StatusCode::from_u16(status).unwrap()),
                Outcome::Retry,
                "{status}"
            );
        }
    }

    #[derive(Debug, Clone, PartialEq, Eq)]
    struct ReplySpec {
        status: u16,
        hang: Duration,
        drop: bool,
    }

    fn reply(status: u16) -> ReplySpec {
        ReplySpec {
            status,
            hang: Duration::ZERO,
            drop: false,
        }
    }

    type Handler = Arc<dyn Fn(usize, &str) -> ReplySpec + Send + Sync>;

    async fn serve(
        connections: usize,
        handler: Handler,
    ) -> (
        SocketAddr,
        Arc<Mutex<Vec<String>>>,
        tokio::task::JoinHandle<()>,
    ) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let requests: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&requests);
        let captured_for_return = Arc::clone(&requests);
        let handle = tokio::spawn(async move {
            for index in 0..connections {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let raw = read_request(&mut stream).await;
                captured.lock().unwrap().push(raw.clone());
                let spec = handler(index, &raw);
                if spec.drop {
                    drop(stream);
                    continue;
                }
                if !spec.hang.is_zero() {
                    tokio::time::sleep(spec.hang).await;
                }
                let location = match spec.status {
                    300..=399 => "Location: /elsewhere\r\n",
                    _ => "",
                };
                let response = format!(
                    "HTTP/1.1 {} {}\r\n{location}Content-Length: 0\r\nConnection: close\r\n\r\n",
                    spec.status,
                    reason_phrase(spec.status)
                );
                let _ = stream.write_all(response.as_bytes()).await;
                let _ = stream.flush().await;
            }
        });
        (address, captured_for_return, handle)
    }

    fn reason_phrase(status: u16) -> &'static str {
        match status {
            200 => "OK",
            204 => "No Content",
            307 => "Temporary Redirect",
            400 => "Bad Request",
            404 => "Not Found",
            405 => "Method Not Allowed",
            413 => "Payload Too Large",
            415 => "Unsupported Media Type",
            429 => "Too Many Requests",
            500 => "Internal Server Error",
            503 => "Service Unavailable",
            _ => "X",
        }
    }

    async fn read_request(stream: &mut TcpStream) -> String {
        let mut buffer = Vec::new();
        let mut chunk = [0_u8; 1_024];
        let header_end = loop {
            let read = stream.read(&mut chunk).await.unwrap_or(0);
            if read == 0 {
                break buffer.len();
            }
            buffer.extend_from_slice(&chunk[..read]);
            if let Some(position) = find(&buffer, b"\r\n\r\n") {
                break position + 4;
            }
        };
        let headers = String::from_utf8_lossy(&buffer[..header_end.min(buffer.len())]);
        let mut content_length = 0_usize;
        for line in headers.lines().skip(1) {
            if let Some((name, value)) = line.split_once(':') {
                if name.eq_ignore_ascii_case("content-length") {
                    content_length = value.trim().parse().unwrap_or(0);
                }
            }
        }
        while buffer.len() < header_end + content_length {
            let read = stream.read(&mut chunk).await.unwrap_or(0);
            if read == 0 {
                break;
            }
            buffer.extend_from_slice(&chunk[..read]);
        }
        String::from_utf8_lossy(&buffer).into_owned()
    }

    fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
        haystack
            .windows(needle.len())
            .position(|window| window == needle)
    }

    fn body_json(raw: &str) -> serde_json::Value {
        let (headers, body) = raw.split_once("\r\n\r\n").unwrap();
        assert!(
            headers
                .lines()
                .next()
                .unwrap()
                .starts_with("POST /v1/daily "),
            "unexpected request line: {headers}"
        );
        let lower = headers.to_lowercase();
        assert!(
            lower.contains("content-type: application/json"),
            "missing json content type: {headers}"
        );
        assert!(!lower.contains("user-agent:"), "user agent sent: {headers}");
        assert!(!lower.contains("cookie:"), "cookie sent: {headers}");
        assert!(!lower.contains("referer:"), "referrer sent: {headers}");
        serde_json::from_str(body).unwrap()
    }

    struct Harness {
        state: Arc<AppState>,
        sender: UsageSender,
        dir: PathBuf,
    }

    fn harness(url: &str) -> Harness {
        let dir = temp_dir("harness");
        let device = DeviceIdentity {
            device_id: "test-id".into(),
            display_name: "test-user".into(),
            hostname: "test-host".into(),
            platform: "macos".into(),
        };
        let state = Arc::new(AppState::new(device, dir.clone()));
        let client = build_client(Duration::from_secs(1), Duration::from_secs(2)).unwrap();
        Harness {
            state,
            sender: UsageSender::new(url, client),
            dir,
        }
    }

    fn enable(harness: &Harness) {
        harness.state.set_usage_sharing(true).unwrap();
    }

    fn count_one(harness: &Harness) {
        harness.state.usage.record_completed();
        harness.state.usage.record_route(UsageRoute::Local);
    }

    fn last_sent(harness: &Harness) -> Option<String> {
        harness.state.usage_last_sent_day()
    }

    fn expected_report(found_device: bool, first_of_month: bool) -> serde_json::Value {
        serde_json::json!({
            "list": 1,
            "version": env!("CARGO_PKG_VERSION"),
            "system": "macos",
            "first_of_month": first_of_month,
            "found_device": found_device,
            "transfers": { "completed": 1, "canceled": 0, "failed": {} },
            "routes": { "local": 1, "direct": 0, "relay": 0 },
        })
    }

    #[tokio::test]
    async fn a_204_sends_the_exact_body_and_subtracts() {
        let (address, requests, server) = serve(1, Arc::new(|_, _| reply(204))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        server.await.unwrap();
        assert_eq!(requests.lock().unwrap().len(), 1);
        assert_eq!(
            body_json(&requests.lock().unwrap()[0]),
            expected_report(false, true)
        );
        assert_eq!(
            harness.state.usage.snapshot(),
            crate::usage::UsageSnapshot::default()
        );
        assert_eq!(last_sent(&harness).as_deref(), Some("2026-12-29"));
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn the_day_is_saved_before_the_request() {
        let state_in_server: Arc<Mutex<Option<Arc<AppState>>>> = Arc::new(Mutex::new(None));
        let seen: Arc<Mutex<Option<Option<String>>>> = Arc::new(Mutex::new(None));
        let slot = Arc::clone(&state_in_server);
        let seen_in_server = Arc::clone(&seen);
        let (address, requests, server) = serve(
            1,
            Arc::new(move |_, _| {
                if let Some(state) = slot.lock().unwrap().as_ref() {
                    *seen_in_server.lock().unwrap() = Some(state.usage_last_sent_day());
                }
                reply(204)
            }),
        )
        .await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        *state_in_server.lock().unwrap() = Some(Arc::clone(&harness.state));
        enable(&harness);
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        server.await.unwrap();
        assert_eq!(requests.lock().unwrap().len(), 1);
        assert_eq!(
            seen.lock().unwrap().clone(),
            Some(Some("2026-12-29".to_owned()))
        );
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn a_failed_save_of_the_day_does_not_send() {
        // The server would accept one request and record it, so an empty
        // record proves the request never left.
        let (address, requests, server) = serve(1, Arc::new(|_, _| reply(204))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        count_one(&harness);
        // A folder in the way makes every settings save fail.
        std::fs::create_dir(harness.dir.join("settings.json.tmp")).unwrap();
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Retry
        );
        assert!(requests.lock().unwrap().is_empty());
        assert_eq!(harness.state.usage.snapshot().totals.transfers.completed, 1);
        assert_eq!(last_sent(&harness), None);
        server.abort();
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn without_consent_nothing_is_sent() {
        let (address, requests, server) = serve(0, Arc::new(|_, _| reply(204))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Skipped
        );
        assert!(requests.lock().unwrap().is_empty());
        assert_eq!(last_sent(&harness), None);
        server.abort();
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn a_day_already_sent_is_not_sent_again() {
        let (address, requests, server) = serve(0, Arc::new(|_, _| reply(204))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        count_one(&harness);
        // The second one is a clock that went back after a report.
        for sent in ["2026-12-29", "2026-12-30"] {
            assert!(harness.state.record_usage_sent_day(sent));
            assert_eq!(
                harness.sender.attempt(&harness.state, NOW).await,
                AttemptOutcome::AlreadySentToday
            );
        }
        assert!(requests.lock().unwrap().is_empty());
        assert_eq!(harness.state.usage.snapshot().totals.transfers.completed, 1);
        server.abort();
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn a_no_during_the_request_keeps_the_day_and_a_yes_does_not_send_again() {
        let state_in_server: Arc<Mutex<Option<Arc<AppState>>>> = Arc::new(Mutex::new(None));
        let slot = Arc::clone(&state_in_server);
        let (address, requests, server) = serve(
            1,
            Arc::new(move |_, _| {
                if let Some(state) = slot.lock().unwrap().as_ref() {
                    // The person says no while the request is in flight.
                    state.set_usage_sharing(false).unwrap();
                }
                reply(204)
            }),
        )
        .await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        *state_in_server.lock().unwrap() = Some(Arc::clone(&harness.state));
        enable(&harness);
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        server.await.unwrap();
        assert_eq!(requests.lock().unwrap().len(), 1);
        // The day was saved before the request, so it survives the "no".
        assert_eq!(last_sent(&harness).as_deref(), Some("2026-12-29"));
        // A new "yes" on the same day does not send again.
        harness.state.set_usage_sharing(true).unwrap();
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::AlreadySentToday
        );
        assert_eq!(requests.lock().unwrap().len(), 1);
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn a_429_keeps_the_totals_and_a_400_subtracts_them() {
        for (status, expected, subtracted) in [
            (429_u16, AttemptOutcome::Retry, false),
            (503, AttemptOutcome::Retry, false),
            (400, AttemptOutcome::Accepted, true),
            (404, AttemptOutcome::Accepted, true),
            (413, AttemptOutcome::Accepted, true),
            (415, AttemptOutcome::Accepted, true),
        ] {
            let (address, _, server) = serve(1, Arc::new(move |_, _| reply(status))).await;
            let harness = harness(&format!("http://{address}/v1/daily"));
            enable(&harness);
            count_one(&harness);
            assert_eq!(
                harness.sender.attempt(&harness.state, NOW).await,
                expected,
                "{status}"
            );
            server.await.unwrap();
            assert_eq!(
                harness.state.usage.snapshot().totals.transfers.completed,
                if subtracted { 0 } else { 1 },
                "{status}"
            );
            assert_eq!(
                last_sent(&harness).as_deref(),
                if subtracted { Some("2026-12-29") } else { None },
                "{status}"
            );
            std::fs::remove_dir_all(&harness.dir).ok();
        }
    }

    #[tokio::test]
    async fn a_429_puts_back_the_previous_day() {
        let (address, _, server) = serve(1, Arc::new(|_, _| reply(429))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        assert!(harness.state.record_usage_sent_day("2026-12-15"));
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Retry
        );
        server.await.unwrap();
        assert_eq!(last_sent(&harness).as_deref(), Some("2026-12-15"));
        assert_eq!(harness.state.usage.snapshot().totals.transfers.completed, 1);
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn a_timeout_after_sending_counts_as_sent() {
        let (address, requests, server) = serve(
            1,
            Arc::new(|_, _| ReplySpec {
                status: 204,
                hang: Duration::from_secs(5),
                drop: false,
            }),
        )
        .await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        server.await.unwrap();
        assert_eq!(requests.lock().unwrap().len(), 1);
        assert_eq!(
            harness.state.usage.snapshot(),
            crate::usage::UsageSnapshot::default()
        );
        assert_eq!(last_sent(&harness).as_deref(), Some("2026-12-29"));
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn a_connection_refused_keeps_the_totals() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Retry
        );
        assert_eq!(harness.state.usage.snapshot().totals.transfers.completed, 1);
        assert_eq!(last_sent(&harness), None);
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn counts_made_during_the_request_are_kept() {
        let state_in_server: Arc<Mutex<Option<Arc<AppState>>>> = Arc::new(Mutex::new(None));
        let slot = Arc::clone(&state_in_server);
        let (address, _, server) = serve(
            1,
            Arc::new(move |_, _| {
                if let Some(state) = slot.lock().unwrap().as_ref() {
                    state.usage.record_completed();
                }
                reply(204)
            }),
        )
        .await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        *state_in_server.lock().unwrap() = Some(Arc::clone(&harness.state));
        enable(&harness);
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        server.await.unwrap();
        assert_eq!(harness.state.usage.snapshot().totals.transfers.completed, 1);
        assert_eq!(harness.state.usage.snapshot().totals.routes.local, 0);
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn a_redirect_is_not_followed_and_counts_as_final() {
        let (address, requests, server) = serve(2, Arc::new(|_, _| reply(307))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        // A 307 sends the same body again, to any address that the answer names.
        assert_eq!(requests.lock().unwrap().len(), 1);
        assert_eq!(
            harness.state.usage.snapshot(),
            crate::usage::UsageSnapshot::default()
        );
        server.abort();
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn found_device_and_first_of_month_come_from_peers_and_the_last_day() {
        let (address, requests, server) = serve(1, Arc::new(|_, _| reply(204))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        // List another device directly, without counting it as found:
        // the report must still say a device was found.
        harness.state.peers.insert(
            "peer-1".into(),
            crate::discovery::types::PeerInfo {
                device_id: "peer-1".into(),
                display_name: "Alice".into(),
                hostname: "peer-1.local".into(),
                platform: "macos".into(),
                addresses: vec!["192.168.1.10".parse().unwrap()],
                port: 4242,
                protocol_version: "0.1".into(),
            },
        );
        assert!(harness.state.record_usage_sent_day("2026-12-15"));
        count_one(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        server.await.unwrap();
        assert_eq!(
            body_json(&requests.lock().unwrap()[0]),
            expected_report(true, false)
        );
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[tokio::test]
    async fn an_empty_day_still_sends_and_saves_the_day() {
        let (address, requests, server) = serve(1, Arc::new(|_, _| reply(204))).await;
        let harness = harness(&format!("http://{address}/v1/daily"));
        enable(&harness);
        assert_eq!(
            harness.sender.attempt(&harness.state, NOW).await,
            AttemptOutcome::Accepted
        );
        server.await.unwrap();
        let body = body_json(&requests.lock().unwrap()[0]);
        assert_eq!(body["transfers"]["completed"], 0);
        assert_eq!(body["found_device"], false);
        assert_eq!(last_sent(&harness).as_deref(), Some("2026-12-29"));
        std::fs::remove_dir_all(&harness.dir).ok();
    }

    #[test]
    fn the_app_builds_the_shared_fixture_json() {
        let mut failed = BTreeMap::new();
        failed.insert(FailureReason::ConnectionLost, 1);
        let snapshot = UsageSnapshot {
            since: Some("2026-12-28".into()),
            totals: crate::usage::UsageTotals {
                found_device: true,
                transfers: TransfersTotals {
                    completed: 3,
                    canceled: 1,
                    failed,
                },
                routes: crate::usage::RoutesTotals {
                    local: 3,
                    direct: 1,
                    relay: 0,
                },
            },
        };
        let report = build_report(&snapshot, env!("CARGO_PKG_VERSION"), "macos", true, false);
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../services/dukto-usage/tests/report-from-app.json"
        ))
        .unwrap();
        assert_eq!(serde_json::to_value(report).unwrap(), fixture);
    }

    #[test]
    fn build_client_builds_with_the_usage_timeouts() {
        build_client(Duration::from_secs(10), Duration::from_secs(15)).unwrap();
    }
}
