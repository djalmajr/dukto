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
