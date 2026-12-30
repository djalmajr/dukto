import { cp, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const androidRoot = path.join(root, "src-tauri", "gen", "android");
const appRoot = path.join(androidRoot, "app");
const manifestPath = path.join(appRoot, "src", "main", "AndroidManifest.xml");
const gradlePath = path.join(appRoot, "build.gradle.kts");
const sourceIconsPath = path.join(root, "src-tauri", "icons", "android");
const sourceResourcesPath = path.join(root, "src-tauri", "android", "res");
const sourceKotlinPath = path.join(root, "src-tauri", "android");
const kotlinFiles = ["DestinationPlugin.kt", "WebViewCheck.kt"];
const systemBarsKotlinFiles = ["SystemBarsPlugin.kt"];
const backgroundKotlinFiles = ["BackgroundPlugin.kt", "BackgroundService.kt"];
const logoPath = path.join(root, "src", "components", "dukto-logo.tsx");
const generatedResourcesPath = path.join(appRoot, "src", "main", "res");
const stringsPath = path.join(generatedResourcesPath, "values", "strings.xml");
const requireSigning = process.argv.includes("--require-signing");
const androidDisplayName = "Dukto Share";

async function findFile(directory, filename) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await findFile(candidate, filename);
      if (nested) return nested;
    } else if (entry.name === filename) {
      return candidate;
    }
  }
  return null;
}

function requireMatch(source, pattern, message) {
  if (!pattern.test(source)) {
    throw new Error(message);
  }
}

async function configureManifest() {
  let manifest = await readFile(manifestPath, "utf8");
  const permissions = [
    "android.permission.CHANGE_WIFI_MULTICAST_STATE",
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.ACCESS_WIFI_STATE",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE",
    "android.permission.WAKE_LOCK",
  ];

  for (const permission of permissions) {
    // With the quotes, because one permission name can be the start of another.
    if (!manifest.includes(`"${permission}"`)) {
      manifest = manifest.replace(
        /(\s*<uses-permission android:name="android\.permission\.INTERNET" \/>)/,
        `$1\n    <uses-permission android:name="${permission}" />`,
      );
    }
  }

  // Android 10 and earlier need both to save received files in shared folders.
  if (!manifest.includes("android.permission.WRITE_EXTERNAL_STORAGE")) {
    manifest = manifest.replace(
      /(\s*<uses-permission android:name="android\.permission\.INTERNET" \/>)/,
      '$1\n    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />',
    );
  }
  if (!manifest.includes("android:requestLegacyExternalStorage")) {
    manifest = manifest.replace(
      /<application\b/,
      '<application\n        android:requestLegacyExternalStorage="true"',
    );
  }

  // Android 12 reads the rules, and earlier versions read the other two. See the file of the rules.
  if (!manifest.includes("android:dataExtractionRules")) {
    manifest = manifest
      .replace(/\s*android:(?:allowBackup|fullBackupContent)="[^"]*"/g, "")
      .replace(
        /<application\b/,
        '<application\n        android:allowBackup="false"\n        android:dataExtractionRules="@xml/data_extraction_rules"\n        android:fullBackupContent="false"',
      );
  }

  // The notification plugin restores scheduled notifications at boot, and Dukto has none. Without
  // this, Android starts the Dukto process at every restart for nothing.
  if (!manifest.includes("xmlns:tools=")) {
    manifest = manifest.replace(
      /<manifest\b/,
      '<manifest xmlns:tools="http://schemas.android.com/tools"',
    );
  }
  if (!manifest.includes("android.permission.RECEIVE_BOOT_COMPLETED")) {
    manifest = manifest.replace(
      /(\s*<uses-permission android:name="android\.permission\.INTERNET" \/>)/,
      '$1\n    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" tools:node="remove" />',
    );
  }
  if (!manifest.includes("app.tauri.notification.LocalNotificationRestoreReceiver")) {
    manifest = manifest.replace(
      /(\s*)<\/application>/,
      `

        <receiver
            android:name="app.tauri.notification.LocalNotificationRestoreReceiver"
            tools:node="remove" />$1</application>`,
    );
  }

  if (!manifest.includes('android:name=".BackgroundService"')) {
    manifest = manifest.replace(
      /(\s*)<\/application>/,
      `

        <service
            android:name=".BackgroundService"
            android:exported="false"
            android:foregroundServiceType="connectedDevice" />$1</application>`,
    );
  }

  manifest = manifest
    .replace(
      /\s*<!-- AndroidTV support -->\s*<uses-feature[^>]*android\.software\.leanback[^>]*\/>/g,
      "",
    )
    .replace(
      /\s*<!-- AndroidTV support -->\s*<category android:name="android\.intent\.category\.LEANBACK_LAUNCHER" \/>/g,
      "",
    );

  requireMatch(
    manifest,
    /android\.permission\.INTERNET/,
    "Android manifest lost INTERNET permission",
  );
  for (const permission of permissions) {
    requireMatch(
      manifest,
      new RegExp(`<uses-permission android:name="${permission.replaceAll(".", "\\.")}" />`),
      `Missing ${permission}`,
    );
  }
  requireMatch(
    manifest,
    /<uses-permission android:name="android\.permission\.RECEIVE_BOOT_COMPLETED" tools:node="remove" \/>/,
    "Dukto must not ask to start at boot",
  );
  requireMatch(
    manifest,
    /<receiver\s+android:name="app\.tauri\.notification\.LocalNotificationRestoreReceiver"\s+tools:node="remove" \/>/,
    "Dukto must not start at boot",
  );
  requireMatch(
    manifest,
    /<service\s+android:name="\.BackgroundService"\s+android:exported="false"\s+android:foregroundServiceType="connectedDevice" \/>/,
    "The background service must be private and of the connectedDevice type",
  );
  requireMatch(
    manifest,
    /<uses-permission android:name="android\.permission\.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" \/>/,
    "Storage permission must stop at Android 10",
  );
  requireMatch(
    manifest,
    /<application\s[^>]*android:requestLegacyExternalStorage="true"/,
    "Android 10 must use shared folders directly",
  );
  requireMatch(
    manifest,
    /<application\s[^>]*android:allowBackup="false"\s+android:dataExtractionRules="@xml\/data_extraction_rules"\s+android:fullBackupContent="false"/,
    "A backup must not copy the identity of Dukto to another device",
  );
  if (manifest.includes("LEANBACK_LAUNCHER") || manifest.includes("android.software.leanback")) {
    throw new Error("Android TV declarations were not removed");
  }

  await writeFile(manifestPath, manifest, "utf8");
}

async function configureMainActivity() {
  const javaRoot = path.join(appRoot, "src", "main", "java");
  const activityPath = await findFile(javaRoot, "MainActivity.kt");
  if (!activityPath) throw new Error(`MainActivity.kt was not found under ${javaRoot}`);

  const current = await readFile(activityPath, "utf8");
  const packageMatch = current.match(/^package\s+([\w.]+)/m);
  if (!packageMatch) throw new Error("Could not read the Android package from MainActivity.kt");

  const source = `package ${packageMatch[1]}

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var multicastLock: WifiManager.MulticastLock? = null
  private var page: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    page = webView
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // Before every other callback, so that this one only runs when no other wants the event.
    stayOpenAfterBack()
    super.onCreate(savedInstanceState)
    warnAboutOldWebView()
    keepContentVisible()
    // Does nothing at the first start, when no page has told its theme yet.
    matchBarsToPage()

    val wifiManager = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    multicastLock = wifiManager.createMulticastLock("dukto-mdns").apply {
      setReferenceCounted(false)
      acquire()
    }
  }

  // Closing the activity ends the whole process, and Android records that as a crash. So going back
  // from the first screen leaves Dukto behind the other apps, as the Home button does.
  private fun stayOpenAfterBack() {
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          // Tauri asks this once, when the page adds a step. For a menu that opens at the press of a
          // mouse, the answer is still no then, and the menu would stay open behind the other apps.
          val webView = page
          if (webView != null && webView.canGoBack()) {
            webView.goBack()
            return
          }
          // The WebView skips a step that the page added before any touch, as the one of a question
          // that opens by itself. The page can still take it back.
          if (webView != null && webView.copyBackForwardList().currentIndex > 0) {
            webView.evaluateJavascript("history.back()", null)
            return
          }
          // True: also when another window is under this one. Android 10 keeps the permission question
          // there when the process ended with it open.
          if (moveTaskToBack(true)) return
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
        }
      },
    )
  }

  // Android does not resize edge-to-edge windows for the keyboard, which would cover bottom sheets.
  // With an older WebView, the bars would cover them too, so the page gets only the space between.
  private fun keepContentVisible() {
    // Android 10 and earlier report the size of the keyboard only in this mode.
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    val pageKnowsSystemBars = pageKnowsSystemBars()
    val content = findViewById<View>(android.R.id.content)
    // The bars have no background of their own, and the window has the color of the splash.
    if (!pageKnowsSystemBars) content.setBackgroundResource(R.color.dukto_page_background)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      if (!pageKnowsSystemBars) {
        val covered = insets.getInsets(
          WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
        )
        view.setPadding(covered.left, covered.top, covered.right, maxOf(covered.bottom, keyboard))
        return@setOnApplyWindowInsetsListener WindowInsetsCompat.CONSUMED
      }
      view.setPadding(0, 0, 0, keyboard)
      if (keyboard == 0) return@setOnApplyWindowInsetsListener insets
      // The page now ends at the keyboard, so it must not reserve space for the bars below it.
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      WindowInsetsCompat.Builder(insets)
        .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
        .setInsets(
          WindowInsetsCompat.Type.systemBars(),
          Insets.of(bars.left, bars.top, bars.right, 0),
        )
        .build()
    }
  }

  override fun onDestroy() {
    multicastLock?.let { lock ->
      if (lock.isHeld) lock.release()
    }
    multicastLock = null
    super.onDestroy()
  }
}
`;

  await writeFile(activityPath, source, "utf8");
  for (const file of [...kotlinFiles, ...backgroundKotlinFiles, ...systemBarsKotlinFiles]) {
    await cp(path.join(sourceKotlinPath, file), path.join(path.dirname(activityPath), file), {
      force: true,
    });
  }
}

async function configureIcons() {
  await cp(sourceIconsPath, generatedResourcesPath, { recursive: true, force: true });
}

// The status bar only uses the shape, so the launcher icon would become a filled square.
async function configureNotificationIcon() {
  const logo = await readFile(logoPath, "utf8");
  const paths = [...logo.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
  if (paths.length === 0) throw new Error(`No paths were found in ${logoPath}`);
  const shapes = paths.map(
    (data) => `    <path
        android:fillColor="#FFFFFFFF"
        android:fillType="evenOdd"
        android:pathData="${data}" />`,
  );
  await writeFile(
    path.join(generatedResourcesPath, "drawable", "ic_notification.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
${shapes.join("\n")}
</vector>
`,
    "utf8",
  );
}

async function configureResources() {
  await cp(sourceResourcesPath, generatedResourcesPath, { recursive: true, force: true });

  let strings = await readFile(stringsPath, "utf8");
  strings = strings
    .replace(
      /<string name="app_name">[^<]*<\/string>/,
      `<string name="app_name">${androidDisplayName}</string>`,
    )
    .replace(
      /<string name="main_activity_title">[^<]*<\/string>/,
      `<string name="main_activity_title">${androidDisplayName}</string>`,
    );
  requireMatch(
    strings,
    /<string name="app_name">Dukto Share<\/string>/,
    "Android app label must be Dukto Share",
  );
  requireMatch(
    strings,
    /<string name="main_activity_title">Dukto Share<\/string>/,
    "Android activity title must be Dukto Share",
  );
  await writeFile(stringsPath, strings, "utf8");

  const themePaths = [
    path.join(generatedResourcesPath, "values", "themes.xml"),
    path.join(generatedResourcesPath, "values-night", "themes.xml"),
  ];

  for (const themePath of themePaths) {
    let theme = await readFile(themePath, "utf8");
    if (!theme.includes("android:windowBackground")) {
      theme = theme.replace(
        /(<style name="Theme\.dukto"[^>]*>)/,
        '$1\n        <item name="android:windowBackground">@drawable/splash_screen</item>',
      );
    }

    requireMatch(
      theme,
      /<item name="android:windowBackground">@drawable\/splash_screen<\/item>/,
      `Android theme at ${themePath} is missing the Dukto splash background`,
    );
    await writeFile(themePath, theme, "utf8");
  }
}

async function configureSigning() {
  let gradle = await readFile(gradlePath, "utf8");
  if (!gradle.includes("DUKTO_ANDROID_UPLOAD_KEYSTORE")) {
    gradle = gradle
      .replace(
        /(val tauriProperties = Properties\(\)\.apply \{[\s\S]*?^\})/m,
        `$1

val duktoUploadKeystore = System.getenv("DUKTO_ANDROID_UPLOAD_KEYSTORE")
val duktoUploadKeyAlias = System.getenv("DUKTO_ANDROID_UPLOAD_KEY_ALIAS")
val duktoUploadKeyPassword = System.getenv("DUKTO_ANDROID_UPLOAD_KEY_PASSWORD")
val duktoUploadStorePassword = System.getenv("DUKTO_ANDROID_UPLOAD_STORE_PASSWORD")
val duktoUploadSigningConfigured = listOf(
    duktoUploadKeystore,
    duktoUploadKeyAlias,
    duktoUploadKeyPassword,
    duktoUploadStorePassword,
).all { !it.isNullOrBlank() }`,
      )
      .replace(
        /(\s+buildTypes \{)/,
        `
    signingConfigs {
        if (duktoUploadSigningConfigured) {
            create("release") {
                storeFile = file(duktoUploadKeystore!!)
                storePassword = duktoUploadStorePassword
                keyAlias = duktoUploadKeyAlias
                keyPassword = duktoUploadKeyPassword
            }
        }
    }
$1`,
      )
      .replace(
        /(getByName\("release"\) \{)/,
        `$1
            if (duktoUploadSigningConfigured) {
                signingConfig = signingConfigs.getByName("release")
            }`,
      );
  }

  requireMatch(
    gradle,
    /DUKTO_ANDROID_UPLOAD_KEYSTORE/,
    "Android Gradle configuration is missing upload signing support",
  );
  await writeFile(gradlePath, gradle, "utf8");

  if (requireSigning) {
    const variables = [
      "DUKTO_ANDROID_UPLOAD_KEYSTORE",
      "DUKTO_ANDROID_UPLOAD_KEY_ALIAS",
      "DUKTO_ANDROID_UPLOAD_KEY_PASSWORD",
      "DUKTO_ANDROID_UPLOAD_STORE_PASSWORD",
    ];
    const missing = variables.filter((variable) => !process.env[variable]);
    if (missing.length > 0) {
      throw new Error(`Android release signing requires: ${missing.join(", ")}`);
    }
  }
}

async function configureSdk() {
  const gradle = await readFile(gradlePath, "utf8");
  requireMatch(gradle, /compileSdk\s*=\s*37\b/, "Android compileSdk must be 37");
  const targetSdk = /^(\s*targetSdk\s*=\s*)(?:36|37)(?=\s*$)/m;
  requireMatch(gradle, targetSdk, "Android targetSdk must be 36 or 37 before configuration");
  const minSdk = /^(\s*minSdk\s*=\s*)\d+(?=\s*$)/m;
  requireMatch(gradle, minSdk, "Android minSdk was not found");
  // Tauri uses a class that only exists from Android 8 (API 26), so older versions cannot start.
  // Keep LAN discovery available on Android 17 until the app handles local network permission.
  await writeFile(
    gradlePath,
    gradle
      .replace(targetSdk, (_, assignment) => `${assignment}36`)
      .replace(minSdk, (_, assignment) => `${assignment}26`),
    "utf8",
  );
}

await configureManifest();
await configureMainActivity();
await configureIcons();
await configureResources();
await configureNotificationIcon();
await configureSigning();
await configureSdk();

console.log("Android project configured for Dukto.");
