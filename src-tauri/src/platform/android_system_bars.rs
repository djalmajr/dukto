//! Gives the Android system bars the theme that the page shows.

use std::time::Duration;

use serde::Serialize;
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Runtime,
};

const PLUGIN_IDENTIFIER: &str = "app.dukto";
/// A call to an activity that is going away is never answered.
const CALL_TIMEOUT: Duration = Duration::from_secs(10);

struct SystemBars<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
struct SetThemeRequest {
    dark: bool,
}

pub async fn set_theme<R: Runtime>(app: &AppHandle<R>, dark: bool) -> Result<(), String> {
    let plugin = app.state::<SystemBars<R>>().0.clone();
    let call = plugin.run_mobile_plugin_async::<()>("setTheme", SetThemeRequest { dark });
    match tokio::time::timeout(CALL_TIMEOUT, call).await {
        Ok(result) => result.map_err(|error| error.to_string()),
        Err(_) => Err("no answer from Android".to_owned()),
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("system-bars")
        .setup(|app: &AppHandle<R>, api| {
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "SystemBarsPlugin")?;
            app.manage(SystemBars(handle));
            Ok(())
        })
        .build()
}
