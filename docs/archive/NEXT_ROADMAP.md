# Runspell continuation roadmap

> Archived planning source. Current work is tracked in the [Codex plan](../../IMPLEMENTATION_PLAN_CODEX.md) and the [ChatGPT plan](../../IMPLEMENTATION_PLAN_CHATGPT.md). Status and instructions below reflect the original document.

The approved [MVP implementation brief](MVP_IMPLEMENTATION_PLAN.md) remains the delivery scope. See the [implementation evidence](../MVP_PROGRESS.md) for current verification and blockers. Apply the [optimization roadmap](../../OPTIMIZATION_ROADMAP.md) at each gate.

## Finish MVP acceptance first

1. Qualify the controlled provider runtime. Confirm authorized destinations, credentials, free capacity and overage protection under the $0 limit. Verify Trigger.dev dispatch and Steel network controls, session cleanup, and protected viewer/profile access before enabling controlled writes.
2. Close remaining editor and execution gaps. Verify revision recovery and progressive authoring in the authenticated editor. Finish run input entry and approval controls, evidence based conditional paths, and diagnostics. Qualify controlled individual-node tests within the supported adapter policy.
3. Run the three mandatory workflows against approved providers. Record provider evidence for manual, webhook, and schedule runs, deduplication, approval resume, and write verification. Qualify the 20 representative live planner cases and repeat GHOST replay in the approved managed environment.
4. Complete operating checks. Verify alert delivery, reconcile interrupted dispatch and cleanup, rehearse restore with application access policies and private artifacts, and run a staging workflow soak with fault injection. Compare latency, retry rates, resource use and cleanup against the recorded baseline.

## After MVP acceptance

| Order | Remaining scope | Exit evidence |
| --- | --- | --- |
| M6 | Deeper connector coverage, enhanced human tasks, and document processing | A prioritized workflow passes permission, accuracy and cost checks. |
| M7 | Versioned reusable workflows, private libraries, and sharing | Reuse preserves the pinned dependency version and workspace access rules. |
| M8 | Bounded orchestration and authenticated extensions | Resource limits, failure handling, and isolation hold under representative load. |
| M9 | Enterprise operations and governance | Audit, retention, recovery, and identity controls pass documented release checks. |

Keep working from measured bottlenecks. Prioritize correctness and reliability before performance and cost changes.
