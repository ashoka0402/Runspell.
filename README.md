# Runspell

**Intelligence designs. Runspell executes.**

Runspell is an AI-assisted workflow automation platform designed to turn natural-language business requests into editable, validated workflows. It combines visual workflow authoring, typed action contracts, versioned execution, and evidence-based run history to make automation understandable before it runs and inspectable afterward.

Unlike an unrestricted autonomous browser agent, Runspell is designed around a clear separation between AI-assisted planning and deterministic execution. Users review the proposed workflow, authorize connections, validate the steps, and explicitly activate a version before execution.

> **Development status:** Active development. The frontend prototype, backend foundation, Gemini planning adapter, local mock execution, and Flight Recorder are present. Real browser/API execution, hosted deployment, production credential management, and scheduled/webhook execution are not yet complete.

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB)
![Fastify](https://img.shields.io/badge/Fastify-000000?logo=fastify&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Status](https://img.shields.io/badge/status-active%20development-yellow)

[Quick start](#quick-start) · [Features](#features-and-current-status) · [Architecture](#architecture) · [API](#api-reference) · [Implementation plans](#roadmap)

## Table of contents

- [Why Runspell?](#why-runspell)
- [Features and current status](#features-and-current-status)
- [Example workflow](#example-workflow)
- [Architecture](#architecture)
- [Technology stack](#technology-stack)
- [Quick start](#quick-start)
- [Backend setup](#backend-setup)
- [Environment variables](#environment-variables)
- [API reference](#api-reference)
- [Repository structure](#repository-structure)
- [Testing](#testing)
- [Security and reliability](#security-and-reliability)
- [Roadmap](#roadmap)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)

## Why Runspell?

Business processes often span browser-only portals, APIs, human decisions, and repetitive data transfers. Traditional automation tools can require extensive manual configuration, while unconstrained AI agents can make execution difficult to reproduce, inspect, or govern.

Runspell aims to bridge these approaches:

- **Prompt-first authoring:** describe the business objective instead of wiring every step from scratch.
- **Visual control:** inspect, edit, and validate the generated workflow rather than treating an AI response as executable truth.
- **API-first, browser-when-needed:** prefer supported official APIs and events; use browser actions when the necessary capability is unavailable.
- **Explicit activation:** keep draft edits separate from immutable execution versions.
- **Evidence-first operations:** distinguish validation, simulated execution, and observed external outcomes.
- **Human control:** make approvals, unsupported actions, uncertain writes, and recovery visible instead of relying on autonomous self-repair.

Potential use cases include invoice collection, internal reporting, operational data synchronization, portal-based back-office tasks, and approval-driven workflows. These are intended applications, not claims of live integration support today.

## Features and current status

| Capability | Status | Details |
| --- | --- | --- |
| Landing page and workspace | Available | Buildless preview, scenario editor, dashboards, templates, dark mode and browser-local drafts; most dashboard data is simulated. |
| Visual workflow canvas | Local implementation, acceptance open | React Flow, GSAP, ELK layout, registry-driven nodes, and a three-panel editor. Connected graph streaming and execution diagnostics remain open. |
| Prompt Studio | Offline and connected editing | The offline invoice fixture supports draft recovery. The signed-in editor can save workspace drafts and review proposals. Live planner acceptance is open. |
| Workflow API and persistence | Implemented locally | Fastify CRUD for drafts, revision checks, PostgreSQL workspace policies and version records. |
| AI planning | Connected adapter, acceptance open | Gemini adapter, constrained candidate plans, reviewable patches, and stored generation outcomes. The connected UI waits for the final proposal. |
| Connections | Implemented locally | Workspace-scoped metadata, encrypted credential attachment and verification routes. Provider qualification is open. |
| Workflow validation | Implemented locally | Revision-checked validation without dispatch or external effects. |
| Mock execution | Implemented locally | Explicit mock activation, version pinning, idempotent admission, transactional outbox and one-run local dispatch. |
| Flight Recorder | Local receipts and replay | Mock and runtime receipt paths exist. Rich connected diagnostics and recorded conditional-edge evidence are open. |
| Identity | Local integration | OIDC bearer verification and Clerk development sign-in integration; actual Clerk sign-in requires a configured instance and enrolled user. |
| Live browser/API execution | Provider acceptance open | Worker and adapter code exists for Trigger.dev, Steel, Playwright, and bounded API actions. |
| Triggers and approvals | Local runtime implementation | Signed webhook and schedule bindings and durable approval handling exist. Connected editor controls and live acceptance remain open. |

## Example workflow

Start with the [first manual workflow guide](docs/FIRST_WORKFLOW.md) to validate a one-node draft and, with configured development credentials, run it. For the three mandatory scenarios, see [MVP example walkthroughs](docs/MVP_EXAMPLE_WALKTHROUGHS.md).

Consider a finance team that needs to collect an invoice from an authorized portal, check its amount, request approval above a threshold, then download and send the result to an internal system.

The invoice fixture models this class of workflow. A conceptual flow looks like:

```mermaid
flowchart TD
    A["Start"] --> B["Navigate to invoice portal"]
    B --> C["Read invoice ID and amount"]
    C --> D{"Amount above threshold?"}
    D -->|Yes| E["Request human approval"]
    E -->|Approved| F["Download invoice"]
    E -->|Rejected| G["Stop"]
    D -->|No| F
    F --> H["Send result to authorized API"]
    H --> I["Record execution receipt"]
```

This illustrates the intended controlled workflow. The current local mock engine uses synthetic outputs and does not sign in to a real portal, download actual invoices, send API notifications, or obtain real approval decisions.

### Supported action contracts

The versioned registry in [shared/registry.ts](shared/registry.ts) currently defines six actions:

| Action | Runtime | Purpose |
| --- | --- | --- |
| `browser.navigate` | Browser | Navigate to a validated HTTPS URL. |
| `browser.read_invoice` | Browser | Read invoice ID and amount using configured selectors. |
| `condition.compare` | Engine | Compare a numeric input against a threshold. |
| `human.approval` | Human | Represent a bounded approval decision. |
| `browser.download` | Browser | Represent a selector-based download and artifact reference. |
| `api.request` | API | Represent a typed GET or POST request. |

Each manifest declares its runtime, schema version, inputs, outputs, required scopes, side-effect classification, retry policy, evidence requirements and declared budget. The existence of an action contract does not imply that its live executor is implemented.

## Architecture

Runspell uses a single repository with an intentionally lightweight frontend shell, an isolated visual editor, shared TypeScript contracts, and a modular backend.

```mermaid
flowchart TB
    subgraph UI["Frontend"]
        Shell["Static landing page and workspace"]
        Studio["React Flow Prompt Studio / M0 lab"]
        Recorder["Flight Recorder"]
        Shell --> Studio
        Shell --> Recorder
    end

    subgraph Backend["Local backend"]
        API["Fastify HTTP API"]
        Identity["Clerk / OIDC verification"]
        Planner["Planner and Gemini adapter"]
        Contracts["Shared workflow schemas and action registry"]
        DB[("PostgreSQL")]
        Worker["Local mock dispatcher and worker"]
        API --> Identity
        API --> Planner
        API --> Contracts
        Planner --> Contracts
        API --> DB
        DB --> Worker
        Worker --> DB
        Worker --> Contracts
    end

    Recorder -->|"Authorized history / receipt reads"| API
    Studio -->|"Authenticated drafts and proposals"| API

    subgraph Live["Live runtime, provider acceptance open"]
        Trigger["Trigger.dev orchestration"]
        Runtime["Version-pinned runtime worker"]
        Steel["Steel browser sessions"]
        Browser["Playwright browser actions"]
        External["Selected external APIs"]
        Trigger --> Runtime
        Runtime --> Steel
        Steel --> Browser
        Runtime --> External
    end
    API -.->|"Gated dispatch"| Trigger
    Runtime --> DB
```

The local mock route produces simulated evidence. The gated runtime route uses the development worker when the required server settings and provider access are configured.

### Workflow lifecycle

1. A prompt or manual edit creates a candidate workflow.
2. The shared schema and compiler validate action types, graph references, bindings and configuration.
3. Accepted changes become draft revisions; AI-proposed changes remain reviewable before application.
4. The user explicitly activates a revision into an immutable version under the selected execution policy.
5. An idempotent run request admits the pinned version and creates durable dispatch work.
6. The mock dispatcher records simulated steps. The gated runtime worker records observed steps from the pinned definition.
7. Authorized users inspect run history, evidence and a JSON receipt in Flight Recorder.

The production design adds qualified provider execution and controlled recovery to this lifecycle. See the [Codex plan](IMPLEMENTATION_PLAN_CODEX.md) for active delivery gates and the [archived backend design](docs/archive/BACKEND_PLAN.md) for architectural context.

### Core engineering decisions

| Decision | Rationale |
| --- | --- |
| Shared typed contracts | Keep frontend, planner, compiler and execution semantics aligned. |
| Draft revisions and immutable versions | Prevent concurrent edits or later changes from silently altering a run. |
| PostgreSQL workspace boundaries | Scope persistence and access to authorized memberships. |
| Transactional outbox and idempotency | Separate durable admission from dispatch and limit duplicate logical work. |
| Ordered generation events | Allow clients to recover persisted planning outcomes and replay events. |
| Evidence and receipts | Make run outcomes inspectable and distinguish simulation from observation. |
| Bounded AI role | Prevent model output from becoming active execution without validation and authorization. |

## Technology stack

| Layer | Technology | Role |
| --- | --- | --- |
| Landing page / workspace | HTML, CSS, JavaScript | Buildless shell and interactive dashboard |
| Visual editor | React, TypeScript, React Flow (@xyflow/react) | Isolated workflow canvas |
| Motion and layout | GSAP, ELK.js | Graph animations and automatic layout in a worker |
| Bundling | Vite | Builds the isolated canvas bundle |
| Backend | Node.js, TypeScript, Fastify | HTTP API and application logic |
| Persistence | PostgreSQL, node-postgres (`pg`) | Drafts, versions, workspace records, generations and runs |
| Validation | Zod | Runtime schemas and typed action contracts |
| Identity | Clerk, OIDC, jose | Signed bearer-token verification and identity lookup |
| AI planning | Google Gemini | Schema-constrained generation via a provider adapter |
| Testing | Node test runner, tsx, Playwright, Python unittest | Contract, API, database and browser checks |
| Orchestration | Trigger.dev | Gated live dispatch and task orchestration |
| Browser runtime | Steel, Playwright | Managed sessions and deterministic browser interactions |

The basic preview needs no provider accounts. The [Codex plan](IMPLEMENTATION_PLAN_CODEX.md#mvp-integrations-and-palette) lists the integrations required for live MVP acceptance.

## Quick start

### Prerequisites

- Git and Python 3 for the static preview.
- A modern browser.
- Node.js 24 or newer and npm for the canvas build and TypeScript backend (a recent Node version is recommended for the repository's native environment-file flags and current toolchain).
- PostgreSQL binaries (`initdb`, `pg_ctl`, `psql`) on your PATH for local backend and database tests; PostgreSQL 18 is the version recorded in the roadmap.
- Google Chrome and the Windows Python `py` launcher for the existing Playwright test configuration.

### 1. Clone the repository

The GitHub repository name includes a trailing period. The explicit destination below creates a normal local directory named `Runspell`.

```bash
git clone https://github.com/ashoka0402/Runspell..git Runspell
cd Runspell
```

### 2. Open the static preview

No npm installation, API credentials, or database are required for the basic preview.

Windows:

```powershell
py scripts/preview.py
```

macOS / Linux:

```bash
python3 scripts/preview.py
```

Open [http://localhost:8000/](http://localhost:8000/) and select **Open workspace**.

Use the supplied preview server rather than opening HTML files directly or exposing the entire repository through a generic static server. The supplied server binds to loopback and serves only allowlisted public assets.

### 3. Build the visual editor

In a separate terminal, from the repository root:

```bash
npm ci
npm run build
```

Keep the Python preview server running. The isolated canvas bundle is generated by the build; the landing page and ordinary workspace remain buildless.

| Page | Local URL |
| --- | --- |
| Landing page | [localhost:8000/](http://localhost:8000/) |
| Workspace overview | [localhost:8000/app/#/overview](http://localhost:8000/app/#/overview) |
| Scenarios | [localhost:8000/app/#/scenarios](http://localhost:8000/app/#/scenarios) |
| M0 compatibility lab | [localhost:8000/app/#/m0](http://localhost:8000/app/#/m0) |
| Unified workflow canvas | Workspace → New scenario → Blank scenario |
| Flight Recorder | [localhost:8000/app/#/runs/recorder](http://localhost:8000/app/#/runs/recorder) |

Runspell has one primary React Flow editor. Open **New scenario → Blank scenario** to create a new canvas. Its node library is on the left, the graph is in the center, and Prompt Studio is on the right. The top **GHOST**, **Validate**, and **Run** controls open the actual recorder, schema validator, and authorized execution controls. Each new canvas has its own saved draft; reopen it from the **New scenario** menu. Sign in and use the workspace node catalog to configure approved destinations. The former `#/studio` URL remains a compatibility entry to the same renderer and previous saved canvas. Legacy `brisko.workflow.drafts` data is preserved; unsupported preview modules are displayed as a reference, not converted into fake executable actions. The isolated M0 fixture is retained for developer checks only. Local GHOST requires the configured demo recorder; remote recording and live-provider acceptance remain gated.

## Backend setup

The API is optional for browsing the frontend. To explore the persisted backend and authorized run history, configure local PostgreSQL and an identity provider.

### 1. Create the private environment file

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

macOS / Linux:

```bash
cp .env.example .env
```

Only copy the template if `.env` does not already exist. Never commit credentials or overwrite an existing configured environment file.

### 2. Provision local PostgreSQL

```bash
npm run db:local
```

The bootstrap provisions an isolated database on `127.0.0.1:55432`, applies migrations, configures restricted local roles and writes generated connection settings into the ignored `.env`. Run it again after pulling new migrations; existing local records are preserved.

Run the database tooling as a regular user with PostgreSQL binaries on PATH.

### 3. Configure Clerk development identity

Create or select a development application in the [Clerk dashboard](https://dashboard.clerk.com/), create a test user, and set these values in `.env`:

```dotenv
CLERK_PUBLISHABLE_KEY=pk_test_your_publishable_key
RUNSPELL_CLERK_SUBJECT=user_your_test_user_id
```

Explicitly enroll the user into the local workspace:

```bash
npm run db:local -- --enroll-clerk
```

For API development, you can instead configure the OIDC issuer, audience and JWKS URL with a corresponding enrolled identity. The connected browser editor uses Clerk development identity. See the [backend design](docs/archive/BACKEND_PLAN.md#11-identity-credentials-and-security) for role requirements.

### 4. Start the API

```bash
npm run api:local
```

The API listens at `http://127.0.0.1:8002`. Keep the static preview running on port 8000, then navigate to **Runs → Flight Recorder**. The Clerk history panel uses a short-lived session token for authenticated reads.

### 5. Enable Gemini (optional)

Set your own development key in the private `.env`:

```dotenv
RUNSPELL_ENABLE_GEMINI=true
GEMINI_API_KEY=your_development_key
GEMINI_MODEL=gemini-3.1-flash-lite
```

Run the synthetic smoke check:

```bash
npm run test:gemini-live
```

This sends one fixed synthetic prompt to Gemini and validates the candidate draft locally. It may consume provider quota. Connected Prompt Studio uses the authenticated planner when configured. Verify free allowance and disable paid overages before using either entry point under the $0 limit. The ordinary automated tests simulate model responses.

For the controlled invoice fixture, set a private `RUNSPELL_DEMO_RECEIVER_TOKEN` and run `npm run demo:local`. It serves the test portal and receiver on loopback port `8003`. See [MVP progress and acceptance gates](docs/MVP_PROGRESS.md) before enabling the live runtime.

### 6. Dispatch a pending mock run

After creating, validating and explicitly activating a draft in mock mode through the authorized API, admit a mock run with an idempotency key. With `RUNSPELL_MOCK_DATABASE_URL` set to the restricted worker login:

```bash
npm run dispatch:mock
```

Each invocation processes one pending mock run. Inspect its receipt through the authorized API, or download the JSON and open it with **Open receipt** in Flight Recorder. Mock results are simulated evidence, not external verification.

### 7. Check the development runtime

Follow the [step-by-step first workflow guide](docs/FIRST_WORKFLOW.md) for the exact editor labels, canonical JSON, activation and receipt checks.

For the first live test, use a manual workflow with one `output.return` action. It runs through the same engine as external actions and needs no Gemini or Steel credentials. After enrolling your Clerk development user, add the matching Trigger.dev development project and key, and a 32-byte base64 credential key to the private `.env`. Confirm the free allowance and network controls before enabling the live flags. Run the preflight before starting the API or worker.

```powershell
npm run check:local -- --live
```

The check reports setting names and format problems. Successful output means the settings are present. To verify connectivity, start `npm run api:local` and `npx trigger.dev@4.8.10 dev --env-file .env` in separate terminals and wait for `runspell-workflow` to register. In Connected Prompt Studio, save and reopen the draft, activate a reviewed **Read-only live** version, and start a manual run with `{}` inputs. Check **Run Details** for `succeeded` and download the receipt. If the run stays `accepted`, check the development worker terminal for registration and dispatch errors.

Without development credentials, `npm run test:db` exercises activation, durable admission, the local executor, and the receipt on disposable PostgreSQL with a test dispatcher.

For the public browser qualification, add an authorized HTTPS origin to `RUNSPELL_ALLOWED_ORIGINS` and configure a Steel development project key. In the connection panel, create a browser connection for that origin and attach `{}` as the private configuration for a fresh profile-free session. Submit a verification request with `url` and `expectedSelector` for a reviewed read-only page. Verification checks the page and visible selector, then releases the session before marking the connection verified. Saved-profile and interactive remote recording qualification remain open. [Steel session configuration](https://steel.dev/docs/sessions/configuration)

### Operations rehearsal

`npm run backup:local -- --verify` backs up an authorized loopback `runspell_` database and restores it into a scratch database. With the application roles present on the cluster, it compares the workflow count, row-level policies, and role privileges. The backup remains in `.runtime/backups/`.

`npm run alerts:check -- <workspace-id>` checks the workspace health endpoint and emits structured alerts on stderr. Use a private `RUNSPELL_SOAK_TOKEN` and an approved destination in `RUNSPELL_SOAK_URL`. Exit status `0` means healthy, `1` means runtime alerts, and `2` means the check failed. Staging notification delivery and provider reconciliation are tracked in the Codex plan.

For a workflow soak, use `npm run soak:api -- --workflow <workspace-id> <workflow-id> <read-only-version-id>` with the same private token and approved endpoint. Use a reviewed read-only version without required inputs, such as the one-node workflow. This starts real runs. It defaults to five sequential samples, stops on a failure, and writes timing and status counts to `.runtime/soak-workflow.json`. Use `RUNSPELL_SOAK_SAMPLES` to set a count from 2 to 30. The API refuses the run if the active version changed or if the version permits controlled writes.

### Environment variables

All values belong in the Git-ignored root `.env`. See [.env.example](.env.example) for the canonical list.

| Variable | Purpose |
| --- | --- |
| `RUNSPELL_DATABASE_URL` | Restricted application database connection. |
| `RUNSPELL_IDENTITY_DATABASE_URL` | Separate identity lookup database connection. |
| `RUNSPELL_MOCK_DATABASE_URL` | Dedicated mock worker database connection. |
| `RUNSPELL_OIDC_ISSUER` | OIDC token issuer for non-Clerk development. |
| `RUNSPELL_OIDC_AUDIENCE` | Expected OIDC audience. |
| `RUNSPELL_OIDC_JWKS_URL` | OIDC public signing-key endpoint. |
| `RUNSPELL_ALLOWED_ORIGINS` | Comma-separated approved origins used by the API. |
| `CLERK_PUBLISHABLE_KEY` | Clerk development publishable key. |
| `RUNSPELL_CLERK_SUBJECT` | Test-user subject for explicit local enrollment. |
| `RUNSPELL_ENABLE_GEMINI` | Opt-in model generation switch; defaults to false in the template. |
| `GEMINI_API_KEY` | Gemini development API key. |
| `GEMINI_MODEL` | Model identifier; template defaults to `gemini-3.1-flash-lite`. |
| `TRIGGER_PROJECT_REF` | Trigger.dev development project reference for the pending live provider spike. |
| `TRIGGER_SECRET_KEY` | Trigger.dev development secret for the pending spike. |
| `STEEL_API_KEY` | Steel development API key for the pending spike. |

Trigger.dev and Steel credentials are not required for the current mock execution flow. The pending live read-only smoke test targets the Doe row on [this public demo table](https://the-internet.herokuapp.com/tables), expects a due amount of USD 100.00, and requires development credentials and an approved spending limit. See [Trigger.dev setup](https://trigger.dev/docs/manual-setup) and [Steel setup](https://steel.dev/docs/get-started/code).

## API reference

The local backend exposes versioned HTTP endpoints under `/api/v1`. Workspace routes use an authorized workspace UUID (`:wid`) and a verified identity. The table uses relative paths to keep the common prefix readable.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/me` | Resolve the authenticated user and workspace memberships. |
| GET, POST | `/workflows` | List or create workspace workflows. |
| GET, PATCH | `/workflows/:id` | Read or revision-check and replace a draft. |
| POST | `/workflows/:id/validate` | Validate a specific draft revision without dispatch. |
| POST | `/workflows/:id/activate` | Explicitly activate a revision in mock mode. |
| POST | `/workflows/:id/runs` | Admit an idempotent mock run. |
| GET | `/runs` | List authorized run history. |
| GET | `/runs/:runId` | Read a run and its pinned version. |
| GET | `/runs/:runId/evidence` | Retrieve recorded run evidence. |
| GET | `/runs/:runId/receipt` | Retrieve a JSON execution receipt. |
| POST | `/ai/generations` | Generate an inactive candidate draft. |
| GET | `/ai/generations/:gid` | Retrieve persisted generation status/outcome. |
| GET | `/ai/generations/:gid/events` | Retrieve ordered generation events. |
| POST | `/workflows/:id/draft/ai-edit` | Generate a reviewable edit proposal. |
| POST | `/workflows/:id/draft/apply-patch` | Apply an accepted patch. |
| GET, POST | `/connections` | List or create connection metadata. |
| DELETE | `/connections/:id` | Revoke a connection record. |

Except for `/api/v1/me`, prefix each path above with `/api/v1/workspaces/:wid`.

### Example: mock admission

For an existing workflow with an explicitly activated mock version:

```bash
curl -X POST "http://127.0.0.1:8002/api/v1/workspaces/$WORKSPACE_ID/workflows/$WORKFLOW_ID/runs" \
  -H "Authorization: Bearer $SESSION_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: example-run-001" \
  -d '{"mode":"mock"}'
```

The variables must contain actual development values. Reuse the same idempotency key when retrying the same logical admission request. Do not expose session tokens in logs, shell history or shared screenshots. This Bash example does not create or activate the workflow.

For current request schemas, authorization and responses, consult [server/src/app.ts](server/src/app.ts), [server/src/connections.ts](server/src/connections.ts), and [runtime routes](server/src/runtime/). The [archived backend API design](docs/archive/BACKEND_PLAN.md#10-http-api-surface) describes the original intended API surface.

## Repository structure

```text
Runspell/
├── index.html                   # Landing page
├── relay-source/                # Landing styles, charts and animations
├── app/                         # Static workspace shell and scenario editor
│   ├── app.js
│   ├── workflow.js
│   ├── workflow-prompt.js
│   ├── recorder.js              # Flight Recorder
│   └── clerk-history.js         # Authenticated history panel
├── canvas/
│   ├── src/                     # Isolated React workflow editor
│   └── vite.config.ts
├── shared/                      # Registry, workflow and draft contracts
├── studio/                      # Prompt Studio state and editing model
├── fixtures/                    # Validated invoice workflow fixture
├── server/
│   ├── src/                     # Fastify API, identity, planner and mock worker
│   ├── migrations/              # PostgreSQL schema and access policies
│   ├── scripts/                 # Local database provisioning
│   └── tests/                   # Backend and database checks
├── tests/                       # Contract, frontend and browser suites
├── scripts/preview.py           # Loopback allowlisted frontend preview
├── docs/                        # M0/M1 feasibility and verification notes
├── .env.example
├── package.json
├── IMPLEMENTATION_PLAN_CODEX.md
├── IMPLEMENTATION_PLAN_CHATGPT.md
└── OPTIMIZATION_ROADMAP.md
```

The existing `relay-source/` name is retained for compatibility following the Runspell rebrand.

## Testing

Install dependencies with `npm ci` before running npm scripts.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | TypeScript static checking. |
| `npm test` | Offline contract, Studio, Gemini adapter, mock execution and identity unit tests. |
| `npm run build` | Build the isolated visual canvas. |
| `npm run test:db` | Temporary PostgreSQL cluster, migrations, isolation and API integration tests. |
| `npm run test:browser` | Playwright browser checks using the configured local Chrome and Python launcher. |
| `py -m unittest discover -s tests -v` | Python frontend integration checks on Windows; use `python3` on macOS/Linux. |
| `npm run test:gemini-live` | Optional credentialed Gemini smoke test; may consume quota. |

Suggested offline verification sequence:

```bash
npm run typecheck
npm test
npm run build
npm run test:db
npm run test:browser
```

The PostgreSQL suite starts a temporary cluster on a free loopback port, applies migrations, runs integration checks, and removes the cluster. The Playwright configuration is currently Windows-oriented; other platforms may require adapting the launcher or Chrome configuration.

See the [MVP evidence log](docs/MVP_PROGRESS.md) for recorded local results and the [Codex plan](IMPLEMENTATION_PLAN_CODEX.md#delivery-sequence-and-exit-gates) for open live-provider and release gates.

## Security and reliability

The current code and architecture emphasize the following controls:

- Workspace-scoped data access and authenticated membership checks.
- Signed identity verification and separate database roles for application, identity lookup and mock dispatch.
- Revision checks, immutable execution versions and idempotent mock run admission.
- Strict action schemas, typed bindings and declared side effects.
- Pending/revoked connection metadata, approved origins and no live credentials in workflow definitions.
- Private environment files, allowlisted loopback preview assets and evidence that identifies simulated results.

Production readiness requires the checks in the [Codex plan](IMPLEMENTATION_PLAN_CODEX.md#operational-release-checks), including credential verification, private artifacts, activation gates, safe recovery, cancellation, quotas, and approval expiry.

## Roadmap

- [Codex implementation plan](IMPLEMENTATION_PLAN_CODEX.md) covers runtime, editor engineering, integrations, verification, and release gates.
- [ChatGPT and GitHub implementation plan](IMPLEMENTATION_PLAN_CHATGPT.md) covers small changes you can pull and test locally.
- [Optimization and Reliability Roadmap](OPTIMIZATION_ROADMAP.md) provides the separate performance and reliability criteria.
- [MVP evidence](docs/MVP_PROGRESS.md) records verified results and [the archive](docs/archive/) preserves earlier planning documents.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| Blank page or broken JavaScript | Serve the project using `scripts/preview.py`, not `file://`. |
| M0 lab or Studio fails to load | Run `npm ci` and `npm run build` from the root; reload the page. |
| Preview port is occupied or the wrong page loads | Check `http://localhost:8000/` in a browser and inspect the preview terminal. On Windows, `Get-NetTCPConnection -LocalPort 8000,8002 -ErrorAction SilentlyContinue` shows listeners. Keep port 8000 for Clerk unless its configured origins are adjusted; do not terminate an unknown process. |
| Local API fails to start or connected editor cannot reach it | Check the API terminal and port 8002 listener separately from preview port 8000. `npm run check:local -- --live` checks configuration names/formats, not database or provider connectivity. Follow [Backend setup](#backend-setup) if the local database or identity is missing. |
| Database checks fail | Ensure PostgreSQL binaries are on PATH and run as a non-root user. |
| `No enrolled workspace. Follow local identity enrollment instructions.` | Confirm that the signed-in Clerk development user matches the locally configured `RUNSPELL_CLERK_SUBJECT` and instance. Check the notice and the authenticated workspace list first. If enrollment is missing, follow [Configure Clerk development identity](#3-configure-clerk-development-identity) and explicitly enroll with `npm run db:local -- --enroll-clerk`. Never share the subject or token in an issue. |
| `LIVE_ACCEPTANCE_GATE_BLOCKED` | Run `npm run check:local -- --live`; review reported setting names. Activation requires live enablement, a valid credential key and dispatch configuration; trigger endpoints have additional prerequisites. Verify free allowance, paid-overage protections and network policy before enabling flags. Do not bypass gates. A passing preflight is not proof of connectivity. |
| Live run remains `accepted` | Keep the existing run ID. Check whether `runspell-workflow` registered in the Trigger.dev development worker terminal and inspect API/worker dispatch errors. Confirm the matching development project and key privately. Use **Reconnect run state** or **Open recorded run** before attempting another run. Do not confuse admission with completion or use the mock dispatcher for a live run. |
| Gemini smoke test fails | Check the opt-in flag, API key, model availability and provider quota. |
| Run remains pending | Ensure the mock worker database URL is configured and invoke `npm run dispatch:mock`. |
| Receipt is not accepted | Use a JSON receipt from the authorized receipt endpoint, not an arbitrary dashboard export. |

These checks are derived from current source and setup instructions; they are not newly reproduced failures. Report the first divergent step using the [testing feedback guide](docs/TESTING_FEEDBACK.md).

## Contributing

Keep changes focused on a single contract, UI feature, API, worker or migration. Follow the existing architecture rather than introducing a second workflow engine.

- Start with the relevant milestone and shared contracts.
- Add or update automated checks for behavioral changes.
- Preserve workspace isolation, idempotency, explicit activation and honest evidence semantics.
- Never commit secrets, provider tokens, real customer data or private browser artifacts.
- Clearly document untested behavior and distinguish mock results from live integration results.

Report issues and proposed changes through [GitHub Issues](https://github.com/ashoka0402/Runspell./issues).

---

**Runspell** — AI-assisted workflow design, controlled execution, and evidence you can inspect.

Maintained in [ashoka0402/Runspell.](https://github.com/ashoka0402/Runspell.)

### Node configuration assistant and live canvas evidence

Select a placed node, connect an authenticated workspace in Prompt Studio, and open **Configure with AI** in the Inspector. Enter the desired behavior, confirm verified free allowance, and review the proposed configuration and typed inputs. Apply changes explicitly; nothing runs or activates. The assistant uses only the selected action schema, redacted saved metadata and approved origins. New output mappings remain manual. The workspace's existing 10-generation daily quota also applies to node suggestions. The server endpoint accepts incomplete local drafts without creating a server workflow. Gemini must be enabled with the documented environment configuration.

After activating and starting an authorized version, the canvas displays observed step statuses, duration, attempts and traversed edges. Running nodes and their observed incoming edges animate while runtime polling is healthy. Paused/retrying polling, mismatched versions, terminal runs and receipt replay do not produce live motion. Reduced-motion preferences disable animations without hiding status.
