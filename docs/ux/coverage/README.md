# Coverage Map

Each file in this folder maps the criteria of one group of flows. A criterion has one or more lines:

| State | Meaning |
| --- | --- |
| `test` | This test checks the criterion, or the part of it given in the note. |
| `gap` | Something is not checked. The layer is the recommended one, and the note says what to check. |

A criterion with only `test` lines is covered. One with both kinds is partly covered. One with only `gap` lines has no test.

## Layers

| Layer | What it runs |
| --- | --- |
| `unit` | Frontend logic with `bun test` |
| `contract` | A test that reads source text. It protects a decision but does not run the behavior, so it never covers a criterion alone. |
| `rust` | Native code with `cargo test` |
| `tear` | A model of transfer events in `tests/races`, or a property that `bun test` or `cargo test` runs with many generated inputs |
| `tear-property-front`, `tear-property-rust` | A rule for every generated input, for gaps |
| `tear-model-front`, `tear-model-rust` | Sequences of actions, for gaps |
| `tear-concurrency-front`, `tear-concurrency-rust` | Actions that overlap, for gaps |
| `e2e` | The interface or the whole app, for gaps. The project has no end-to-end runner yet. |

## What the audit checks

`bun run ux:audit` fails when:

- a flow has no valid ID, persona, platform, or criterion, or two flows share an ID;
- a criterion has no line in the map, or the map names a flow or criterion that does not exist;
- a listed file or test does not exist, is skipped or ignored, or its name appears twice in the file;
- a `contract` test is the only thing listed for a criterion, or a gap has no note;
- the list of surfaces names a missing file or flow.

The audit compares names. It does not know whether a test really checks its criterion, whether the test passes, or whether a new screen is missing from the list. A person confirms these in the review. The `bun run test` command also runs the audit.

The pages in `tests/ui` are opened by hand, so they do not count as tests here. The command-line tests in `scripts/test-cli.mjs` and `scripts/test-cli-concurrency.mjs` use the same transfer code but have no named cases, so they are not listed either.

Tests marked "Skipped on CI" need multicast on the network. Run them on a local computer.
