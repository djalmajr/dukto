# Transfer race tests

These [Tear](https://github.com/anomalyco/tear) tests run the real transfer store and the real Tauri client in many event orders. Only the Rust side is replaced, at the IPC boundary. The replacement follows `send_to_peer` and `cancel_transfer` in `src-tauri/src/commands/mod.rs`. If those commands change when they emit events or release files, update `transfers-host.ts` too.

## Run

```sh
bun run test:tear
```

The command replays every pinned failure and then searches 200 new sequences. It takes about 10 seconds. For a longer search, such as before a release, pass the number of sequences:

```sh
bun run test:tear 2000
```

Run single tests with `--conditions browser`. Without it, Bun loads the server build of Solid, which is not what the app runs.

## Pinned failures

Each entry in `tear.pins.json` is the shortest sequence that exposed a planted defect in `src/routes/-stores/transfers.ts`.

| Pin | Planted defect |
| --- | --- |
| `double-tap-starts-one-send` | `retrySendTransfer` ignores that a retry is already running |
| `dismiss-is-ignored-during-retry` | `dismissPeerTransfer` accepts a transfer that is being retried |
| `retry-keeps-files` | `retrySendTransfer` releases the files it is about to send |
| `late-files-of-dismissed-send` | Files recorded after the entry was dismissed are not released |
| `dismiss-releases-files` | `dismissPeerTransfer` does not release the files |
| `late-reply-keeps-ended-state` | A late reply returns a failed transfer to the waiting state |
| `removed-transfers-stay-removed` | `clearTransfer` does not remember the removed transfer |
| `retry-replaces-old-row` | `retrySendTransfer` keeps the failed entry |
| `refused-retry-can-be-repeated` | A refused retry blocks every later retry |

## When a pin is stale

Changing the model's choices invalidates the tokens, and the command fails with `stale token`. For each stale pin:

1. Plant the defect from the table.
2. Run `bunx tear test tests/races/transfers.tear.ts --runs 200 --conditions browser` and copy the token it prints.
3. Remove the defect.
4. From `tests/races`, run `bunx tear pin transfers.tear.ts <token> --conditions browser --kind property --id <pin>`.
