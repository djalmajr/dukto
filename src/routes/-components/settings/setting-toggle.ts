import { createSignal } from "solid-js";

/** Locale key of the message for a change that waits for the permission of the system. */
export const BLOCKED_KEY = "notificationsBlocked";

export interface SettingToggle {
  /** Locale key of the message below the switch. */
  messageKey: () => string | null;
  /** Whether the last change stopped because the system does not allow notifications. */
  blocked: () => boolean;
  pending: () => boolean;
  change: (enabled: boolean) => Promise<void>;
  /**
   * Runs `open`, which shows the settings of the system, and keeps the change for `allowed`. The
   * permission is the same for every switch, so the `others` that are blocked keep theirs too.
   */
  leaveToAllow: (open: () => Promise<unknown>, others?: SettingToggle[]) => Promise<void>;
  /** Keeps the change for `allowed` when the system blocks it, or gives it up. */
  keep: (wanted: boolean) => void;
  /** The system allows notifications now: makes the change that was kept, if any. */
  allowed: () => Promise<void>;
  /** Forgets the message and the change that was kept. */
  reset: () => void;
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
  const [openFailed, setOpenFailed] = createSignal(false);
  const [pending, setPending] = createSignal(false);
  let kept = false;

  const blocked = () => messageKey() === BLOCKED_KEY;
  const keep = (wanted: boolean) => {
    kept = wanted && blocked();
  };
  const reset = () => {
    kept = false;
    setOpenFailed(false);
    setMessageKey(null);
  };
  const change = async (enabled: boolean) => {
    if (pending()) return;
    setPending(true);
    reset();
    try {
      setMessageKey(await save(enabled));
    } catch (error) {
      setMessageKey(settingErrorKey(error));
    } finally {
      setPending(false);
    }
  };

  return {
    messageKey: () => (openFailed() ? "operationFailed" : messageKey()),
    blocked,
    pending,
    change,
    leaveToAllow: async (open, others = []) => {
      // Before the call, because the person can come back before it is answered.
      for (const toggle of others) toggle.keep(true);
      keep(true);
      setOpenFailed(false);
      try {
        await open();
      } catch {
        // Settings may have closed since then.
        if (!kept) return;
        for (const toggle of others) toggle.keep(false);
        keep(false);
        setOpenFailed(true);
      }
    },
    allowed: async () => {
      if (kept) await change(true);
    },
    keep,
    reset,
  };
}
