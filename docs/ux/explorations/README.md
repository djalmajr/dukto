# Explorations

In an exploration, a model uses the real app with the goal of a flow and the role of a persona. It looks for what the tests do not check. Each file here records the explorations of one flow. A flow without a file was never explored.

## Read a record

- **Content** has the hashes of the source trees that were explored. Compare them with the current ones to see whether the code changed since then:

  ```sh
  git rev-parse HEAD:src HEAD:src-tauri/src
  git diff --stat 515e6ed -- src src-tauri/src
  ```

- **End** says whether the round covered its goal. A round that stopped at the step limit is partial.
- **Triage** counts the findings that a person or a script reproduced. The other findings were false, were already fixed, or were product decisions.

## Add a record

Add a section to the file of the flow after the triage, with the newest first. Write "not recorded" for what cannot be proved. An aborted round does not count.

Explorations have run on macOS, on Linux, in the iPhone simulator, and in an Android emulator. None has run on Windows or a physical phone.
