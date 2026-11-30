# Phase 0 Manual Work

> Archived planning source. Current work is tracked in the [Codex plan](../../IMPLEMENTATION_PLAN_CODEX.md) and the [ChatGPT plan](../../IMPLEMENTATION_PLAN_CHATGPT.md). Status and instructions below reflect the original document.

Most Phase 0 work is automated in the repository. Complete only the external steps below; never paste keys, tokens, database passwords, or private test output into Git, issues, or screenshots.

## 1. Run the full local baseline

### Prerequisites

1. Install Node.js 24 or newer and run `npm ci` in the repository root.
2. Install Python 3 and make sure `py` works on Windows (`python3` on macOS/Linux).
3. For database checks, install PostgreSQL and put `initdb`, `pg_ctl`, `psql`, and `pg_config` on `PATH`.
4. For browser checks, install Google Chrome.

### Commands

Run the safe core baseline:

```powershell
npm run baseline:phase0
```

Run every local gate when PostgreSQL and Chrome are available:

```powershell
npm run baseline:phase0 -- --include-db --include-browser
```

The machine-local report is written to `.phase0/baseline.json` and is intentionally ignored by Git. Keep reports from comparable hardware if you want to measure improvement over time. Do not compare CI and laptop durations as if they were equivalent.

## 2. Enable the repository quality gate

The workflow at `.github/workflows/quality.yml` runs core, PostgreSQL, and browser jobs without provider secrets.

1. Push the branch to GitHub and open **Actions → Quality gates**.
2. Run the workflow manually once and inspect all three jobs.
3. In **Settings → Branches** (or **Rules → Rulesets**), protect the main branch.
4. Require the three checks: **Type, unit, frontend, and build**, **PostgreSQL integration**, and **Browser UI**.
5. Require branches to be up to date before merge. Do not allow bypassing failed checks for routine changes.

GitHub repository settings cannot be changed safely from this local workspace without explicit repository authorization, which is why this step remains manual.

## 3. Resolve a blocked local browser port, if needed

The suite now defaults to `127.0.0.1:4173`. If Playwright reports `WinError 10013`, first confirm that no process owns the selected port:

```powershell
Get-NetTCPConnection -LocalPort 4173 -ErrorAction SilentlyContinue
```

If no process owns it, check whether Windows has reserved the port:

```powershell
netsh interface ipv4 show excludedportrange protocol=tcp
```

Do not remove a Windows port reservation merely to make the test pass. Select another unprivileged loopback port for that run, or let CI use its clean runner:

```powershell
$env:RUNSPELL_PREVIEW_PORT=4180
npm run test:browser
Remove-Item Env:RUNSPELL_PREVIEW_PORT
```

## 4. Record the Phase 0 baseline decision

After the full baseline passes, record these values in the project tracker or pull request:

- commit hash and date;
- operating system, Node, Python, PostgreSQL, and Chrome versions;
- pass/fail and duration for every baseline check;
- number of TypeScript, Python, database, and Playwright tests;
- any skipped check and the exact reason.

Do not enter projected provider cost, live browser success, webhook reliability, or production performance in the Phase 0 baseline. Those measurements belong to later phases after Trigger.dev, Steel, and a controlled provider are authorized.
