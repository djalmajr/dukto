//! Local-only usage totals, kept in `usage.json` in the app data folder.
//!
//! The totals themselves are sent, at most once a UTC day and only after the
//! person accepted, by [`send`], which reads [`UsageStore::snapshot`] and
//! subtracts what it sent with [`UsageStore::subtract_sent`]. The file holds
//! only counts: no name, address, device, file, size, time of day, or
//! identifier, and no log line here prints its contents.
//!
//! Recording is gated by an `active` flag the owner sets when the person
//! answers the usage question. The flag is checked under the same lock that
//! mutates the totals, so a record that races a turn-off either lands before
//! the totals are cleared or sees the flag off and does nothing: a total can
//! never come back after "off". Writes go to a single background thread that
//! always reads the current totals, so two transfers ending together are both
//! counted and an older write can never replace a newer one. A failed write
//! never fails or delays a transfer; the totals stay in memory.

pub mod send;

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::error::Error;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, Weak};

const USAGE_FILE: &str = "usage.json";
const UNFINISHED_FILE: &str = "usage.json.tmp";
const FILE_VERSION: u32 = 1;
pub const MAX_COUNT: u32 = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureReason {
    ConnectionLost,
    Timeout,
    DiskFull,
    PermissionDenied,
    FileNotFound,
    DeviceUnavailable,
    IncompatibleVersion,
    InvalidData,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UsageRoute {
    Local,
    Direct,
    Relay,
}

impl From<crate::transfer::channel::RouteKind> for UsageRoute {
    fn from(route: crate::transfer::channel::RouteKind) -> Self {
        match route {
            crate::transfer::channel::RouteKind::Direct => Self::Direct,
            crate::transfer::channel::RouteKind::Relay => Self::Relay,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TransfersTotals {
    pub completed: u32,
    pub canceled: u32,
    #[serde(default)]
    pub failed: BTreeMap<FailureReason, u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RoutesTotals {
    pub local: u32,
    pub direct: u32,
    pub relay: u32,
}

/// The totals since the last report, and nothing else.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UsageTotals {
    pub found_device: bool,
    #[serde(default)]
    pub transfers: TransfersTotals,
    #[serde(default)]
    pub routes: RoutesTotals,
}

impl UsageTotals {
    fn is_empty(&self) -> bool {
        !self.found_device
            && self.transfers.completed == 0
            && self.transfers.canceled == 0
            && self.transfers.failed.values().all(|count| *count == 0)
            && self.routes.local == 0
            && self.routes.direct == 0
            && self.routes.relay == 0
    }
}

/// What a snapshot returns to the next slice: the totals and the UTC day of
/// the first total that is not sent, or `None` when nothing is counted.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UsageSnapshot {
    pub since: Option<String>,
    pub totals: UsageTotals,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct UsageFile {
    version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    since: Option<String>,
    found_device: bool,
    #[serde(default)]
    transfers: TransfersTotals,
    #[serde(default)]
    routes: RoutesTotals,
}

impl UsageFile {
    fn into_parts(self) -> (UsageTotals, Option<String>) {
        (
            UsageTotals {
                found_device: self.found_device,
                transfers: self.transfers,
                routes: self.routes,
            },
            self.since,
        )
    }

    fn from_parts(totals: UsageTotals, since: Option<String>) -> Self {
        Self {
            version: FILE_VERSION,
            since,
            found_device: totals.found_device,
            transfers: totals.transfers,
            routes: totals.routes,
        }
    }
}

/// The end of one outgoing transfer, classified by type, never by message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransferOutcome {
    Completed,
    Canceled,
    Failed(FailureReason),
}

struct Inner {
    totals: UsageTotals,
    since: Option<String>,
    active: bool,
    /// What the file already holds, so a record that changes nothing
    /// writes nothing.
    last_written: Option<(UsageTotals, Option<String>)>,
}

pub struct UsageStore {
    data_dir: PathBuf,
    inner: Mutex<Inner>,
    write_gate: Mutex<()>,
    writer: Mutex<Option<mpsc::Sender<()>>>,
    self_weak: Weak<Self>,
}

impl UsageStore {
    /// Load the totals, or start from zero when the file is missing, damaged,
    /// or newer than this version. A disabled store loads nothing.
    pub fn load(data_dir: &Path, active: bool) -> Arc<Self> {
        let (totals, since, last_written) = if active {
            match read_file(data_dir) {
                Some((totals, since)) => (totals.clone(), since.clone(), Some((totals, since))),
                None => (UsageTotals::default(), None, None),
            }
        } else {
            (UsageTotals::default(), None, None)
        };
        Arc::new_cyclic(|weak| Self {
            data_dir: data_dir.to_path_buf(),
            inner: Mutex::new(Inner {
                totals,
                since,
                active,
                last_written,
            }),
            write_gate: Mutex::new(()),
            writer: Mutex::new(None),
            self_weak: weak.clone(),
        })
    }

    pub fn snapshot(&self) -> UsageSnapshot {
        let inner = self.inner.lock().unwrap();
        UsageSnapshot {
            since: inner.since.clone(),
            totals: inner.totals.clone(),
        }
    }

    pub fn record_found_device(&self) {
        self.record(|inner| {
            if inner.totals.found_device {
                return false;
            }
            inner.totals.found_device = true;
            true
        });
    }

    pub fn record_route(&self, route: UsageRoute) {
        self.record(|inner| {
            let routes = &mut inner.totals.routes;
            let value = match route {
                UsageRoute::Local => &mut routes.local,
                UsageRoute::Direct => &mut routes.direct,
                UsageRoute::Relay => &mut routes.relay,
            };
            bump(value)
        });
    }

    pub fn record_completed(&self) {
        self.record(|inner| bump(&mut inner.totals.transfers.completed));
    }

    pub fn record_canceled(&self) {
        self.record(|inner| bump(&mut inner.totals.transfers.canceled));
    }

    pub fn record_failed(&self, reason: FailureReason) {
        self.record(|inner| {
            let count = inner.totals.transfers.failed.entry(reason).or_insert(0);
            bump(count)
        });
    }

    /// Count the end of an outgoing transfer, and its `route` if it got a
    /// connection. A sending with nothing to send counts neither.
    pub fn record_sending(
        &self,
        route: Option<UsageRoute>,
        result: &Result<u64, Box<dyn Error + Send + Sync>>,
        locally_cancelled: bool,
    ) {
        let outcome = match result {
            Ok(_) => TransferOutcome::Completed,
            Err(error) => match classify_send_error(error.as_ref(), locally_cancelled) {
                Some(outcome) => outcome,
                None => return,
            },
        };
        if let Some(route) = route {
            self.record_route(route);
        }
        self.record_outcome(outcome);
    }

    fn record_outcome(&self, outcome: TransferOutcome) {
        match outcome {
            TransferOutcome::Completed => self.record_completed(),
            TransferOutcome::Canceled => self.record_canceled(),
            TransferOutcome::Failed(reason) => self.record_failed(reason),
        }
    }

    /// Subtract a snapshot that was sent, keeping what was counted while it
    /// was being sent. Counts saturate at zero; a `found_device` the snapshot
    /// carried is cleared, because it was reported. Does nothing while off.
    pub fn subtract_sent(&self, sent: &UsageSnapshot) {
        {
            let mut inner = self.inner.lock().unwrap();
            if !inner.active {
                return;
            }
            if sent.totals.found_device {
                inner.totals.found_device = false;
            }
            inner.totals.transfers.completed = inner
                .totals
                .transfers
                .completed
                .saturating_sub(sent.totals.transfers.completed);
            inner.totals.transfers.canceled = inner
                .totals
                .transfers
                .canceled
                .saturating_sub(sent.totals.transfers.canceled);
            for (reason, count) in &sent.totals.transfers.failed {
                if let Some(current) = inner.totals.transfers.failed.get_mut(reason) {
                    *current = current.saturating_sub(*count);
                    if *current == 0 {
                        inner.totals.transfers.failed.remove(reason);
                    }
                }
            }
            inner.totals.routes.local = inner
                .totals
                .routes
                .local
                .saturating_sub(sent.totals.routes.local);
            inner.totals.routes.direct = inner
                .totals
                .routes
                .direct
                .saturating_sub(sent.totals.routes.direct);
            inner.totals.routes.relay = inner
                .totals
                .routes
                .relay
                .saturating_sub(sent.totals.routes.relay);
            if inner.totals.is_empty() {
                inner.since = None;
            }
        }
        self.schedule_write();
    }

    /// Stop counting and stop the writer from writing. The caller erases
    /// the file while paused, then calls [`UsageStore::clear`].
    pub fn pause(&self) {
        self.inner.lock().unwrap().active = false;
    }

    /// Resume after a failed erase, which leaves the settings on. The totals
    /// are still in memory, because `clear` has not run yet.
    pub fn resume(&self) {
        self.inner.lock().unwrap().active = true;
    }

    /// Erase the totals in memory. The writer stays paused.
    pub fn clear(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.totals = UsageTotals::default();
        inner.since = None;
        inner.last_written = None;
    }

    /// Turn counting on again, reloading whatever the file still holds.
    /// After a turn-off the file is gone, so this starts from zero. While
    /// already on, the totals in memory are kept: a count not written yet
    /// must not be lost to a "yes" over a "yes".
    pub fn activate(&self) {
        let _gate = self.write_gate.lock().unwrap();
        let mut inner = self.inner.lock().unwrap();
        if inner.active {
            return;
        }
        let (totals, since) = read_file(&self.data_dir).unwrap_or_default();
        inner.last_written = Some((totals.clone(), since.clone()));
        inner.totals = totals;
        inner.since = since;
        inner.active = true;
    }

    /// Delete `usage.json` and its unfinished write. A missing file is fine.
    pub fn erase_file(&self) -> std::io::Result<()> {
        let _gate = self.write_gate.lock().unwrap();
        for name in [USAGE_FILE, UNFINISHED_FILE] {
            match std::fs::remove_file(self.data_dir.join(name)) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    /// Write the current totals now. Tests use this; production records
    /// schedule the same write on the background thread.
    pub fn flush(&self) -> std::io::Result<()> {
        self.write_current()
    }

    fn record(&self, change: impl FnOnce(&mut Inner) -> bool) {
        {
            let mut inner = self.inner.lock().unwrap();
            if !inner.active {
                return;
            }
            if !change(&mut inner) {
                return;
            }
            // The one place the `since` rule lives: the day of the first
            // total that is not sent.
            if inner.since.is_none() && !inner.totals.is_empty() {
                inner.since = Some(utc_day_now());
            }
        }
        self.schedule_write();
    }

    fn schedule_write(&self) {
        let mut writer = self.writer.lock().unwrap();
        if writer.is_none() {
            let (sender, receiver) = mpsc::channel::<()>();
            let weak = self.self_weak.clone();
            std::thread::spawn(move || {
                while receiver.recv().is_ok() {
                    let Some(store) = weak.upgrade() else {
                        break;
                    };
                    if let Err(error) = store.write_current() {
                        tracing::warn!(%error, "Could not write the usage totals");
                    }
                }
            });
            *writer = Some(sender);
        }
        if let Some(sender) = writer.as_ref() {
            let _ = sender.send(());
        }
    }

    fn write_current(&self) -> std::io::Result<()> {
        let _gate = self.write_gate.lock().unwrap();
        let (totals, since) = {
            let inner = self.inner.lock().unwrap();
            if !inner.active {
                return Ok(());
            }
            if inner.last_written.as_ref() == Some(&(inner.totals.clone(), inner.since.clone())) {
                return Ok(());
            }
            (inner.totals.clone(), inner.since.clone())
        };
        write_file(&self.data_dir, totals.clone(), since.clone())?;
        let mut inner = self.inner.lock().unwrap();
        inner.last_written = Some((totals, since));
        Ok(())
    }
}

fn bump(value: &mut u32) -> bool {
    if *value < MAX_COUNT {
        *value += 1;
        true
    } else {
        false
    }
}

fn read_file(data_dir: &Path) -> Option<(UsageTotals, Option<String>)> {
    let content = std::fs::read_to_string(data_dir.join(USAGE_FILE)).ok()?;
    let file: UsageFile = serde_json::from_str(&content).ok()?;
    if file.version != FILE_VERSION {
        return None;
    }
    // A `since` that is not a day never fails the load: the next slice only
    // compares it with today.
    let (totals, since) = file.into_parts();
    let counts = [
        totals.transfers.completed,
        totals.transfers.canceled,
        totals.routes.local,
        totals.routes.direct,
        totals.routes.relay,
    ];
    if counts.iter().any(|count| *count > MAX_COUNT)
        || totals
            .transfers
            .failed
            .values()
            .any(|count| *count > MAX_COUNT)
    {
        return None;
    }
    if totals.is_empty() {
        return Some((totals, None));
    }
    Some((totals, since))
}

fn write_file(data_dir: &Path, totals: UsageTotals, since: Option<String>) -> std::io::Result<()> {
    std::fs::create_dir_all(data_dir)?;
    let file = UsageFile::from_parts(totals, since);
    let json = serde_json::to_string_pretty(&file).map_err(std::io::Error::other)?;
    let unfinished = data_dir.join(UNFINISHED_FILE);
    let mut file_handle = std::fs::File::create(&unfinished)?;
    file_handle.write_all(json.as_bytes())?;
    file_handle.sync_all()?;
    drop(file_handle);
    std::fs::rename(&unfinished, data_dir.join(USAGE_FILE))?;
    Ok(())
}

fn utc_day_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    utc_day_from_unix_secs(secs)
}

pub(crate) fn utc_day_from_unix_secs(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    // Civil-from-days algorithm (Howard Hinnant), days since 1970-01-01.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

/// Classify an outgoing transfer's end from the types in its source chain.
/// Returns `None` when nothing was selected, which is not a transfer.
/// `locally_cancelled` is the transfer registry's own flag.
pub fn classify_send_error(
    error: &(dyn Error + Send + Sync + 'static),
    locally_cancelled: bool,
) -> Option<TransferOutcome> {
    if locally_cancelled {
        return Some(TransferOutcome::Canceled);
    }
    if is_remote_transfer_cancellation(error) || is_transfer_rejected(error) {
        return Some(TransferOutcome::Canceled);
    }
    let mut current: Option<&(dyn Error + 'static)> = Some(error);
    while let Some(error) = current {
        if error.is::<crate::crypto::noise::TransferCancelled>()
            || error.is::<crate::crypto::noise::RemoteTransferCancelled>()
        {
            return Some(TransferOutcome::Canceled);
        }
        if error.is::<crate::transfer::sender::NoTransferableItems>() {
            return None;
        }
        if let Some(io_error) = error.downcast_ref::<std::io::Error>() {
            if let Some(reason) = io_reason(io_error.kind()) {
                return Some(TransferOutcome::Failed(reason));
            }
            current = io_error.source();
            continue;
        }
        if let Some(connection) = error.downcast_ref::<quinn::ConnectionError>() {
            return Some(TransferOutcome::Failed(
                if matches!(connection, quinn::ConnectionError::TimedOut) {
                    FailureReason::Timeout
                } else {
                    FailureReason::ConnectionLost
                },
            ));
        }
        if let Some(connection) = error.downcast_ref::<iroh::endpoint::ConnectionError>() {
            return Some(TransferOutcome::Failed(
                if matches!(connection, iroh::endpoint::ConnectionError::TimedOut) {
                    FailureReason::Timeout
                } else {
                    FailureReason::ConnectionLost
                },
            ));
        }
        if error.is::<quinn::ConnectError>() || error.is::<iroh::endpoint::ConnectError>() {
            return Some(TransferOutcome::Failed(FailureReason::ConnectionLost));
        }
        if error.is::<quinn::ReadError>()
            || error.is::<quinn::WriteError>()
            || error.is::<quinn::ReadExactError>()
            || error.is::<quinn::ReadToEndError>()
            || error.is::<iroh::endpoint::ReadError>()
            || error.is::<iroh::endpoint::WriteError>()
        {
            return Some(TransferOutcome::Failed(FailureReason::ConnectionLost));
        }
        if error.is::<tokio::time::error::Elapsed>() {
            return Some(TransferOutcome::Failed(FailureReason::Timeout));
        }
        if error.is::<snow::Error>()
            || error.is::<serde_json::Error>()
            || error.is::<crate::crypto::noise::FrameTooLarge>()
            || error.is::<crate::protocol::framing::InvalidPacketHeader>()
            || error.is::<crate::transfer::sender::ExpectedPacketError>()
            || error.is::<crate::transfer::sender::CompletionMismatch>()
            || error.is::<crate::transfer::sender::ReceiptMismatch>()
        {
            return Some(TransferOutcome::Failed(FailureReason::InvalidData));
        }
        current = error.source();
    }
    Some(TransferOutcome::Failed(FailureReason::Other))
}

fn is_remote_transfer_cancellation(error: &(dyn Error + 'static)) -> bool {
    crate::crypto::noise::is_remote_transfer_cancellation(error)
}

fn is_transfer_rejected(error: &(dyn Error + 'static)) -> bool {
    crate::transfer::receiver::is_transfer_rejected(error)
}

fn io_reason(kind: std::io::ErrorKind) -> Option<FailureReason> {
    Some(match kind {
        std::io::ErrorKind::NotFound => FailureReason::FileNotFound,
        std::io::ErrorKind::PermissionDenied => FailureReason::PermissionDenied,
        std::io::ErrorKind::StorageFull => FailureReason::DiskFull,
        std::io::ErrorKind::TimedOut => FailureReason::Timeout,
        std::io::ErrorKind::ConnectionReset
        | std::io::ErrorKind::ConnectionAborted
        | std::io::ErrorKind::BrokenPipe
        | std::io::ErrorKind::NotConnected
        | std::io::ErrorKind::UnexpectedEof => FailureReason::ConnectionLost,
        std::io::ErrorKind::InvalidData | std::io::ErrorKind::InvalidInput => {
            FailureReason::InvalidData
        }
        std::io::ErrorKind::NetworkUnreachable
        | std::io::ErrorKind::HostUnreachable
        | std::io::ErrorKind::AddrNotAvailable => FailureReason::DeviceUnavailable,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Barrier;

    fn temp_dir(suffix: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("duto-usage-{}-{}", suffix, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn enabled_store(dir: &Path) -> Arc<UsageStore> {
        UsageStore::load(dir, true)
    }

    #[test]
    fn round_trip_writer_to_reader() {
        let dir = temp_dir("roundtrip");
        let store = enabled_store(&dir);
        store.record_found_device();
        store.record_completed();
        store.record_canceled();
        store.record_failed(FailureReason::ConnectionLost);
        store.record_failed(FailureReason::ConnectionLost);
        store.record_failed(FailureReason::Timeout);
        store.record_route(UsageRoute::Local);
        store.record_route(UsageRoute::Relay);
        store.flush().unwrap();

        let loaded = enabled_store(&dir).snapshot();
        assert_eq!(loaded, store.snapshot());
        assert!(loaded.since.is_some());
        assert!(loaded.totals.found_device);
        assert_eq!(loaded.totals.transfers.completed, 1);
        assert_eq!(loaded.totals.transfers.canceled, 1);
        assert_eq!(
            loaded.totals.transfers.failed[&FailureReason::ConnectionLost],
            2
        );
        assert_eq!(loaded.totals.transfers.failed[&FailureReason::Timeout], 1);
        assert_eq!(loaded.totals.routes.local, 1);
        assert_eq!(loaded.totals.routes.relay, 1);
        assert_eq!(loaded.totals.routes.direct, 0);
        // The file holds only counts.
        let text = std::fs::read_to_string(dir.join(USAGE_FILE)).unwrap();
        for forbidden in ["device_id", "display_name", "hostname", "path", "bytes"] {
            assert!(!text.contains(forbidden), "{forbidden} in {text}");
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn missing_damaged_and_newer_files_start_from_zero() {
        let dir = temp_dir("damaged");
        assert_eq!(enabled_store(&dir).snapshot(), UsageSnapshot::default());
        std::fs::write(dir.join(USAGE_FILE), "not json").unwrap();
        assert_eq!(enabled_store(&dir).snapshot(), UsageSnapshot::default());
        std::fs::write(
            dir.join(USAGE_FILE),
            r#"{"version":2,"found_device":true,"transfers":{"completed":9,"canceled":0,"failed":{}},"routes":{"local":9,"direct":0,"relay":0}}"#,
        )
        .unwrap();
        assert_eq!(enabled_store(&dir).snapshot(), UsageSnapshot::default());
        std::fs::write(
            dir.join(USAGE_FILE),
            r#"{"version":1,"found_device":true,"transfers":{"completed":1001,"canceled":0,"failed":{}},"routes":{"local":0,"direct":0,"relay":0}}"#,
        )
        .unwrap();
        assert_eq!(enabled_store(&dir).snapshot(), UsageSnapshot::default());
        // A `since` that is not a day never fails the load.
        std::fs::write(
            dir.join(USAGE_FILE),
            r#"{"version":1,"since":"2026-13-40","found_device":true,"transfers":{"completed":1,"canceled":0,"failed":{}},"routes":{"local":0,"direct":0,"relay":0}}"#,
        )
        .unwrap();
        let loaded = enabled_store(&dir).snapshot();
        assert_eq!(loaded.totals.transfers.completed, 1);
        assert_eq!(loaded.since.as_deref(), Some("2026-13-40"));
        // An extra key is not a newer format, it is damage.
        std::fs::write(
            dir.join(USAGE_FILE),
            r#"{"version":1,"found_device":true,"transfers":{"completed":1,"canceled":0,"failed":{}},"routes":{"local":0,"direct":0,"relay":0},"device_id":"x"}"#,
        )
        .unwrap();
        assert_eq!(enabled_store(&dir).snapshot(), UsageSnapshot::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn counting_without_consent_counts_nothing() {
        let dir = temp_dir("consent");
        let store = UsageStore::load(&dir, false);
        store.record_found_device();
        store.record_completed();
        store.record_failed(FailureReason::Other);
        store.record_route(UsageRoute::Local);
        assert_eq!(store.snapshot(), UsageSnapshot::default());
        assert!(!dir.join(USAGE_FILE).exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn erase_removes_the_file_and_a_turn_back_starts_from_zero() {
        let dir = temp_dir("erase");
        let store = enabled_store(&dir);
        store.record_completed();
        store.flush().unwrap();
        assert!(dir.join(USAGE_FILE).exists());

        store.pause();
        store.erase_file().unwrap();
        store.clear();
        assert!(!dir.join(USAGE_FILE).exists());
        assert_eq!(store.snapshot(), UsageSnapshot::default());

        store.activate();
        assert_eq!(store.snapshot(), UsageSnapshot::default());
        store.record_completed();
        assert_eq!(store.snapshot().totals.transfers.completed, 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn activate_over_an_active_store_keeps_the_in_memory_totals() {
        let dir = temp_dir("activate-keeps");
        let store = enabled_store(&dir);
        // Block every write, so the count stays only in memory.
        std::fs::create_dir(dir.join(UNFINISHED_FILE)).unwrap();
        store.record_completed();
        assert_eq!(store.snapshot().totals.transfers.completed, 1);
        // A stale file with zero totals must not replace the memory count.
        std::fs::write(
            dir.join(USAGE_FILE),
            r#"{"version":1,"found_device":false,"transfers":{"completed":0,"canceled":0,"failed":{}},"routes":{"local":0,"direct":0,"relay":0}}"#,
        )
        .unwrap();
        store.activate();
        assert_eq!(store.snapshot().totals.transfers.completed, 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_record_that_changes_nothing_writes_nothing() {
        let dir = temp_dir("no-change-write");
        let store = enabled_store(&dir);
        store.record_found_device();
        store.flush().unwrap();
        assert!(dir.join(USAGE_FILE).exists());
        std::fs::remove_file(dir.join(USAGE_FILE)).unwrap();
        // Discovery announces the same device again: no change, no write.
        store.record_found_device();
        store.flush().unwrap();
        assert!(!dir.join(USAGE_FILE).exists());

        // A number already at 1000 changes nothing either.
        for _ in 0..MAX_COUNT {
            store.record_completed();
        }
        store.flush().unwrap();
        assert!(dir.join(USAGE_FILE).exists());
        std::fs::remove_file(dir.join(USAGE_FILE)).unwrap();
        store.record_completed();
        store.flush().unwrap();
        assert!(!dir.join(USAGE_FILE).exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn records_racing_a_turn_off_never_come_back() {
        let dir = temp_dir("race-off");
        let store = enabled_store(&dir);
        let barrier = Arc::new(Barrier::new(9));
        let mut handles = Vec::new();
        for _ in 0..8 {
            let store = Arc::clone(&store);
            let barrier = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                barrier.wait();
                for _ in 0..50 {
                    store.record_completed();
                }
            }));
        }
        barrier.wait();
        store.pause();
        store.erase_file().unwrap();
        store.clear();
        for handle in handles {
            handle.join().unwrap();
        }
        // Records before the pause were cleared; records after it saw the flag off.
        assert_eq!(store.snapshot(), UsageSnapshot::default());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn two_endings_together_are_both_counted() {
        let dir = temp_dir("concurrent");
        let store = enabled_store(&dir);
        // Only the 8 threads wait: the main thread joins them instead.
        let barrier = Arc::new(Barrier::new(8));
        let mut handles = Vec::new();
        for _ in 0..8 {
            let store = Arc::clone(&store);
            let barrier = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                barrier.wait();
                for _ in 0..25 {
                    store.record_completed();
                }
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        assert_eq!(store.snapshot().totals.transfers.completed, 200);
        store.flush().unwrap();
        assert_eq!(
            enabled_store(&dir).snapshot().totals.transfers.completed,
            200
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn each_number_stops_at_1000() {
        let dir = temp_dir("cap");
        let store = enabled_store(&dir);
        for _ in 0..1500 {
            store.record_completed();
            store.record_failed(FailureReason::Other);
            store.record_route(UsageRoute::Local);
        }
        let snapshot = store.snapshot();
        assert_eq!(snapshot.totals.transfers.completed, MAX_COUNT);
        assert_eq!(
            snapshot.totals.transfers.failed[&FailureReason::Other],
            MAX_COUNT
        );
        assert_eq!(snapshot.totals.routes.local, MAX_COUNT);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn since_is_the_first_unsent_total_and_resets_when_empty() {
        let dir = temp_dir("since");
        let store = enabled_store(&dir);
        assert_eq!(store.snapshot().since, None);
        store.record_completed();
        let first = store.snapshot().since.clone();
        let first = first.expect("first total sets since");
        assert_eq!(first.len(), 10);
        assert_eq!(&first[4..5], "-");
        assert_eq!(&first[7..8], "-");
        assert!(first.bytes().filter(|b| b.is_ascii_digit()).count() == 8);
        store.record_canceled();
        assert_eq!(store.snapshot().since, Some(first));
        store.subtract_sent(&store.snapshot());
        assert_eq!(store.snapshot(), UsageSnapshot::default());
        store.record_failed(FailureReason::Other);
        assert!(store.snapshot().since.is_some());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn subtract_keeps_what_was_counted_while_sending() {
        let dir = temp_dir("subtract");
        let store = enabled_store(&dir);
        store.record_found_device();
        store.record_completed();
        store.record_completed();
        let sent = store.snapshot();
        store.record_completed();
        store.record_route(UsageRoute::Direct);
        store.subtract_sent(&sent);
        let remaining = store.snapshot();
        assert!(!remaining.totals.found_device);
        assert_eq!(remaining.totals.transfers.completed, 1);
        assert_eq!(remaining.totals.routes.direct, 1);
        assert!(remaining.since.is_some());
        // Subtracting more than counted saturates instead of wrapping. The
        // snapshot carried no direct route, so the one counted while sending
        // stays.
        store.subtract_sent(&sent);
        assert_eq!(store.snapshot().totals.transfers.completed, 0);
        assert_eq!(store.snapshot().totals.routes.direct, 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_failed_write_never_loses_the_totals_in_memory() {
        let dir = temp_dir("write-fails");
        let store = enabled_store(&dir);
        // A folder in the way makes every write fail on every system.
        std::fs::create_dir(dir.join(UNFINISHED_FILE)).unwrap();
        store.record_completed();
        assert_eq!(store.snapshot().totals.transfers.completed, 1);
        assert!(store.flush().is_err());
        assert_eq!(store.snapshot().totals.transfers.completed, 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn utc_day_conversion_known_dates() {
        assert_eq!(utc_day_from_unix_secs(0), "1970-01-01");
        assert_eq!(utc_day_from_unix_secs(86_400), "1970-01-02");
        // 2000-02-29, a leap day.
        assert_eq!(utc_day_from_unix_secs(951_782_400), "2000-02-29");
        // 2026-12-29.
        assert_eq!(utc_day_from_unix_secs(1_798_502_400), "2026-12-29");
    }

    // --- Classification: the reason comes from the type, never the text. ---

    #[test]
    fn io_kinds_map_to_reasons_and_misleading_text_does_not() {
        let cases = [
            (std::io::ErrorKind::NotFound, FailureReason::FileNotFound),
            (
                std::io::ErrorKind::PermissionDenied,
                FailureReason::PermissionDenied,
            ),
            (std::io::ErrorKind::TimedOut, FailureReason::Timeout),
            (
                std::io::ErrorKind::ConnectionReset,
                FailureReason::ConnectionLost,
            ),
            (
                std::io::ErrorKind::BrokenPipe,
                FailureReason::ConnectionLost,
            ),
            (std::io::ErrorKind::InvalidData, FailureReason::InvalidData),
            (
                std::io::ErrorKind::HostUnreachable,
                FailureReason::DeviceUnavailable,
            ),
        ];
        for (kind, expected) in cases {
            // The message names a different reason on purpose.
            let error = std::io::Error::new(kind, "disk_full connection_lost");
            assert_eq!(
                classify_send_error(&error, false),
                Some(TransferOutcome::Failed(expected)),
                "{kind:?}"
            );
        }
        // Text alone carries no reason.
        let error = std::io::Error::new(std::io::ErrorKind::Other, "disk_full");
        assert_eq!(
            classify_send_error(&error, false),
            Some(TransferOutcome::Failed(FailureReason::Other))
        );
    }

    #[derive(Debug)]
    struct WrappedIo(std::io::Error);
    impl std::fmt::Display for WrappedIo {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            write!(f, "wrapped: {}", self.0)
        }
    }
    impl Error for WrappedIo {
        fn source(&self) -> Option<&(dyn Error + 'static)> {
            Some(&self.0)
        }
    }

    #[test]
    fn reasons_are_read_through_the_source_chain() {
        let error = WrappedIo(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "connection_lost",
        ));
        assert_eq!(
            classify_send_error(&error, false),
            Some(TransferOutcome::Failed(FailureReason::PermissionDenied))
        );
    }

    #[test]
    fn cancellations_and_refusals_are_canceled_not_failed() {
        let cancelled = crate::crypto::noise::TransferCancelled;
        assert_eq!(
            classify_send_error(&cancelled, false),
            Some(TransferOutcome::Canceled)
        );
        let remote = crate::crypto::noise::RemoteTransferCancelled;
        assert_eq!(
            classify_send_error(&remote, false),
            Some(TransferOutcome::Canceled)
        );
        let rejected = crate::transfer::receiver::TransferRejected;
        assert_eq!(
            classify_send_error(&rejected, false),
            Some(TransferOutcome::Canceled)
        );
        let other = std::io::Error::new(std::io::ErrorKind::Other, "nope");
        assert_eq!(
            classify_send_error(&other, true),
            Some(TransferOutcome::Canceled)
        );
    }

    #[test]
    fn nothing_selected_counts_nothing() {
        let dir = temp_dir("nothing");
        let store = enabled_store(&dir);
        let error = Box::new(crate::transfer::sender::NoTransferableItems);
        store.record_sending(Some(UsageRoute::Local), &Err(error), false);
        assert_eq!(store.snapshot(), UsageSnapshot::default());
        store.record_sending(Some(UsageRoute::Local), &Err("lost".into()), false);
        assert_eq!(store.snapshot().totals.routes.local, 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_packet_without_a_known_type_is_invalid_data() {
        for (packet, message) in [
            (&[][..], "Empty packet"),
            (&[255], "Unknown packet type: 255"),
        ] {
            let error = crate::protocol::framing::decode_packet_header(packet).unwrap_err();
            assert_eq!(error.to_string(), message);
            assert_eq!(
                classify_send_error(&error, false),
                Some(TransferOutcome::Failed(FailureReason::InvalidData))
            );
        }
    }

    #[tokio::test]
    async fn timeout_and_invalid_data_types_map_by_type() {
        let elapsed = tokio::time::timeout(std::time::Duration::ZERO, async {
            std::future::pending::<()>().await
        })
        .await
        .unwrap_err();
        assert_eq!(
            classify_send_error(&elapsed, false),
            Some(TransferOutcome::Failed(FailureReason::Timeout))
        );
        let json = serde_json::from_str::<serde_json::Value>("{").unwrap_err();
        assert_eq!(
            classify_send_error(&json, false),
            Some(TransferOutcome::Failed(FailureReason::InvalidData))
        );
        let frame = crate::crypto::noise::FrameTooLarge { len: 70_000 };
        assert_eq!(
            classify_send_error(&frame, false),
            Some(TransferOutcome::Failed(FailureReason::InvalidData))
        );
        let unknown = std::io::Error::new(std::io::ErrorKind::AddrInUse, "other");
        assert_eq!(
            classify_send_error(&unknown, false),
            Some(TransferOutcome::Failed(FailureReason::Other))
        );
    }
}
