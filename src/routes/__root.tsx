import { Outlet, createRootRoute } from "@tanstack/solid-router";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { platform } from "@tauri-apps/plugin-os";
import { Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";
import DuktoLogo from "~/components/dukto-logo";
import { Button } from "~/components/ui/button";
import Toast from "~/components/ui/toast";
import WindowControls from "~/components/window-controls";
import { offersAppUpdates } from "~/helpers/app-update-offer";
import { pickDestinationDirectory } from "~/helpers/destination-directory";
import { createDialogRoute } from "~/helpers/dialog-route";
import { changeLanguage, language, t } from "~/helpers/i18n";
import { openNotificationSettings } from "~/helpers/notification-settings";
import { createOpenDestination } from "~/helpers/open-destination-directory";
import { pageLanguage } from "~/helpers/page-language";
import { usageQuestionEligible } from "~/helpers/usage-question";
import SettingsModal from "~/routes/-components/settings/settings-modal";
import UpdateAvailableDialog from "~/routes/-components/settings/update-available-dialog";
import UsageQuestionDialog from "~/routes/-components/usage-question-dialog";
import { incomingRequest } from "~/routes/-stores/transfers";
import { appUpdates } from "~/stores/app-updates";
import { device, setDeviceDisplayName } from "~/stores/device";
import {
  notificationPermission,
  trackNotificationPermission,
} from "~/stores/notification-permission";
import {
  refreshBackgroundStatus,
  resolvedTheme,
  setDestinationDir,
  setTheme,
  settings,
  theme,
  trackAndroidTheme,
  trayUnavailable,
  updateDisplayName,
} from "~/stores/settings";
import { loadUsageSharing, setUsageSharing, usageSharing } from "~/stores/usage-sharing";
import { formatDeviceHostname } from "~/utils/device-hostname";
import CarbonDirectLink from "~icons/carbon/direct-link";
import CarbonFolderOpen from "~icons/carbon/folder-open";
import CarbonSettings from "~icons/carbon/settings";

function isInteractiveTarget(target: HTMLElement) {
  return target.closest("button,[role='button'],a,input,select,textarea,[data-no-window-drag]");
}

/** WebKit does not focus a button on click, and the dialog returns the focus to what had it. */
function focusPressed(event: MouseEvent) {
  (event.currentTarget as HTMLElement).focus({ preventScroll: true });
}

function RootLayout() {
  const currentPlatform = (() => {
    try {
      return platform();
    } catch {
      if (typeof navigator !== "undefined") {
        if (navigator.platform.startsWith("Win")) return "windows";
        if (navigator.platform.startsWith("Mac")) return "macos";
        if (navigator.platform.startsWith("iPhone") || navigator.platform.startsWith("iPad"))
          return "ios";
      }
      return "linux";
    }
  })();
  const isWindows = currentPlatform === "windows";
  const isMac = currentPlatform === "macos";
  const isMobile = currentPlatform === "android" || currentPlatform === "ios";
  const dialog = createDialogRoute();
  const showSettings = () => dialog.shown() === "settings";
  const [startupSettled, setStartupSettled] = createSignal(false);
  const [destinationOpenFailed, setDestinationOpenFailed] = createSignal(false);
  let destinationOpenTimer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    void loadUsageSharing();
    // The usage question waits for the startup check, or for five seconds.
    void Promise.race([
      appUpdates.startupCheck(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]).finally(() => setStartupSettled(true));
    onCleanup(trackNotificationPermission());
  });
  onCleanup(() => clearTimeout(destinationOpenTimer));

  createEffect(() => {
    document.documentElement.lang = pageLanguage(language());
  });

  createEffect(
    on(showSettings, (open) => {
      if (!open) return;
      void notificationPermission.refresh();
      void refreshBackgroundStatus();
    }),
  );

  createEffect(() => {
    const dark = resolvedTheme() === "dark";
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.setAttribute("data-kb-theme", dark ? "dark" : "light");
  });
  trackAndroidTheme();

  createEffect(() => {
    const pendingRequest = incomingRequest.current;
    const availableVersion = appUpdates.state.availableVersion;
    appUpdates.setIncomingRequestActive(Boolean(pendingRequest));
    if (!pendingRequest && availableVersion) appUpdates.presentDeferredUpdate();
  });

  function handleWindowDrag(e: MouseEvent) {
    if (e.button !== 0 || e.detail > 1) return;
    if (isInteractiveTarget(e.target as HTMLElement)) return;
    getCurrentWindow()
      .startDragging()
      .catch(() => {});
  }

  async function handleChangeDestination() {
    const selected = await pickDestinationDirectory(currentPlatform);
    if (selected) await setDestinationDir(selected);
  }

  async function handleChangeDisplayName(displayName: string) {
    const updated = await setDeviceDisplayName(displayName);
    updateDisplayName(updated.display_name);
  }

  const usageEligible = createMemo(() =>
    usageQuestionEligible({
      ask: usageSharing()?.ask,
      startupSettled: startupSettled(),
      incomingRequest: Boolean(incomingRequest.current),
      updateDialog: appUpdates.state.dialogOpen,
      routeDialog: dialog.shown() !== undefined,
    }),
  );

  const openDestination = createOpenDestination(currentPlatform);

  async function handleOpenDestination() {
    try {
      await openDestination();
    } catch {
      setDestinationOpenFailed(true);
      clearTimeout(destinationOpenTimer);
      destinationOpenTimer = setTimeout(() => setDestinationOpenFailed(false), 3500);
    }
  }

  const addInternetPeerButton = () => (
    <Button
      variant="ghost"
      size="icon"
      class="text-muted-foreground hover:bg-muted-foreground/10"
      onClick={(event) => {
        focusPressed(event);
        void dialog.show(dialog.shown() === "internet" ? undefined : "internet");
      }}
      title={t("addInternetPeer")}
      aria-label={t("addInternetPeer")}
    >
      <CarbonDirectLink aria-hidden="true" />
    </Button>
  );
  const openDestinationButton = () => (
    <Button
      variant="ghost"
      size="icon"
      class="text-muted-foreground hover:bg-muted-foreground/10"
      onClick={() => void handleOpenDestination()}
      title={t("openDestinationFolder")}
      aria-label={t("openDestinationFolder")}
    >
      <CarbonFolderOpen aria-hidden="true" />
    </Button>
  );

  return (
    <div class="flex h-screen w-full flex-col overflow-hidden bg-background text-foreground">
      <header
        class="app-drag-region relative flex h-[calc(45px+env(safe-area-inset-top))] shrink-0 items-center gap-1 border-b border-border bg-muted pt-[env(safe-area-inset-top)] touch:h-[calc(60px+env(safe-area-inset-top))] touch:gap-0 touch:bg-background touch:pr-2 touch:pl-4"
        classList={{
          "justify-start pl-3": isWindows,
          "justify-end pr-3 pl-[78px]": isMac,
          "justify-end px-3": !isWindows && !isMac && !isMobile,
        }}
        onMouseDown={handleWindowDrag}
      >
        <Show
          when={isMobile}
          fallback={
            <p class="pointer-events-none absolute inset-x-[140px] truncate text-center text-xs font-medium text-muted-foreground">
              {device()
                ? `${device()?.display_name} · ${formatDeviceHostname(device()?.hostname ?? "")}`
                : "Dukto"}
            </p>
          }
        >
          <DuktoLogo class="size-7 shrink-0" />
          <div class="min-w-0 flex-1 pr-2 pl-3">
            <p class="truncate text-sm leading-5 font-semibold tracking-[-0.15px]">
              {device()?.display_name ?? "Dukto"}
            </p>
            <p class="truncate text-xs text-muted-foreground">
              {formatDeviceHostname(device()?.hostname ?? "")}
            </p>
          </div>
        </Show>
        {(isMac || isMobile) && openDestinationButton()}
        {(isMac || isMobile) && addInternetPeerButton()}
        <Button
          variant="ghost"
          size="icon"
          class="text-muted-foreground hover:bg-muted-foreground/10"
          onClick={(event) => {
            focusPressed(event);
            void dialog.show(showSettings() ? undefined : "settings");
          }}
          title={t("settings")}
          aria-label={t("settings")}
        >
          <CarbonSettings aria-hidden="true" />
        </Button>
        {!isMac && !isMobile && addInternetPeerButton()}
        {!isMac && !isMobile && openDestinationButton()}
        <Show when={isWindows}>
          <WindowControls />
        </Show>
      </header>
      {/* Takes the focus when a dialog closes and the control that had it is gone. */}
      <main
        tabIndex={-1}
        class="flex min-h-0 w-full flex-1 flex-col overflow-y-auto overflow-x-hidden px-4 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] outline-none touch:pt-4"
      >
        <Outlet />
      </main>
      <SettingsModal
        open={showSettings()}
        currentPlatform={currentPlatform}
        displayName={settings()?.display_name ?? device()?.display_name ?? ""}
        destinationDir={settings()?.destination_dir ?? "..."}
        theme={theme()}
        language={language()}
        currentVersion={appUpdates.state.currentVersion}
        availableVersion={appUpdates.state.availableVersion}
        updateBusy={appUpdates.isBusy()}
        updateErrorCode={appUpdates.state.errorCode}
        updateErrorMessage={appUpdates.state.errorMessage}
        updateStatus={appUpdates.state.status}
        showAppUpdates={offersAppUpdates(currentPlatform)}
        notifications={notificationPermission.active()}
        notificationsAllowed={notificationPermission.allowed()}
        notificationsReadFailed={notificationPermission.readFailed()}
        runInBackground={notificationPermission.backgroundActive()}
        trayUnavailable={trayUnavailable()}
        usageSharing={usageSharing()?.enabled}
        onChangeUsageSharing={(enabled) => setUsageSharing(enabled).then(() => undefined)}
        onChangeDestination={handleChangeDestination}
        onChangeDisplayName={handleChangeDisplayName}
        onChangeTheme={setTheme}
        onChangeLanguage={changeLanguage}
        onCheckForUpdates={() => appUpdates.checkForUpdates(false)}
        onChangeNotifications={notificationPermission.change}
        onChangeRunInBackground={notificationPermission.changeBackground}
        onOpenNotificationSettings={openNotificationSettings}
        onClose={() => void dialog.show(undefined)}
      />
      <UpdateAvailableDialog />
      <UsageQuestionDialog eligible={usageEligible()} currentPlatform={currentPlatform} />
      <Toast open={destinationOpenFailed()}>{t("destinationFolderOpenFailed")}</Toast>
    </div>
  );
}

export const Route = createRootRoute({
  component: RootLayout,
});
