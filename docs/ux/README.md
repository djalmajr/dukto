# Usage Catalog

This folder describes what people do with Dukto and how each promise is checked. It is the base for the end-to-end tests, the guided explorations, and the concurrency tests.

- [Personas](personas/) are the roles that a person takes while using the app. Dukto has no accounts, so each persona has a starting state of the device instead of a test account.
- [Flows](flows/) describe one goal each: the persona, the platforms, the steps, and numbered criteria that can be observed.
- [Coverage](coverage/README.md) says which existing test checks each criterion and which criteria have no test.
- [Surfaces](coverage/surfaces.md) lists every screen, dialog, and message with the flows that reach it.
- [Explorations](explorations/README.md) says which flows a model has explored in the real app, and in which version.

## Change the catalog

When a change adds or removes something that a person can see or do:

1. Update the flow. Do not reuse the number of a removed criterion.
2. Update the coverage map in the same change. Open the test and confirm that it checks the criterion before you list it.
3. Update the list of surfaces.
4. Run the audit:

```sh
bun run ux:audit
```

A regression test for a flow starts its title with the flow ID, for example `accept-a-transfer: Escape does not answer the request`.
