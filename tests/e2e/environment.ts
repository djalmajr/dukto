import path from "node:path";
import process from "node:process";

export const root = path.join(import.meta.dirname, "../..");
const binaries = path.join(process.env.CARGO_TARGET_DIR ?? "src-tauri/target", "debug");
const extension = process.platform === "win32" ? ".exe" : "";

export const appPath = path.resolve(root, binaries, `dukto${extension}`);
export const cliPath = path.resolve(root, binaries, `dukto-cli${extension}`);

/** Where the test app receives. The installed app prefers 4242. */
export const quicPort = 24242;
