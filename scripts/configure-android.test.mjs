import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repository, "scripts", "configure-android.mjs");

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
	test("removes the start at boot, once", async () => {
		for (let round = 0; round < 2; round += 1) {
			const { ok, output } = configure();
			expect(output).not.toContain("Error");
			expect(ok).toBe(true);
			const xml = await manifest();
			expect(
				xml.match(/"android\.permission\.RECEIVE_BOOT_COMPLETED" tools:node="remove"/g),
			).toHaveLength(1);
			expect(xml.match(/LocalNotificationRestoreReceiver"\s+tools:node="remove"/g)).toHaveLength(1);
			expect(xml.match(/xmlns:tools=/g)).toHaveLength(1);
			expect(xml).not.toContain('BOOT_COMPLETED" />');
		}
	});
});
