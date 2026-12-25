import { createSignal } from "solid-js";

export interface SettingToggle {
  /** Locale key of the message below the switch. */
  messageKey: () => string | null;
  pending: () => boolean;
  change: (enabled: boolean) => Promise<void>;
  clearMessage: () => void;
}

export function settingErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message === "tray unavailable" ? "trayUnavailable" : "operationFailed";
}

/**
 * Runs one change at a time. The switch keeps showing the saved value, so a failed change needs no
 * undo. `save` may return the locale key of a message to show.
 */
export function createSettingToggle(
  save: (enabled: boolean) => Promise<string | null>,
): SettingToggle {
  const [messageKey, setMessageKey] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal(false);

  return {
    messageKey,
    pending,
    change: async (enabled) => {
      if (pending()) return;
      setPending(true);
      setMessageKey(null);
      try {
        setMessageKey(await save(enabled));
      } catch (error) {
        setMessageKey(settingErrorKey(error));
      } finally {
        setPending(false);
      }
    },
    clearMessage: () => setMessageKey(null),
  };
}
