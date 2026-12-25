import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";

interface AndroidDestinationEvent {
  path: string | null;
  error: string | null;
}

/** iOS gives apps no folder choice, so the files always go to the folder of Dukto in the Files app. */
export function supportsDestinationSelection(currentPlatform: string): boolean {
  return currentPlatform !== "ios";
}

export async function pickDestinationDirectory(currentPlatform: string): Promise<string | null> {
  if (currentPlatform === "android") {
    return new Promise<string | null>((resolve, reject) => {
      let unlisten: (() => void) | undefined;
      void listen<AndroidDestinationEvent>("destination:selected", ({ payload }) => {
        unlisten?.();
        if (payload.error) reject(new Error(payload.error));
        else resolve(payload.path);
      })
        .then((stopListening) => {
          unlisten = stopListening;
          return invoke("open_destination_picker");
        })
        .catch((error) => {
          unlisten?.();
          reject(error);
        });
    });
  }

  const selected = await open({ directory: true, multiple: false });
  return Array.isArray(selected) ? (selected[0] ?? null) : selected;
}
