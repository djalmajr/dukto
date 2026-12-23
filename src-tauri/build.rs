fn main() {
    #[cfg(feature = "app-common")]
    build_app();
}

#[cfg(feature = "app-common")]
fn build_app() {
    let attributes = tauri_build::Attributes::new();
    let windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").is_ok_and(|os| os == "windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|env| env == "msvc");
    let attributes = if windows_msvc {
        embed_windows_manifest();
        attributes.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest())
    } else {
        attributes
    };
    tauri_build::try_build(attributes).expect("failed to run the Tauri build script");
}

/// The tray menu needs Common Controls 6, which only a manifest selects. Tauri
/// adds one to the app but not to the test programs, and those do not start
/// without it. The linker adds the same manifest to both.
#[cfg(feature = "app-common")]
fn embed_windows_manifest() {
    let manifest = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap())
        .join("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}
