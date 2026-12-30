import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repository, "scripts", "configure-android.mjs");

/** Reads a file that is copied from the repository. Git can write its lines with another end on Windows. */
const readLines = async (file) => (await readFile(file, "utf8")).replaceAll("\r\n", "\n");

/** The parts of the project that Tauri generates and the script changes. */
const generated = {
  "AndroidManifest.xml": `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />

    <application
        android:icon="@mipmap/ic_launcher">
        <activity android:name=".MainActivity" android:exported="true">
        </activity>
    </application>
</manifest>
`,
  "java/app/dukto/MainActivity.kt": "package app.dukto\n\nclass MainActivity : TauriActivity()\n",
  "res/values/strings.xml": `<resources>
    <string name="app_name">dukto</string>
    <string name="main_activity_title">dukto</string>
</resources>
`,
  "res/values/themes.xml":
    '<resources>\n    <style name="Theme.dukto" parent="Base">\n    </style>\n</resources>\n',
  "res/values-night/themes.xml":
    '<resources>\n    <style name="Theme.dukto" parent="Base">\n    </style>\n</resources>\n',
};

const gradle = `val tauriProperties = Properties().apply {
}

android {
    compileSdk = 37
    defaultConfig {
        minSdk = 24
        targetSdk = 36
    }
    buildTypes {
        getByName("release") {
        }
    }
}
`;

let root;
let main;

async function write(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

function configure() {
  const result = spawnSync("node", [script], { cwd: root, encoding: "utf8" });
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

const manifest = () => readFile(path.join(main, "AndroidManifest.xml"), "utf8");

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "dukto-android-"));
  const app = path.join(root, "src-tauri", "gen", "android", "app");
  main = path.join(app, "src", "main");
  for (const [file, content] of Object.entries(generated)) {
    await write(path.join(main, file), content);
  }
  await mkdir(path.join(main, "res", "drawable"), { recursive: true });
  await write(path.join(app, "build.gradle.kts"), gradle);
  await mkdir(path.join(root, "src-tauri", "icons"), { recursive: true });
  for (const folder of ["src-tauri/icons/android", "src-tauri/android"]) {
    await cp(path.join(repository, folder), path.join(root, folder), { recursive: true });
  }
  await symlink(path.join(repository, "src"), path.join(root, "src"), "junction");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("Android project configuration", () => {
  test("declares what the background service needs, once", async () => {
    for (let round = 0; round < 2; round += 1) {
      const { ok, output } = configure();
      expect(output).toContain("Android project configured for Dukto.");
      expect(ok).toBe(true);
      const xml = await manifest();
      for (const name of [
        "CHANGE_WIFI_MULTICAST_STATE",
        "FOREGROUND_SERVICE",
        "FOREGROUND_SERVICE_CONNECTED_DEVICE",
        "WAKE_LOCK",
      ]) {
        const declaration = `<uses-permission android:name="android.permission.${name}" />`;
        expect(xml.split(declaration)).toHaveLength(2);
      }
      const services = xml.match(/<service[^>]*>/g) ?? [];
      expect(services).toHaveLength(1);
      expect(services[0]).toContain('android:name=".BackgroundService"');
      expect(services[0]).toContain('android:exported="false"');
      expect(services[0]).toContain('android:foregroundServiceType="connectedDevice"');
    }
  });

  test("adds the service permission even when only the longer name is there", async () => {
    // Mutation captured: matching without the quotes takes the longer name for the shorter one.
    const file = path.join(main, "AndroidManifest.xml");
    const longer =
      '    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />\n';
    await writeFile(
      file,
      (await manifest()).replace("\n    <application", `${longer}\n    <application`),
    );
    expect(configure().ok).toBe(true);
    expect(await manifest()).toContain('"android.permission.FOREGROUND_SERVICE"');
  });

  test("does not start at boot, sync data, or ask to ignore battery limits", async () => {
    expect(configure().ok).toBe(true);
    const xml = await manifest();
    expect(xml).toMatch(/"android\.permission\.RECEIVE_BOOT_COMPLETED" tools:node="remove"/);
    expect(xml).toMatch(/LocalNotificationRestoreReceiver"\s+tools:node="remove"/);
    for (const unwanted of [
      'BOOT_COMPLETED" />',
      "FOREGROUND_SERVICE_DATA_SYNC",
      "dataSync",
      "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    ]) {
      expect(xml).not.toContain(unwanted);
    }
  });

  test("no backup copies the data of Dukto to another device", async () => {
    const file = path.join(main, "AndroidManifest.xml");
    await writeFile(
      file,
      (await manifest()).replace(
        "<application",
        '<application\n        android:allowBackup="true"',
      ),
    );
    for (let round = 0; round < 2; round += 1) {
      expect(configure().ok).toBe(true);
      const xml = await manifest();
      expect(xml.match(/android:allowBackup="[^"]*"/g)).toEqual(['android:allowBackup="false"']);
      expect(xml.split('android:fullBackupContent="false"')).toHaveLength(2);
      expect(xml.split('android:dataExtractionRules="@xml/data_extraction_rules"')).toHaveLength(2);
    }
    const rules = await readLines(path.join(main, "res/xml/data_extraction_rules.xml"));
    for (const way of ["cloud-backup", "device-transfer"]) {
      const section = rules.match(new RegExp(`<${way}>([\\s\\S]*?)</${way}>`))?.[1];
      // `root` has the identity, the settings, and the totals.
      for (const domain of ["root", "file", "database", "sharedpref", "external"]) {
        expect(section).toContain(`<exclude domain="${domain}" path="." />`);
      }
      expect(section).not.toContain("<include");
    }
  });

  test("rejects a background service with other attributes", async () => {
    const file = path.join(main, "AndroidManifest.xml");
    const exposed = '    <service android:name=".BackgroundService" android:exported="true" />\n';
    await writeFile(
      file,
      (await manifest()).replace("    </application>", `${exposed}    </application>`),
    );
    const { ok, output } = configure();
    expect(ok).toBe(false);
    expect(output).toContain("The background service must be private");
  });

  test("copies the native files and draws the notification icon", async () => {
    expect(configure().ok).toBe(true);
    for (const file of [
      "BackgroundPlugin.kt",
      "BackgroundService.kt",
      "DestinationPlugin.kt",
      "SystemBarsPlugin.kt",
    ]) {
      const copy = await readFile(path.join(main, "java", "app", "dukto", file), "utf8");
      expect(copy).toBe(
        await readFile(path.join(repository, "src-tauri", "android", file), "utf8"),
      );
    }
    const icon = await readFile(path.join(main, "res", "drawable", "ic_notification.xml"), "utf8");
    expect(icon.match(/android:pathData="M/g)).toHaveLength(2);
  });

  test("going back from the first screen never ends Dukto", async () => {
    expect(configure().ok).toBe(true);
    const activity = await readFile(path.join(main, "java/app/dukto/MainActivity.kt"), "utf8");
    // Registered before the others, so it only runs when no other wants the event.
    expect(activity).toMatch(/stayOpenAfterBack\(\)\s*super\.onCreate\(savedInstanceState\)/);
    const back = activity.match(/private fun stayOpenAfterBack\(\) \{([\s\S]*?)\n {2}\}\n/)?.[1];
    // Neither the Android version nor the background option may skip it.
    expect(back?.trim()).toStartWith("onBackPressedDispatcher.addCallback(");
    // First what is open on the page, because Tauri can miss it with a mouse. Then the task, with
    // true, or a window left under Dukto makes Back close it.
    expect(back).toMatch(
      /handleOnBackPressed\(\) \{\s*(?:\/\/[^\n]*\s*)*val webView = page\s+if \(webView != null && webView\.canGoBack\(\)\) \{\s+webView\.goBack\(\)\s+return\s+\}\s+(?:\/\/[^\n]*\s*)*if \(webView != null && webView\.copyBackForwardList\(\)\.currentIndex > 0\) \{\s+webView\.evaluateJavascript\("history\.back\(\)", null\)\s+return\s+\}\s+(?:\/\/[^\n]*\s*)*if \(moveTaskToBack\(true\)\) return\n/,
    );
    expect(activity).toMatch(
      /override fun onWebViewCreate\(webView: WebView\) \{\s+super\.onWebViewCreate\(webView\)\s+page = webView\s+\}/,
    );
  });

  test("with an older WebView, the page gets only the space between the system bars", async () => {
    expect(configure().ok).toBe(true);
    const activity = await readFile(path.join(main, "java/app/dukto/MainActivity.kt"), "utf8");
    const older = activity.match(/if \(!pageKnowsSystemBars\) \{([\s\S]*?)\n {6}\}\n/)?.[1];
    expect(older).toContain("Type.systemBars() or WindowInsetsCompat.Type.displayCutout()");
    expect(older).toContain(
      "view.setPadding(covered.left, covered.top, covered.right, maxOf(covered.bottom, keyboard))",
    );
    // Consumed, or the page would reserve the space of a camera cutout again.
    expect(older).toContain("WindowInsetsCompat.CONSUMED");
    expect(activity).toContain(
      "if (!pageKnowsSystemBars) content.setBackgroundResource(R.color.dukto_page_background)",
    );
    // Without it, Android 10 and earlier hide the size of the keyboard, which covers the fields.
    expect(activity).toContain(
      "window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)",
    );
    expect(activity).toContain("val pageKnowsSystemBars = pageKnowsSystemBars()");
    expect(activity).toMatch(/warnAboutOldWebView\(\)\s+keepContentVisible\(\)/);

    const check = await readFile(path.join(main, "java/app/dukto/WebViewCheck.kt"), "utf8");
    expect(check).toContain("FIRST_VERSION_WITH_SYSTEM_BARS = 140");
    expect(check).toContain('Regex("""Chrome/(\\d+)""")');
    expect(check).toContain(
      "(chromiumVersion() ?: FIRST_VERSION_WITH_SYSTEM_BARS) >= FIRST_VERSION_WITH_SYSTEM_BARS",
    );
  });

  test("the bars take the theme of the page, also after Android recreates the activity", async () => {
    expect(configure().ok).toBe(true);
    const activity = await readFile(path.join(main, "java/app/dukto/MainActivity.kt"), "utf8");
    // After the background of the system, which it replaces.
    expect(activity).toMatch(
      / {4}keepContentVisible\(\)\n(?: {4}\/\/[^\n]*\n)* {4}matchBarsToPage\(\)\n/,
    );

    const plugin = await readLines(path.join(main, "java/app/dukto/SystemBarsPlugin.kt"));
    const match = plugin.match(
      /fun AppCompatActivity\.matchBarsToPage\(\) \{([\s\S]*?)\n\}\n/,
    )?.[1];
    // Before the page tells its theme, the colors of the system stay.
    expect(match).toContain("val dark = pageIsDark ?: return");
    // One style for each bar.
    expect(match?.match(/SystemBarStyle\.auto\([^)]*\) \{ dark \}/g)).toHaveLength(2);
    expect(match).toMatch(
      /if \(!pageKnowsSystemBars\(\)\) \{\s*findViewById<View>\(android\.R\.id\.content\)\.setBackgroundColor\(pageBackground\(dark\)\)/,
    );
    // The activity of the constructor may be gone.
    expect(plugin).toContain("PluginManager.activity?.matchBarsToPage()");
    expect(plugin).toContain("pageIsDark = invoke.parseArgs(SetThemeArgs::class.java).dark");
  });

  test("opens the destination folder and the notification settings of the system", async () => {
    expect(configure().ok).toBe(true);
    const kotlin = (file) => readLines(path.join(main, "java/app/dukto", file));
    const command = (source, name) =>
      source.match(new RegExp(`@Command\\n  fun ${name}\\([\\s\\S]*?\\n  \\}\\n`))?.[0];

    const destination = await kotlin("DestinationPlugin.kt");
    const folder = command(destination, "openDirectory");
    expect(folder).toContain(
      "setDataAndType(externalStorageUri(directory), DocumentsContract.Document.MIME_TYPE_DIR)",
    );
    // The list of downloads replaces only the Download folder.
    expect(folder).toMatch(
      /if \(directory != downloads\.canonicalFile\) throw error\s+current\.startActivity\(Intent\(DownloadManager\.ACTION_VIEW_DOWNLOADS\)\)/,
    );

    // Nothing here runs Kotlin, so the two formats of the address are fixed as they are written.
    const conversion = (name) =>
      destination.match(new RegExp(`private fun ${name}\\([\\s\\S]*?\\n  \\}\\n`))?.[0];
    const address = conversion("externalStorageUri");
    expect(address).toContain(
      "val primary = Environment.getExternalStorageDirectory().canonicalFile",
    );
    expect(address).toMatch(
      /if \(directory\.startsWith\(primary\)\) \{\s+"primary:\$\{directory\.toRelativeString\(primary\)\}"\s+\} else \{/,
    );
    expect(address).toContain(
      'val parts = directory.path.removePrefix("/storage/").split("/", limit = 2)',
    );
    expect(address).toMatch(
      /if \(!directory\.startsWith\("\/storage\/"\) \|\| parts\[0\] == "emulated"\) \{\s+throw /,
    );
    expect(address).toMatch(
      /\}\s+"\$\{parts\[0\]\}:\$\{parts\.getOrNull\(1\)\.orEmpty\(\)\}"\s+\}/,
    );
    expect(address).toContain("buildDocumentUri(EXTERNAL_STORAGE_AUTHORITY, documentId)");
    // The way there, from the folder that the person picks to the path in Settings.
    const chosen = conversion("resolveExternalStoragePath");
    expect(chosen).toMatch(
      /if \(volume\.equals\("primary", ignoreCase = true\)\) \{\s+Environment\.getExternalStorageDirectory\(\)\s+\} else \{\s+File\("\/storage", volume\)\s+\}/,
    );
    expect(chosen).toContain("if (relativePath.isEmpty()) root else File(root, relativePath)");

    const settings = command(await kotlin("BackgroundPlugin.kt"), "openNotificationSettings");
    expect(settings).toContain("Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)");
    expect(settings).toContain("putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)");

    for (const source of [folder, settings]) {
      // The activity of the constructor may be gone.
      expect(source).toContain("PluginManager.activity ?: throw");
      expect(source).not.toMatch(/[^.\w]activity\.startActivity/);
      expect(source).toContain("invoke.reject(");
    }
  });

  test("no comment of an Android resource has two hyphens, which stops the build", async () => {
    const resources = path.join(repository, "src-tauri/android/res");
    const files = (await readdir(resources, { recursive: true })).filter((file) =>
      file.endsWith(".xml"),
    );
    expect(files).toContain(path.join("values", "dukto_colors.xml"));
    for (const file of files) {
      const xml = await readFile(path.join(resources, file), "utf8");
      for (const [, comment] of xml.matchAll(/<!--([\s\S]*?)-->/g))
        expect(comment).not.toContain("--");
    }
  });

  test("the bars have the background of the page in both themes", async () => {
    const css = await readFile(path.join(repository, "src", "styles", "solid-ui.css"), "utf8");
    const pages = [...css.matchAll(/--background: ([\d.]+) ([\d.]+)% ([\d.]+)%;/g)].map((match) => {
      const [hue, saturation, light] = match.slice(1).map(Number);
      const range = (saturation / 100) * Math.min(light / 100, 1 - light / 100);
      const channel = (offset) => {
        const k = (offset + hue / 30) % 12;
        const value = light / 100 - range * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(value * 255);
      };
      return [0, 8, 4].map(channel);
    });
    expect(pages).toHaveLength(2);
    for (const [index, folder] of ["values", "values-night"].entries()) {
      const file = path.join(repository, "src-tauri/android/res", folder, "dukto_colors.xml");
      const hex = (await readFile(file, "utf8")).match(/dukto_page_background">#(\w{6})</)?.[1];
      expect(hex?.match(/../g)?.map((pair) => Number.parseInt(pair, 16))).toEqual(pages[index]);
    }
  });

  test("keeps target SDK 36", async () => {
    expect(configure().ok).toBe(true);
    const file = path.join(root, "src-tauri", "gen", "android", "app", "build.gradle.kts");
    expect(await readFile(file, "utf8")).toMatch(/targetSdk = 36\n/);
  });
});
