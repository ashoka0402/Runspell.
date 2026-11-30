# Runspell — MVP implementation brief for Codex

> Archived planning source. Current work is tracked in the [Codex plan](../../IMPLEMENTATION_PLAN_CODEX.md) and the [ChatGPT plan](../../IMPLEMENTATION_PLAN_CHATGPT.md). Status and instructions below reflect the original document.

Status: owner-directed implementation scope, 30 November 2026.

## 1. Objective and instructions to Codex

Implement a genuinely usable, locally runnable Runspell MVP, not another mock dashboard or architecture-only prototype. A user must be able to sign in, connect authorized accounts, describe a workflow, inspect/edit the generated graph, validate/test it, activate an immutable version, run it manually or from a real trigger, and inspect real outcomes. Complete the three acceptance workflows in section 8. Implement and test in small coherent increments, retaining existing working code.

Read [ROADMAP.md](ROADMAP.md), [NEXT_ROADMAP.md](NEXT_ROADMAP.md), [BACKEND_PLAN.md](BACKEND_PLAN.md), [OPTIMIZATION_ROADMAP.md](../../OPTIMIZATION_ROADMAP.md), [additional.md](additional.md), the [expansion addendum](Relay_Expansion_Addendum_2026-11-19.md) and [README.md](../../README.md) before making changes. Inspect the actual tree and dependencies; do not blindly introduce a second framework, engine, queue, or duplicate implementation. This brief defines the selected MVP scope and sequencing within those plans. Preserve their safety, isolation, validation and explicit activation gates. Where this brief advances previously deferred features, implement only the explicitly bounded slice below.

**No landing-page redesign or cosmetic frontend overhaul.** Keep the existing background, visual identity, layout, dark/light themes and workspace shell. Changes to the workflow canvas and existing screens are allowed only to make the MVP functional and satisfy the canvas requirements below; do not implement the previously discussed UiPath-style marketing sections now.

Do not claim that a fixture, screenshot, stub, mock executor or synthetic output is a live integration. Do not create fake tests or hardcode successful responses. If provider credentials, allowed origins, test accounts or budget approval are missing, implement the integration and meaningful offline tests, list exact manual setup steps, and mark the live acceptance gate blocked until it can actually be run. Do not silently substitute mock execution for live execution. No production deployment or uncontrolled external writes are authorized by this brief.

## 2. Starting point and architecture

As recorded in the current README and NEXT_ROADMAP, Runspell already has a static frontend/workspace, isolated React Flow/GSAP editor, fixture-based Prompt Studio, Fastify/TypeScript APIs, PostgreSQL draft/version storage, workspace isolation, Gemini planning adapter, connection metadata, mock admission/outbox/worker and mock Flight Recorder. The Studio is not yet wired to the live planner; attached/verified credentials, live Trigger.dev dispatch, Steel/Playwright actions, webhook ingress, schedules and durable live approvals remain incomplete. Recheck this baseline before implementing.

- Preserve existing Fastify, PostgreSQL, Clerk/OIDC, typed workflow contracts and transactional outbox; use immutable activated versions.
- Gemini authors candidate plans and revision proposals; compiler/registry and policy checks validate them. AI never independently authorizes execution.
- Trigger.dev orchestrates durable execution, retries, waiting and schedules; Steel provides isolated browser sessions; Playwright performs deterministic browser actions. Evaluate Stagehand only for bounded, validated semantic resolution where necessary.
- Use official APIs where possible, browser automation when the required API action is unavailable, and signed webhooks for events. A missing API key does not automatically require a browser.
- Use one execution model across manual, scheduled and event triggers. Allow multiple trigger bindings per workflow; record one initiating source per run.
- Start sequential with simple conditions. Keep bounded parallelism, general loops, unrestricted code execution, connector marketplace, autonomous agents/self-healing and desktop RPA outside MVP.
- Reuse private artifact storage interfaces and existing authorization. Keep secrets encrypted and scoped; do not store tokens, browser cookies or sensitive CDP URLs in graphs, prompts, receipts or logs.

## 3. Four signature features

### 3.1 Prompt Studio

- Wire the existing Studio to the real authenticated Gemini planning API rather than fixture generation in live mode.
- Prompt -> requirements, explicit assumptions/clarification -> typed candidate plan -> validated editable graph. Use supported registry actions only; report unsupported requests and missing connections, never invent integrations.
- Stream accepted graph changes and planning events with ordered IDs, reconnect/replay and cancellation; preserve drafts across refresh.
- Support conversational revisions as reviewable diffs (e.g., add a conditional approval, change a trigger). Reject stale revisions. Never mutate an active version silently.
- Show credentials/permissions required, test mode and validation errors. Require explicit user activation before live execution.
- Verify at least 20 representative prompts, including invalid/unsupported actions, missing credentials, conflicting edits, reconnect, cancellation and malformed model output. Include all three example prompts in section 8.

### 3.2 Hybrid Execution

- Implement controlled real API and browser actions using the same typed engine, input/output mapping and run lifecycle.
- First prove Trigger.dev -> Steel -> Playwright read-only navigation with bounded session lifetime and cleanup; then one controlled portal and one API/event provider. GitHub is the selected initial event/API provider; choose a public or explicitly authorized invoice/demo portal with actual accessible browser interactions and an approved test account if login is needed.
- Use API request/response contracts, connection verification, explicit timeouts, response bounds, allowed origins, secure redirects and safe output validation.
- Browser nodes: navigate, click, type/fill, extract structured DOM data, download allowed files. Prefer robust locators, explicit waits, configured fallbacks and deterministic assertions. Use AI extraction only with structured schema, validated results and provenance.
- Implement simple conditions, data transforms, human approval with expiry and private artifacts. Release the browser during long waits and revalidate state before resuming.
- Implement per-step status/checkpoints, idempotent admission, retry/backoff for safe transient failures, cancellation, exclusive connection leases and cleanup. Do not retry an ambiguous write without supported idempotency or verified outcome; mark it needs_attention and require reconciliation.

### 3.3 GHOST — bounded browser recorder

The earlier roadmap placed recording in M7. For this MVP, bring forward only a minimal usable record-to-workflow slice; defer reusable subworkflow libraries, sharing and advanced recording intelligence.

- Start/stop a consented recording inside an authorized Runspell-managed browser session; record allowed navigation, clicks and safe input interactions. Never collect passwords, MFA, cookies, tokens or other sensitive input values; replace sensitive/configurable inputs with user-supplied parameters. Avoid capturing unrelated activity.
- Convert captured events into editable typed browser nodes with stable locators, explicit parameter placeholders and assertions. Coalesce redundant actions; flag unsupported or ambiguous steps.
- Review the captured graph, edit steps and replay against a controlled account; require explicit approval before any live write.
- Provide clear recording state, stop control and replay result. Do not advertise universal website compatibility or autonomous repair. If browser recording provider constraints block implementation, document the exact blocker and keep GHOST visibly pending.
- Acceptance: record navigation, one safe click and structured extraction (extraction may be explicitly added during review), produce editable graph, replay twice with verified read-only result; prove secrets are not captured.

### 3.4 Flight Recorder

- Connect existing recorder to real authorized runs, not only JSON fixtures. Record run/version/trigger, step state, timestamps, attempts, redacted input/output previews, failure categories, approvals, artifacts, verification and provider identifiers where available.
- Display live execution states and active canvas path using actual events; provide run history, node diagnostics, reconnect/replay of the event timeline and downloadable JSON execution receipts. Session/video replay is optional if securely supported, not a prerequisite for the MVP.
- Clearly distinguish schema validation, mock/simulation, read-only live, controlled write test and production execution; distinguish observed completion, verified external state and unknown outcome.
- Redact sensitive fields and screenshots, protect artifact access, enforce retention and avoid disclosing secrets or cross-workspace records.

## 4. Workflow canvas — retained design and engineering requirements

### Recommended stack

| Technology | Role | Decision |
| --- | --- | --- |
| React Flow (@xyflow/react) | Nodes, edges, pan/zoom and custom handles | Retain core |
| GSAP | Smooth graph generation and accepted revision animations | Retain |
| ELK.js | Layered automatic layout and edge routing | Add if not present; lazy-load and measure |
| Zustand | Scoped canvas UI/editor state | Use if needed; reuse existing state instead of duplicating |
| Zundo | Undo/redo with Zustand | Recommended if compatible; otherwise existing history |
| Lucide React | Node and interface icons | Reuse existing icons |
| Tailwind CSS | Custom node styles | Reuse styling if already present; no migration purely for appearance |
| Zod/shared schemas | Typed node configuration validation | Reuse existing contract validation; no duplicate schema source |
| Liveblocks | Real-time collaborative editing | Later, not a launch dependency |

Keep semantic workflow definitions independent of React Flow rendering/positions. Server validates executable contracts; local layout/viewport/selection are UI state. Persist drafts and graph positions without coupling animations to execution. Do not replace the static shell or migrate to Next.js solely for this brief.

### Functional canvas

- Navigation: infinite canvas, pan/zoom, minimap, fit-to-view, keyboard controls.
- Editing: add nodes through searchable palette, drag/drop, select/multiselect, connect/disconnect, delete, duplicate/copy-paste, undo/redo; prevent invalid connections and cycles within MVP contract.
- Layout: ELK auto-arrange for horizontal/vertical flows, snap-to-grid/alignment guides where useful; respect user positions unless layout is explicitly requested; handle branch routing and avoid overlaps.
- Configuration: inspector for inputs, outputs, credential references, typed mappings and validation errors; show previous-step outputs and missing configuration.
- AI authoring: prompt panel, accepted node generation animation, revision diff and accept/reject. Use real draft events, not fabricated execution.
- Execution: actual node status (pending/running/waiting/retrying/succeeded/failed/cancelled/unknown), active path, duration, errors, step input/output and Flight Recorder linkage.
- Persistence: autosave with revision conflict handling, recovery after refresh, version pinning. Undo/redo affects drafts only.
- Later enhancements after core is stable: grouping/annotations, semantic zoom, richer search and real-time collaboration.

### Node system and interactions

Use compact readable nodes with icon, title, category, typed input/output ports, accessible status indicators and consistent existing theme. Categories: trigger (violet), browser (blue), API (teal), AI (purple), logic (amber), human (orange), integration (cyan), output (green). Adapt colors to existing theme; do not rely on color alone.

Use n8n's clarity, Dify's configuration/variable handling, UiPath's process legibility, Make's recognizable integrations and Figma's navigation fluidity as functional inspiration, not a redesign mandate.

Animations: accepted nodes appear progressively; compatible connection handles highlight; active execution edges pulse only while real events justify it; auto-layout positions transition smoothly; proposed revisions highlight before acceptance; failed nodes show diagnostics. Timeline replay animates recorded events, never a guessed sequence. Respect prefers-reduced-motion and keyboard access. Keep semantic zoom and elaborate magnetic effects optional after core. Profile rendering, memoize nodes, avoid re-rendering entire graph on each event, debounce persistence and move expensive layout off the interaction path if necessary.

## 5. Integration priority matrix (agreed list)

P0 = foundational MVP; P1 = first dedicated integrations; P2 = next connector expansion. **Exception:** a minimal GitHub event/read API slice from P2 is required for the developer acceptance example; retain P2 for broader GitHub connector functionality. Implement P1 actions needed by the acceptance examples before declaring the usable MVP complete. No need for broad CRUD or exhaustive app actions.

| Priority | Integration | Scope |
| --- | --- | --- |
| P0 | Incoming Webhook | Signed/authenticated ingress, validated payload, replay protection, deduplication |
| P0 | HTTP Request | GET, POST, PUT, PATCH, DELETE as registry-supported methods; initially enable read and explicitly approved controlled writes only |
| P0 | Outgoing Webhook | Deliver structured output to approved endpoint; signed delivery where configured |
| P0 | Schedule Trigger | Timezone-aware recurring runs, occurrence deduplication and overlap policy |
| P1 | Google Sheets | Read/append/update controlled rows; narrow OAuth scopes and verify writes |
| P1 | Slack | Send notification via configured incoming webhook |
| P1 | Resend | Send email/report to approved test recipient |
| P2 | GitHub | Repository events and REST API; narrow pull_request event + PR read API required for MVP demo |
| P2 | Gmail | Read emails and email triggers; defer restricted-scope integration |
| P2 | Google Drive | Store files/documents; defer full connector |

Manual trigger is also a P0 built-in. Initial runtime provider spike: GitHub signed webhook and read-only GitHub REST API plus one authorized browser portal; Slack outbound notification is the first simple dedicated action. Then complete Sheets and Resend for the research workflow. Do not build all connectors concurrently. Do not add Salesforce, Microsoft 365, Stripe, WhatsApp Business or Shopify in this MVP.

### Shared connector and trigger contracts

Registry entry includes stable action/event ID, version, typed inputs/outputs, authentication type, permission scope, connection validator, execution adapter, timeout, retry/side-effect policy, verification/evidence hooks. Keep provider secrets server-side. Use approved destination policy and block private/link-local/metadata destinations, unsafe redirects and DNS rebinding for outbound HTTP; limit payloads and response size. Verify provider-specific webhook signatures from raw body before parsing; GitHub uses X-Hub-Signature-256 and delivery ID; use constant-time comparisons, configured secrets and replay/deduplication rules appropriate to provider (do not require a timestamp header GitHub does not supply). Resolve workspace from server-owned endpoint binding; atomically persist event/run/outbox; acknowledge duplicate deliveries without creating duplicate runs. Generic incoming webhooks should define a documented timestamped HMAC protocol or equivalent authenticated scheme. Schedule storage includes IANA timezone, provider ID, next run, pause/delete reconciliation, overlap queue/skip and occurrence deduplication. Outgoing delivery records attempt/status, obeys destination policies and bounded retries; no repeated uncertain side effects.

## 6. Minimum node palette

| Category | Nodes |
| --- | --- |
| Trigger | Manual, Webhook, Schedule |
| Browser | Navigate, Click, Type/Fill, Extract, Download |
| API | HTTP Request, Webhook Response (acknowledge promptly; asynchronous result via outbound webhook where necessary) |
| Logic | If/Else, Transform Data (typed mappings, not arbitrary code) |
| AI | Generate, Summarize, Structured Extraction |
| Human | Approval |
| Integration | Slack notification, Google Sheets read/append/update, Resend send, GitHub PR read/event |
| Output | Return Data, Save Artifact, Outgoing Webhook |

Only expose actions enabled by the actual supported registry and connection policy; show unavailable nodes as clearly labeled pending if needed. Avoid adding unsupported options just to fill a palette.

## 7. Implementation sequence and exit gates

1. **Audit/baseline:** verify actual modules and dependencies, run existing lint/typecheck/unit/DB/browser/build checks, review Phase 0 manual work, preserve working behavior. Identify blocked credentials and choose approved test destinations, controlled portal, test repo, Slack channel, Sheets document and email recipient. Use supported Node version and documented environment setup.
2. **Provider proof and connection security:** complete read-only Steel/Playwright/Trigger.dev smoke test and GitHub read API test, credential encryption and verification, workspace authorization, private artifacts, session cleanup. Gate: verified real read and failure cleanup before any write.
3. **Live vertical slice:** extend existing outbox/worker to dispatch immutable versions; implement typed browser/API actions, outputs, condition, approval, retries/cancellation/checkpoints and receipt. Wire authenticated Prompt Studio and canvas/Flight Recorder to actual state. Gate: controlled invoice workflow manually executes with actual evidence, no duplicate effects.
4. **P0 triggers:** signed GitHub and generic ingress, manual/scheduled triggers and outgoing webhook; verify deduplication, replay/invalid signatures, scheduling overlaps and reconnects. Gate: the same controlled version starts manually, via webhook and via schedule with one logical run per event/occurrence.
5. **P1 connectors and examples:** Slack, Sheets and Resend narrow actions; GitHub minimal event/read adapter. Run all section 8 workflows on real authorized test accounts. Gate: external state or provider evidence matches receipt.
6. **Workflow Canvas Engineering and bounded GHOST:** deliver the editor phase below. Gate on the listed editor checks and two verified, consented read-only replays with sensitive inputs excluded.
7. **MVP stabilization:** run security/fault injection tests, typecheck/build, browser tests, DB integration and opt-in live tests. Document reproducible setup, sample workflows, limits and actual results. Do not declare complete if required live gates remain blocked.

### Step 6 editor acceptance

- **Core editor:** build on React Flow, GSAP, ELK.js, Lucide and the shared Zod registry. Reuse editor state and history. Add Zustand or Zundo only if needed and keep Liveblocks for later. Provide an independently collapsible and resizable node library, central canvas, Prompt Studio/Node Inspector/Run Details tabs, and Flight Recorder drawer. Keep Runspell’s existing themes and shell.
- **Interactions:** verify search and categories, recent and frequent actions, drag/drop, multiselection, clipboard editing, undo/redo, keyboard shortcuts, context menus, edge insertion, typed handles, configuration indicators, minimap, fit, semantic zoom, snapping, alignment guides, and both ELK layout directions. Preserve manual positions when applying incremental revisions. Keep viewport and positions out of execution semantics.
- **Authoring:** preserve conversation and selected-node context across tabs. Verify clarification, cancellation, recovery, connection requirements, and visual review with explicit accept/reject. Stream validated operations, animate accepted changes only, and reject stale revisions without changing activated definitions.
- **Execution:** provide an execution toolbar and controlled tests for selected nodes. Verify status, duration, attempts, actual conditional paths, diagnostics, authorized input/output inspection and receipt replay. Animate active edges only when supported by execution evidence. Replay is pinned to the matching workflow version.
- **Performance:** verify reduced motion and accessible controls. Memoize nodes and edges, use granular updates, debounce persistence and lazy-load ELK in a worker. Measure 10-, 25- and 50-node canvases against the baseline and track any outstanding requirement in the progress log.

## 8. Three mandatory end-to-end example workflows

Provide importable/template graphs and natural-language prompts for each. Templates must use real supported actions, prompt generation must produce an equivalent validated editable graph (not necessarily identical node IDs), and users must attach their own authorized connections. Use controlled test data; don't scrape sites against access rules or touch production records.

### A. Automated market research

Prompt: "Every day at 9 AM, open the approved product listing website, extract product names, prices and URLs, append the results to my Google Sheet and send me an email summary."

Schedule (timezone configurable) -> browser navigate -> structured extraction/validation -> Sheets append/update -> Resend email report -> receipt.

Acceptance:
- Test with an approved stable public/test product page; extract actual visible values with provenance, validate schema and normalize currency where appropriate. Don't invent product data.
- Write a controlled sheet, store record identifiers/ranges and verify actual rows; use a stable run/record key and reconcile uncertain appends.
- Send a real email to approved recipient and capture provider message ID; do not claim delivery to inbox without delivery evidence. Trigger once manually and once through an actual scheduled occurrence; duplicate occurrence must not duplicate logical run or repeat uncertain writes.
- Flight Recorder shows extracted output, Sheets result, email evidence and timings.

### B. Developer automation

Prompt: "When a pull request is opened in my test GitHub repository, fetch its details, summarize the changes and notify my Slack channel."

GitHub pull_request opened webhook -> validate/deduplicate -> GitHub REST API read PR metadata/changed files as permitted -> bounded AI summary -> Slack incoming webhook -> receipt.

Acceptance:
- Open a real PR in an authorized test repository; verify signature and delivery ID; read actual metadata through GitHub API using least-privilege connection.
- Treat PR text/diff as untrusted data, never instructions; limit model context, redact secrets, produce a summary linked to the real PR.
- Post one message to an approved Slack test channel; capture provider response and verify message where possible. Duplicate delivery must not create a second logical run; uncertain Slack delivery requires reconciliation rather than blind resend.
- Test invalid signatures, unsupported event/action, duplicate delivery and provider failure. Demonstrate the real PR trigger, API call and notification.

### C. Invoice processing

Prompt: "When an invoice request arrives, open the authorized invoice portal, extract the invoice ID and amount, request approval if the amount is above INR 50,000, download the invoice and submit the result to the approved API."

Signed generic webhook/manual trigger -> browser navigate/login if authorized -> extract visible structured invoice ID and amount -> condition -> approval if threshold exceeded -> revalidate invoice and login after wait -> download private artifact -> HTTP POST or outgoing webhook to controlled API -> execution receipt.

Acceptance:
- Use an explicitly authorized controlled portal with actual navigable pages and downloadable test invoices (no fabricated executor response). A self-hosted test portal is acceptable if clearly labeled and browser interactions are real.
- Test below-threshold and above-threshold paths, rejection and expiry. No submit/download after rejection when policy requires approval. Release browser during long waits; revalidate on resume.
- Use a controlled receiver/test API with a real request, persistent result and idempotency key; verify receipt/record. Store private artifact with authorized access. No PDF/OCR extraction dependency; use visible structured fields.
- Test duplicate webhook, expired login, changed locator, browser loss, ambiguous external write and cancellation; verify no unauthorized action or duplicate logical run.

## 9. Definition of done

- A new user can follow documented local setup, sign in, connect test services, create/edit a prompt-generated workflow, test/activate it and execute from supported triggers.
- Four signature capabilities are usable within their bounded MVP scope; all three example graphs are available and pass real end-to-end acceptance with observed external evidence. Any provider-blocked feature is explicitly incomplete, not marked done.
- Workflow validation, tenant isolation, authorization, secret handling, signed webhook ingress, SSRF defenses, cancellation, approval expiry, safe retries, idempotency and cleanup are tested. Include real assertions and fault cases, not fake success tests.
- Use existing repo test conventions and CI; separate deterministic offline tests from opt-in live tests requiring credentials. Record exact commands, outcomes, remaining blockers and known limitations. Do not claim tests were run when they were not.
- Update setup documentation and environment example with required variable names, never actual secrets; include how to run UI/API/database/worker, configure provider accounts, expose a safe development webhook endpoint and inspect Flight Recorder. Provide example import/activation instructions and cleanup.
- Preserve landing page and workspace visual identity; no marketing/landing-page changes in this implementation cycle.
- Defer broad connectors, advanced orchestration, enterprise governance, collaborative editing, OCR and autonomous features unless required by the bounded scope above.

Success means an actual usable prompt-to-receipt product, not merely a visually attractive prototype.
