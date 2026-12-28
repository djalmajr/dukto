# Validation

The delivery contract of a change to Dukto. Run the required items on the exact commit and report one result for each item.

## Scope

This applies to every change to the app, the command-line tool, the shared crates, and the repository scripts. It adds to the CI checks and the review and does not replace them. A change that only touches the website also needs the website commands in the [development guide](docs/guides/development.md).

## Preconditions

Check each one first and record the version. A missing precondition makes the item that needs it BLOCKED.

- Bun: `bun --version`. CI uses 1.4.0. With Bun 1.4.4 and 1.5.0, `remote-session-status.test.ts` fails.
- Node.js: `node --version`. The end-to-end tests need 24.8 or newer, or 22.22.3 or newer on 22.
- Dependencies: `bun install --frozen-lockfile`.
- Route types: `src/routeTree.gen.ts` exists. `bun run vite:build` creates it.
- For native changes, the stable Rust toolchain and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

## Test layers

- unit: `bun run test`
- integration: manual: the CI jobs `validate` and `Desktop` run the `cargo test` commands in `.github/workflows/ci.yml`: on Linux for a pull request to a release that can affect them, and also on Windows and macOS for one to `main` that is ready for review
- contract: n/a: the app publishes no API for other projects. The Rust tests of the transfer header check compatibility with older versions.
- e2e: `bun run test:e2e` on macOS or Linux, on a computer with a screen. It covers a few flows so far. The [coverage map](docs/ux/coverage/README.md) lists the criteria that still need a test, and people follow the [manual UI tests](docs/guides/manual-ui-tests.md) for them.
- mutation: n/a: the project has no mutation tool. `bun run test:tear` replays the failures of 20 planted defects.
- design: manual: compare the changed screens with `DESIGN.md` in both themes, on desktop and touch sizes

## When to run what

- **A pull request to a release branch** needs what the change affects, and the review:
  - Always: `bun run lint`, `bun run test`, `bun run ux:audit`, `bun run test:tear`, and the compilation of the app. They take about a minute, except the compilation, which CI does.
  - Native tests: the tests of the changed module and of the code that uses it, run by name on your computer. CI runs all of them on Linux, unless `scripts/affected-checks.mjs` finds that no changed file can reach them.
  - Tests of the app: `bun run test:e2e <file>` for each file of `tests/e2e` that covers the changed screen.
- **The end of the release** needs everything, once, on the final content: all the items below. The signal is the pull request of the release to `main` leaving draft. Only this run allows the merge to `main`, the tag, and the publication. In a draft, GitHub shows the skipped jobs as green, so confirm that the run of the final commit exists.
- **A pull request to `main` without a release branch** also needs everything.
- **If the last run fails,** run only the failed test on the merges of the release, half of them at a time, until you find the change that broke it.

These changes always need every test, also before the end of the release: dependencies and lockfiles, the workflows in `.github`, the build configuration, and the code that the tests share.

Approximate times: `validate` 7 minutes and `Desktop` on Linux 9 minutes, and about 5 minutes of each are native tests. All the tests of the app take several minutes on a computer with a screen.

These tests depend on time, ports, or the network, so run them again at the end of the release: `src-tauri/src/discovery`, `src-tauri/src/internet`, `src-tauri/src/transfer`, and `tests/e2e`.

No automatic test covers these parts. A person checks them on real devices before the publication: the transfers between different systems, a phone on a mobile network, the notifications and permissions of each system, the camera that reads an invitation, and the installed packages.

## Items

1. Format, lint, and types (required): `bun run lint`. Evidence: the output and exit code 0.
2. Unit tests (required): `bun run test`. Evidence: the totals, with 0 failures.
3. Usage catalog (required): `bun run ux:audit`. Evidence: the line with the totals and exit code 0.
4. Order of transfer events (required when `src/routes/-stores/transfers.ts`, `src/helpers/tauri.ts`, the send commands, or the way `TransferServer` handles answers change): `bun run test:tear`. Evidence: every replay and the search pass.
5. Native tests (required when Rust code changes): the CI jobs `validate` and `Desktop` on Linux. A pull request to `main` also needs `Desktop` on Windows and macOS and `desktop-update-guard`, and a skipped job does not count. Evidence: the link to the green run on the commit.
6. Discovery on a real network (required when `src-tauri/src/discovery` changes): CI skips the tests that need multicast, so run the discovery tests on a computer with a network. Evidence: the test output.
7. Two devices (required when a transfer, the native file dialogs, or the window behavior change): the matching part of the [manual UI tests](docs/guides/manual-ui-tests.md). Evidence: the direction, the case, and the observed result.
8. End-to-end tests (required when the receive dialog, Settings, the app startup, or `tests/e2e` change): `bun run test:e2e`. Evidence: the totals, with 0 failures, and the version of the operating system.
9. Flows (required when something that a person sees or does changes): the changed flows in [docs/ux](docs/ux/README.md), with their criteria and coverage lines in the same change. Evidence: the names of the flows and the tests that were added.

## Evidence

Paste the real output with its exit code. Name every value that was removed, such as a device name or an address. Do not add files, invitations, or names of real people. Keep the evidence in the pull request.

## Results

- PASS: ran and passed.
- FAIL: ran and failed.
- NOT RUN: could run, and did not.
- BLOCKED: a precondition is missing. The item names which one.

The overall result is the worst of the item results, in this order: FAIL, BLOCKED, NOT RUN, PASS. A required item that is not PASS forbids an overall PASS. A command that exits with 0 without running a test is NOT RUN.

## What this does not prove

- That the app works on a platform where nobody opened it. Most checks run without a window.
- That notifications, permissions, the tray, file dialogs, and links work with the real system. Only item 7 covers part of them.
- That the public relay and invitation service work. The tests that use them are ignored by default.
- That a criterion is really checked by the test in the map. The audit compares names only.
