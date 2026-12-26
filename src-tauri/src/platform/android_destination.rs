use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Runtime,
};

const PLUGIN_IDENTIFIER: &str = "app.dukto";
/// A call to an activity that is going away is never answered.
const CALL_TIMEOUT: Duration = Duration::from_secs(10);

pub struct AndroidDestination<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Clone for AndroidDestination<R> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

#[derive(Debug, Deserialize)]
struct PickDirectoryResponse {
    path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AndroidSelectedFile {
    pub is_dir: bool,
    pub name: String,
    pub path: String,
    pub size: u64,
}

#[derive(Debug, Deserialize)]
struct PickFilesResponse {
    files: Option<Vec<AndroidSelectedFile>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickFilesRequest {
    media: bool,
    multiple: bool,
}

#[derive(Serialize)]
struct OpenDirectoryRequest {
    path: String,
}

#[derive(Serialize)]
struct ReleaseFilesRequest<'a> {
    paths: &'a [String],
}

#[derive(Serialize)]
struct OpenSelectedFileRequest<'a> {
    uri: &'a str,
}

#[derive(Debug, Deserialize)]
struct OpenSelectedFileResponse {
    fd: i32,
}

impl<R: Runtime> AndroidDestination<R> {
    /// Ask for permission to save received files where the system requires it.
    pub async fn ensure_storage_access(&self) -> Result<(), String> {
        self.0
            .run_mobile_plugin_async::<()>("ensureStorageAccess", ())
            .await
            .map_err(|error| error.to_string())
    }

    pub async fn pick_directory(&self) -> Result<Option<String>, String> {
        self.ensure_storage_access().await?;
        self.0
            .run_mobile_plugin_async::<PickDirectoryResponse>("pickDirectory", ())
            .await
            .map(|response| response.path)
            .map_err(|error| error.to_string())
    }

    pub async fn pick_files(
        &self,
        multiple: bool,
        media: bool,
    ) -> Result<Option<Vec<AndroidSelectedFile>>, String> {
        self.0
            .run_mobile_plugin_async::<PickFilesResponse>(
                "pickFiles",
                PickFilesRequest { media, multiple },
            )
            .await
            .map(|response| response.files)
            .map_err(|error| error.to_string())
    }

    pub async fn pick_send_directory(&self) -> Result<Option<Vec<AndroidSelectedFile>>, String> {
        self.0
            .run_mobile_plugin_async::<PickFilesResponse>("pickSendDirectory", ())
            .await
            .map(|response| response.files)
            .map_err(|error| error.to_string())
    }

    /// Open a selected document through the content resolver. Blocks the calling thread.
    fn open_selected_file(&self, uri: &str) -> std::io::Result<std::fs::File> {
        use std::os::fd::FromRawFd;

        let response = self
            .0
            .run_mobile_plugin::<OpenSelectedFileResponse>(
                "openSelectedFile",
                OpenSelectedFileRequest { uri },
            )
            .map_err(|error| std::io::Error::other(error.to_string()))?;
        if response.fd < 0 {
            return Err(std::io::Error::other("Invalid document descriptor"));
        }
        // SAFETY: the plugin runs in this process and detaches the descriptor before
        // returning it, so this File becomes its only owner.
        Ok(unsafe { std::fs::File::from_raw_fd(response.fd) })
    }

    pub async fn release_files(&self, paths: &[String]) -> Result<(), String> {
        self.0
            .run_mobile_plugin_async::<()>("releaseFiles", ReleaseFilesRequest { paths })
            .await
            .map_err(|error| error.to_string())
    }

    /// Show a folder of the shared storage in the file manager.
    pub async fn open_directory(&self, path: String) -> Result<(), String> {
        let plugin = self.0.clone();
        // A late answer needs a receiver that is still alive, so the call has its own task.
        let call = tauri::async_runtime::spawn(async move {
            plugin
                .run_mobile_plugin_async::<()>("openDirectory", OpenDirectoryRequest { path })
                .await
                .map_err(|error| error.to_string())
        });
        match tokio::time::timeout(CALL_TIMEOUT, call).await {
            Ok(Ok(result)) => result,
            Ok(Err(error)) => Err(error.to_string()),
            Err(_) => Err("no answer from Android".to_owned()),
        }
    }

    pub async fn open_privacy_policy(&self) -> Result<(), String> {
        self.0
            .run_mobile_plugin_async::<()>("openPrivacyPolicy", ())
            .await
            .map_err(|error| error.to_string())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("destination")
        .setup(|app: &AppHandle<R>, api| {
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "DestinationPlugin")?;
            let destination = AndroidDestination(handle);
            let opener = destination.clone();
            crate::transfer::source::register_content_opener(move |uri| {
                opener.open_selected_file(uri)
            });
            app.manage(destination);
            Ok(())
        })
        .build()
}
