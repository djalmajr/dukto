//! Keep the chosen destination folder usable after a relaunch of the Mac App
//! Store version.
//!
//! Inside the App Sandbox, access to a folder chosen in the open panel lasts
//! only for the current run. A security-scoped bookmark saves that access:
//! it is created when the folder is chosen and resolved when Dukto opens
//! again, then the access is started and kept until the process ends.
//!
//! Apple documentation:
//! - `NSURL.bookmarkDataWithOptions(includingResourceValuesForKeys:relativeToURL:error:)`:
//!   <https://developer.apple.com/documentation/foundation/nsurl/1410589-bookmarkdatawithoptions>
//! - `NSURL.URLByResolvingBookmarkData(options:relativeToURL:bookmarkDataIsStale:error:)`:
//!   <https://developer.apple.com/documentation/foundation/nsurl/1410595-urlbyresolvingbookmarkdata>
//! - `NSURLBookmarkResolutionOptions` (`WithSecurityScope`, `WithoutUI`,
//!   `WithoutMounting`):
//!   <https://developer.apple.com/documentation/foundation/nsurlbookmarkresolutionoptions>
//! - `NSURL.startAccessingSecurityScopedResource()`:
//!   <https://developer.apple.com/documentation/foundation/nsurl/1410587-startaccessingsecurityscopedresource>
//!
//! The system calls sit behind [`BookmarkSystem`] so the rules can be
//! tested with a fake. The production entry points use the real system.

use std::io::Write;
use std::path::{Component, Path, PathBuf};

use crate::state::settings::Settings;

pub const BOOKMARK_FILE: &str = "destination.bookmark";
const BOOKMARK_TMP_FILE: &str = "destination.bookmark.tmp";
/// A bookmark and a path never need this much; a larger file is damaged.
pub const MAX_BOOKMARK_FILE_BYTES: u64 = 64 * 1024;

const SANDBOX_ENV: &str = "APP_SANDBOX_CONTAINER_ID";

/// Whether the process runs inside the App Sandbox. The variable is set by
/// launchd for sandboxed apps and holds the container identifier; an empty
/// value does not count.
pub fn in_sandbox() -> bool {
    let value = std::env::var_os(SANDBOX_ENV).map(|value| value.to_string_lossy().into_owned());
    in_sandbox_value(value)
}

pub(crate) fn in_sandbox_value(value: Option<String>) -> bool {
    matches!(value.as_deref(), Some(container) if !container.is_empty())
}

/// The system calls behind a bookmark, so tests can use a fake.
pub trait BookmarkSystem {
    /// Create a security-scoped bookmark for `path`.
    fn create_bookmark(&self, path: &str) -> Result<Vec<u8>, BookmarkError>;
    /// Resolve bookmark `data` and start accessing the resolved folder.
    /// The access is never stopped: it is the only one of this run, and a
    /// transfer may still be writing in the older folder.
    fn resolve_and_start(&self, data: &[u8]) -> Result<ResolvedBookmark, BookmarkError>;
}

/// A bookmark or resolution the system refused. The reason stays out of the
/// logs: the callers warn without the folder path.
#[derive(Debug)]
pub struct BookmarkError;

impl std::fmt::Display for BookmarkError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the system refused the bookmark")
    }
}

impl std::error::Error for BookmarkError {}

/// A bookmark that resolved and whose access was started.
pub struct ResolvedBookmark {
    /// The path the bookmark resolves to now; it can differ from the saved
    /// one when the folder moved.
    pub path: String,
    /// Whether the system says the bookmark is stale and must be created again.
    pub stale: bool,
}

/// Save a security-scoped bookmark for the folder just chosen. Best effort:
/// the setting is already saved by the caller, so a failure only warns.
pub fn save_destination_bookmark(data_dir: &Path, path: &str) {
    if !in_sandbox() {
        return;
    }
    save_destination_bookmark_with(&RealBookmarkSystem, data_dir, path, true);
}

/// Resolve the saved bookmark for the folder in `settings`, before the
/// receiver starts. A missing bookmark is the usual case and stays silent;
/// a damaged, unreadable or refused bookmark only warns.
pub fn restore_destination_bookmark(data_dir: &Path, settings: &mut Settings) {
    if !in_sandbox() {
        return;
    }
    restore_destination_bookmark_with(&RealBookmarkSystem, data_dir, settings, true);
}

pub(crate) fn save_destination_bookmark_with(
    system: &dyn BookmarkSystem,
    data_dir: &Path,
    path: &str,
    sandboxed: bool,
) {
    if !sandboxed {
        return;
    }
    // The folder was chosen in the open panel, so this run already has
    // access to it; the bookmark is for the next launch.
    let saved = system
        .create_bookmark(path)
        .and_then(|bytes| write_bookmark_file(data_dir, path, &bytes).map_err(|_| BookmarkError));
    if saved.is_err() {
        tracing::warn!("Could not save the bookmark for the destination folder");
        // The old bookmark belongs to the previous folder; keeping it would
        // make the next launch restore access to the wrong folder.
        remove_bookmark_file(data_dir);
    }
}

pub(crate) fn restore_destination_bookmark_with(
    system: &dyn BookmarkSystem,
    data_dir: &Path,
    settings: &mut Settings,
    sandboxed: bool,
) {
    if !sandboxed {
        return;
    }
    let stored = match read_bookmark_file(data_dir) {
        StoredRead::Missing => return,
        StoredRead::Unusable => {
            tracing::warn!("The saved bookmark for the destination folder is damaged");
            return;
        }
        StoredRead::Found(stored) => stored,
    };
    if stored.saved_path != settings.destination_dir {
        // The bookmark belongs to another folder. It is useless for this
        // setting, never wrong: keep the setting and start nothing.
        tracing::warn!("The saved bookmark belongs to another destination folder");
        return;
    }
    let resolved = match system.resolve_and_start(&stored.data) {
        Ok(resolved) => resolved,
        Err(_) => {
            tracing::warn!("The saved bookmark for the destination folder was refused");
            return;
        }
    };
    if is_in_trash(&resolved.path) {
        // A folder put in the Trash would lose received files when the
        // Trash is emptied. Treat it as refused: change neither the
        // setting nor the file.
        tracing::warn!("The saved bookmark resolves into the Trash");
        return;
    }
    let moved = resolved.path != settings.destination_dir;
    if moved {
        settings.destination_dir = resolved.path.clone();
        if let Err(error) = settings.save(data_dir) {
            // The older setting and bookmark still agree on the disk, so the
            // next launch follows the folder again.
            tracing::warn!(%error, "Could not save the moved destination folder");
            return;
        }
    }
    if resolved.stale || moved {
        // A stale bookmark is created again, and a moved folder needs a
        // bookmark that names its new path, or the next launch would reject
        // it as belonging to another folder. When creation fails, keep the
        // older bytes; for a moved folder they are still saved with the
        // new path.
        let bytes = match system.create_bookmark(&resolved.path) {
            Ok(bytes) => bytes,
            Err(_) => {
                tracing::warn!("Could not create the bookmark again for the destination folder");
                stored.data.clone()
            }
        };
        if write_bookmark_file(data_dir, &resolved.path, &bytes).is_err() {
            tracing::warn!("Could not save the bookmark for the destination folder");
        }
    }
}

/// Whether any component of `path` is exactly `.Trash` or `.Trashes`.
/// A longer name such as `my.Trash-files` is a normal folder.
pub(crate) fn is_in_trash(path: &str) -> bool {
    Path::new(path).components().any(|component| {
        matches!(component, Component::Normal(name) if name == ".Trash" || name == ".Trashes")
    })
}

struct StoredBookmark {
    saved_path: String,
    data: Vec<u8>,
}

enum StoredRead {
    /// No file: most people never choose a folder.
    Missing,
    /// Present but empty, oversized, truncated, or unreadable.
    Unusable,
    Found(StoredBookmark),
}

/// The file holds the path as a big-endian length followed by its bytes,
/// then the bookmark bytes. The length prefix keeps binary bookmark data
/// safe, and a truncated or empty file is damaged.
fn encode_record(saved_path: &str, data: &[u8]) -> Vec<u8> {
    let mut record = Vec::with_capacity(8 + saved_path.len() + data.len());
    record.extend_from_slice(&(saved_path.len() as u64).to_be_bytes());
    record.extend_from_slice(saved_path.as_bytes());
    record.extend_from_slice(data);
    record
}

fn decode_record(record: &[u8]) -> Option<StoredBookmark> {
    if record.len() < 8 {
        return None;
    }
    let path_len = u64::from_be_bytes(record[..8].try_into().ok()?) as usize;
    let data_start = 8usize.checked_add(path_len)?;
    if data_start >= record.len() {
        // A zero-length path or no bookmark bytes is damaged.
        return None;
    }
    let saved_path = std::str::from_utf8(&record[8..data_start]).ok()?.to_owned();
    if saved_path.is_empty() {
        return None;
    }
    Some(StoredBookmark {
        saved_path,
        data: record[data_start..].to_vec(),
    })
}

fn bookmark_path(data_dir: &Path) -> PathBuf {
    data_dir.join(BOOKMARK_FILE)
}

fn write_bookmark_file(data_dir: &Path, saved_path: &str, data: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(data_dir)?;
    let record = encode_record(saved_path, data);
    let unfinished = data_dir.join(BOOKMARK_TMP_FILE);
    // Write to a second file and rename it, as `Settings::save` does: an
    // interruption leaves the previous bookmark in place.
    let mut file = std::fs::File::create(&unfinished)?;
    file.write_all(&record)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&unfinished, bookmark_path(data_dir))
}

fn remove_bookmark_file(data_dir: &Path) {
    match std::fs::remove_file(bookmark_path(data_dir)) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => tracing::warn!(%error, "Could not remove the old bookmark"),
    }
}

fn read_bookmark_file(data_dir: &Path) -> StoredRead {
    let path = bookmark_path(data_dir);
    let metadata = match std::fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return StoredRead::Missing,
        Err(_) => return StoredRead::Unusable,
    };
    if metadata.len() == 0 || metadata.len() > MAX_BOOKMARK_FILE_BYTES {
        return StoredRead::Unusable;
    }
    let Ok(record) = std::fs::read(&path) else {
        return StoredRead::Unusable;
    };
    if record.len() > MAX_BOOKMARK_FILE_BYTES as usize {
        return StoredRead::Unusable;
    }
    match decode_record(&record) {
        Some(stored) => StoredRead::Found(stored),
        None => StoredRead::Unusable,
    }
}

// ---------------------------------------------------------------------------
// The real system calls. Apple documentation is cited at the top of the file.
// ---------------------------------------------------------------------------

struct RealBookmarkSystem;

impl BookmarkSystem for RealBookmarkSystem {
    fn create_bookmark(&self, path: &str) -> Result<Vec<u8>, BookmarkError> {
        use objc2_foundation::{NSString, NSURLBookmarkCreationOptions, NSURL};
        let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(path), true);
        let data = url
            .bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
                NSURLBookmarkCreationOptions::WithSecurityScope,
                None,
                None,
            )
            .map_err(|_| BookmarkError)?;
        Ok(data.to_vec())
    }

    fn resolve_and_start(&self, data: &[u8]) -> Result<ResolvedBookmark, BookmarkError> {
        use objc2_foundation::{NSData, NSURLBookmarkResolutionOptions, NSURL};
        let bookmark = NSData::with_bytes(data);
        let mut stale = objc2::runtime::Bool::new(false);
        // SAFETY: `stale` is a valid pointer for the duration of the call.
        let url = unsafe {
            NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
                &bookmark,
                // WithSecurityScope restores the access; WithoutUI never
                // shows a system window, and WithoutMounting never waits
                // for a server to mount the volume.
                NSURLBookmarkResolutionOptions::WithSecurityScope
                    | NSURLBookmarkResolutionOptions::WithoutUI
                    | NSURLBookmarkResolutionOptions::WithoutMounting,
                None,
                &mut stale as *mut objc2::runtime::Bool,
            )
        }
        .map_err(|_| BookmarkError)?;
        let stale = stale.as_bool();
        let path = url
            .path()
            .map(|path| path.to_string())
            .ok_or(BookmarkError)?;
        if is_in_trash(&path) {
            return Err(BookmarkError);
        }
        // SAFETY: the URL comes from a bookmark resolved with security scope.
        if unsafe { url.startAccessingSecurityScopedResource() } {
            // Never stop this access: it is the only one of this run, and a
            // transfer may still be writing in this folder after another
            // folder is chosen. It ends with the process.
            // Apple does not say if the access outlives the URL, so keep the
            // URL as well.
            std::mem::forget(url);
            Ok(ResolvedBookmark { path, stale })
        } else {
            Err(BookmarkError)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    fn temp_dir(suffix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "dukto-mac-folder-{}-{}",
            suffix,
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[derive(Clone, Default)]
    struct FakeShared {
        created: Arc<Mutex<Vec<String>>>,
        started: Arc<Mutex<Vec<String>>>,
    }

    struct FakeSystem {
        shared: FakeShared,
        create_fails: bool,
        resolve: ResolvePlan,
    }

    enum ResolvePlan {
        Fail,
        Ok { path: String, stale: bool },
    }

    impl FakeSystem {
        fn ok() -> Self {
            Self {
                shared: FakeShared::default(),
                create_fails: false,
                resolve: ResolvePlan::Fail,
            }
        }

        fn resolving(path: &str, stale: bool) -> Self {
            Self {
                shared: FakeShared::default(),
                create_fails: false,
                resolve: ResolvePlan::Ok {
                    path: path.to_owned(),
                    stale,
                },
            }
        }
    }

    impl BookmarkSystem for FakeSystem {
        fn create_bookmark(&self, path: &str) -> Result<Vec<u8>, BookmarkError> {
            if self.create_fails {
                return Err(BookmarkError);
            }
            self.shared.created.lock().unwrap().push(path.to_owned());
            Ok(format!("bookmark:{path}").into_bytes())
        }

        fn resolve_and_start(&self, _data: &[u8]) -> Result<ResolvedBookmark, BookmarkError> {
            match &self.resolve {
                ResolvePlan::Fail => Err(BookmarkError),
                ResolvePlan::Ok { path, stale } => {
                    self.shared.started.lock().unwrap().push(path.clone());
                    Ok(ResolvedBookmark {
                        path: path.clone(),
                        stale: *stale,
                    })
                }
            }
        }
    }

    fn settings_for(destination_dir: &str) -> Settings {
        Settings {
            destination_dir: destination_dir.to_owned(),
            ..Settings::default()
        }
    }

    fn write_stored(dir: &Path, saved_path: &str, data: &[u8]) {
        write_bookmark_file(dir, saved_path, data).unwrap();
    }

    fn read_stored(dir: &Path) -> StoredBookmark {
        match read_bookmark_file(dir) {
            StoredRead::Found(stored) => stored,
            _ => panic!("a stored bookmark should be readable"),
        }
    }

    #[test]
    fn outside_the_sandbox_nothing_is_touched() {
        assert!(!in_sandbox_value(None));
        assert!(!in_sandbox_value(Some(String::new())));
        assert!(in_sandbox_value(Some("container-id".to_owned())));

        let dir = temp_dir("outside");
        let fake = FakeSystem::ok();
        save_destination_bookmark_with(&fake, &dir, "/Users/someone/Received", false);
        assert!(fake.shared.created.lock().unwrap().is_empty());
        assert!(!bookmark_path(&dir).exists());

        write_stored(&dir, "/Users/someone/Received", b"old");
        let mut settings = settings_for("/Users/someone/Received");
        // A resolving fake would start the access if the guard were removed.
        let resolving = FakeSystem::resolving("/Users/someone/Received", false);
        restore_destination_bookmark_with(&resolving, &dir, &mut settings, false);
        assert!(resolving.shared.started.lock().unwrap().is_empty());
        assert_eq!(settings.destination_dir, "/Users/someone/Received");
        assert_eq!(read_stored(&dir).saved_path, "/Users/someone/Received");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_missing_bookmark_file_is_left_alone() {
        let dir = temp_dir("missing");
        let fake = FakeSystem::resolving("/Users/someone/Received", false);
        let mut settings = settings_for("/Users/someone/Received");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        assert!(fake.shared.started.lock().unwrap().is_empty());
        assert!(fake.shared.created.lock().unwrap().is_empty());
        assert_eq!(settings.destination_dir, "/Users/someone/Received");
        assert!(!bookmark_path(&dir).exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn saved_bookmark_is_restored_on_open() {
        let dir = temp_dir("roundtrip");
        let fake = FakeSystem::resolving("/Users/someone/Received", false);

        save_destination_bookmark_with(&fake, &dir, "/Users/someone/Received", true);
        let stored = read_stored(&dir);
        assert_eq!(stored.saved_path, "/Users/someone/Received");
        assert_eq!(stored.data, b"bookmark:/Users/someone/Received");
        assert!(!dir.join(BOOKMARK_TMP_FILE).exists());

        let mut settings = settings_for("/Users/someone/Received");
        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);
        assert_eq!(
            fake.shared.started.lock().unwrap().as_slice(),
            ["/Users/someone/Received"]
        );
        assert_eq!(settings.destination_dir, "/Users/someone/Received");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_bookmark_for_another_path_starts_nothing_and_changes_nothing() {
        let dir = temp_dir("mismatch");
        write_stored(&dir, "/Users/someone/Old", b"bookmark:/Users/someone/Old");
        let fake = FakeSystem::resolving("/Users/someone/Old", false);
        let mut settings = settings_for("/Users/someone/New");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        assert!(fake.shared.started.lock().unwrap().is_empty());
        assert_eq!(settings.destination_dir, "/Users/someone/New");
        assert_eq!(read_stored(&dir).saved_path, "/Users/someone/Old");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_damaged_bookmark_file_changes_nothing() {
        for content in [Vec::new(), b"short".to_vec(), {
            let mut record = Vec::new();
            record.extend_from_slice(&100u64.to_be_bytes());
            record.extend_from_slice(b"/tmp");
            record
        }] {
            let dir = temp_dir("damaged");
            std::fs::write(bookmark_path(&dir), &content).unwrap();
            let fake = FakeSystem::resolving("/Users/someone/Received", false);
            let mut settings = settings_for("/Users/someone/Received");
            restore_destination_bookmark_with(&fake, &dir, &mut settings, true);
            assert!(fake.shared.started.lock().unwrap().is_empty());
            assert_eq!(settings.destination_dir, "/Users/someone/Received");
            std::fs::remove_dir_all(&dir).ok();
        }

        // An oversized file is damaged without reading it all.
        let dir = temp_dir("oversized");
        std::fs::write(
            bookmark_path(&dir),
            vec![0u8; (MAX_BOOKMARK_FILE_BYTES + 1) as usize],
        )
        .unwrap();
        let fake = FakeSystem::resolving("/Users/someone/Received", false);
        let mut settings = settings_for("/Users/someone/Received");
        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);
        assert!(fake.shared.started.lock().unwrap().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn refused_creation_removes_the_older_bookmark() {
        let dir = temp_dir("refused");
        write_stored(&dir, "/Users/someone/Old", b"bookmark:/Users/someone/Old");
        let mut fake = FakeSystem::ok();
        fake.create_fails = true;

        save_destination_bookmark_with(&fake, &dir, "/Users/someone/New", true);

        assert!(!bookmark_path(&dir).exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_stale_bookmark_is_created_again() {
        let dir = temp_dir("stale");
        write_stored(&dir, "/Users/someone/Received", b"stale-bytes");
        let fake = FakeSystem::resolving("/Users/someone/Received", true);
        let mut settings = settings_for("/Users/someone/Received");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        assert_eq!(
            fake.shared.started.lock().unwrap().as_slice(),
            ["/Users/someone/Received"]
        );
        assert_eq!(
            fake.shared.created.lock().unwrap().as_slice(),
            ["/Users/someone/Received"]
        );
        let stored = read_stored(&dir);
        assert_eq!(stored.saved_path, "/Users/someone/Received");
        assert_eq!(stored.data, b"bookmark:/Users/someone/Received");
        assert_eq!(settings.destination_dir, "/Users/someone/Received");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_moved_folder_updates_the_setting_and_the_bookmark() {
        let dir = temp_dir("moved");
        write_stored(
            &dir,
            "/Users/someone/Received",
            b"bookmark:/Users/someone/Received",
        );
        let fake = FakeSystem::resolving("/Users/someone/Moved", false);
        let mut settings = settings_for("/Users/someone/Received");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        // The expected value is fixed, not taken from the fake.
        assert_eq!(settings.destination_dir, "/Users/someone/Moved");
        assert_eq!(Settings::load(&dir).destination_dir, "/Users/someone/Moved");
        let stored = read_stored(&dir);
        assert_eq!(stored.saved_path, "/Users/someone/Moved");
        assert_eq!(stored.data, b"bookmark:/Users/someone/Moved");
        assert_eq!(
            fake.shared.started.lock().unwrap().as_slice(),
            ["/Users/someone/Moved"]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_moved_folder_is_followed_again_when_the_setting_cannot_be_saved() {
        let dir = temp_dir("moved-not-saved");
        settings_for("/Users/someone/Received").save(&dir).unwrap();
        write_stored(&dir, "/Users/someone/Received", b"older bytes");
        // A folder in the place of the unfinished file makes the save fail.
        let blocked = dir.join("settings.json.tmp");
        std::fs::create_dir(&blocked).unwrap();
        let fake = FakeSystem::resolving("/Users/someone/Moved", false);
        let mut settings = Settings::load(&dir);

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        // This run uses the new place, and the disk still holds a pair that agrees.
        assert_eq!(settings.destination_dir, "/Users/someone/Moved");
        assert_eq!(
            Settings::load(&dir).destination_dir,
            "/Users/someone/Received"
        );
        assert_eq!(read_stored(&dir).saved_path, "/Users/someone/Received");

        std::fs::remove_dir(&blocked).unwrap();
        let mut settings = Settings::load(&dir);
        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);
        assert_eq!(Settings::load(&dir).destination_dir, "/Users/someone/Moved");
        assert_eq!(read_stored(&dir).saved_path, "/Users/someone/Moved");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_moved_folder_keeps_the_older_bytes_when_creation_is_refused() {
        let dir = temp_dir("moved-refused");
        write_stored(
            &dir,
            "/Users/someone/Received",
            b"bookmark:/Users/someone/Received",
        );
        let mut fake = FakeSystem::resolving("/Users/someone/Moved", false);
        fake.create_fails = true;
        let mut settings = settings_for("/Users/someone/Received");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        assert_eq!(settings.destination_dir, "/Users/someone/Moved");
        assert_eq!(Settings::load(&dir).destination_dir, "/Users/someone/Moved");
        let stored = read_stored(&dir);
        assert_eq!(stored.saved_path, "/Users/someone/Moved");
        assert_eq!(stored.data, b"bookmark:/Users/someone/Received");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_stale_bookmark_keeps_the_older_bytes_when_creation_is_refused() {
        let dir = temp_dir("stale-refused");
        write_stored(&dir, "/Users/someone/Received", b"stale-bytes");
        let mut fake = FakeSystem::resolving("/Users/someone/Received", true);
        fake.create_fails = true;
        let mut settings = settings_for("/Users/someone/Received");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        assert_eq!(
            fake.shared.started.lock().unwrap().as_slice(),
            ["/Users/someone/Received"]
        );
        let stored = read_stored(&dir);
        assert_eq!(stored.saved_path, "/Users/someone/Received");
        assert_eq!(stored.data, b"stale-bytes");
        assert_eq!(settings.destination_dir, "/Users/someone/Received");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_folder_in_the_trash_is_not_followed() {
        assert!(is_in_trash("/Users/someone/.Trash/Received"));
        assert!(is_in_trash("/Users/someone/.Trashes/501/Received"));
        assert!(!is_in_trash("/Users/someone/my.Trash-files"));
        assert!(!is_in_trash("/Users/someone/Received"));

        let dir = temp_dir("trash");
        write_stored(
            &dir,
            "/Users/someone/Received",
            b"bookmark:/Users/someone/Received",
        );
        let fake = FakeSystem::resolving("/Users/someone/.Trash/Received", false);
        let mut settings = settings_for("/Users/someone/Received");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        assert_eq!(settings.destination_dir, "/Users/someone/Received");
        let stored = read_stored(&dir);
        assert_eq!(stored.saved_path, "/Users/someone/Received");
        assert_eq!(stored.data, b"bookmark:/Users/someone/Received");
        assert!(fake.shared.created.lock().unwrap().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_refused_resolution_changes_nothing() {
        let dir = temp_dir("resolve-refused");
        write_stored(
            &dir,
            "/Users/someone/Received",
            b"bookmark:/Users/someone/Received",
        );
        let fake = FakeSystem::ok(); // ResolvePlan::Fail
        let mut settings = settings_for("/Users/someone/Received");

        restore_destination_bookmark_with(&fake, &dir, &mut settings, true);

        assert!(fake.shared.started.lock().unwrap().is_empty());
        assert!(fake.shared.created.lock().unwrap().is_empty());
        assert_eq!(settings.destination_dir, "/Users/someone/Received");
        assert_eq!(read_stored(&dir).data, b"bookmark:/Users/someone/Received");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_record_roundtrip_keeps_binary_bookmark_bytes() {
        let record = encode_record("/Users/someone/Received", &[0, 1, 255, 10, 13]);
        let decoded = decode_record(&record).expect("a written record should decode");
        assert_eq!(decoded.saved_path, "/Users/someone/Received");
        assert_eq!(decoded.data, vec![0, 1, 255, 10, 13]);
        assert!(decode_record(&record[..8]).is_none());
    }
}
