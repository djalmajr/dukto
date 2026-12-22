import { Show, createEffect, createSignal } from "solid-js";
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
import { formatBytes } from "~/utils/format";

export interface IncomingRequestData {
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

	return (
		<Show when={props.request}>
			{(req) => (
				<Dialog open onOpenChange={(open) => !open && void respond(props.onReject)}>
					<DialogContent
						class="w-[360px] max-w-[calc(100%-2rem)]"
						showCloseButton={false}
						onInteractOutside={(e: Event) => e.preventDefault()}
						onEscapeKeyDown={(e: Event) => e.preventDefault()}
					>
						<DialogHeader class="pr-0">
							<DialogTitle>{t("incoming")}</DialogTitle>
							<DialogDescription>
								{t("items", { count: req().item_count })} &middot; {formatBytes(req().total_size)}
							</DialogDescription>
						</DialogHeader>
						<div class="flex min-w-0 items-center gap-3 rounded-lg bg-muted p-3">
							<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background text-muted-foreground">
								<PlatformIcon platform={req().sender.platform} class="size-[22px]" />
							</span>
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm leading-5 font-semibold tracking-[-0.15px]">
									{req().sender.name}
								</p>
								<Show when={req().sender.hostname}>
									{(hostname) => <p class="truncate text-xs text-muted-foreground">{hostname()}</p>}
								</Show>
							</div>
						</div>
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
								onClick={() => void respond(props.onReject)}
							>
								{t("reject")}
							</Button>
							<Button class="flex-1" disabled={busy()} onClick={() => void respond(props.onAccept)}>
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
