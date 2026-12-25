import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { E2EConfig } from "e2e";
import { tauri } from "e2e-tauri";
import { appPath, quicPort, root } from "./tests/e2e/environment.ts";

const cargo = ["build", "--manifest-path", "src-tauri/Cargo.toml", "--locked"];

export default {
  projectId: "dukto",
  tests: "tests/e2e/**/*.e2e.ts",
  targets: [
    {
      name: "desktop",
      engine: tauri({
        bridgePort: 9523,
        expectedTitle: "Dukto (e2e)",
        ready:
          'location.href !== "about:blank" && document.readyState === "complete" && document.querySelector("header button") !== null',
        resetOnStart: true,
        startTimeoutMs: 1_800_000, // The first build is slow.
        app: {
          build: [
            { command: "bun", args: ["run", "vite:build"] },
            {
              command: "cargo",
              args: [...cargo, "--no-default-features", "--features", "cli", "--bin", "dukto-cli"],
            },
            {
              command: "cargo",
              args: [...cargo, "--features", "e2e", "--bin", "dukto"],
              env: {
                TAURI_CONFIG: readFileSync(
                  path.join(root, "src-tauri/tauri.e2e.conf.json"),
                  "utf8",
                ),
              },
            },
          ],
          command: appPath,
          // The tests read the English texts, whatever the language of the computer.
          args: process.platform === "darwin" ? ["-AppleLanguages", "(en)"] : [],
          env: ({ dataDir }) => {
            const destination = path.join(dataDir, "received");
            mkdirSync(destination);
            // No tray icon or notification for the person who uses this computer.
            writeFileSync(
              path.join(dataDir, "settings.json"),
              JSON.stringify({
                destination_dir: destination,
                notifications: false,
                run_in_background: false,
              }),
            );
            return {
              DUKTO_E2E_DATA_DIR: dataDir,
              DUKTO_E2E_DESTINATION_DIR: destination,
              DUKTO_E2E_QUIC_PORT: String(quicPort),
              LANGUAGE: "en",
            };
          },
        },
      }),
    },
  ],
} satisfies E2EConfig;
