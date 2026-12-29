import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const configureAndroid = readFileSync(new URL("./configure-android.mjs", import.meta.url), "utf8");

describe("Android debug build preparation", () => {
  test("copies the native Kotlin files before building an APK", () => {
    expect(packageJson.scripts["android:build:debug"]).toMatch(
      /^node scripts\/configure-android\.mjs && bunx tauri android build --debug --apk$/,
    );
    expect(configureAndroid).toContain("await configureMainActivity();");
    expect(configureAndroid).toContain('["DestinationPlugin.kt", "WebViewCheck.kt"]');
    expect(configureAndroid).toContain("warnAboutOldWebView()");
    // Mutation captured: without the keyboard inset, bottom sheets stay hidden behind the keyboard.
    expect(configureAndroid).toContain("keepContentVisible()");
    expect(configureAndroid).toContain("WindowInsetsCompat.Type.ime()");
  });

  test("translates every text of the old WebView warning", () => {
    const names = (folder: string) => {
      const file = new URL(`../src-tauri/android/res/${folder}/old_webview.xml`, import.meta.url);
      return [...readFileSync(file, "utf8").matchAll(/<string name="(\w+)">[^<]+</g)].map(
        (m) => m[1],
      );
    };
    expect(names("values")).toHaveLength(5);
    expect(names("values-es")).toEqual(names("values"));
    expect(names("values-pt")).toEqual(names("values"));
  });
});
