import { invoke } from "@tauri-apps/api/core";

/** Opens the notification settings of Dukto in the system. Only phones have the command. */
export async function openNotificationSettings(): Promise<void> {
  return invoke("open_notification_settings");
}
