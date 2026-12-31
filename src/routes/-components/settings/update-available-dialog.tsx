import { Match, Show, Switch } from "solid-js";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { getUpdateDownloadLabelKey } from "~/helpers/app-update-controller";
import { t } from "~/helpers/i18n";
import { nativeErrorKey } from "~/helpers/native-error";
import { appUpdates } from "~/stores/app-updates";
import { formatBytes, formatProgress } from "~/utils/format";
import ReleaseNotes from "./release-notes";

function UpdateAvailableDialog() {
  const state = appUpdates.state;
  const isLocked = () => state.status === "restartFailed";
  const closeAllowed = () => !appUpdates.isBusy() && !isLocked();
  const errorMessage = () => {
    if (state.errorCode === "transferGate") return t("updateWaitingForTransfers");
    if (state.errorCode === "download") {
      return t("updateDownloadFailedWithDetails", {
        message: t(nativeErrorKey(state.errorMessage)),
      });
    }
    if (state.errorCode === "install") {
      return t("updateInstallFailedWithDetails", {
        message: t(nativeErrorKey(state.errorMessage)),
      });
    }
    if (state.errorCode === "restart") return t("updateRestartManually");
    return null;
  };
  const downloadFailed = () => state.errorCode === "download";
  const progressLabel = () => {
    const progress = state.progress;
    if (!progress) return "";
    return progress.total === null
      ? t("updateDownloadProgressIndeterminate", {
          downloaded: formatBytes(progress.downloaded),
        })
      : formatProgress(progress.downloaded, progress.total, t("updateDownloadProgressSeparator"));
  };

  return (
    <Dialog open={state.dialogOpen} onOpenChange={(open) => !open && appUpdates.dismissUpdate()}>
      <DialogContent
        class="flex w-4/5 max-w-none flex-col overflow-hidden"
        showCloseButton={closeAllowed()}
        onEscapeKeyDown={(event: Event) => event.preventDefault()}
        onInteractOutside={(event: Event) => event.preventDefault()}
      >
        <DialogHeader class="shrink-0">
          <DialogTitle>
            {t("updateAvailableTitle", { version: state.availableVersion ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {t("currentAndNewVersion", {
              current: state.currentVersion ?? "...",
              next: state.availableVersion ?? "",
            })}
          </DialogDescription>
        </DialogHeader>
        <p class="-mb-2.5 shrink-0 text-xs font-medium text-muted-foreground">
          {t("releaseNotes")}
        </p>
        <div class="min-h-0 overflow-y-auto rounded-lg bg-muted p-3 text-xs leading-[18px]">
          <Show
            when={state.releaseNotes}
            fallback={<p class="text-muted-foreground">{t("updateNoReleaseNotes")}</p>}
          >
            <ReleaseNotes text={state.releaseNotes} />
          </Show>
        </div>
        <div class="shrink-0 space-y-4">
          <Show when={state.progress}>
            {(progress) => (
              <output class="block space-y-1.5">
                <div class="flex justify-between gap-3 text-xs text-muted-foreground">
                  <span classList={{ "text-error-foreground": downloadFailed() }}>
                    {downloadFailed() ? errorMessage() : t(getUpdateDownloadLabelKey(state.status))}
                  </span>
                  <span class="shrink-0 tabular-nums">{progressLabel()}</span>
                </div>
                <div
                  class="h-1.5 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  tabIndex={0}
                  aria-label={t("updateDownloadProgressLabel")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress().percent ?? undefined}
                >
                  <div
                    class={`h-full rounded-full ${downloadFailed() ? "bg-error-foreground" : "bg-primary"} ${progress().percent === null && !downloadFailed() ? "animate-pulse" : ""}`}
                    style={{ width: `${progress().percent ?? 28}%` }}
                  />
                </div>
              </output>
            )}
          </Show>
          <Show when={(!downloadFailed() || !state.progress) && errorMessage()}>
            {(message) => (
              <p class="text-xs text-error-foreground" role="alert">
                {message()}
              </p>
            )}
          </Show>
          <Switch>
            <Match when={state.status === "preparingInstall"}>
              <output class="text-xs text-muted-foreground">{t("updatePreparingInstall")}</output>
            </Match>
            <Match when={state.status === "installing"}>
              <output class="text-xs text-muted-foreground">{t("updateInstalling")}</output>
            </Match>
            <Match when={state.status === "restarting"}>
              <output class="text-xs text-muted-foreground">{t("updateRestarting")}</output>
            </Match>
            <Match when={state.status === "restartFailed"}>
              <p class="text-xs text-error-foreground" role="alert">
                {t("updateRestartManually")}
              </p>
            </Match>
          </Switch>
          <div class="flex justify-end gap-2">
            <Switch>
              <Match when={state.status === "available" || state.status === "downloadError"}>
                <Button variant="outline" onClick={appUpdates.dismissUpdate}>
                  {t("later")}
                </Button>
                <Button onClick={() => void appUpdates.downloadUpdate()}>
                  {state.status === "downloadError" ? t("retryDownload") : t("downloadUpdate")}
                </Button>
              </Match>
              <Match
                when={
                  state.status === "downloaded" ||
                  state.status === "waitingForTransfers" ||
                  state.status === "installError"
                }
              >
                <Button variant="outline" onClick={appUpdates.dismissUpdate}>
                  {t("later")}
                </Button>
                <Button onClick={() => void appUpdates.installUpdate()}>
                  {state.status === "downloaded" ? t("installAndRestart") : t("retryInstall")}
                </Button>
              </Match>
            </Switch>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default UpdateAvailableDialog;
