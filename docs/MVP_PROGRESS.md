# MVP implementation evidence

Recorded 30 November 2026. Live release acceptance is open. See the [Codex plan](../IMPLEMENTATION_PLAN_CODEX.md) for current scope and sequencing.

- The editor includes the node library, typed handles, edge insertion, context menus, history, layout worker, inspector, execution controls and receipt drawer. Authenticated drafting and explicit AI revision review use the workspace API.
- The runtime includes encrypted connection credentials, immutable activation, a transactional outbox, signed ingress, schedule bindings, approval persistence and a restricted worker. Provider acceptance requires real evidence under approved account limits.
- This increment blocks missing or invalid trigger inputs before any step executes, rejects them during manual admission, and accepts JSON run inputs in the toolbar. Live receipts now use the replay format and carry a workflow digest without the private definition.
- Local PostgreSQL backup and restore were exercised against disposable data. The Chrome GHOST check recorded controlled interactions and replayed the reviewed result twice. The remote managed session and protected viewer flow still require qualification.
- Node 24.22.3 verification passed type checking, the build, 85 unit tests, five Python frontend checks, ten PostgreSQL integration tests with isolation SQL, and all 25 browser tests. The editor also rebuilt successfully after the manual input controls changed.
- In the latest editor benchmark, 10-, 25- and 50-node graphs loaded in 1,254, 2,158 and 1,551 ms. Selection samples ranged from 158 to 525 ms. These are browser-driver wall times from three selections per size. They do not establish isolated render latency or a production threshold.

## Open acceptance gates at this checkpoint

- Verified free provider capacity and account protections, authorized reachable test destinations, Trigger.dev and Steel dispatch/cleanup, and profile and network isolation.
- All three mandatory workflows against the approved providers, 20 live planner cases, external selected-node tests where supported, and remote GHOST acceptance.
- Complete accepted graph streaming and playback, evidence for the traversed conditional edge, and full run diagnostics, as required by Step 6.
- Staging workflow soak, operational alert delivery, application/permissions and artifact recovery.
- $0 additional spending. No live provider tests or deployments were initiated during this increment.
