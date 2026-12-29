import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { platform } from "@tauri-apps/plugin-os";
import { isMobilePlatform } from "~/helpers/mobile-platform";
import {
  type NotificationPermission,
  createNotificationPermissionController,
} from "~/helpers/notification-permission";
import {
  runsInBackground,
  setNotifications,
  setRunInBackground,
  settings,
} from "~/stores/settings";

export const notificationPermission = createNotificationPermissionController({
  isMobile: isMobilePlatform,
  isAndroid: () => isMobilePlatform() && platform() === "android",
  notificationsEnabled: () => settings()?.notifications,
  saveNotifications: setNotifications,
  backgroundEnabled: runsInBackground,
  saveBackground: setRunInBackground,
  getPermission: () => invoke<NotificationPermission>("notification_permission"),
  requestPermission: () => invoke<NotificationPermission>("request_notification_permission"),
  isVisible: () => document.visibilityState === "visible",
});

/**
 * Follows completed transfers and the return of the app to the foreground. Returns a function that
 * stops it.
 */
export function trackNotificationPermission(): () => void {
  if (!isMobilePlatform()) return () => {};
  const transferCompleted = () => void notificationPermission.transferCompleted();
  const visibilityChanged = () => {
    if (document.visibilityState === "visible") void notificationPermission.returnedToForeground();
  };
  const listeners = [
    listen("transfer:send-complete", transferCompleted),
    listen("transfer:complete", transferCompleted),
  ];
  document.addEventListener("visibilitychange", visibilityChanged);
  return () => {
    document.removeEventListener("visibilitychange", visibilityChanged);
    for (const listener of listeners) void listener.then((stop) => stop());
  };
}
