use std::time::Duration;

use serde::Serialize;
use tauri::{ipc::Channel, Manager, Resource, ResourceId, State, Webview};
use tauri_plugin_updater::Update;

use crate::state::app_state::AppState;

/// The verified bytes stay bound to the update that authenticated them.
struct DownloadedAppUpdate {
    update: Update,
    bytes: Vec<u8>,
}

impl Resource for DownloadedAppUpdate {}

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub enum AppUpdateDownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
}

#[derive(Debug, Serialize)]
pub struct AppUpdateInstallError {
    kind: &'static str,
    message: String,
}

/// Download and authenticate through Tauri without stopping active transfers.
#[tauri::command]
pub async fn download_app_update(
    webview: Webview,
    update_rid: ResourceId,
    on_event: Channel<AppUpdateDownloadEvent>,
) -> Result<ResourceId, String> {
    let update = webview
        .resources_table()
        .get::<Update>(update_rid)
        .map_err(|error| error.to_string())?;
    let downloaded = download_verified(&update, |event| {
        let _ = on_event.send(event);
    })
    .await?;
    Ok(webview.resources_table().add(downloaded))
}

/// The only way to get a package to install. It fails when the package is not
/// signed with the key of Dukto.
async fn download_verified(
    update: &Update,
    on_event: impl Fn(AppUpdateDownloadEvent),
) -> Result<DownloadedAppUpdate, String> {
    let mut update = update.clone();
    update.timeout = Some(Duration::from_secs(3600));
    let mut started = false;
    let bytes = update
        .download(
            |chunk_length, content_length| {
                if !started {
                    started = true;
                    on_event(AppUpdateDownloadEvent::Started { content_length });
                }
                on_event(AppUpdateDownloadEvent::Progress { chunk_length });
            },
            || on_event(AppUpdateDownloadEvent::Finished),
        )
        .await
        .map_err(|error| error.to_string())?;
    Ok(DownloadedAppUpdate { update, bytes })
}

/// This is the only permitted installation path; the frontend cannot release its gate.
#[tauri::command]
pub async fn install_app_update(
    webview: Webview,
    state: State<'_, AppState>,
    bytes_rid: ResourceId,
) -> Result<(), AppUpdateInstallError> {
    let downloaded = webview
        .resources_table()
        .get::<DownloadedAppUpdate>(bytes_rid)
        .map_err(|error| AppUpdateInstallError {
            kind: "install",
            message: error.to_string(),
        })?;
    state
        .transfer_registry
        .begin_update()
        .await
        .map_err(|message| AppUpdateInstallError {
            kind: "busy",
            message,
        })?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        downloaded
            .update
            .install(&downloaded.bytes)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())
    .and_then(|result| result);
    if let Err(error) = result {
        state.transfer_registry.end_update().await;
        return Err(AppUpdateInstallError {
            kind: "install",
            message: error,
        });
    }
    let _ = webview.resources_table().close(bytes_rid);
    // Keep the gate closed after replacement, even if the UI cannot relaunch.
    Ok(())
}

#[cfg(test)]
mod tests {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri_plugin_updater::UpdaterExt;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;

    /// A key made only for this test, and a package signed with it. Nobody has its private part.
    const TEST_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDM5NURGNjgxMkQ4QzVDNTcKUldSWFhJd3RnZlpkT1ZFTVVZVHFBZ3RjbndaQi9aRHM3bTh1Q3UwT3EvZHdaR2NEZ3E0VkdIdU4K";
    const PACKAGE: &str = "not a real update";
    const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSWFhJd3RnZlpkT2Q4OFZQTTFNN1V4QXVnSDkvMlhoSXpqM0pDU25DVHdqalp1RTBLR1g2QU1ZbG1jWkFFdWRSc09EZGdyUXZwQ1VYWHNsK2t2eDIxZllBeTNqZGFyWHdZPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MDgyOTQ3CWZpbGU6dXBkYXRlLmJpbgpVYjNUMEFRQUlYYis5dGRnN0NOVmFYQVhtSXpWYlBxYWRYcDI4YmtpUUQxZmpGUGUwV0ZWR0dUT3RlK1drMnloS2laNkNCSGN0ek1hVCtqUjFKQmJBdz09Cg==";

    fn key_of_dukto() -> String {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        config["plugins"]["updater"]["pubkey"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    /// Offers `package` as version 99.0.0 and returns the address of the offer.
    async fn offer(package: &'static str) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let latest = serde_json::json!({
            "version": "99.0.0",
            "url": format!("{address}/package"),
            "signature": SIGNATURE,
        })
        .to_string();
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    request.push(stream.read_u8().await.unwrap());
                }
                let body = if request.starts_with(b"GET /package ") {
                    package
                } else {
                    &latest
                };
                let answer = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(answer.as_bytes()).await.unwrap();
            }
        });
        address
    }

    /// Downloads the offer in an app that trusts `key`.
    async fn download(key: String, package: &'static str) -> Result<Vec<u8>, String> {
        let endpoint = offer(package).await;
        let mut context = mock_context(noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".to_owned(),
            serde_json::json!({ "endpoints": [endpoint], "pubkey": key }),
        );
        let app = mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let update = app.updater().unwrap().check().await.unwrap().unwrap();
        download_verified(&update, |_| {})
            .await
            .map(|downloaded| downloaded.bytes)
    }

    #[tokio::test]
    async fn an_update_signed_with_another_key_is_refused() {
        // The same package passes with its own key, so only the key makes the difference.
        assert_eq!(
            download(TEST_KEY.to_owned(), PACKAGE).await.unwrap(),
            PACKAGE.as_bytes()
        );
        let error = download(key_of_dukto(), PACKAGE).await.unwrap_err();
        assert!(error.contains("different key"), "{error}");
    }

    #[tokio::test]
    async fn an_update_that_changed_after_the_signature_is_refused() {
        let error = download(TEST_KEY.to_owned(), "not a real updatE")
            .await
            .unwrap_err();
        assert!(error.contains("signature"), "{error}");
    }
}
