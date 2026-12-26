//! Opens the Files app and the settings of the system on iOS.

use std::path::Path;

/// The address of a folder in the Files app: a file URL with another scheme. It has no slash at the
/// end: without it the Files app always opened inside the folder, and with it not always.
fn files_app_url(folder: &Path) -> Option<String> {
    let url = reqwest::Url::from_file_path(folder).ok()?;
    Some(url.as_str().replacen("file:", "shareddocuments:", 1))
}

#[cfg(target_os = "ios")]
pub use ios::{open_app_settings, open_folder, open_notification_settings};

#[cfg(target_os = "ios")]
mod ios {
    use std::cell::Cell;
    use std::path::Path;

    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSDictionary, NSString, NSURL};
    use objc2_ui_kit::{UIApplication, UIApplicationOpenSettingsURLString};
    use tauri::AppHandle;
    use tokio::sync::oneshot;

    pub async fn open_folder(app: &AppHandle, folder: &Path) -> Result<(), String> {
        let url = super::files_app_url(folder).ok_or("the folder has no address")?;
        open(app, move || url).await
    }

    pub async fn open_notification_settings(app: &AppHandle) -> Result<(), String> {
        open(app, || {
            notification_settings_url()
                .unwrap_or_else(app_settings_url)
                .to_string()
        })
        .await
    }

    /// The page of Dukto in Settings, which has the Local Network switch.
    pub async fn open_app_settings(app: &AppHandle) -> Result<(), String> {
        open(app, || app_settings_url().to_string()).await
    }

    fn app_settings_url() -> &'static NSString {
        // SAFETY: UIKit sets this constant when it loads, on every iOS version.
        unsafe { UIApplicationOpenSettingsURLString }
    }

    /// The constant exists since iOS 15.4. Linking to it would stop Dukto from opening on an older
    /// version, so this looks for it instead.
    fn notification_settings_url() -> Option<&'static NSString> {
        let name = c"UIApplicationOpenNotificationSettingsURLString";
        // SAFETY: the name ends in a null byte. When the symbol exists, UIKit declares it as a
        // constant pointer to a string that is never released.
        unsafe {
            let symbol = libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()).cast::<*const NSString>();
            symbol.as_ref()?.as_ref()
        }
    }

    /// Waits for iOS to say whether an app opened the address. iOS always answers.
    async fn open(
        app: &AppHandle,
        url: impl FnOnce() -> String + Send + 'static,
    ) -> Result<(), String> {
        let (answer, opened) = oneshot::channel();
        app.run_on_main_thread(move || {
            let main_thread =
                MainThreadMarker::new().expect("iOS UI callback must run on main thread");
            // Without an address, `answer` is dropped and the caller gets an error.
            let Some(url) = NSURL::URLWithString(&NSString::from_str(&url())) else {
                return;
            };
            let answer = Cell::new(Some(answer));
            let completion = RcBlock::new(move |success: Bool| {
                if let Some(answer) = answer.take() {
                    let _ = answer.send(success.as_bool());
                }
            });
            // SAFETY: an empty dictionary has no value of the wrong type.
            unsafe {
                UIApplication::sharedApplication(main_thread).openURL_options_completionHandler(
                    &url,
                    &NSDictionary::new(),
                    Some(&completion),
                );
            }
        })
        .map_err(|error| error.to_string())?;
        match opened.await {
            Ok(true) => Ok(()),
            _ => Err("iOS did not open the screen".to_owned()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_folder_keeps_its_path_inside_the_address_of_the_files_app() {
        for (folder, address) in [
            (
                "/var/mobile/Containers/Data/Application/1A/Documents",
                "shareddocuments:///var/mobile/Containers/Data/Application/1A/Documents",
            ),
            (
                "/private/Meus Arquivos/São #1?50%",
                "shareddocuments:///private/Meus%20Arquivos/S%C3%A3o%20%231%3F50%25",
            ),
            // Only the scheme changes, wherever else the text appears.
            ("/file:/a/", "shareddocuments:///file:/a"),
        ] {
            assert_eq!(files_app_url(Path::new(folder)).as_deref(), Some(address));
        }
        assert_eq!(files_app_url(Path::new("Documents")), None);
    }
}
