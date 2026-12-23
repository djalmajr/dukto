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
| To `release/<version>` | `validate` and the desktop tests on Linux |
| From the release to `main`, as a draft | The same |
| To `main`, ready for review | Everything, on Linux, Windows, and macOS |

Keep the pull request of the release as a draft while changes are still going in. Merge a pull request to `main` only when it contains the current `main` and every check passed on its last commit. Nothing is tested again after the merge.

GitHub deletes a merged branch and points the pull requests that still target it to `main`. Move or close them before you merge the release. If one changes its target to `main`, check that the Windows and macOS tests ran; if they did not, close it and open it again.

After the merge, create the tag `v<version>` on the merge commit.
