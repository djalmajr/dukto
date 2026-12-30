/**
 * Phones and the Mac App Store version get their updates from the store. Apple does not allow any
 * other way there. `src-tauri/tauri.mas.conf.json` marks the Mac App Store build.
 */
export function offersAppUpdates(
  platformName: string | undefined,
  storeBuild = import.meta.env.VITE_DUKTO_STORE === "1",
): boolean {
  return !storeBuild && platformName !== "ios" && platformName !== "android";
}
