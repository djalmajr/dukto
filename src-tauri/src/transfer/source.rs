//! Access to the files selected for an outgoing transfer.
//!
//! Desktop and iOS selections are ordinary paths. Android selections are documents that
//! only the system content resolver may open: reopening them by path, including through
//! `/proc/self/fd`, is a new filesystem access and fails without broad storage permission.
//! The Android picker therefore stages each document as a symlink whose target is
//! `dukto-content:<size>:<content URI>`. The link keeps the file name and folder layout,
//! while the bytes are opened through the content resolver when the transfer needs them.

use std::path::Path;

/// A document staged by the Android picker.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContentSource {
    pub size: u64,
    pub uri: String,
}

#[cfg(any(target_os = "android", all(test, target_os = "linux")))]
mod content {
    use std::{path::Path, sync::OnceLock};

    use super::ContentSource;

    const LINK_PREFIX: &str = "dukto-content:";

    type Opener = Box<dyn Fn(&str) -> std::io::Result<std::fs::File> + Send + Sync>;
    static OPENER: OnceLock<Opener> = OnceLock::new();

    /// Register the platform function that opens a content URI. Later calls are ignored.
    pub fn register_content_opener(
        opener: impl Fn(&str) -> std::io::Result<std::fs::File> + Send + Sync + 'static,
    ) {
        let _ = OPENER.set(Box::new(opener));
    }

    pub fn content_source(path: &Path) -> Option<ContentSource> {
        let target = std::fs::read_link(path).ok()?;
        let (size, uri) = target
            .to_str()?
            .strip_prefix(LINK_PREFIX)?
            .split_once(':')?;
        if !uri.starts_with("content://") {
            return None;
        }
        Some(ContentSource {
            size: size.parse().ok()?,
            uri: uri.to_owned(),
        })
    }

    pub async fn open_content(source: ContentSource) -> std::io::Result<tokio::fs::File> {
        // The content resolver may block on a slow provider.
        tokio::task::spawn_blocking(move || {
            let opener = OPENER
                .get()
                .ok_or_else(|| std::io::Error::other("Content access is unavailable"))?;
            opener(&source.uri)
        })
        .await
        .map_err(|_| std::io::Error::other("Content access was interrupted"))?
        .map(tokio::fs::File::from_std)
    }
}

#[cfg(any(target_os = "android", all(test, target_os = "linux")))]
pub use content::{content_source, register_content_opener};

/// Only Android stages documents, so other platforms never reinterpret a user's symlink.
#[cfg(not(any(target_os = "android", all(test, target_os = "linux"))))]
pub fn content_source(_path: &Path) -> Option<ContentSource> {
    None
}

/// Open a selected file for reading from its start.
pub async fn open_source(path: &Path) -> std::io::Result<tokio::fs::File> {
    #[cfg(any(target_os = "android", all(test, target_os = "linux")))]
    if let Some(source) = content_source(path) {
        return content::open_content(source).await;
    }
    tokio::fs::File::open(path).await
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use std::os::unix::fs::symlink;

    use tokio::io::AsyncReadExt;

    use super::*;

    const TEST_AUTHORITY: &str = "content://test";

    fn temp_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("dukto-source-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn register_test_opener() {
        register_content_opener(|uri| {
            std::fs::File::open(uri.strip_prefix(TEST_AUTHORITY).unwrap())
        });
    }

    async fn read_all(path: &Path) -> Vec<u8> {
        let mut bytes = Vec::new();
        let mut file = open_source(path).await.unwrap();
        file.read_to_end(&mut bytes).await.unwrap();
        bytes
    }

    #[tokio::test]
    async fn staged_document_is_opened_through_the_content_resolver() {
        // Mutation captured: opening the staged path directly fails on Android.
        register_test_opener();
        let root = temp_dir();
        let document = root.join("provider:document");
        std::fs::write(&document, b"payload").unwrap();
        let staged = root.join("report.pdf");
        let uri = format!("{TEST_AUTHORITY}{}", document.display());
        symlink(format!("dukto-content:7:{uri}"), &staged).unwrap();

        assert_eq!(
            content_source(&staged),
            Some(ContentSource { size: 7, uri })
        );
        assert!(tokio::fs::File::open(&staged).await.is_err());
        // Each open is independent, so sending one document to two peers never shares an offset.
        assert_eq!(read_all(&staged).await, b"payload");
        assert_eq!(read_all(&staged).await, b"payload");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn ordinary_paths_and_links_are_not_documents() {
        let root = temp_dir();
        let file = root.join("plain.txt");
        std::fs::write(&file, b"plain").unwrap();
        let link = root.join("link.txt");
        symlink(&file, &link).unwrap();
        let malformed = root.join("malformed.txt");
        symlink("dukto-content:unknown:content://test/file", &malformed).unwrap();
        let other_scheme = root.join("other.txt");
        symlink("dukto-content:1:file:///etc/hosts", &other_scheme).unwrap();

        for path in [&file, &link, &malformed, &other_scheme] {
            assert_eq!(content_source(path), None);
        }
        assert_eq!(read_all(&file).await, b"plain");
        std::fs::remove_dir_all(root).unwrap();
    }
}
