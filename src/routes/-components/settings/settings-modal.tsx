import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  on,
  onCleanup,
} from "solid-js";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { TextField, TextFieldInput } from "~/components/ui/text-field";
import Toast from "~/components/ui/toast";
import type { AppUpdateErrorCode, AppUpdateStatus } from "~/helpers/app-update-controller";
import { supportsDestinationSelection } from "~/helpers/destination-directory";
import { t } from "~/helpers/i18n";
import { nativeErrorKey } from "~/helpers/native-error";
import type { NotificationChange } from "~/helpers/notification-permission";
import { createOpenOnce } from "~/helpers/open-once";
import { openPrivacyPolicy } from "~/helpers/privacy-policy";
import {
  SettingSwitch,
  settingDescriptionClass,
  settingTitleClass,
} from "~/routes/-components/settings/setting-switch";
import {
  BLOCKED_KEY,
  type SettingToggle,
  createSettingToggle,
} from "~/routes/-components/settings/setting-toggle";
import CarbonLaunch from "~icons/carbon/launch";
import CarbonRenew from "~icons/carbon/renew";

export type ThemeMode = "light" | "dark" | "system";

interface SettingsModalProps {
  open: boolean;
  displayName: string;
  destinationDir: string;
  theme: ThemeMode;
  language?: string;
  currentVersion: string | null;
  availableVersion: string | null;
  currentPlatform: string;
  updateBusy: boolean;
  updateErrorCode: AppUpdateErrorCode;
  updateErrorMessage: string | null;
  updateStatus: AppUpdateStatus;
  showAppUpdates: boolean;
  /** What the notification switch shows, or `undefined` while it is not known. */
  notifications: boolean | undefined;
  /** Whether the system allows notifications. Only phones know the answer. */
  notificationsAllowed: boolean;
  /** Whether the last read of the system permission failed. */
  notificationsReadFailed: boolean;
  /** What the background switch shows, or `undefined` while it is not known. */
  runInBackground: boolean | undefined;
  /** Whether the saved background option has no effect without a tray icon. */
  trayUnavailable: boolean;
  /** What the usage-sharing switch shows, or `undefined` while it is not known. */
  usageSharing: boolean | undefined;
  /** Saves the usage-sharing answer. */
  onChangeUsageSharing: (enabled: boolean) => Promise<void>;
  onChangeDisplayName: (displayName: string) => Promise<void>;
  onChangeDestination: () => Promise<void>;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeLanguage?: (lang: string) => void;
  onCheckForUpdates: () => Promise<void>;
  /** Resolves to `blocked` when the system does not allow notifications. */
  onChangeNotifications: (enabled: boolean) => Promise<NotificationChange>;
  /** Resolves to `blocked` when Android does not allow the notification it needs. */
  onChangeRunInBackground: (enabled: boolean) => Promise<NotificationChange>;
  /** Opens the notification settings of Dukto in the system. Only phones have them. */
  onOpenNotificationSettings: () => Promise<void>;
  onClose: () => void;
}

function SettingsModal(props: SettingsModalProps) {
  const userNameId = createUniqueId();
  const saveFilesToId = createUniqueId();
  const appearanceId = createUniqueId();
  const languageId = createUniqueId();
  const [displayName, setDisplayName] = createSignal(props.displayName);
  const [savingDisplayName, setSavingDisplayName] = createSignal(false);
  const [displayNameError, setDisplayNameError] = createSignal<string | null>(null);
  const [changingDestination, setChangingDestination] = createSignal(false);
  const [destinationError, setDestinationError] = createSignal<string | null>(null);
  const [privacyError, setPrivacyError] = createSignal(false);
  const [upToDateToastVisible, setUpToDateToastVisible] = createSignal(false);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  // The end of a long path has the name of the folder, so the field shows that part.
  let destinationInput: HTMLInputElement | undefined;
  const showFolderName = () => {
    if (destinationInput) destinationInput.scrollLeft = destinationInput.scrollWidth;
  };
  const destinationSize = new ResizeObserver(showFolderName);
  createEffect(on(() => props.destinationDir, showFolderName));
  onCleanup(() => destinationSize.disconnect());

  const blockedKey = (change: NotificationChange) => (change === "blocked" ? BLOCKED_KEY : null);
  const notificationsToggle = createSettingToggle(async (enabled) =>
    blockedKey(await props.onChangeNotifications(enabled)),
  );
  const backgroundToggle = createSettingToggle(async (enabled) =>
    blockedKey(await props.onChangeRunInBackground(enabled)),
  );
  const usageToggle = createSettingToggle(async (enabled) => {
    await props.onChangeUsageSharing(enabled);
    return null;
  });
  /** Whether only the settings of the system can allow the change. */
  const needsSystemSettings = (toggle: SettingToggle) =>
    toggle.blocked() && !toggle.pending() && !props.notificationsAllowed;
  const visibleMessageKey = (toggle: SettingToggle) => {
    if (toggle.pending()) return null;
    // The user may allow notifications in the system settings and come back.
    const key = toggle.blocked() && props.notificationsAllowed ? null : toggle.messageKey();
    return key ?? (props.notificationsReadFailed ? "operationFailed" : null);
  };
  const openNotificationSettings = createOpenOnce(() => props.onOpenNotificationSettings());
  const systemSettingsAction = (toggle: SettingToggle, other: SettingToggle) =>
    needsSystemSettings(toggle)
      ? () => void toggle.leaveToAllow(openNotificationSettings, [other])
      : undefined;
  createEffect(
    on(
      () => props.notificationsAllowed,
      (allowed) => {
        // Closing Settings gives up the change. The other switch needs nothing, because its choice
        // is saved even while the system blocks it.
        if (allowed && props.open) void backgroundToggle.allowed();
      },
    ),
  );
  const backgroundMessageKey = () => {
    if (backgroundToggle.pending()) return null;
    return (
      visibleMessageKey(backgroundToggle) ?? (props.trayUnavailable ? "trayUnavailable" : null)
    );
  };
  const backgroundTexts = () => {
    switch (props.currentPlatform) {
      case "android":
        return { title: "receiveInBackground", description: "receiveInBackgroundDescription" };
      case "macos":
        return { title: "keepReceiving", description: "keepReceivingMac" };
      case "windows":
        return { title: "keepReceiving", description: "keepReceivingWindows" };
      default:
        return { title: "keepReceiving", description: "keepReceivingLinux" };
    }
  };

  // Any settings change updates `props.displayName`. Only a different name may replace the text.
  const savedDisplayName = createMemo(() => props.displayName);
  createEffect(() => {
    if (props.open) setDisplayName(savedDisplayName());
  });
  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!open) return;
        setDisplayNameError(null);
        setDestinationError(null);
        setPrivacyError(false);
        notificationsToggle.reset();
        backgroundToggle.reset();
        usageToggle.reset();
      },
    ),
  );

  const saveDisplayName = async () => {
    const nextName = displayName().trim();
    if (!nextName) {
      setDisplayNameError("userNameRequired");
      return;
    }
    setSavingDisplayName(true);
    setDisplayNameError(null);
    try {
      await props.onChangeDisplayName(nextName);
      setDisplayName(nextName);
    } catch {
      setDisplayNameError("userNameSaveFailed");
    } finally {
      setSavingDisplayName(false);
    }
  };

  const canChangeDestination = () => supportsDestinationSelection(props.currentPlatform);
  const shownDestination = () =>
    canChangeDestination() ? props.destinationDir : t("destinationFolderInFiles");

  const changeDestination = async () => {
    setChangingDestination(true);
    setDestinationError(null);
    try {
      await props.onChangeDestination();
    } catch {
      setDestinationError("destinationFolderChangeFailed");
    } finally {
      setChangingDestination(false);
    }
  };

  const handleOpenPrivacyPolicy = () => {
    setPrivacyError(false);
    void openPrivacyPolicy(props.currentPlatform).catch(() => setPrivacyError(true));
  };

  const handleCheckForUpdates = async () => {
    await props.onCheckForUpdates();
    if (props.updateStatus === "upToDate") {
      setUpToDateToastVisible(true);
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => setUpToDateToastVisible(false), 3500);
    }
  };

  const errorMessage = () => {
    if (props.updateErrorCode === "feedUnavailable") return t("updateFeedUnavailable");
    if (props.updateErrorCode === "check") {
      return t("updateCheckFailedWithDetails", {
        message: t(nativeErrorKey(props.updateErrorMessage)),
      });
    }
    if (props.updateErrorCode === "download") {
      return t("updateDownloadFailedWithDetails", {
        message: t(nativeErrorKey(props.updateErrorMessage)),
      });
    }
    if (props.updateErrorCode === "install") {
      return t("updateInstallFailedWithDetails", {
        message: t(nativeErrorKey(props.updateErrorMessage)),
      });
    }
    return null;
  };

  onCleanup(() => {
    if (toastTimer) clearTimeout(toastTimer);
  });

  return (
    <>
      <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
        {/* A little higher than the other dialogs, so that it fits in the window as it opens. */}
        <DialogContent class="max-h-[calc(100dvh-var(--dialog-top)-0.75rem)] w-4/5 max-w-none">
          <DialogTitle class="min-h-7 pr-10">{t("settings")}</DialogTitle>
          <div class="grid gap-4 touch:gap-5">
            <div class="space-y-1.5">
              <p id={userNameId} class="text-xs font-medium text-muted-foreground">
                {t("userName")}
              </p>
              <div class="flex items-center gap-2">
                <TextField class="min-w-0 flex-1">
                  <TextFieldInput
                    aria-labelledby={userNameId}
                    value={displayName()}
                    maxlength={64}
                    onInput={(event) => {
                      setDisplayName(event.currentTarget.value);
                      setDisplayNameError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void saveDisplayName();
                      }
                    }}
                  />
                </TextField>
                <Button
                  variant="outline"
                  disabled={
                    savingDisplayName() ||
                    !displayName().trim() ||
                    displayName().trim() === props.displayName
                  }
                  onClick={() => void saveDisplayName()}
                >
                  {savingDisplayName() ? t("saving") : t("save")}
                </Button>
              </div>
              <Show when={displayNameError()}>
                {(key) => <output class="block text-xs text-error-foreground">{t(key())}</output>}
              </Show>
            </div>
            <div class="space-y-1.5">
              <p id={saveFilesToId} class="text-xs font-medium text-muted-foreground">
                {t("saveFilesTo")}
              </p>
              <div class="flex items-center gap-2">
                <TextField class="min-w-0 flex-1">
                  <TextFieldInput
                    aria-labelledby={saveFilesToId}
                    disabled
                    ref={(element: HTMLInputElement) => {
                      destinationInput = element;
                      destinationSize.disconnect();
                      destinationSize.observe(element);
                    }}
                    title={shownDestination()}
                    value={shownDestination()}
                  />
                </TextField>
                <Show when={canChangeDestination()}>
                  <Button
                    variant="outline"
                    disabled={changingDestination()}
                    onClick={() => void changeDestination()}
                  >
                    {changingDestination() ? t("saving") : t("change")}
                  </Button>
                </Show>
              </div>
              <Show when={destinationError()}>
                {(key) => <output class="block text-xs text-error-foreground">{t(key())}</output>}
              </Show>
            </div>
            <div class="space-y-1.5">
              <p id={appearanceId} class="text-xs font-medium text-muted-foreground">
                {t("appearance")}
              </p>
              <Tabs
                value={props.theme}
                onChange={(value) => props.onChangeTheme(value as ThemeMode)}
              >
                <TabsList aria-labelledby={appearanceId}>
                  <TabsTrigger value="light" class="capitalize">
                    {t("light")}
                  </TabsTrigger>
                  <TabsTrigger value="dark" class="capitalize">
                    {t("dark")}
                  </TabsTrigger>
                  <TabsTrigger value="system" class="capitalize">
                    {t("system")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            <Show when={props.onChangeLanguage}>
              <div class="space-y-1.5">
                <p id={languageId} class="text-xs font-medium text-muted-foreground">
                  {t("language")}
                </p>
                <Tabs
                  value={props.language ?? "pt"}
                  onChange={(value) => props.onChangeLanguage?.(value)}
                >
                  <TabsList aria-labelledby={languageId}>
                    <TabsTrigger value="en">English</TabsTrigger>
                    <TabsTrigger value="pt">Português</TabsTrigger>
                    <TabsTrigger value="es">Español</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            </Show>
            <SettingSwitch
              title={t("notifications")}
              description={t("notificationsDescription")}
              checked={props.notifications}
              messageKey={visibleMessageKey(notificationsToggle)}
              pending={notificationsToggle.pending()}
              onOpenSystemSettings={systemSettingsAction(notificationsToggle, backgroundToggle)}
              onChange={(enabled) => void notificationsToggle.change(enabled)}
            />
            <Show
              when={props.currentPlatform !== "ios"}
              fallback={
                <div class="flex flex-col justify-center touch:min-h-11">
                  <p class={settingTitleClass}>{t("keepOpen")}</p>
                  <p class={settingDescriptionClass}>{t("keepOpenDescription")}</p>
                </div>
              }
            >
              <SettingSwitch
                title={t(backgroundTexts().title)}
                description={t(backgroundTexts().description)}
                checked={props.runInBackground}
                messageKey={backgroundMessageKey()}
                pending={backgroundToggle.pending()}
                onOpenSystemSettings={systemSettingsAction(backgroundToggle, notificationsToggle)}
                onChange={(enabled) => void backgroundToggle.change(enabled)}
              />
            </Show>
            <SettingSwitch
              title={t("usageSharing")}
              description={t("usageSharingDescription")}
              checked={props.usageSharing}
              messageKey={usageToggle.messageKey()}
              pending={usageToggle.pending()}
              onChange={(enabled) => void usageToggle.change(enabled)}
            />
            <Show when={props.showAppUpdates}>
              <div class="space-y-1.5">
                <Button
                  variant="outline"
                  class="w-full"
                  disabled={props.updateBusy}
                  onClick={() => void handleCheckForUpdates()}
                >
                  <CarbonRenew
                    class="size-4"
                    classList={{ "motion-safe:animate-spin": props.updateStatus === "checking" }}
                  />
                  {props.updateStatus === "checking"
                    ? t("checkingForUpdates")
                    : props.availableVersion
                      ? t("viewUpdate")
                      : t("checkForUpdates")}
                </Button>
                <Show when={errorMessage()}>
                  {(message) => (
                    <output class="block break-words text-xs leading-[18px] text-error-foreground">
                      {message()}
                    </output>
                  )}
                </Show>
              </div>
            </Show>
            <footer class="space-y-1.5" aria-label={t("about")}>
              <div class="flex items-center justify-between gap-3">
                <span
                  class="shrink-0 whitespace-nowrap text-xs text-muted-foreground"
                  aria-label={t("currentVersion", { version: props.currentVersion ?? "..." })}
                >
                  v{props.currentVersion ?? "..."}
                </span>
                <Button
                  variant="ghost"
                  class="relative h-4 shrink-0 gap-1.5 rounded-sm px-0 text-muted-foreground hover:bg-transparent hover:text-foreground touch:h-4 touch:px-0 touch:text-xs touch:after:absolute touch:after:-inset-3.5 [&_svg]:size-3.5"
                  onClick={handleOpenPrivacyPolicy}
                >
                  {t("privacyPolicy")}
                  <CarbonLaunch class="size-3.5" />
                </Button>
              </div>
              <Show when={privacyError()}>
                <output class="block text-xs leading-[18px] text-error-foreground">
                  {t("operationFailed")}
                </output>
              </Show>
            </footer>
          </div>
        </DialogContent>
      </Dialog>
      <Toast open={upToDateToastVisible()}>{t("upToDate")}</Toast>
    </>
  );
}

export default SettingsModal;
