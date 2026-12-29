import { createSignal } from "solid-js";

export type NotificationPermission = "granted" | "denied" | "prompt";

export interface NotificationPermissionDependencies {
  isMobile: () => boolean;
  /** Android shows that Dukto is receiving in the background only through a notification. */
  isAndroid: () => boolean;
  /** The saved choice, or `undefined` while the settings load. */
  notificationsEnabled: () => boolean | undefined;
  saveNotifications: (enabled: boolean) => Promise<void>;
  /** The saved choice, or `undefined` while the settings load. */
  backgroundEnabled: () => boolean | undefined;
  saveBackground: (enabled: boolean) => Promise<void>;
  getPermission: () => Promise<NotificationPermission>;
  requestPermission: () => Promise<NotificationPermission>;
  /** Whether the user can see the app now. */
  isVisible: () => boolean;
}

export type NotificationChange = "saved" | "blocked";

export interface NotificationPermissionController {
  /** Whether the last known answer of the system allows notifications. */
  allowed: () => boolean;
  /** Whether the last read failed. Until one works, the switches are off but can be changed. */
  readFailed: () => boolean;
  /** What the background switch shows, or `undefined` while its state is not known. */
  backgroundActive: () => boolean | undefined;
  /** Saves the choice. On Android it stays off, as `blocked`, without the permission. */
  changeBackground: (enabled: boolean) => Promise<NotificationChange>;
  /** What the notification switch shows, or `undefined` while its state is not known. */
  active: () => boolean | undefined;
  /** Saves the choice. Resolves to `blocked` when the system does not allow notifications. */
  change: (enabled: boolean) => Promise<NotificationChange>;
  /** Reads the permission again, because the user can change it outside the app. */
  refresh: () => Promise<void>;
  /**
   * Asks for permission after a transfer, at most once each time the app opens. A transfer that
   * ends while the app is hidden leaves the question for `returnedToForeground`.
   */
  transferCompleted: () => Promise<void>;
  /** Reads the permission again, and asks for it when a transfer left the question waiting. */
  returnedToForeground: () => Promise<void>;
}

/** Only phones ask for permission. On desktop the saved choices are the whole state. */
export function createNotificationPermissionController(
  dependencies: NotificationPermissionDependencies,
): NotificationPermissionController {
  const [permission, setPermission] = createSignal<NotificationPermission | null>(null);
  const [readFailed, setReadFailed] = createSignal(false);
  let asked = false;
  let questionWaiting = false;
  let runningRequest: Promise<NotificationPermission> | null = null;
  let latestRead = 0;

  const answered = (result: NotificationPermission) => {
    setPermission(result);
    setReadFailed(false);
  };

  const read = async (): Promise<NotificationPermission | null> => {
    // The answer to a request is newer than anything read while the system shows its dialog.
    if (runningRequest) return null;
    latestRead += 1;
    const current = latestRead;
    try {
      const result = await dependencies.getPermission();
      if (current === latestRead) answered(result);
      return result;
    } catch (error) {
      if (current === latestRead) setReadFailed(true);
      throw error;
    }
  };

  const ask = async () => {
    asked = true;
    latestRead += 1;
    const result = await dependencies.requestPermission();
    answered(result);
    return result;
  };

  /** Callers that ask at the same time share one question and its answer. */
  const request = () => {
    runningRequest ??= ask().finally(() => {
      runningRequest = null;
    });
    return runningRequest;
  };

  const allowed = () => permission() === "granted";
  /** A permission that was not read yet is not the same as one that is not allowed. */
  const known = () => permission() !== null || readFailed();

  const canAskAfterTransfer = () =>
    !asked && dependencies.isMobile() && dependencies.notificationsEnabled() === true;

  const askAfterTransfer = async () => {
    questionWaiting = false;
    try {
      const current = await read();
      // Another transfer or the settings screen may have asked during the read.
      if (current !== "prompt" || !canAskAfterTransfer()) return;
      // The user may have left the app during the read.
      if (dependencies.isVisible()) await request();
      else questionWaiting = true;
    } catch (error) {
      console.error("Could not ask for the notification permission", error);
    }
  };

  const refresh = async () => {
    if (!dependencies.isMobile()) return;
    try {
      await read();
    } catch (error) {
      console.error("Could not read the notification permission", error);
    }
  };

  return {
    allowed,
    readFailed,
    backgroundActive: () => {
      const enabled = dependencies.backgroundEnabled();
      if (enabled === undefined || !dependencies.isAndroid()) return enabled;
      return known() ? enabled && allowed() : undefined;
    },
    changeBackground: async (enabled) => {
      if (enabled && dependencies.isAndroid()) {
        const current = await read();
        if (current !== "granted" && (await request()) !== "granted") return "blocked";
      }
      await dependencies.saveBackground(enabled);
      return "saved";
    },
    active: () => {
      const enabled = dependencies.notificationsEnabled();
      if (enabled === undefined || !dependencies.isMobile()) return enabled;
      return known() ? enabled && allowed() : undefined;
    },
    change: async (enabled) => {
      await dependencies.saveNotifications(enabled);
      if (!enabled || !dependencies.isMobile()) return "saved";
      return (await request()) === "granted" ? "saved" : "blocked";
    },
    refresh,
    transferCompleted: async () => {
      if (!canAskAfterTransfer()) return;
      if (dependencies.isVisible()) await askAfterTransfer();
      else questionWaiting = true;
    },
    returnedToForeground: async () => {
      if (questionWaiting) await askAfterTransfer();
      else await refresh();
    },
  };
}
