use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};

use axum::{
    body::Body,
    http::{header::CONTENT_TYPE, Request, StatusCode},
};
use dukto_usage::{Clock, RateLimiter, Store, SystemMonotonicClock, UsageState};
use tower::ServiceExt;

struct TestClock(AtomicU64);

impl Clock for TestClock {
    fn now_unix(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }
}

#[test]
fn the_fixture_has_exactly_the_keys_the_service_accepts() {
    let fixture: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/report-from-app.json"),
        )
        .unwrap(),
    )
    .unwrap();
    let mut keys: Vec<&str> = fixture
        .as_object()
        .expect("fixture is an object")
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "first_of_month",
            "found_device",
            "list",
            "routes",
            "system",
            "transfers",
            "version",
        ]
    );
}

#[tokio::test]
async fn the_report_the_app_sends_is_accepted_and_stored() {
    let fixture = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/report-from-app.json"),
    )
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path().join("usage.db").to_str().unwrap()).unwrap());
    let clock: Arc<dyn Clock> = Arc::new(TestClock(AtomicU64::new(1_798_545_600)));
    let limiter = Arc::new(RateLimiter::new(Arc::new(SystemMonotonicClock::new())));
    let state =
        UsageState::new(store.clone(), limiter, clock).with_body_timeout(Duration::from_secs(10));
    let app = dukto_usage::router(state);
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/daily")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(fixture))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    let rows = store.all_rows().unwrap();
    assert_eq!(rows.len(), 10);
    assert!(rows.iter().all(|row| row.day == "2026-12-29"));
    assert_eq!(
        rows.iter()
            .find(|row| row.name == "version")
            .map(|row| (row.value.as_str(), row.count)),
        Some(("1.2.3", 1))
    );
}
