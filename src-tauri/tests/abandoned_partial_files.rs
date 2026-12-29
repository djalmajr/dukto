use dukto_lib::crypto::noise::{handshake_initiator, handshake_responder};
use dukto_lib::state::device::DeviceIdentity;
use dukto_lib::transfer::quic::create_endpoint;
use dukto_lib::transfer::receiver::receive_transfer_with_accept;
use dukto_lib::transfer::sender::send_transfer;
use std::fs;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const MINUTE: Duration = Duration::from_secs(60);
const ID: &str = "3f0c8a52-7b1e-4d5f-9a6b-2c4d6e8f0a1b";

struct TemporaryDirectory(PathBuf);

impl TemporaryDirectory {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "dukto-abandoned-partial-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TemporaryDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write_dated(path: PathBuf, modified: SystemTime) -> PathBuf {
    let file = fs::File::create(&path).unwrap();
    file.set_modified(modified).unwrap();
    path
}

fn partial_file(folder: &Path, modified: SystemTime) -> PathBuf {
    let name = format!(".dukto-partial-{}", uuid::Uuid::new_v4());
    write_dated(folder.join(name), modified)
}

/// Send the items over the local network and answer the request with `accept`.
async fn transfer(items: &[PathBuf], destination: &Path, accept: bool) -> Result<(), String> {
    let server = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
    let address = server.local_addr().unwrap();
    let destination = destination.to_path_buf();
    let receiver = tokio::spawn(async move {
        let connection = server.accept().await.unwrap().await.unwrap();
        let (mut send, mut recv) = connection.accept_bi().await.unwrap();
        let mut noise = handshake_responder(&mut send, &mut recv).await.unwrap();
        receive_transfer_with_accept(
            &mut send,
            &mut recv,
            &mut noise,
            &destination,
            |_| async move { accept },
            |_| {},
        )
        .await
        .map(|_| ())
        .map_err(|error| error.to_string())
    });

    let client = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
    let connection = client.connect(address, "localhost").unwrap().await.unwrap();
    let (mut send, mut recv) = connection.open_bi().await.unwrap();
    let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
    let sender = DeviceIdentity {
        device_id: "abandoned-partial-test-sender".into(),
        display_name: "Abandoned partial test".into(),
        hostname: "localhost".into(),
        platform: "test".into(),
    };
    // The result of the receiver decides the test. A refused request is an error here.
    let _ = tokio::time::timeout(
        Duration::from_secs(30),
        send_transfer(
            &mut send,
            &mut recv,
            &mut noise,
            items,
            "abandoned-partial",
            &sender,
            |_| {},
        ),
    )
    .await
    .expect("the sender should finish");
    let result = tokio::time::timeout(Duration::from_secs(30), receiver)
        .await
        .expect("the receiver should finish")
        .unwrap();
    client.close(0u32.into(), b"test finished");
    result
}

#[tokio::test]
async fn an_accepted_transfer_removes_old_partial_files_from_each_folder_it_writes_to() {
    let source = TemporaryDirectory::new("source");
    let destination = TemporaryDirectory::new("destination");
    let album = source.path().join("album");
    fs::create_dir_all(album.join("day")).unwrap();
    fs::write(source.path().join("note.txt"), b"note").unwrap();
    fs::write(album.join("day/photo.jpg"), b"photo").unwrap();

    let old = SystemTime::now() - 61 * MINUTE;
    let used = destination.path().join("album/day");
    let unused = destination.path().join("other");
    fs::create_dir_all(&used).unwrap();
    fs::create_dir_all(&unused).unwrap();
    let in_root = partial_file(destination.path(), old);
    let in_used = partial_file(&used, old);
    let in_unused = partial_file(&unused, old);

    transfer(
        &[source.path().join("note.txt"), album],
        destination.path(),
        true,
    )
    .await
    .unwrap();

    assert!(!in_root.exists(), "the root keeps an old file");
    assert!(!in_used.exists(), "the subfolder keeps an old file");
    assert!(
        in_unused.exists(),
        "a folder without received files changed"
    );
    assert_eq!(
        fs::read(destination.path().join("note.txt")).unwrap(),
        b"note"
    );
    assert_eq!(fs::read(used.join("photo.jpg")).unwrap(), b"photo");
}

#[tokio::test]
async fn a_rejected_transfer_does_not_clean_the_folder() {
    let source = TemporaryDirectory::new("rejected-source");
    let destination = TemporaryDirectory::new("rejected-destination");
    let note = source.path().join("note.txt");
    fs::write(&note, b"note").unwrap();
    let abandoned = partial_file(destination.path(), SystemTime::now() - 61 * MINUTE);

    transfer(&[note], destination.path(), false)
        .await
        .unwrap_err();

    assert!(abandoned.exists());
}

/// Receive a file in a folder with the prepared entries, which must stay.
async fn receive_beside(prepare: impl FnOnce(&Path) -> Vec<PathBuf>) {
    let source = TemporaryDirectory::new("kept-source");
    let destination = TemporaryDirectory::new("kept-destination");
    let note = source.path().join("note.txt");
    fs::write(&note, b"note").unwrap();
    let kept = prepare(destination.path());
    // Shows that the cleanup ran.
    let abandoned = partial_file(destination.path(), SystemTime::now() - 61 * MINUTE);

    transfer(&[note], destination.path(), true).await.unwrap();

    assert!(!abandoned.exists());
    for path in kept {
        assert!(path.symlink_metadata().is_ok(), "{path:?} was removed");
    }
}

#[tokio::test]
async fn a_recent_partial_file_stays() {
    receive_beside(|folder| {
        let now = SystemTime::now();
        vec![
            partial_file(folder, now),
            partial_file(folder, now - 58 * MINUTE),
        ]
    })
    .await;
}

#[tokio::test]
async fn a_partial_file_with_a_date_in_the_future_stays() {
    receive_beside(|folder| vec![partial_file(folder, SystemTime::now() + 120 * MINUTE)]).await;
}

#[tokio::test]
async fn an_old_file_with_a_similar_name_stays() {
    receive_beside(|folder| {
        let old = SystemTime::now() - 120 * MINUTE;
        [
            ".dukto-partial-".to_string(),
            ".dukto-partial-notes".to_string(),
            format!(".dukto-partial-{ID}.txt"),
            format!(".dukto-partial-{}", ID.replace('-', "")),
            format!(".dukto-partial-{{{ID}}}"),
            format!("dukto-partial-{ID}"),
            format!("copy of .dukto-partial-{ID}"),
            ID.to_string(),
        ]
        .into_iter()
        .map(|name| write_dated(folder.join(name), old))
        .collect()
    })
    .await;
}

#[cfg(unix)]
#[tokio::test]
async fn an_old_folder_with_the_name_of_a_partial_file_stays() {
    receive_beside(|folder| {
        let path = folder.join(format!(".dukto-partial-{ID}"));
        fs::create_dir(&path).unwrap();
        fs::File::open(&path)
            .unwrap()
            .set_modified(SystemTime::now() - 120 * MINUTE)
            .unwrap();
        vec![path]
    })
    .await;
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_with_the_name_of_a_partial_file_stays_with_its_target() {
    let outside = TemporaryDirectory::new("link-target");
    let target = write_dated(
        outside.path().join("target.bin"),
        SystemTime::now() - 120 * MINUTE,
    );
    receive_beside(|folder| {
        let link = folder.join(format!(".dukto-partial-{ID}"));
        std::os::unix::fs::symlink(&target, &link).unwrap();
        // The standard library cannot change the date of the link itself.
        let touched = std::process::Command::new("touch")
            .args(["-h", "-t", "202001010000"])
            .arg(&link)
            .status()
            .unwrap();
        assert!(touched.success());
        vec![link, target.clone()]
    })
    .await;
}

#[cfg(unix)]
#[tokio::test]
async fn a_folder_that_cannot_be_listed_still_receives_files() {
    use std::os::unix::fs::PermissionsExt;

    let source = TemporaryDirectory::new("unlisted-source");
    let destination = TemporaryDirectory::new("unlisted-destination");
    let note = source.path().join("note.txt");
    fs::write(&note, b"note").unwrap();
    fs::set_permissions(destination.path(), fs::Permissions::from_mode(0o300)).unwrap();

    let result = transfer(&[note], destination.path(), true).await;
    fs::set_permissions(destination.path(), fs::Permissions::from_mode(0o700)).unwrap();

    result.unwrap();
    assert_eq!(
        fs::read(destination.path().join("note.txt")).unwrap(),
        b"note"
    );
}
