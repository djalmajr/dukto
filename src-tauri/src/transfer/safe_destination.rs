use std::path::{Path, PathBuf};

use super::fs::{sanitize_name, validate_relative_path};

/// Resolve an incoming relative path beneath the selected receive directory.
///
/// The selected root itself may be a symlink, but existing directories below it may not be.
/// Parent directories are created one component at a time, then canonicalized and checked to
/// remain beneath the canonical root before the final path is returned.
pub async fn resolve_safe_destination_path(
    destination_root: &Path,
    relative_path: &str,
) -> Result<PathBuf, std::io::Error> {
    validate_relative_path(relative_path)
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidInput, error))?;

    let sanitized = relative_path
        .split('/')
        .map(sanitize_name)
        .collect::<Vec<_>>()
        .join("/");
    let components = Path::new(&sanitized)
        .components()
        .map(|component| match component {
            std::path::Component::Normal(name) => Ok(name.to_os_string()),
            _ => Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Received path is not relative",
            )),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let (file_name, parent_components) = components.split_last().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Received path does not contain a file name",
        )
    })?;

    // Canonicalizing the user-selected root intentionally accepts a root that is itself a
    // symlink. Only symlinks among the received relative path components are rejected.
    let canonical_root = tokio::fs::canonicalize(destination_root).await?;
    if !tokio::fs::metadata(&canonical_root).await?.is_dir() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotADirectory,
            "Selected destination is not a directory",
        ));
    }

    let mut canonical_parent = canonical_root.clone();
    for component in parent_components {
        let candidate = canonical_parent.join(component);
        match tokio::fs::symlink_metadata(&candidate).await {
            Ok(metadata) => {
                if is_symlink_or_reparse_point(&metadata) {
                    return Err(unsafe_received_path_error());
                }
                if !metadata.is_dir() {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::NotADirectory,
                        "Received path parent is not a directory",
                    ));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                match tokio::fs::create_dir(&candidate).await {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(error) => return Err(error),
                }

                let metadata = tokio::fs::symlink_metadata(&candidate).await?;
                if is_symlink_or_reparse_point(&metadata) {
                    return Err(unsafe_received_path_error());
                }
                if !metadata.is_dir() {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::NotADirectory,
                        "Received path parent is not a directory",
                    ));
                }
            }
            Err(error) => return Err(error),
        }

        canonical_parent = tokio::fs::canonicalize(candidate).await?;
        if !canonical_parent.starts_with(&canonical_root) {
            return Err(unsafe_received_path_error());
        }
    }

    Ok(canonical_parent.join(file_name))
}

fn is_symlink_or_reparse_point(metadata: &std::fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }

    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;

        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }

    #[cfg(not(windows))]
    {
        false
    }
}

fn unsafe_received_path_error() -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::PermissionDenied,
        "Received path traverses a symlink or escapes the selected destination",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transfer::fs::resolve_conflict;
    use crate::transfer::partial_file::create_partial_file;
    use std::fs;
    use tear_pbt::prelude::*;

    fn temp_dir(suffix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "dukto-safe-destination-{}-{}",
            suffix,
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn safe_destination_creates_normal_nested_parents_inside_root() {
        // Mutation captured: skipping parent creation breaks valid nested receives.
        let root = temp_dir("nested");
        let destination = resolve_safe_destination_path(&root, "nested/deeper/payload.bin")
            .await
            .unwrap();
        let canonical_root = tokio::fs::canonicalize(&root).await.unwrap();

        assert_eq!(
            destination,
            canonical_root.join("nested/deeper/payload.bin")
        );
        assert!(destination.parent().unwrap().is_dir());
        assert!(destination.starts_with(&canonical_root));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn safe_destination_rejects_symlink_parent_without_touching_external_files() {
        // Mutation captured: dropping symlink rejection permits writes outside the selected root.
        use std::os::unix::fs::symlink;

        let root = temp_dir("root");
        let outside = temp_dir("outside");
        let sentinel = outside.join("sentinel.txt");
        fs::write(&sentinel, b"keep this file").unwrap();
        symlink(&outside, root.join("escape")).unwrap();

        let error = resolve_safe_destination_path(&root, "escape/payload.bin")
            .await
            .unwrap_err();

        assert_eq!(error.kind(), std::io::ErrorKind::PermissionDenied);
        assert_eq!(fs::read(&sentinel).unwrap(), b"keep this file");
        assert!(!outside.join("payload.bin").exists());
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn safe_destination_allows_a_user_selected_root_that_is_a_symlink() {
        // Mutation captured: rejecting the selected root symlink breaks a valid user-selected destination.
        use std::os::unix::fs::symlink;

        let root = temp_dir("selected-root");
        let root_name = root.file_name().unwrap().to_string_lossy();
        let selected_root = root.with_file_name(format!("{root_name}-link"));
        symlink(&root, &selected_root).unwrap();

        let destination = resolve_safe_destination_path(&selected_root, "nested/payload.bin")
            .await
            .unwrap();
        let canonical_root = tokio::fs::canonicalize(&selected_root).await.unwrap();

        assert_eq!(destination, canonical_root.join("nested/payload.bin"));
        assert!(destination.parent().unwrap().is_dir());
        fs::remove_file(selected_root).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    /// Names that often become equal after they are cleaned, or on a file system that ignores case
    /// and Unicode composition.
    fn similar_name() -> Gen<String> {
        let pieces = ["a", "_", "?", ":", ".", " ", "\\", "\u{7}", "CON", " (1)"];
        gens::frequency([
            (
                3,
                gens::constant_from(["a_", "a?", "a:", "A_", "a_ ", "a_.", "\u{e9}_", "e\u{301}?"])
                    .map(str::to_string),
            ),
            (
                1,
                gens::vec(gens::constant_from(pieces), 1..=3).map(|pieces| pieces.concat()),
            ),
        ])
    }

    fn hostile_path() -> Gen<String> {
        let known = gens::constant_from([
            "..", ".", "", "...", ".. ", "link", "C:", "CON", "nul.txt", "LPT1 ", "~", "\0",
            "%2e%2e",
        ])
        .map(str::to_string);
        let segment = gens::frequency([
            (4, known),
            (4, similar_name()),
            (2, gens::string().max_len(12)),
            (1, gens::constant("x".repeat(300))),
        ]);
        let separator = gens::constant_from(["/", "/", "/", "\\", "//"]);
        // The destination is deeper than the longest path, so no result can leave the test folder.
        gens::vec(gens::tuple((segment, separator)), 1..=4).map(|parts| {
            let mut path = String::new();
            for (index, (segment, separator)) in parts.iter().enumerate() {
                // An empty first segment starts the path with its separator, like an absolute path.
                if index > 0 || segment.is_empty() {
                    path.push_str(separator);
                }
                path.push_str(segment);
            }
            path
        })
    }

    #[test]
    fn any_received_path_stays_inside_the_destination() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        property(hostile_path(), |cx, relative_path: String| {
            let base = temp_dir("any-path");
            let root = base.join("1/2/3/4/5/root");
            let outside = base.join("outside");
            fs::create_dir_all(&root).unwrap();
            fs::create_dir(&outside).unwrap();
            #[cfg(unix)]
            std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
            let canonical_root = fs::canonicalize(&root).unwrap();

            let resolved = runtime.block_on(resolve_safe_destination_path(&root, &relative_path));
            cx.collect(if resolved.is_ok() {
                "accepted"
            } else {
                "refused"
            });
            if let Ok(destination) = resolved {
                let inside = destination.strip_prefix(&canonical_root);
                prop_assert!(inside.is_ok(), "{destination:?} is outside the destination");
                prop_assert!(
                    inside
                        .unwrap()
                        .components()
                        .all(|part| matches!(part, std::path::Component::Normal(_))),
                    "{destination:?} can leave the destination"
                );
                // The system can still refuse the name, for example when it is too long.
                let written = runtime.block_on(async {
                    let partial = create_partial_file(&destination).await?;
                    partial.commit_to(&destination).await
                });
                if let Ok(written) = written {
                    cx.collect("written");
                    prop_assert!(fs::canonicalize(written)
                        .unwrap()
                        .starts_with(&canonical_root));
                }
            }
            prop_assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
            fs::remove_dir_all(base).unwrap();
        })
        .cover("written", 20.0)
        .cover("refused", 10.0)
        .failure_dir("none")
        .check();
    }

    #[test]
    fn different_names_in_one_batch_never_become_the_same_file() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let path = gens::vec(similar_name(), 1..=2).map(|parts| parts.join("/"));
        let item = gens::tuple((path, gens::bool_with_prob(0.3)));
        let batch = gens::unique_vec_by(item, 2..=4, |(path, _)| path.clone());
        property(batch, |cx, items: Vec<(String, bool)>| {
            let root = temp_dir("batch");
            let mut saved = Vec::new();
            // The same steps as `receive_transfer` for each item.
            for (index, (relative_path, is_directory)) in items.iter().enumerate() {
                let content = format!("item {index}");
                let result = runtime.block_on(async {
                    let destination = resolve_safe_destination_path(&root, relative_path).await?;
                    if *is_directory {
                        let path = resolve_conflict(&destination);
                        let existed = path.exists();
                        tokio::fs::create_dir_all(&path).await?;
                        return Ok((path, existed));
                    }
                    let mut partial = create_partial_file(&destination).await?;
                    tokio::io::AsyncWriteExt::write_all(partial.file_mut(), content.as_bytes())
                        .await?;
                    let path = partial.commit_to(&destination).await?;
                    if path != destination {
                        cx.collect("renamed");
                    }
                    Ok::<_, std::io::Error>((path, false))
                });
                // A refused item ends a real transfer. The other names still have to be separate.
                if let Ok((path, existed)) = result {
                    prop_assert!(!existed, "{relative_path:?} reuses {path:?}");
                    saved.push((path, (!is_directory).then_some(content)));
                }
            }
            for (path, content) in &saved {
                match content {
                    Some(content) => prop_assert_eq!(&fs::read_to_string(path).unwrap(), content),
                    None => prop_assert!(path.is_dir(), "{path:?} is no longer a folder"),
                }
            }
            fs::remove_dir_all(root).unwrap();
        })
        .cover("renamed", 15.0)
        .failure_dir("none")
        .check();
    }
}
