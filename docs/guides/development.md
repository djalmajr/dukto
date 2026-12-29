# Development Setup

## Prerequisites

- **Bun** for frontend dependencies, scripts, and tests.
- **Rust** stable toolchain, installed with rustup.
- Platform prerequisites required by Tauri. Linux builds require WebKitGTK and related system libraries; see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system.

## Install and run

Run these commands from the repository root:

~~~sh
bun install
bun run dev
~~~

The development command runs the Tauri desktop shell with the Vite frontend. Frontend changes hot-reload; Rust changes rebuild the native backend. For mobile platforms, use `bun run tauri ios dev` or `bun run tauri android dev`. The Android app requires Android 8.0 (API 26) or later. It also needs Android System WebView 108 or later, and asks the user to update an older version.

For focused interface iteration, keep deterministic state and validation in testable helpers, then validate the complete flow in the desktop or mobile shell. Use the real application for native dialogs, network transfers, operating-system integration, and final accessibility checks.

## End-to-end tests

~~~sh
bun run test:e2e
~~~

The command builds the interface, `dukto-cli`, and a test version of the desktop app, opens the app, and drives it through its window. It runs on macOS and Linux and needs Node.js 24.8 or newer, or 22.22.3 or newer on 22.

The test app stays apart from the Dukto that you use. The `e2e` Cargo feature and `src-tauri/tauri.e2e.conf.json` give it another identifier and window title, a private page storage, and a debugging bridge that listens only on this computer, on port 9523. The feature does not compile in release builds. `e2e.config.ts` sets these variables, and the test app does not start without the first three:

| Variable | Value |
| --- | --- |
| `DUKTO_E2E_QUIC_PORT` | The UDP port that receives transfers. The app stops if the port is in use. |
| `DUKTO_E2E_DATA_DIR` | The absolute path of the folder for the settings and the device identity |
| `DUKTO_E2E_DESTINATION_DIR` | The absolute path of the folder for received files |
| `DUKTO_E2E_DISCOVERY` | `off`, the default, neither announces the app nor looks for devices. `lan` uses the network. |

On macOS, the window stays almost entirely off the screen, in the bottom right corner, and never takes the focus. Keep the screen unlocked during the run, because macOS stops drawing the page of a locked screen. On Linux, the window opens on the current desktop and can take the focus.

Start the title of each test with the ID of its flow in the [usage catalog](../ux/README.md). The log of the builds and of the app is in `.tmp/e2e-tauri`.

The suite takes more than a minute, because one test waits for a request to expire. While you work on another test, run it alone with `bun run test:e2e --grep "<part of the title>"`.

A test cannot reach the tray menu. To open the window like **Open Dukto**, it sends the event `e2e:open-from-tray`, which only the test app listens to. The test app never becomes the active app, so the browser never draws the focus ring: check it by hand.

## Apple local network prompt

The local network prompt shown by iOS and macOS lives once in
`src-tauri/apple/`, as `<language>.lproj/InfoPlist.strings` for English,
Portuguese, and Spanish. The English text in those files matches the fallback
in `src-tauri/Info.ios.plist` and `src-tauri/Info.mas.plist`. Do not edit the
generated copies under `src-tauri/gen/apple`.

For iOS, `scripts/sync-ios-localizations.mjs` runs in the
`beforeBuildCommand` of `src-tauri/tauri.conf.json`. It copies the three files
into `src-tauri/gen/apple`, adds their `InfoPlist.strings` variant group to
`project.pbxproj`, and adds `pt` and `es` to `knownRegions`. It does nothing
when there is no iPhone project, and it stops the build when the project
exists but the expected structure is not there. A second run changes nothing.

For macOS, `src-tauri/tauri.macos.conf.json` uses `bundle.macOS.files` to
copy the same three files into `Contents/Resources/<language>.lproj/`.

With these files, iOS can offer a language for Dukto in its Settings. The prompt
always follows it. The app follows it only at the first opening, because it then
saves its own language, which a person changes in the Settings of Dukto.

## Build and validate

~~~sh
bun run build
bun run lint
bun run test
bun run site:check
bun run site:build
~~~

`bun run build` creates desktop bundles for the current platform. The site commands type-check and build the public website. Platform installers and signed updater artifacts are produced by the release workflow.

## Branches and pull requests

Each version has a branch named `release/<version>`, created from `main`. Open a pull request against the release branch in progress, not against `main`. An urgent or independent change can still go straight to `main`.

| Pull request | What CI runs |
| --- | --- |
| To `release/<version>` | On Linux: lint, the tests in TypeScript, and the compilation. The native tests too, unless `scripts/affected-checks.mjs` finds that no changed file can reach them |
| To `main`, as a draft | Nothing. GitHub shows the skipped jobs as green |
| To `main`, ready for review | Everything, on Linux, Windows, and macOS |

Keep the pull request of the release as a draft while changes are still going in. Merge a pull request to `main` only when it contains the current `main` and every check ran and passed on its last commit. [VALIDATION.md](../../VALIDATION.md) says what to run and when. Nothing is tested again after the merge.

GitHub deletes a merged branch and points the pull requests that still target it to `main`. Move or close them before you merge the release. If one changes its target to `main`, check that the Windows and macOS tests ran; if they did not, close it and open it again.

After the merge, create the tag `v<version>` on the merge commit.
