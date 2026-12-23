# Transfer race tests

These [Tear](https://github.com/anomalyco/tear) tests run the real transfer store and the real Tauri client in many event orders. Only the Rust side is replaced, at the IPC boundary.

| Test | What it covers | What the replacement follows |
| --- | --- | --- |
| `transfers.tear.ts` | Outgoing transfers, retries, and the files they hold | `send_to_peer` and `cancel_transfer` in `src-tauri/src/commands/mod.rs` |
| `requests.tear.ts` | Incoming requests, answers, the time limit, and received transfers | `handle_authenticated_incoming` and `respond` in `src-tauri/src/transfer/server.rs`, and `cancel_transfer` |

If that code changes when it emits events or releases files, update `transfers-host.ts` or `requests-host.ts` too.

## Run

```sh
bun run test:tear
```

The command replays every pinned failure and then searches 200 new sequences with each test. It takes about 20 seconds and prints the time of each part. For a longer search, such as before a release, pass the number of sequences:

```sh
bun run test:tear 2000
```

Run single tests with `--conditions browser`. Without it, Bun loads the server build of Solid, which is not what the app runs.

## Pinned failures

Each entry in `tear.pins.json` is the shortest sequence that exposed a planted defect in `src/routes/-stores/transfers.ts`.

Pins of `transfers.tear.ts`:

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

Pins of `requests.tear.ts`:

| Pin | Planted defect |
| --- | --- |
| `double-answer` | `respondToIncoming` ignores that an answer is already on its way |
| `late-reply-removes-next-request` | A late reply removes the request on the screen instead of the answered one |
| `late-reply-revives-ended-request` | A late reply starts a transfer for a request that already ended |
| `expired-request-stays` | `transfer:rejected` does not remove the request |
| `second-request-replaces-first` | A new request takes the place of the current one |
| `withdrawn-request-stays-in-queue` | `removeIncomingRequest` ignores the requests that wait |
| `failed-answer-loses-request` | A failed answer removes the request |
| `cancelled-receive-stays` | `transfer:cancelled` does not remove the transfer |

## When a pin is stale

Changing the model's choices invalidates the tokens, and the command fails with `stale token`. For each stale pin:

1. Plant the defect from the table.
2. Run `bunx tear test tests/races/<test>.tear.ts --runs 200 --conditions browser` and copy the token from the `replay:` line at the end. The tokens next to the labels are only examples of passing runs.
3. Remove the defect.
4. From `tests/races`, run `bunx tear pin <test>.tear.ts <token> --conditions browser --kind property --id <pin>`.
