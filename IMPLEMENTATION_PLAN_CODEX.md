# Runspell implementation plan for Codex

This is the active plan for runtime, editor, integration, security, and release work. Use the [ChatGPT implementation plan](IMPLEMENTATION_PLAN_CHATGPT.md) for small GitHub changes. Apply the separate [Optimization and Reliability Roadmap](OPTIMIZATION_ROADMAP.md) at every gate. The [planning archive](docs/archive/) preserves earlier rationale and design details.

## Where to start

**MVP acceptance is open.** The local editor, typed compiler, workspace drafts, revision API, immutable activation, runtime worker, trigger routes, approvals, and receipt storage exist. The latest recorded full baseline passed, and the follow-up review passed eight targeted Studio browser tests and ten PostgreSQL integration tests. A one-node read-only workflow ran in the real local executor with a test dispatcher. The cloud handoff, three real example workflows, connected editor gaps, and operational qualification remain open. See the [evidence log](docs/MVP_PROGRESS.md).

1. Reproduce a clean start and the one-node `Manual → output.return` path using the preview, Clerk development sign-in, disposable or development PostgreSQL, API, and Trigger.dev development worker. Inspect the browser run status, pinned version, and receipt. Capture the exact command or step that fails and fix its cause. Use the local database integration test to check the executor while provider access is pending.
2. Complete connected canvas authoring and execution diagnostics. Track each remaining acceptance item in the evidence log.
3. Qualify the authorized providers and run the three mandatory workflows. Then close the operating checks and the release gate. Provider access blocks only the tests that need it.

## Product boundary and architecture

- Ship an end-to-end prompt-to-receipt workflow: sign in, connect authorized accounts, create or edit, validate or test, explicitly activate, execute, and review actual evidence. Preserve Runspell’s existing landing page, workspace shell, background, themes, and frontend identity.
- Keep one engine and one executable workflow format. Use TypeScript/Fastify, PostgreSQL with scoped roles and a transactional outbox, Clerk development identity or the existing OIDC backend, Trigger.dev, private artifacts, Steel with deterministic Playwright, and Gemini behind the validated planner. Prefer official APIs and signed events. Use browser actions where the task requires them. Evaluate Stagehand only for a bounded, validated locator need.
- Use versioned registry actions with typed config, inputs, outputs, scopes, timeouts, side-effect and retry rules, and evidence hooks. Compile and check authorization and budgets before activation. Manual, webhook, and schedule bindings may coexist. Each run records one initiating source and pins an immutable version. The MVP supports sequential actions and simple conditions.
- Limit spending to **$0 additional**. Verify account capacity and overage protections before provider tests. Use authorized test accounts and destinations, including the portal, repository, Slack channel, Sheet, and email recipient. Production deployment and live production writes require separate authorization.

## Delivery sequence and exit gates

| Step | Codex work | Exit evidence |
| --- | --- | --- |
| 1. Baseline and onboarding | Reproduce setup on a clean development environment. Keep the existing stack. Reduce setup friction and remove or combine code only where checks show the affected callers still work. Preserve existing drafts and database compatibility. | The setup instructions work from a clean checkout. Typecheck, build, unit, DB, browser, and frontend checks pass or have a recorded blocker. |
| 2. Provider proof and connection security | Qualify local Trigger.dev dispatch, then Trigger.dev → Steel → Playwright with an authorized read-only target. Confirm cleanup after success and failure, remote network restrictions including subrequests, profile and protected viewer access, and GitHub read access. | A real read and cleanup are recorded with authorized access, no credential disclosure, and verified free capacity. |
| 3. Live vertical slice | Complete immutable execution, verified connections, typed browser/API steps, checkpoints, conditions, transforms, approvals with expiry, cancellation, bounded retries, and private artifacts. Connect authorized runs to Flight Recorder. | The controlled invoice flow runs manually with evidence of the actual action and cleanup. |
| 4. Triggers | Complete signed generic and GitHub ingress, outgoing delivery, and timezone-aware schedules with provider reconciliation and queue/skip policy. | One workflow version runs manually, through a signed event, and through a real scheduled occurrence. A duplicate event or occurrence creates one logical run. |
| 5. Integrations and workflow acceptance | Qualify the narrow GitHub, Slack, Sheets, and Resend slices and run the three mandatory examples below. | Provider or external-state evidence matches the receipt for every required action. |
| 6. Workflow Canvas Engineering and GHOST | Complete the dedicated phase below. | Validate the editor checklist and complete two verified, consented read-only GHOST replays with sensitive inputs excluded. |
| 7. Release stabilization | Run failure/security checks, stage a full workflow soak, qualify alert delivery, and restore data, permissions, and private artifacts in a rehearsal. Fix or record each open gate. | The full local and opt-in live acceptance evidence is recorded and the release gates are satisfied. |

The steps retain the original numbering. Canvas work with local fixtures can proceed while provider gates are open. Verify read-only provider behavior before enabling controlled writes.

## Four signature capabilities

1. **Prompt Studio.** Convert prompts into a constrained plan and validated draft. Surface assumptions, clarifications, unsupported actions, and missing permissions. Stream ordered validated planning and graph events, recover by cursor or snapshot, support cancellation, and offer explicit review for conversational revisions. Preserve workspace and selected-node context. AI can propose changes to a draft. Activation and execution require explicit authorized user actions. Verify 20 representative live planner cases, covering the three examples, unsupported requests, credentials, conflicts, reconnect, cancellation, and malformed output.
2. **Hybrid Execution.** Combine browser reads and controlled actions with official APIs in one typed runtime. Support navigate, click, fill, structured DOM extraction, and allowed downloads with deterministic selectors, waits, and assertions. Use verified credential scopes, request/response bounds, approved origins, and safe outputs. Release browsers during long approval waits and revalidate state on resume.
3. **GHOST.** Start and stop a consented recording in an authorized Runspell-managed browser. Convert allowed navigation, clicks, and safe inputs into editable typed nodes with stable locators and parameter placeholders. Coalesce redundant actions and flag ambiguous steps. Exclude passwords, MFA, tokens, cookies, and unrelated browser activity. Verify one navigation, one safe click, and structured extraction with two observed read-only replays. Local Chrome evidence exists. Qualify the remote managed session and protected viewer separately.
4. **Flight Recorder.** Show authorized history, real run/version/trigger details, attempts, durations, redacted inputs and outputs, diagnostics, approvals, artifacts, and provider IDs when available. Support cursor recovery, timeline replay, and downloadable receipts. Distinguish validation, simulation, live read, controlled write, and production modes, as well as observed completion, verified external outcome, and unknown outcome. Keep evidence private and apply retention. Video replay is optional.

## Step 6. Workflow Canvas Engineering

Implement core interactions first, then intelligent authoring, execution visualization, and advanced interactions. Use React Flow, GSAP, lazy ELK.js, Lucide React, and shared Zod validation. Reuse state and history. Add Zustand or Zundo only where compatible and justified. Liveblocks collaboration follows the MVP.

Use Power Automate’s panel organization, n8n’s workflow clarity, Figma’s canvas navigation, Dify’s configuration and variables, UiPath’s execution legibility, and Make’s recognizable integration nodes as references within Runspell’s existing design.

| Scope | Acceptance checks |
| --- | --- |
| Editor layout | Left library searches and groups registry-supported actions, lists descriptions, required configuration, recents, and frequent actions, and supports drag and drop. Center canvas preserves working area and mixes manual and AI-authored nodes. Right panel keeps Prompt Studio conversation across Prompt Studio, Node Inspector, and Run Details tabs. Bottom Flight Recorder has logs, timeline, input/output, diagnostics, receipt export, and replay. Panels collapse and resize independently, including usable keyboard and responsive behavior. |
| Interactions | Verify pan/zoom, minimap/fit, drag/drop, multiselection, copy/paste/duplicate/delete, undo/redo, shortcuts, context menus, edge insertion, snapping, alignment guides, and semantic zoom. Verify typed handles, compatible-handle highlights and invalid/cyclic connection rejection. Check horizontal/vertical ELK layout and edge routes. Arrange newly generated workflows and preserve manually positioned nodes during incremental edits unless the user requests re-layout. |
| Node system | Use compact Lucide icons, labels, category, handles, configuration and credential states, status, duration, attempts, and errors where applicable. Keep category colors tied to the existing theme: triggers violet, browser blue, API teal, AI purple, logic amber, approvals orange, integrations cyan, and outputs green. Provide accessible text for states. Support trigger settings, typed node configuration, mappings, prior outputs, and connection references. |
| Authoring and recovery | Manual and AI edits share a revision-checked authoritative draft. Verify debounced server autosave, refresh recovery, conflict handling, and draft-only history. Support selected-node context, persisted conversation, clarification, cancellation, reconnect, explanations and validation help. Highlight proposed additions, removals, and modifications in place. Verify explicit accept/reject and stale proposal rejection. Use GSAP for actual validated operations and accepted transitions. Layout, viewport, and selection remain presentation-only. |
| Execution and replay | Expose the execution toolbar, input entry, approval decisions, and authorized controlled tests for eligible selected nodes. Display pending, running, succeeded, failed, retrying, awaiting approval, cancelled, and unknown outcomes from recorded state. Pulse edges and highlight the actual taken branch only with execution evidence. Verify duration, retries, input/output, error diagnostics, and replay pinned to the matching activated version. Keep testing mode and write authority explicit. |
| Performance | Memoize nodes/edges, use granular subscriptions and incremental graph updates, separate layout from interaction in an ELK worker, and limit offscreen rendering where useful. Respect reduced motion. Compare 10-, 25-, and 50-node load and interaction results with comparable baselines. Track any uncrossed gate in the evidence log. |

The existing editor covers much of the core interaction set. Prioritize version-safe autosave, connected graph streaming, visual diffs, preservation of manual positions, evidenced branch traversal, trigger/approval controls, and richer diagnostics. Validate the full table before marking Step 6 complete.

## MVP integrations and palette

| Priority | Scope |
| --- | --- |
| P0 | Manual start, signed incoming webhook, HTTP GET/POST/PUT/PATCH/DELETE with read or explicitly approved controlled-write policy, outgoing webhook with optional signing, and timezone-aware schedule. |
| P1 | Google Sheets controlled read/append/update with narrow scopes and write verification, Slack incoming-webhook notification, and Resend to approved recipients. |
| P2 | Broader GitHub, Gmail read/events, and Google Drive file storage. The narrow GitHub `pull_request` event and PR read slice is required now for the developer example. |

The starter palette includes manual/webhook/schedule bindings, browser navigate/click/fill/extract/download, HTTP request and webhook acknowledgement, condition and typed transforms, AI generate/summarize/structured extraction, approval, the agreed integration actions, and return/save-artifact/outgoing webhook. Acknowledge webhook ingress promptly and send asynchronous results separately where needed. Show supported actions from the registry and clearly mark any unavailable capability. Salesforce, Microsoft 365, Stripe, WhatsApp Business, and Shopify stay outside MVP scope.

## Three mandatory end-to-end workflows

Provide importable templates and equivalent validated prompt-generated drafts for all three. Use controlled data and authorized connections. Verify actual provider results alongside the receipt.

| Example and prompt | Real acceptance |
| --- | --- |
| **Automated market research.** “Every day at 9 AM, open the approved product listing website, extract product names, prices and URLs, append the results to my Google Sheet and send me an email summary.” | Run manually and at a real timezone-aware occurrence. Check visible values and provenance, normalize currency where appropriate, verify controlled Sheet rows/ranges and stable record keys, and capture the Resend message ID. Confirm duplicate occurrences do not repeat effects. Distinguish provider acceptance from inbox delivery. |
| **Developer automation.** “When a pull request is opened in my test GitHub repository, fetch its details, summarize the changes and notify my Slack channel.” | Open an actual test PR. Verify signature, delivery identity and deduplication, fetch metadata/files with least privilege, and summarize bounded untrusted data. Post once to the approved Slack channel and verify delivery where possible. Check invalid signatures, unsupported events, duplicates, and provider failure. Reconcile uncertain delivery before retrying. |
| **Invoice processing.** “When an invoice request arrives, open the authorized invoice portal, extract the invoice ID and amount, request approval if the amount is above INR 50,000, download the invoice and submit the result to the approved API.” | Use real pages and test downloads on a controlled portal. Exercise below/above threshold, rejection, and expiry. Release the browser during approval and revalidate login and invoice state after resume. Verify the private artifact and durable idempotent result in the controlled receiver. Test duplicate webhooks, expired login, changed locators, browser loss, ambiguous writes, and cancellation. Visible structured fields are sufficient for this example. |

## Operational release checks

- Verify tenant isolation for drafts, connections, profiles, runs, approvals, and artifacts. Keep secrets encrypted, scoped, revocable, and out of graphs, prompts, logs, and receipts. Validate external data and treat page, PR, and document text as untrusted model input. Test role checks on each sensitive action, redaction, safe downloads, and retention cleanup against the existing 30-day evidence target.
- Verify raw signed webhook bodies using provider conventions and constant-time comparison. Apply generic timestamped replay protection and GitHub delivery deduplication. Resolve tenancy from the server-owned binding and persist ingress/run/outbox together. Test deny rules for unsafe destinations, DNS changes, redirects, and browser subrequests.
- Prove dispatch and worker recovery, stable operation IDs, idempotency across lost acknowledgements, quota and concurrency bounds, per-connection leases, cancellation, approval expiry, and orphan cleanup. Retry eligible transient failures with bounded backoff. Reconcile uncertain writes and use `needs_attention` when verification fails. A recovery run preserves the original version and logical operation keys.
- Stage authorized faults and a representative workflow soak. Measure latency, queue delay, failures, retries, cleanup, resource use, and cost against the Optimization Roadmap. Verify operational alert delivery for dispatch backlog, cleanup failures, unusual failures, and quota exhaustion. Rehearse backup and restore for database records, access policies, and private artifacts, then reconcile pending work before resuming.
- Confirm the three CI jobs in [Quality gates](.github/workflows/quality.yml) and have a repository admin require them on `main` when authorized. Rehearse runbook setup, cleanup, and rollback. Confirm public name review and hosting, storage, retention, and region decisions before public launch.

Run `npm ci` and `npm run baseline:phase0 -- --include-db --include-browser` with Node 24+, Python, Chrome, and PostgreSQL tools. Record the commit, environment versions, test counts, timings, failures and skipped checks. Compare timings on comparable hardware. The baseline report at `.phase0/baseline.json` is local. Keep opt-in provider checks separate and record their actual evidence in the [progress log](docs/MVP_PROGRESS.md). See [local setup and troubleshooting](README.md#quick-start) for prerequisites. If the Windows test port is reserved, choose a free loopback port using `RUNSPELL_PREVIEW_PORT`.

## After MVP acceptance

| Milestone | Work and exit evidence |
| --- | --- |
| M6. Integrations and document intelligence | Prioritize demonstrated demand for deeper connectors, forms and human tasks, and evidence-backed PDF/OCR/structured extraction. Verify permission scope, typed mappings, accuracy, review, and cost. |
| M7. Recording and reuse | Expand consented recording, stable replay editing, private templates, and versioned subworkflows/sharing. Verify pinned dependencies, bounded nesting, and workspace access. |
| M8. Advanced workflows and extensions | Evaluate bounded loops, branching and joins, workspace tables, isolated code transforms, and authenticated MCP or curated connectors. Test quotas, cancellation, isolation, authorization, and revocation. |
| M9. Enterprise operations | Validate business queues and SLAs, audit, retention, DLP, release promotion/rollback, and demand-led SSO/SCIM or enterprise connectors. |

Advanced autonomy, self-healing, arbitrary code, desktop RPA, marketplace features, and collaborative editing stay out of MVP. Review measured bottlenecks and user demand before approving expansion work.
