---
id: answer-several-requests
name: "Answer several requests"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Three devices send at almost the same time."
---

## User goal

Decide about each request without mixing them.

## Steps

1. **Read the first request** → only one dialog is shown.
2. **Select Accept** → the second request appears.
3. **Select Reject** → the third request appears.
4. **Cancel the third request on its sending device** → the dialog closes.

## Expected result

Each sender got the answer that was given to their request.

## Criteria

- **C1** Requests appear one at a time, in the order of arrival.
- **C2** Each answer goes to the request on the screen.
- **C3** A waiting request that expires or is canceled leaves the queue without closing the current one.
- **C4** In any order of arrivals, answers, limits, and cancellations, no request is answered twice, lost, or shown after its end.
- **C5** Pressing Enter or Space again, or holding it down, never answers the next request.
- **C6** Every request, also the one that opens the dialog, ignores Accept and Reject for its first 500 ms, with a mouse, a finger, a pen, or a key, and stays on the screen. With a pointer, the time counts from when it goes down, so a press that starts on one request never answers another.
- **C7** After that, one press answers it.
- **C8** When the answer to a request fails after another one took its place, the other one shows no error, and the page says whose request could not be answered.
