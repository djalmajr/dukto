use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::http::HeaderMap;

use crate::MonotonicClock;

pub const MAX_REQUESTS: usize = 3;
/// Any 60 seconds in a row, never a minute of a clock: with a clock, a client could send
/// 3 requests before the change of the minute and 3 after it.
pub const WINDOW: Duration = Duration::from_secs(60);
pub const EXPIRY_SECS: u64 = 120;
pub const MAX_ENTRIES: usize = 50_000;

/// Rate-limit key derived only from the `X-Real-Ip` header.
/// The address itself is never printed: `Debug` shows only the kind.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum RateKey {
    Unknown,
    V4([u8; 4]),
    V6([u8; 8]),
}

impl std::fmt::Debug for RateKey {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unknown => formatter.write_str("Unknown"),
            Self::V4(_) => formatter.write_str("V4"),
            Self::V6(_) => formatter.write_str("V6"),
        }
    }
}

impl RateKey {
    pub fn from_headers(headers: &HeaderMap) -> Self {
        let mut values = headers.get_all("x-real-ip").iter();
        let Some(first) = values.next() else {
            return Self::Unknown;
        };
        // A second header means the proxy did not replace the client's;
        // treat it as no address at all, like a missing or bad one.
        if values.next().is_some() {
            return Self::Unknown;
        }
        first
            .to_str()
            .ok()
            .and_then(|value| value.parse::<IpAddr>().ok())
            .map_or(Self::Unknown, key_from_ip)
    }
}

fn key_from_ip(address: IpAddr) -> RateKey {
    match address {
        IpAddr::V4(address) => RateKey::V4(address.octets()),
        IpAddr::V6(address) => {
            if let Some(mapped) = ipv4_inside_ipv6(address) {
                return RateKey::V4(mapped.octets());
            }
            let segments = address.segments();
            RateKey::V6([
                (segments[0] >> 8) as u8,
                segments[0] as u8,
                (segments[1] >> 8) as u8,
                segments[1] as u8,
                (segments[2] >> 8) as u8,
                segments[2] as u8,
                (segments[3] >> 8) as u8,
                segments[3] as u8,
            ])
        }
    }
}

fn ipv4_inside_ipv6(address: Ipv6Addr) -> Option<Ipv4Addr> {
    let segments = address.segments();
    if segments[0] != 0 || segments[1] != 0 || segments[2] != 0 || segments[3] != 0 {
        return None;
    }
    // `::ffff:a.b.c.d` (mapped) and `::a.b.c.d` (compatible) both name an IPv4.
    if segments[4] != 0 || !(segments[5] == 0xffff || segments[5] == 0) {
        return None;
    }
    Some(Ipv4Addr::new(
        (segments[6] >> 8) as u8,
        segments[6] as u8,
        (segments[7] >> 8) as u8,
        segments[7] as u8,
    ))
}

#[derive(Clone, Copy)]
struct Window {
    /// When the last requests passed, the oldest first.
    passed: [Option<Duration>; MAX_REQUESTS],
    last_seen: Duration,
}

pub struct RateLimiter {
    entries: Mutex<HashMap<RateKey, Window>>,
    clock: Arc<dyn MonotonicClock>,
}

impl std::fmt::Debug for RateLimiter {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let count = self.entries.lock().map_or(0, |entries| entries.len());
        formatter
            .debug_struct("RateLimiter")
            .field("entries", &count)
            .finish()
    }
}

impl RateLimiter {
    pub fn new(clock: Arc<dyn MonotonicClock>) -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            clock,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<RateKey, Window>> {
        self.entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Whether this request may pass: at most 3 in any 60 seconds for each key.
    /// A new key above the entry cap is refused.
    pub fn check(&self, headers: &HeaderMap) -> bool {
        let now = self.clock.now_elapsed();
        let key = RateKey::from_headers(headers);
        let mut entries = self.lock();
        purge_expired(&mut entries, now);
        if !entries.contains_key(&key) && entries.len() >= MAX_ENTRIES {
            return false;
        }
        let window = entries.entry(key).or_insert(Window {
            passed: [None; MAX_REQUESTS],
            last_seen: now,
        });
        window.last_seen = now;
        if window.passed[0].is_some_and(|oldest| now.saturating_sub(oldest) < WINDOW) {
            return false;
        }
        window.passed.rotate_left(1);
        window.passed[MAX_REQUESTS - 1] = Some(now);
        true
    }

    /// Drop every key last seen at least two minutes ago. Called by the
    /// background task so keys leave even when no request arrives.
    pub fn sweep(&self) {
        let now = self.clock.now_elapsed();
        purge_expired(&mut self.lock(), now);
    }

    pub fn len(&self) -> usize {
        self.lock().len()
    }

    pub fn is_empty(&self) -> bool {
        self.lock().is_empty()
    }
}

fn purge_expired(entries: &mut HashMap<RateKey, Window>, now: Duration) {
    entries.retain(|_, window| {
        now.saturating_sub(window.last_seen) < Duration::from_secs(EXPIRY_SECS)
    });
}

/// Evict expired keys on a short real-time interval, driven by the
/// injected clock so tests advance it without waiting.
pub fn spawn_sweep_task(limiter: Arc<RateLimiter>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            // A panic in one sweep must not end the task silently.
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| limiter.sweep()));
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

    use axum::http::{header::HeaderValue, HeaderMap};

    use super::*;
    use crate::SystemMonotonicClock;

    struct TestMonotonicClock(AtomicU64);

    impl TestMonotonicClock {
        fn set(&self, seconds: u64) {
            self.0.store(seconds, Ordering::SeqCst);
        }
    }

    impl MonotonicClock for TestMonotonicClock {
        fn now_elapsed(&self) -> Duration {
            Duration::from_secs(self.0.load(Ordering::SeqCst))
        }
    }

    fn clock_at(seconds: u64) -> Arc<TestMonotonicClock> {
        Arc::new(TestMonotonicClock(AtomicU64::new(seconds)))
    }

    fn headers(ip: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert("x-real-ip", HeaderValue::from_str(ip).unwrap());
        headers
    }

    #[test]
    fn fourth_request_in_60_seconds_is_refused() {
        let clock = clock_at(0);
        let limiter = RateLimiter::new(clock.clone());
        for _ in 0..3 {
            assert!(limiter.check(&headers("192.0.2.7")));
        }
        assert!(!limiter.check(&headers("192.0.2.7")));
        assert!(limiter.check(&headers("192.0.2.8")));
        clock.set(59);
        assert!(!limiter.check(&headers("192.0.2.7")));
        clock.set(60);
        assert!(limiter.check(&headers("192.0.2.7")));
    }

    #[test]
    fn any_60_seconds_have_at_most_3_requests() {
        let clock = clock_at(0);
        let limiter = RateLimiter::new(clock.clone());
        // One request each second, for 5 minutes, from every possible start second of a minute.
        let mut passed = Vec::new();
        for second in 0..300 {
            clock.set(second);
            if limiter.check(&headers("192.0.2.7")) {
                passed.push(second);
            }
        }
        assert_eq!(passed[..6], [0, 1, 2, 60, 61, 62]);
        for start in 0..300 {
            let inside = passed.iter().filter(|at| (start..start + 60).contains(*at));
            assert!(inside.count() <= 3, "from second {start}: {passed:?}");
        }
        // 3 just before second 360 and 3 just after it: the change of a minute gives nothing.
        let other = headers("192.0.2.8");
        clock.set(359);
        assert_eq!((0..3).filter(|_| limiter.check(&other)).count(), 3);
        clock.set(360);
        assert_eq!((0..3).filter(|_| limiter.check(&other)).count(), 0);
    }

    #[test]
    fn missing_invalid_and_forwarded_headers_share_the_unknown_key() {
        let limiter = RateLimiter::new(clock_at(0));
        for _ in 0..3 {
            assert!(limiter.check(&HeaderMap::new()));
        }
        assert!(!limiter.check(&headers("not-an-address")));
        let mut forwarded = HeaderMap::new();
        forwarded.insert("x-forwarded-for", HeaderValue::from_static("192.0.2.7"));
        assert!(!limiter.check(&forwarded));
    }

    #[test]
    fn a_second_x_real_ip_header_is_not_a_key() {
        let mut headers = headers("192.0.2.7");
        headers.append("x-real-ip", HeaderValue::from_static("192.0.2.8"));
        assert_eq!(RateKey::from_headers(&headers), RateKey::Unknown);
    }

    #[test]
    fn ipv6_uses_only_the_first_64_bits() {
        let limiter = RateLimiter::new(clock_at(0));
        for _ in 0..3 {
            assert!(limiter.check(&headers("2001:db8:1:2::1")));
        }
        assert!(!limiter.check(&headers("2001:db8:1:2::9")));
        assert!(limiter.check(&headers("2001:db8:1:3::1")));
    }

    #[test]
    fn ipv4_written_inside_ipv6_counts_as_ipv4() {
        let limiter = RateLimiter::new(clock_at(0));
        for _ in 0..3 {
            assert!(limiter.check(&headers("192.0.2.7")));
        }
        assert!(!limiter.check(&headers("::ffff:192.0.2.7")));
        assert!(!limiter.check(&headers("::192.0.2.7")));
    }

    #[test]
    fn a_key_leaves_after_two_minutes_without_any_request() {
        let clock = clock_at(0);
        let limiter = RateLimiter::new(clock.clone());
        assert!(limiter.check(&headers("192.0.2.7")));
        assert_eq!(limiter.len(), 1);
        clock.set(119);
        limiter.sweep();
        assert_eq!(limiter.len(), 1);
        clock.set(120);
        limiter.sweep();
        assert_eq!(limiter.len(), 0);
    }

    #[tokio::test]
    async fn the_background_task_evicts_without_a_request() {
        let clock = clock_at(0);
        let limiter = Arc::new(RateLimiter::new(clock.clone()));
        assert!(limiter.check(&headers("192.0.2.7")));
        let task = spawn_sweep_task(limiter.clone());
        clock.set(120);
        tokio::time::sleep(Duration::from_millis(900)).await;
        task.abort();
        assert_eq!(limiter.len(), 0);
    }

    #[test]
    fn above_the_entry_cap_new_keys_are_refused() {
        let clock = clock_at(0);
        let limiter = RateLimiter::new(clock.clone());
        {
            let mut entries = limiter.lock();
            for index in 0..MAX_ENTRIES {
                entries.insert(
                    RateKey::V4([192, 0, 2, (index % 256) as u8]),
                    Window {
                        passed: [None; MAX_REQUESTS],
                        last_seen: Duration::ZERO,
                    },
                );
            }
            // Fill the remaining slots with distinct V6 keys.
            let mut index = 0;
            while entries.len() < MAX_ENTRIES {
                let key = RateKey::V6([0, 0, 0, 0, (index >> 8) as u8, index as u8, 0, 0]);
                if entries
                    .insert(
                        key,
                        Window {
                            passed: [None; MAX_REQUESTS],
                            last_seen: Duration::ZERO,
                        },
                    )
                    .is_none()
                {
                    index += 1;
                }
            }
        }
        assert_eq!(limiter.len(), MAX_ENTRIES);
        assert!(!limiter.check(&headers("198.51.100.1")));
    }

    #[test]
    fn debug_never_shows_the_address() {
        let key = RateKey::from_headers(&headers("192.0.2.7"));
        assert!(!format!("{key:?}").contains("192.0.2.7"));
        let limiter = RateLimiter::new(Arc::new(SystemMonotonicClock::new()));
        limiter.check(&headers("192.0.2.7"));
        assert!(!format!("{limiter:?}").contains("192.0.2.7"));
    }
}
