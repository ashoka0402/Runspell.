# Canvas editor implementation notes

References reviewed: [Fuzzie editor](https://github.com/webprodigies/fuzzie-production/tree/main/src/app/(main)/(pages)/workflows/editor), and the owner's [browser automation workflow editor](https://github.com/ashoka0402/browser-automation/tree/main/features/workflows).

The Fuzzie repository has no declared license in repository metadata and no LICENSE file was found in its tree. Its general editor interactions are reference material; no third-party implementation code was copied. The existing Runspell action registry and canonical Workflow schema remain the source of truth. The owner's browser automation repository informed compact action cards, registry-derived presentation and upstream output selection.

- Node cards represent supported registry actions, with distinct action icons, parameter/mapping counts, and observed runtime status. Click to place, drag to position, click a card to configure.
- Normal control-flow connections and conditional True/False handles are explicit. Inserting an action on a branch preserves its original branch. Conditions need separate explicit targets.
- Typed data connections check the selected action schemas and guaranteed upstream paths. At joins, merely reachable outputs are not necessarily available on every execution path. Untyped/structured mappings remain editable via the existing advanced settings and strict compiler.
- Local incomplete drafts remain editable; activation continues to require full compiler validation. The existing trigger bindings, workspace authorization, browser adapters, GHOST, AI assistant and Flight Recorder are unchanged.
- The earlier browser project uses Stagehand over Steel. Runspell already has Steel-backed deterministic browser actions, so the older runner and free-form agent actions are not imported. Existing origin, connection, approval, and runtime guards stay intact.

Verification commands: npm run typecheck; npm test; npm run build; npm run test:browser. The graph-logic tests cover branch identity, insertion, compatible upstream mappings, cycle prevention and placement.
