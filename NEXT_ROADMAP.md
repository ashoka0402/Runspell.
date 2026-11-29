# Runspell Next Roadmap

> Created 29 November 2026. This is the delivery order for the next phase. It does not replace [ROADMAP.md](ROADMAP.md), [OPTIMIZATION_ROADMAP.md](OPTIMIZATION_ROADMAP.md), [BACKEND_PLAN.md](BACKEND_PLAN.md), or the expansion addendum.

## Current baseline

- Implemented locally: typed workflow contracts, drafts and versions, workspace isolation, connection **metadata**, Gemini planning API, mock run admission/worker, and mock Flight Recorder receipts.
- Not implemented: live browser/API execution, attached/verified credentials, Trigger.dev worker dispatch, Steel sessions, real Playwright actions, webhook ingress, schedules, durable live approvals, and production operations.
- The dashboard's browser, webhook, schedule, and run examples are not proof of live integrations.

## Phase 0 — Optimize and establish a baseline

**Status:** implemented locally on 29 November 2026. The first GitHub Actions run, branch-protection setup, and a supported Node 24 baseline remain manual; see [PHASE_0_MANUAL_WORK.md](PHASE_0_MANUAL_WORK.md).

1. Make simulations and live states unambiguous in every relevant UI/API response.
2. Add baseline measurements for planner tokens/latency, mock-run duration, database/API latency, UI rendering, failure categories, and cost placeholders.
3. Strengthen regression gates: unit, database, browser UI, integration-contract, security/isolation, and fault-injection coverage; run them in CI.
4. Close reliability gaps in the existing mock engine: per-step state, idempotency/reconciliation model, bounded retries/timeouts, cancellation, cleanup, redaction, retention, and alert-ready telemetry.

**Exit gate:** a repeatable baseline and a passing regression suite; no UI claims an external result without observed evidence.

## Phase 1 — Prove the provider runtime before features

1. Choose one controlled portal, one API/event provider, test accounts, an approved spend limit, and allowed destination policy.
2. Add a development-only Trigger.dev → Steel → Playwright **read-only** smoke task: bounded session, CDP connection, approved navigation, evidence, and `finally` cleanup.
3. Verify session/profile handling, access/viewer behavior, network restrictions, timeouts, orphan-session reconciliation, and measured browser usage.
4. Add encrypted, workspace-scoped credential attachment and connection verification; never persist credentials, cookies, CDP URLs, or secrets in workflow definitions, receipts, or logs.

**Exit gate:** controlled live smoke succeeds and failure cleanup is demonstrated. Do not enable a write action yet.

## Phase 2 — Build the first live execution slice

1. Dispatch immutable workflow versions through Trigger.dev from the existing transactional outbox.
2. Implement only the selected portal/API actions with typed inputs/outputs, connection leases, destination controls, artifacts, evidence, and outcome verification.
3. Add safe retries, external idempotency keys where supported, durable checkpoints, cancellation, basic approval with expiry, and `needs_attention` for ambiguous writes.
4. Connect Prompt Studio and Flight Recorder to authorized backend state; complete the representative prompt suite and real receipt flow.

**Exit gate:** one manual, controlled workflow runs end-to-end without duplicate side effects or leaked browser sessions.

## Phase 3 — Add triggers after the live core is safe

1. **Webhooks:** add provider-specific signed ingress using the raw request body; verify signature, timestamp/replay protection, payload limit, and provider event ID before interpreting payloads.
2. Map an authenticated endpoint/connection to its workspace server-side; deduplicate each event/workflow, create event + run + outbox transactionally, acknowledge duplicates, and record a redacted receipt.
3. **Schedules:** add timezone-aware Trigger.dev schedules with stored provider IDs, occurrence deduplication, overlap policy, pause/delete reconciliation, and visible next-run time.
4. Test duplicate, late, invalid-signature, and failure cases. Never hold a browser session open while awaiting an approval or schedule delay.

**Exit gate:** the controlled workflow starts manually, from a signed webhook, and from a schedule with one logical execution per event/occurrence.

## Phase 4 — Launch hardening

1. Complete operations: quotas/concurrency, alerting, dashboards, private artifact storage, retention/deletion, backup/restore, and staging soak tests.
2. Complete security review: tenant isolation, SSRF/network enforcement, secret and screenshot redaction, authz, webhook verification, and dependency review.
3. Verify representative faults: worker/browser loss, expired login, changed selector, provider outage, rejected/late approval, duplicate event, unknown write outcome, and cancellation.

**Exit gate:** M5-style prompt-to-receipt acceptance suite and release checklist pass; production deployment remains a separate authorization.

## Phase 5 — Add agreed product features, in demand-led order

1. **M6:** selected connectors, enhanced human tasks, document intelligence, and file/data utilities.
2. **M7:** consented browser recorder, replay editor, reusable subworkflows, and private templates/sharing.
3. **M8:** bounded loops/parallel branches, workspace tables, controlled research/extraction, then isolated custom-code and authenticated MCP publishing.
4. **M9:** business work queues, governance/DLP, release promotion/rollback, enterprise integrations, and SSO/SCIM only when customer demand justifies them.

Each feature must have typed contracts, permissions, limits, redaction, evidence, tests, and an explicit acceptance gate before the next feature class begins.
