use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tokio::io::AsyncWriteExt;

const PARTIAL_FILE_PREFIX: &str = ".dukto-partial-";

/// Another transfer can be writing to the same folder. A connection without any packets ends after
/// 90 seconds, but a sender that answers and sends no data can stay longer. This is a wide margin,
/// not a proof: a transfer that waits longer than this can lose its file, and then it fails.
const ABANDONED_AFTER: Duration = Duration::from_secs(60 * 60);

/// A slow disk can take long to list a folder, and the sender is waiting.
const CLEANUP_WAIT: Duration = Duration::from_secs(1);

/// File bytes are written beside their destination under an unmistakable temporary name.
/// Dropping this guard removes an incomplete transfer; successful callers atomically publish it.
pub struct PartialFile {
    file: Option<tokio::fs::File>,
    path: PathBuf,
}

impl PartialFile {
    pub fn file_mut(&mut self) -> &mut tokio::fs::File {
        self.file
            .as_mut()
            .expect("partial file is open until commit")
    }

    /// Remove the partial files that an ended process left in the same folder.
    /// A failure is only logged, because it must not stop the transfer.
    pub async fn remove_abandoned_neighbors(&self) {
        let Some(folder) = self.path.parent().map(Path::to_path_buf) else {
            return;
        };
        let Some(file) = self.file.as_ref() else {
            return;
        };
        // The clock of a network disk can differ from the local one. This file is new, so its
        // date is the current time of the disk that dates the other files.
        let now = match file.metadata().await.and_then(|data| data.modified()) {
            Ok(now) => now,
            Err(error) => {
                tracing::warn!(%error, "Could not read the time of the destination disk");
                return;
            }
        };
        run_with_limited_wait(move || remove_abandoned_partial_files(&folder, now)).await;
    }

    /// Publish the completed bytes without replacing any existing destination.
    pub async fn commit_to(mut self, requested_path: &Path) -> Result<PathBuf, std::io::Error> {
        let mut file = self.file.take().expect("partial file is open until commit");
        file.flush().await?;
        file.sync_all().await?;
        drop(file);

        for index in 0..=999 {
            let candidate = conflict_candidate(requested_path, index);
            match rename_no_replace(&self.path, &candidate).await {
                Ok(()) => return Ok(candidate),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }

        for _ in 0..64 {
            let parent = requested_path.parent().unwrap_or(Path::new("."));
            let stem = requested_path
                .file_stem()
                .and_then(|name| name.to_str())
                .unwrap_or("file");
            let extension = requested_path.extension().and_then(|value| value.to_str());
            let suffix = uuid::Uuid::new_v4();
            let name = match extension {
                Some(extension) => format!("{stem}_{suffix}.{extension}"),
                None => format!("{stem}_{suffix}"),
            };
            let candidate = parent.join(name);
            match rename_no_replace(&self.path, &candidate).await {
                Ok(()) => return Ok(candidate),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }

        Err(unique_destination_exhausted_error())
    }
}

impl Drop for PartialFile {
    fn drop(&mut self) {
        // Close first so cleanup also works on Windows, where open files cannot be unlinked.
        drop(self.file.take());
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Create a same-directory temporary file so final publication can be atomic and no-clobber.
pub async fn create_partial_file(path: &Path) -> Result<PartialFile, std::io::Error> {
    let parent = path.parent().unwrap_or(Path::new("."));
    #[cfg(windows)]
    let parent = tokio::fs::canonicalize(parent).await?;
    #[cfg(not(windows))]
    let parent = parent.to_path_buf();
    create_partial_file_in(&parent).await
}

async fn create_partial_file_in(parent: &Path) -> Result<PartialFile, std::io::Error> {
    for _ in 0..64 {
        let path = parent.join(format!("{PARTIAL_FILE_PREFIX}{}", uuid::Uuid::new_v4()));
        // The transfer can end while the disk is still creating the file. The guard is made in the
        // same task, so it removes the file even when nobody waits for the result.
        let created = tokio::task::spawn_blocking(move || -> std::io::Result<PartialFile> {
            let file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)?;
            Ok(PartialFile {
                file: Some(tokio::fs::File::from_std(file)),
                path,
            })
        });
        match created
            .await
            .map_err(|error| std::io::Error::other(error.to_string()))?
        {
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            result => return result,
        }
    }

    Err(partial_file_exhausted_error())
}

/// Run blocking work outside the async threads. Work that takes longer than `CLEANUP_WAIT`
/// continues in the background.
async fn run_with_limited_wait(work: impl FnOnce() + Send + 'static) {
    let _ = tokio::time::timeout(CLEANUP_WAIT, tokio::task::spawn_blocking(work)).await;
}

/// The logs leave out the folder, because its path can contain personal names.
fn remove_abandoned_partial_files(folder: &Path, now: SystemTime) {
    let entries = match std::fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) => {
            tracing::warn!(%error, "Could not look for abandoned partial files");
            return;
        }
    };
    let mut removed = 0;
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                tracing::warn!(%error, "Could not look for abandoned partial files");
                break;
            }
        };
        // Checking the name first avoids reading the data of every file in a large folder.
        if !entry.file_name().to_str().is_some_and(is_partial_file_name) {
            continue;
        }
        match remove_if_abandoned(&entry.path(), now) {
            Ok(true) => removed += 1,
            Ok(false) => {}
            // Another transfer to this folder can finish or remove the file first.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => tracing::warn!(%error, "Could not remove an abandoned partial file"),
        }
    }
    if removed > 0 {
        tracing::info!(removed, "Removed abandoned partial files");
    }
}

/// True only for a name that `create_partial_file` can write.
fn is_partial_file_name(name: &str) -> bool {
    name.strip_prefix(PARTIAL_FILE_PREFIX).is_some_and(|id| {
        // The parser also accepts other forms, such as braces or no hyphens.
        uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id)
    })
}

fn remove_if_abandoned(path: &Path, now: SystemTime) -> Result<bool, std::io::Error> {
    // On Windows, the date in the folder listing can be old while a file is open. This call reads
    // the file itself, and does not follow a link.
    let metadata = std::fs::symlink_metadata(path)?;
    if !metadata.is_file() {
        return Ok(false);
    }
    // A date in the future gives an error here, and the file stays.
    let abandoned = now
        .duration_since(metadata.modified()?)
        .is_ok_and(|age| age > ABANDONED_AFTER);
    if abandoned {
        std::fs::remove_file(path)?;
    }
    Ok(abandoned)
}

fn unique_destination_exhausted_error() -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "Unable to publish a unique destination",
    )
}

fn partial_file_exhausted_error() -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "Unable to create a partial file in the selected destination",
    )
}

fn conflict_candidate(path: &Path, index: usize) -> PathBuf {
    if index == 0 {
        return path.to_path_buf();
    }

    let parent = path.parent().unwrap_or(Path::new("."));
    let stem = path
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("file");
    let name = match path.extension().and_then(|value| value.to_str()) {
        Some(extension) => format!("{stem} ({index}).{extension}"),
        None => format!("{stem} ({index})"),
    };
    parent.join(name)
}

async fn rename_no_replace(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    let source = source.to_path_buf();
    let destination = destination.to_path_buf();
    tokio::task::spawn_blocking(move || rename_no_replace_sync(&source, &destination))
        .await
        .map_err(|error| std::io::Error::other(error.to_string()))?
}

#[cfg(any(target_os = "android", target_os = "linux"))]
fn rename_no_replace_sync(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    const EINVAL: i32 = 22;
    const ENOSYS: i32 = 38;
    const EOPNOTSUPP: i32 = 95;

    match renameat2_no_replace(source, destination) {
        // Some filesystems do not support RENAME_NOREPLACE. One of them is sdcardfs, which holds
        // the shared folders on Android 10 and earlier.
        Err(error) if matches!(error.raw_os_error(), Some(EINVAL | ENOSYS | EOPNOTSUPP)) => {
            rename_over_reservation(source, destination)
        }
        result => result,
    }
}

/// Claim the destination name with an exclusive create, then rename over that empty file.
/// An existing destination makes the create fail, so its contents are never replaced.
#[cfg(any(test, target_os = "android", target_os = "linux"))]
fn rename_over_reservation(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)?;
    std::fs::rename(source, destination).inspect_err(|_| {
        let _ = std::fs::remove_file(destination);
    })
}

#[cfg(target_os = "linux")]
fn renameat2_no_replace(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    const AT_FDCWD: i32 = -100;
    const RENAME_NOREPLACE: u32 = 1;

    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in path"))?;
    let destination = CString::new(destination.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in path"))?;
    // SAFETY: both C strings live through the syscall; AT_FDCWD selects the current directory,
    // and RENAME_NOREPLACE asks the kernel to fail instead of replacing an existing path.
    let result = unsafe {
        linux_renameat2(
            AT_FDCWD,
            source.as_ptr(),
            AT_FDCWD,
            destination.as_ptr(),
            RENAME_NOREPLACE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(target_os = "linux")]
unsafe extern "C" {
    #[link_name = "renameat2"]
    fn linux_renameat2(
        old_directory: i32,
        old_path: *const std::ffi::c_char,
        new_directory: i32,
        new_path: *const std::ffi::c_char,
        flags: u32,
    ) -> i32;
}

#[cfg(target_os = "android")]
fn renameat2_no_replace(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    const AT_FDCWD: i32 = -100;
    const RENAME_NOREPLACE: u32 = 1;

    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in path"))?;
    let destination = CString::new(destination.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in path"))?;

    // Android's libc only exports renameat2 from API 30, while Dukto supports API 26.
    // Calling the Linux syscall directly keeps the no-replace guarantee without raising
    // the minimum Android version or risking an ordinary rename overwriting another file.
    // SAFETY: both C strings live through the syscall and all arguments match renameat2(2).
    let result = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            AT_FDCWD,
            source.as_ptr(),
            AT_FDCWD,
            destination.as_ptr(),
            RENAME_NOREPLACE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(any(target_os = "ios", target_os = "macos"))]
fn rename_no_replace_sync(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    const RENAME_EXCL: u32 = 0x0000_0004;

    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in path"))?;
    let destination = CString::new(destination.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in path"))?;
    // SAFETY: both C strings live through the call and RENAME_EXCL prevents replacement.
    let result = unsafe { apple_renamex_np(source.as_ptr(), destination.as_ptr(), RENAME_EXCL) };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(any(target_os = "ios", target_os = "macos"))]
unsafe extern "C" {
    #[link_name = "renamex_np"]
    fn apple_renamex_np(
        old_path: *const std::ffi::c_char,
        new_path: *const std::ffi::c_char,
        flags: u32,
    ) -> i32;
}

#[cfg(windows)]
fn rename_no_replace_sync(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    use std::os::windows::ffi::OsStrExt;

    // Canonicalization produces the extended-length `\\?\` form, including `\\?\UNC\`
    // for network shares. `MoveFileW` otherwise fails for long paths because the receiver's
    // destination directory may not have been opened with an extended prefix.
    let source = std::fs::canonicalize(source)?;
    let destination_parent = destination.parent().unwrap_or(Path::new("."));
    let destination_parent = std::fs::canonicalize(destination_parent)?;
    let destination_name = destination.file_name().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Destination path must include a file name",
        )
    })?;
    let destination = destination_parent.join(destination_name);

    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let destination: Vec<u16> = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    // SAFETY: the nul-terminated UTF-16 buffers live through the call. MoveFileW fails if the
    // destination already exists; unlike MoveFileExW it has no replace-existing option.
    let result = unsafe { windows_move_file(source.as_ptr(), destination.as_ptr()) };
    if result != 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(windows)]
#[link(name = "Kernel32")]
unsafe extern "system" {
    #[link_name = "MoveFileW"]
    fn windows_move_file(old_path: *const u16, new_path: *const u16) -> i32;
}

#[cfg(not(any(
    target_os = "android",
    target_os = "ios",
    target_os = "linux",
    target_os = "macos",
    windows
)))]
fn rename_no_replace_sync(_source: &Path, _destination: &Path) -> Result<(), std::io::Error> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "Atomic no-overwrite file publication is unavailable on this platform",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::Arc;

    fn temp_dir(suffix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "dukto-partial-test-{}-{}",
            suffix,
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn dropping_an_incomplete_partial_file_removes_only_its_own_temporary_data() {
        // Mutation captured: removing Drop cleanup leaves this incomplete file beside the destination.
        let dir = temp_dir("partial-cleanup");
        let destination = dir.join("payload.bin");
        fs::write(&destination, b"pre-existing").unwrap();

        let mut partial = create_partial_file(&destination).await.unwrap();
        let partial_path = partial.path.clone();
        partial
            .file_mut()
            .write_all(b"incomplete payload")
            .await
            .unwrap();

        assert!(partial_path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(".dukto-partial-"));
        assert!(partial_path.exists());
        assert_eq!(fs::read(&destination).unwrap(), b"pre-existing");

        drop(partial);

        assert!(!partial_path.exists());
        assert_eq!(fs::read(&destination).unwrap(), b"pre-existing");
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn completed_partial_file_publishes_without_overwriting_existing_data() {
        // Mutation captured: replacing no-overwrite rename with ordinary rename destroys the original bytes.
        let dir = temp_dir("partial-commit");
        let destination = dir.join("payload.bin");
        fs::write(&destination, b"pre-existing").unwrap();

        let mut partial = create_partial_file(&destination).await.unwrap();
        let partial_path = partial.path.clone();
        partial
            .file_mut()
            .write_all(b"complete payload")
            .await
            .unwrap();
        let published = partial.commit_to(&destination).await.unwrap();

        assert_eq!(published, dir.join("payload (1).bin"));
        assert_eq!(fs::read(&destination).unwrap(), b"pre-existing");
        assert_eq!(fs::read(&published).unwrap(), b"complete payload");
        assert!(!partial_path.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn concurrent_partial_file_commits_never_replace_each_other() {
        use tokio::sync::Barrier;

        // Mutation captured: publishing with an overwriting rename makes concurrent same-name commits collide.
        let dir = temp_dir("partial-concurrent-commit");
        let requested_path = dir.join("shared.bin");
        let barrier = Arc::new(Barrier::new(2));
        let mut tasks = Vec::new();

        for payload in [vec![b'A'; 64 * 1024], vec![b'B'; 64 * 1024]] {
            let path = requested_path.clone();
            let barrier = barrier.clone();
            tasks.push(tokio::spawn(async move {
                let mut partial = create_partial_file(&path).await.unwrap();
                partial.file_mut().write_all(&payload).await.unwrap();
                barrier.wait().await;
                let published = partial.commit_to(&path).await.unwrap();
                (published, payload)
            }));
        }

        let first = tasks.remove(0).await.unwrap();
        let second = tasks.remove(0).await.unwrap();
        assert_ne!(first.0, second.0);
        assert_eq!(fs::read(&first.0).unwrap(), first.1);
        assert_eq!(fs::read(&second.0).unwrap(), second.1);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reserved_rename_publishes_without_overwriting_existing_data() {
        // Mutation captured: a plain rename without the exclusive create destroys the original.
        let dir = temp_dir("reserved-rename");
        let source = dir.join("source");
        let destination = dir.join("payload.bin");
        fs::write(&source, b"complete payload").unwrap();
        fs::write(&destination, b"pre-existing").unwrap();

        let error = rename_over_reservation(&source, &destination).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&destination).unwrap(), b"pre-existing");
        assert_eq!(fs::read(&source).unwrap(), b"complete payload");

        let free = dir.join("payload (1).bin");
        rename_over_reservation(&source, &free).unwrap();
        assert_eq!(fs::read(&free).unwrap(), b"complete payload");
        assert!(!source.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_reserved_rename_leaves_no_empty_file() {
        // Mutation captured: keeping the reservation leaves an empty file the user never received.
        let dir = temp_dir("reserved-rename-failure");
        let destination = dir.join("payload.bin");
        assert!(rename_over_reservation(&dir.join("missing"), &destination).is_err());
        assert!(!destination.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn partial_name_supports_a_maximum_length_destination_name() {
        // Mutation captured: including the destination basename in the temp name exceeds NAME_MAX.
        let dir = temp_dir("partial-long-name");
        let nested_dir = dir.join("a".repeat(100)).join("b".repeat(100));
        fs::create_dir_all(&nested_dir).unwrap();
        let long_name = format!("{}.bin", "x".repeat(240));
        let requested_path = nested_dir.join(long_name);

        let mut partial = create_partial_file(&requested_path).await.unwrap();
        assert!(partial.path.file_name().unwrap().to_string_lossy().len() < 255);
        partial
            .file_mut()
            .write_all(b"complete long-path payload")
            .await
            .unwrap();
        let published = partial.commit_to(&requested_path).await.unwrap();
        assert_eq!(published, requested_path);
        assert_eq!(fs::read(&published).unwrap(), b"complete long-path payload");
        fs::remove_dir_all(dir).unwrap();
    }

    fn write_partial_file(folder: &Path, modified: SystemTime) -> PathBuf {
        let path = folder.join(format!(".dukto-partial-{}", uuid::Uuid::new_v4()));
        let file = fs::File::create(&path).unwrap();
        file.set_modified(modified).unwrap();
        path
    }

    #[tokio::test]
    async fn the_age_of_a_partial_file_uses_the_clock_of_the_destination_disk() {
        // Mutation captured: with the local clock, a disk that is three hours behind loses the
        // file of another transfer that is still running.
        let dir = temp_dir("partial-disk-clock");
        let disk_now = SystemTime::now() - Duration::from_secs(3 * 60 * 60);
        let active = write_partial_file(&dir, disk_now - Duration::from_secs(60));
        let abandoned = write_partial_file(&dir, disk_now - Duration::from_secs(2 * 60 * 60));

        let partial = create_partial_file(&dir.join("payload.bin")).await.unwrap();
        fs::OpenOptions::new()
            .write(true)
            .open(&partial.path)
            .unwrap()
            .set_modified(disk_now)
            .unwrap();
        partial.remove_abandoned_neighbors().await;

        assert!(active.exists());
        assert!(!abandoned.exists());
        assert!(partial.path.exists());
        drop(partial);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_transfer_that_ends_while_the_partial_file_is_created_leaves_nothing() {
        // Mutation captured: without the guard in the same task, the file is created after the
        // transfer is gone, and nobody removes it.
        let dir = temp_dir("partial-dropped-create");
        for _ in 0..20 {
            let runtime = tokio::runtime::Runtime::new().unwrap();
            runtime.block_on(async {
                let mut create = std::pin::pin!(create_partial_file_in(&dir));
                // Starts the work on the disk, and then the transfer goes away.
                let _ = futures_util::poll!(create.as_mut());
            });
            // Waits for the work that already started.
            drop(runtime);
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_slow_cleanup_does_not_hold_the_transfer() {
        // Mutation captured: waiting for the end of the work holds the transfer.
        let (release, wait) = std::sync::mpsc::channel::<()>();
        let (finished, result) = std::sync::mpsc::channel();
        run_with_limited_wait(move || {
            let _ = wait.recv_timeout(Duration::from_secs(20));
            finished.send(()).unwrap();
        })
        .await;

        assert!(result.try_recv().is_err(), "the transfer waited");
        release.send(()).unwrap();
        result.recv_timeout(Duration::from_secs(20)).unwrap();
    }

    #[test]
    fn a_failed_cleanup_is_logged_without_the_folder() {
        #[derive(Clone, Default)]
        struct Log(Arc<std::sync::Mutex<Vec<u8>>>);
        impl std::io::Write for Log {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(bytes);
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }

        let dir = temp_dir("partial-private-name");
        let log = Log::default();
        let writer = log.clone();
        let subscriber = tracing_subscriber::fmt()
            .with_writer(move || writer.clone())
            .finish();
        tracing::subscriber::with_default(subscriber, || {
            remove_abandoned_partial_files(&dir.join("missing"), SystemTime::now());
        });

        let text = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
        assert!(text.contains("WARN"), "{text}");
        assert!(!text.contains("partial-private-name"), "{text}");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn exhaustion_errors_do_not_include_destination_paths() {
        assert_eq!(
            unique_destination_exhausted_error().to_string(),
            "Unable to publish a unique destination"
        );
        assert_eq!(
            partial_file_exhausted_error().to_string(),
            "Unable to create a partial file in the selected destination"
        );
    }
}
