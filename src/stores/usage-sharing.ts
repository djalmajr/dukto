import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";

export interface UsageSharing {
  ask: boolean;
  enabled: boolean;
}

const [usageSharing, setUsageSharingSignal] = createSignal<UsageSharing | undefined>(undefined);
let loading: Promise<void> | null = null;

/** Reads the saved answer. A failed read leaves the value unknown. */
export function loadUsageSharing(): Promise<void> {
  if (loading) return loading;
  const request = invoke<UsageSharing>("get_usage_sharing")
    .then((value) => {
      setUsageSharingSignal(value);
    })
    .catch(() => {
      setUsageSharingSignal(undefined);
    });
  loading = request;
  void request.finally(() => {
    if (loading === request) loading = null;
  });
  return request;
}

/** Saves an answer and shows what the native side saved. A failure keeps the old value. */
export async function setUsageSharing(enabled: boolean): Promise<UsageSharing> {
  const value = await invoke<UsageSharing>("set_usage_sharing", { enabled });
  setUsageSharingSignal(value);
  return value;
}

export { usageSharing };
