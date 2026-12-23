import { Show, createEffect, createSignal, createUniqueId, on } from "solid-js";
import PlatformIcon from "~/components/platform-icon";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import { t } from "~/helpers/i18n";
import { nativeErrorKey } from "~/helpers/native-error";
import { isMeantForRequest } from "~/routes/-components/transfers/answer-guard";
import { formatBytes } from "~/utils/format";

export interface IncomingRequestData {
	id: string;
	sender: { name: string; hostname: string; platform: string };
	item_count: number;
	total_size: number;
}

interface IncomingRequestProps {
	request: IncomingRequestData | null;
	onAccept: () => void | Promise<void>;
	onReject: () => void | Promise<void>;
}

function IncomingRequestDialog(props: IncomingRequestProps) {
	const [busy, setBusy] = createSignal(false);
	const [responseError, setResponseError] = createSignal<string | null>(null);
	createEffect(() => {
		props.request;
		setResponseError(null);
	});

	const senderId = createUniqueId();
	const detailsId = createUniqueId();
	let dialog: HTMLElement | undefined;
	let replacedAt: number | undefined;
	/** The request that a live region reads, because the focus did not move. */
	const [spokenRequest, setSpokenRequest] = createSignal<string>();
	// The next request in the queue takes over the open dialog.
	createEffect(
		on(
			() => props.request?.id,
			(id, previous) => {
				if (id === previous) return;
				setSpokenRequest(undefined);
				replacedAt = id && previous ? performance.now() : undefined;
				if (!id || !previous) return;
				if (document.activeElement === dialog) setSpokenRequest(id);
				else dialog?.focus();
			},
		),
	);

	async function respond(action: IncomingRequestProps["onAccept"]) {
		if (busy()) return;
		setBusy(true);
		setResponseError(null);
		try {
			await action();
		} catch (error) {
			setResponseError(String(error));
		} finally {
			setBusy(false);
		}
	}

	const isMeant = (event: MouseEvent) => isMeantForRequest(event.timeStamp, replacedAt);
	const answerWith = (action: IncomingRequestProps["onAccept"]) => ({
		// Keeps an ignored press from moving the focus to the button.
		onMouseDown: (event: MouseEvent) => {
			if (!isMeant(event)) event.preventDefault();
		},
		// The keyboard and the touch screen also cause a click.
		onClick: (event: MouseEvent) => {
			if (isMeant(event)) void respond(action);
		},
	});

	return (
		<Show when={props.request}>
			{(req) => (
				<Dialog open onOpenChange={(open) => !open && void respond(props.onReject)}>
					<DialogContent
						ref={(element: HTMLElement) => {
							dialog = element;
						}}
						aria-describedby={`${senderId} ${detailsId}`}
						class="w-[360px] max-w-[calc(100%-2rem)]"
						showCloseButton={false}
						onInteractOutside={(e: Event) => e.preventDefault()}
						onEscapeKeyDown={(e: Event) => e.preventDefault()}
					>
						<DialogHeader class="pr-0">
							<DialogTitle>{t("incoming")}</DialogTitle>
							<DialogDescription id={detailsId}>
								{t("items", { count: req().item_count })} &middot; {formatBytes(req().total_size)}
							</DialogDescription>
						</DialogHeader>
						<div class="flex min-w-0 items-center gap-3 rounded-lg bg-muted p-3">
							<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background text-muted-foreground">
								<PlatformIcon platform={req().sender.platform} class="size-[22px]" />
							</span>
							<div id={senderId} class="min-w-0 flex-1">
								<p class="truncate text-sm leading-5 font-semibold tracking-[-0.15px]">
									{req().sender.name}
								</p>
								<Show when={req().sender.hostname}>
									{(hostname) => <p class="truncate text-xs text-muted-foreground">{hostname()}</p>}
								</Show>
							</div>
						</div>
						<output class="sr-only">
							<Show when={spokenRequest()} keyed>
								{(_) => (
									<span>
										{t("incoming")} {req().sender.name} {req().sender.hostname}{" "}
										{t("items", { count: req().item_count })} &middot;{" "}
										{formatBytes(req().total_size)}
									</span>
								)}
							</Show>
						</output>
						<Show when={responseError()}>
							{(message) => (
								<p role="alert" class="text-xs leading-[18px] text-error-foreground">
									{t(nativeErrorKey(message()))}
								</p>
							)}
						</Show>
						<DialogFooter>
							<Button
								variant="outline"
								class="flex-1"
								disabled={busy()}
								{...answerWith(props.onReject)}
							>
								{t("reject")}
							</Button>
							<Button class="flex-1" disabled={busy()} {...answerWith(props.onAccept)}>
								{t("accept")}
							</Button>
						</DialogFooter>
					</DialogContent>
				</Dialog>
			)}
		</Show>
	);
}

export default IncomingRequestDialog;
