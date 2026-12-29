export type SystemBarsTheme = "light" | "dark";

/**
 * Sends the theme of the page to the system bars of Android. One call at a time, and the last theme
 * always goes last, because two calls at once may arrive in any order. After a failure, the bars keep
 * the colors that they have.
 */
export function createSystemBars(send: (theme: SystemBarsTheme) => Promise<void>) {
  let wanted: SystemBarsTheme | undefined;
  let sent: SystemBarsTheme | undefined;
  let sending = false;

  return async (theme: SystemBarsTheme): Promise<void> => {
    wanted = theme;
    if (sending) return;
    sending = true;
    while (sent !== wanted) {
      sent = wanted;
      try {
        await send(sent);
      } catch (error) {
        console.error("Could not match the system bars to the page", error);
      }
    }
    sending = false;
  };
}
