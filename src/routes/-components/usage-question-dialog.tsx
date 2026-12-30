import { For, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { createHistoryStep } from "~/helpers/history-step";
import { t } from "~/helpers/i18n";
import { isMobilePlatform } from "~/helpers/mobile-platform";
import { openPrivacyPolicy } from "~/helpers/privacy-policy";
import { createAnswerGuard } from "~/routes/-components/transfers/answer-guard";
import { setUsageSharing } from "~/stores/usage-sharing";
import { cn } from "~/utils/cn";

interface UsageQuestionDialogProps {
  /** Whether no higher dialog is open and the saved answer still asks. */
  eligible: boolean;
  currentPlatform: string;
}

const ITEMS = [1, 2, 3, 4, 5];

const TABLE = { role: "table" } as const;
const ROWGROUP = { role: "rowgroup" } as const;
const ROW = { role: "row" } as const;
const COLUMNHEADER = { role: "columnheader" } as const;
const CELL = { role: "cell" } as const;

function UsageQuestionDialog(props: UsageQuestionDialogProps) {
  const [open, setOpen] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [saveFailed, setSaveFailed] = createSignal(false);
  const [privacyFailed, setPrivacyFailed] = createSignal(false);
  const [scrollable, setScrollable] = createSignal(false);
  /** The computer and the phone have their own words, because the reason has another place. */
  const layout = isMobilePlatform() ? "Touch" : "Desktop";
  const guard = createAnswerGuard();
  let scrollArea: HTMLElement | undefined;
  let observer: ResizeObserver | undefined;
  let closing = false;

  const history = createHistoryStep("usageSharing", () => {
    if (open() && !saving()) void answer(false);
  });

  async function answer(enabled: boolean) {
    if (saving()) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      await setUsageSharing(enabled);
      // The closing effect is the only place that closes the dialog, so the
      // history step is taken away once. See `createEffect` below.
    } catch {
      setSaveFailed(true);
      if (!history.hasStep()) history.push();
    } finally {
      setSaving(false);
    }
  }

  createEffect(() => {
    if (props.eligible) {
      if (!open()) {
        closing = false;
        // A fresh presentation gets a fresh reading time, also after a request.
        guard.show(performance.now());
        setOpen(true);
        history.push();
      }
    } else if (open()) {
      closing = true;
      setOpen(false);
      history.remove();
    }
  });

  onMount(() => {
    document.addEventListener("pointerdown", guard.pointerDown, true);
    document.addEventListener("pointerup", guard.pointerEnd, true);
    document.addEventListener("pointercancel", guard.pointerEnd, true);
    observer = new ResizeObserver(() => {
      if (scrollArea) setScrollable(scrollArea.scrollHeight > scrollArea.clientHeight);
    });
    if (scrollArea) observer.observe(scrollArea);
  });
  onCleanup(() => {
    document.removeEventListener("pointerdown", guard.pointerDown, true);
    document.removeEventListener("pointerup", guard.pointerEnd, true);
    document.removeEventListener("pointercancel", guard.pointerEnd, true);
    observer?.disconnect();
    // Unmounting is the only other way the dialog leaves the page.
    if (open()) history.remove();
  });

  const handlePrivacyPolicy = () => {
    setPrivacyFailed(false);
    void openPrivacyPolicy(props.currentPlatform).catch(() => setPrivacyFailed(true));
  };

  const createAnswer = (enabled: boolean) => ({
    // Keeps an ignored press from moving the focus to the button.
    onMouseDown: (event: MouseEvent) => {
      if (!guard.allows(event)) event.preventDefault();
    },
    // The keyboard also causes a click.
    onClick: (event: MouseEvent) => {
      if (!saving() && guard.allows(event)) void answer(enabled);
    },
  });
  const decline = createAnswer(false);
  const share = createAnswer(true);

  return (
    <Dialog
      open={open()}
      onOpenChange={(next) => {
        if (
          !next &&
          !closing &&
          !saving() &&
          guard.allows({ detail: 0, timeStamp: performance.now() })
        )
          void answer(false);
      }}
    >
      <DialogContent
        class={cn(
          "flex w-4/5 max-w-none flex-col overflow-hidden touch:gap-4",
          scrollable() && "gap-3 touch:gap-3",
        )}
        showCloseButton={false}
        onInteractOutside={(event: Event) => event.preventDefault()}
        onEscapeKeyDown={(event: KeyboardEvent) => {
          event.preventDefault();
          if (guard.allows({ detail: 0, timeStamp: event.timeStamp })) void answer(false);
        }}
      >
        <DialogHeader class="shrink-0 pr-0">
          <DialogTitle>{t("usageSharingTitle")}</DialogTitle>
          <DialogDescription class="touch:text-xs touch:leading-[18px]">
            {t(`usageSharingWhy${layout}`)}{" "}
            <span class="text-foreground">{t("usageSharingNever")}</span>
          </DialogDescription>
        </DialogHeader>
        <section
          class="min-h-0 flex-1 overflow-y-auto"
          classList={{ "border-b border-border": scrollable() }}
          aria-label={t(`usageSharingWhatSent${layout}`)}
          ref={(element: HTMLElement) => {
            scrollArea = element;
            // The scroll area is reachable with the keyboard.
            element.tabIndex = 0;
            if (observer) observer.observe(element);
            setScrollable(element.scrollHeight > element.clientHeight);
          }}
        >
          <p class="hidden text-xs font-medium leading-4 text-muted-foreground touch:block">
            {t(`usageSharingWhatSent${layout}`)}
          </p>
          <div class="overflow-hidden rounded-lg border border-border touch:mt-1.5">
            <table {...TABLE} class="w-full table-fixed border-collapse text-left">
              <thead {...ROWGROUP}>
                <tr {...ROW} class="border-b border-border bg-muted touch:border-b-0">
                  <th
                    {...COLUMNHEADER}
                    scope="col"
                    class="py-1.5 pr-2 pl-3 text-xs leading-4 font-medium text-muted-foreground touch:sr-only"
                  >
                    {t(`usageSharingWhatSent${layout}`)}
                  </th>
                  <th
                    {...COLUMNHEADER}
                    scope="col"
                    class="py-1.5 pr-3 pl-2 text-xs leading-4 font-medium text-muted-foreground touch:sr-only"
                  >
                    {t("usageSharingWhatFor")}
                  </th>
                </tr>
              </thead>
              <tbody {...ROWGROUP}>
                <For each={ITEMS}>
                  {(item) => {
                    return (
                      <tr
                        {...ROW}
                        class="border-b border-border last:border-b-0 touch:block touch:border-b touch:py-2"
                      >
                        <td
                          {...CELL}
                          class="py-2 pr-2 pl-3 align-top text-xs leading-[18px] touch:block touch:border-0 touch:py-0 touch:pr-3 touch:pb-0.5 touch:text-sm touch:font-medium touch:leading-5"
                        >
                          {t(`usageSharing${layout}Item${item}`)}
                        </td>
                        <td
                          {...CELL}
                          class="py-2 pr-3 pl-2 align-top text-xs leading-[18px] text-muted-foreground touch:block touch:border-0 touch:py-0 touch:pl-3"
                        >
                          {t(`usageSharing${layout}Reason${item}`)}
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
          <p class="mt-4 text-xs leading-4 text-muted-foreground touch:leading-[18px]">
            {t("usageSharingNoteBefore")}
            <Button
              variant="link"
              class="relative inline h-auto p-0 align-baseline font-normal whitespace-normal text-foreground underline underline-offset-2 touch:h-auto touch:p-0 touch:text-xs touch:leading-[18px] touch:after:absolute touch:after:-inset-x-3 touch:after:-top-3 touch:after:bottom-0"
              onClick={handlePrivacyPolicy}
            >
              {t("usageSharingNoteLink")}
            </Button>
            {t("usageSharingNoteAfter")}
          </p>
          {privacyFailed() && (
            <p role="alert" class="mt-2 text-xs leading-[18px] text-error-foreground">
              {t("operationFailed")}
            </p>
          )}
        </section>
        {saveFailed() && (
          <p role="alert" class="shrink-0 text-xs leading-[18px] text-error-foreground">
            {t("operationFailed")}
          </p>
        )}
        <DialogFooter class="shrink-0">
          <Button variant="outline" class="flex-1" aria-disabled={saving()} {...decline}>
            {t("usageSharingNo")}
          </Button>
          <Button variant="outline" class="flex-1" aria-disabled={saving()} {...share}>
            {t("usageSharingShare")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default UsageQuestionDialog;
