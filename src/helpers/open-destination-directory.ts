import { invoke } from "@tauri-apps/api/core";
import { createOpenOnce } from "./open-once";

export async function openDestinationDirectory(): Promise<void> {
  return invoke("open_destination_directory");
}

/** On a phone the folder covers the page, and a second tap would open it twice. */
export function createOpenDestination(platform: string): () => Promise<unknown> {
  return platform === "android" || platform === "ios"
    ? createOpenOnce(openDestinationDirectory)
    : openDestinationDirectory;
}
