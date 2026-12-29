import { listen } from "@tauri-apps/api/event";
import { platform } from "@tauri-apps/plugin-os";
import { createSignal } from "solid-js";
import { getLocalNetworkDenied } from "~/helpers/tauri";

const [localNetworkDenied, setLocalNetworkDenied] = createSignal(false);

/** Only iOS asks for this permission, and only there the event and the command exist. */
function asksForLocalNetwork() {
  try {
    return platform() === "ios";
  } catch {
    return false;
  }
}

async function followLocalNetwork() {
  if (!asksForLocalNetwork()) return;
  // iOS can answer before or after the page loads. An event is newer than the value read here.
  let changed = false;
  await listen<boolean>("local-network:denied", ({ payload }) => {
    changed = true;
    setLocalNetworkDenied(payload);
  });
  const denied = await getLocalNetworkDenied();
  if (!changed) setLocalNetworkDenied(denied);
}

export const localNetworkReady = followLocalNetwork().catch((error) => {
  console.error("Could not read the local network permission", error);
});

/** Whether iOS keeps Dukto from finding devices. `false` also while the person has not answered. */
export { localNetworkDenied };
