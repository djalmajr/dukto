import { createFileRoute } from "@tanstack/solid-router";
import { platform } from "@tauri-apps/plugin-os";
import { Show, createEffect, createMemo, createSignal, untrack } from "solid-js";
import ErrorDisplay from "~/components/error-display";
import { t } from "~/helpers/i18n";
import { nativeErrorKey } from "~/helpers/native-error";
import { createOpenDestination } from "~/helpers/open-destination-directory";
import {
  pickSendItems,
  supportsFolderSelection,
  supportsMediaSelection,
} from "~/helpers/send-item-picker";
import { releaseSelectedFiles, resolveFileMetadata, sendToPeer } from "~/helpers/tauri";
import { openCard } from "~/routes/-components/peers/card-state";
import PeerList from "~/routes/-components/peers/peer-list";
import DropZone from "~/routes/-components/transfers/drop-zone";
import IncomingRequestDialog, {
  type IncomingRequestData,
} from "~/routes/-components/transfers/incoming-request";
import SendPreview, { selectionSummary } from "~/routes/-components/transfers/send-preview";
import { createHostSelection } from "~/routes/-helpers/host-selection";
import {
  abortTransfer,
  acceptIncoming,
  dismissPeerTransfer,
  getPeerTransfers,
  incomingRequest,
  rejectIncoming,
  retrySendTransfer,
  startSendTransfer,
  transfers,
} from "~/routes/-stores/transfers";
import type { PeerInfo } from "~/stores/peers";
import { peers } from "~/stores/peers";
import { selectPreferredIpv4 } from "~/utils/device-address";
import { formatDeviceHostname } from "~/utils/device-hostname";

function HomePage() {
  const currentPlatform = (() => {
    try {
      return platform();
    } catch {
      return "unknown";
    }
  })();
  const openDestination = createOpenDestination(currentPlatform);
  const selection = createHostSelection(resolveFileMetadata);
  const [error, setError] = createSignal<string | null>(null);
  const [failedAnswer, setFailedAnswer] = createSignal<{ name: string; reason: string } | null>(
    null,
  );
  const [picking, setPicking] = createSignal(false);

  createEffect(() => {
    const available = Object.keys(peers);
    untrack(() => releaseFiles(selection.retainAvailable(available)));
  });

  function releaseFiles(files: Array<{ path: string }>) {
    void releaseSelectedFiles(files.map((file) => file.path)).catch((error) => {
      console.error("Could not release selected files", error);
    });
  }

  /** A collapsed card hides Send. */
  function showSelection(hostId: string) {
    if (selection.files(hostId).length > 0) openCard(hostId);
  }

  async function addPaths(hostId: string, paths: string[], revision = selection.revision(hostId)) {
    if (!peers[hostId]) return;
    try {
      const discarded = await selection.add(hostId, paths, revision);
      releaseFiles(discarded);
      showSelection(hostId);
    } catch (e) {
      if (revision === selection.revision(hostId)) setError(String(e));
    }
  }

  async function pickItems(peer: PeerInfo, directory: boolean, media = false) {
    if (picking() || !peers[peer.device_id]) return;
    const hostId = peer.device_id;
    const revision = selection.revision(hostId);
    setPicking(true);
    try {
      const selected = await pickSendItems(currentPlatform, directory, media);
      if (!selected) return;
      releaseFiles(selection.addResolved(hostId, selected, revision));
      if (selected.length > 0) showSelection(hostId);
    } catch (e) {
      if (revision === selection.revision(hostId)) setError(String(e));
    } finally {
      setPicking(false);
    }
  }

  async function handleSend(hostId: string) {
    const peer = peers[hostId];
    const files = selection.files(hostId);
    if (!peer || files.length === 0) return;
    const paths = files.map((file) => file.path);
    const totalSize = files.reduce((sum, file) => sum + file.size, 0);
    try {
      const transferId = await sendToPeer(
        hostId,
        paths,
        selectPreferredIpv4(peer.addresses ?? []),
        peer.port,
      );
      selection.cancel(hostId);
      startSendTransfer(transferId, totalSize, hostId, peer, files);
    } catch (e) {
      setError(String(e));
    }
  }

  async function handleRetry(peer: PeerInfo, transferId: string) {
    try {
      await retrySendTransfer(transferId, (paths) =>
        sendToPeer(peer.device_id, paths, selectPreferredIpv4(peer.addresses ?? []), peer.port),
      );
    } catch (e) {
      setError(String(e));
    }
  }

  function cancelSelection(hostId: string) {
    releaseFiles(selection.cancel(hostId));
  }

  function removeSelection(hostId: string, path: string) {
    releaseFiles(selection.remove(hostId, path));
  }

  function reportFailedAnswer(request: IncomingRequestData, reason: string) {
    // The request was accepted elsewhere, such as on a notification, so nothing was lost.
    if (transfers[request.id]) return;
    setFailedAnswer({ name: request.sender.name, reason });
  }

  const incomingData = createMemo<IncomingRequestData | null>(() => {
    const request = incomingRequest.current;
    if (!request) return null;

    const sender =
      request.sender?.device_id === request.sender_device_id
        ? request.sender
        : peers[request.sender_device_id];
    const senderName = sender?.display_name.trim() || request.sender_device_id.slice(0, 8);
    return {
      id: request.transfer_id,
      sender: {
        name: senderName,
        hostname: sender ? formatDeviceHostname(sender.hostname.trim()) : "",
        platform: sender?.platform ?? "unknown",
      },
      item_count: request.item_count,
      total_size: request.total_size,
    };
  });

  return (
    <DropZone onFilesDropped={(hostId, paths) => void addPaths(hostId, paths)}>
      {(dropTargetId) => (
        <div class="flex w-full flex-1 flex-col gap-2 touch:gap-2.5">
          <Show when={error()}>
            {(message) => (
              <ErrorDisplay
                message={t(nativeErrorKey(message()))}
                onDismiss={() => setError(null)}
              />
            )}
          </Show>
          <Show when={failedAnswer()}>
            {(failure) => (
              <ErrorDisplay
                // Apart, because a name such as "{{reason}}" would be filled in as well.
                message={`${t("answerFailed", { name: failure().name })} ${t(nativeErrorKey(failure().reason))}`}
                onDismiss={() => setFailedAnswer(null)}
              />
            )}
          </Show>
          <PeerList
            actionsDisabled={picking()}
            dropTargetId={dropTargetId()}
            onAddFiles={(peer) => void pickItems(peer, false)}
            onAddFolders={
              supportsFolderSelection(currentPlatform)
                ? (peer) => void pickItems(peer, true)
                : undefined
            }
            onAddMedia={
              supportsMediaSelection(currentPlatform)
                ? (peer) => void pickItems(peer, false, true)
                : undefined
            }
            getTransfers={(peerId) => getPeerTransfers(peerId)}
            getSelectionSummary={(peerId) => selectionSummary(selection.files(peerId))}
            getExpandedContent={(peer) => {
              if (selection.files(peer.device_id).length === 0) return undefined;
              return (
                <SendPreview
                  files={selection.files(peer.device_id)}
                  onConfirm={() => handleSend(peer.device_id)}
                  onCancel={() => cancelSelection(peer.device_id)}
                  onRemoveFile={(path) => removeSelection(peer.device_id, path)}
                />
              );
            }}
            onAbortTransfer={(id) => abortTransfer(id)}
            onDismissTransfer={(id) => dismissPeerTransfer(id)}
            onRetryTransfer={(peer, id) => void handleRetry(peer, id)}
            onOpenFolder={openDestination}
          />
          <IncomingRequestDialog
            request={incomingData()}
            onAccept={acceptIncoming}
            onReject={rejectIncoming}
            onAnswerFailed={reportFailedAnswer}
          />
        </div>
      )}
    </DropZone>
  );
}

export const Route = createFileRoute("/")({
  component: HomePage,
  validateSearch: (search: Record<string, unknown>) => ({
    internet: search.internet === true || search.internet === "true" || undefined,
    settings: search.settings === true || search.settings === "true" || undefined,
  }),
});
