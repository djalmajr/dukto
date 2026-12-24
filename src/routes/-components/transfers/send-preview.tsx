import { For, Show, createEffect, onCleanup } from "solid-js";
import { Button } from "~/components/ui/button";
import { announce } from "~/helpers/announce";
import { t } from "~/helpers/i18n";
import { formatBytes, sortFileItems } from "~/utils/format";
import CarbonClose from "~icons/carbon/close";
import CarbonDocument from "~icons/carbon/document";
import CarbonFolder from "~icons/carbon/folder";

export interface FileItem {
	name: string;
	path: string;
	size: number;
	is_dir: boolean;
}

interface SendPreviewProps {
	files: FileItem[];
	onConfirm: () => void;
	onCancel: () => void;
	onRemoveFile?: (path: string) => void;
}

function SendPreview(props: SendPreviewProps) {
	const sorted = () => sortFileItems(props.files);
	const totalSize = () => sorted().reduce((sum, f) => sum + f.size, 0);
	const itemLabel = () => t("items", { count: sorted().length });
	const summary = () => `${itemLabel()} · ${formatBytes(totalSize())}`;

	createEffect(() => announce(summary()));
	onCleanup(() => announce(""));

	return (
		<div class="space-y-3">
			<div class="overflow-hidden rounded-lg border border-border">
				<p class="border-b border-border bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">
					{summary()}
				</p>
				<ul class="max-h-52 divide-y divide-border overflow-y-auto overflow-x-hidden">
					<For each={sorted()}>
						{(file) => (
							<li class="flex h-9 items-center gap-2.5 pr-2 pl-3 touch:h-12 touch:pr-1">
								<Show
									when={file.is_dir}
									fallback={<CarbonDocument class="size-4 shrink-0 text-muted-foreground" />}
								>
									<CarbonFolder class="size-4 shrink-0 text-muted-foreground" />
								</Show>
								<span class="min-w-0 flex-1 truncate text-xs touch:text-sm" title={file.name}>
									{file.name}
								</span>
								<span class="shrink-0 text-xs tabular-nums text-muted-foreground">
									{formatBytes(file.size)}
								</span>
								{props.onRemoveFile && (
									<Button
										variant="ghost"
										size="icon"
										class="text-muted-foreground"
										data-remove-file=""
										onClick={() => props.onRemoveFile?.(file.path)}
										title={t("remove")}
										aria-label={t("removeFile", { name: file.name })}
									>
										<CarbonClose aria-hidden="true" />
									</Button>
								)}
							</li>
						)}
					</For>
				</ul>
			</div>
			<div class="flex gap-2">
				<Button variant="outline" class="flex-1" onClick={props.onCancel}>
					{t("cancel")}
				</Button>
				<Button class="flex-1" onClick={props.onConfirm}>
					{t("send")}
				</Button>
			</div>
		</div>
	);
}

export default SendPreview;
