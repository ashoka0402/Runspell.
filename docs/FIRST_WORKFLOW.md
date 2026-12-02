# First workflow: Manual → Return result

This walkthrough uses a single `output.return` action with synthetic data. It requires no external connection, Gemini prompt or Steel session. It does not prove that external providers are working. The [Codex plan](../IMPLEMENTATION_PLAN_CODEX.md#where-to-start) records a local executor test with a test dispatcher; the Trigger.dev cloud handoff remains open in the [evidence log](MVP_PROGRESS.md).

## 1. Offline: import and validate, without execution

1. Follow [Quick start](../README.md#quick-start): install Node 24+, run `npm ci` and `npm run build`, then keep `py scripts/preview.py` (Windows) or `python3 scripts/preview.py` running.
2. Open [Prompt Studio](http://localhost:8000/app/#/studio). Use a disposable browser profile if you have a draft you want to keep. Import replaces the current Studio draft; copy any work you need first.
3. Open the **Node Inspector** tab, expand **Import an existing draft**, and paste the following into **Canonical workflow JSON**. Select **Import workflow JSON**.

```json
{
  "schemaVersion": 1,
  "id": "first_return",
  "workspaceId": "fixture_workspace",
  "name": "First workflow",
  "triggers": [{ "id": "manual", "type": "manual" }],
  "nodes": [
    {
      "id": "return",
      "label": "Return result",
      "actionType": "output.return",
      "actionVersion": 1,
      "config": {},
      "inputs": { "data": { "kind": "literal", "value": { "ok": true } } }
    }
  ],
  "edges": [],
  "budget": { "maxSteps": 2, "maxDurationSeconds": 60, "maxCostUsd": 1 }
}
```

4. Select **Return result** in the graph or step strip. Inspect **Configuration JSON**, **Typed input mappings JSON**, and **Declared outputs**. Use **Validate draft** and expect one step and zero connection requirements. Refresh the page and confirm the browser draft remains.
5. **Build mock draft** is a separate offline invoice-fixture planner, not an execution control; it can replace your graph. **View sample result** is illustrative invoice data, not a receipt for the return node. Do not use either as proof of execution.

## 2. Connected development: save, activate, run, inspect

Only proceed using an already configured, authorized development environment. Follow [Backend setup](../README.md#backend-setup) and [Check the development runtime](../README.md#7-check-the-development-runtime). Keep secrets in ignored `.env` and never paste them into the editor.

- Provision PostgreSQL and enroll the Clerk development user with `npm run db:local -- --enroll-clerk` after setting the correct development subject and publishable key.
- Configure the matching Trigger.dev development project/key, restricted database login and canonical 32-byte base64 credential key. Verify free capacity, paid-overage protections and network policy before setting live flags. See [configuration checks](../server/src/local-runtime-config.ts).
- Run `npm run check:local -- --live`. A pass checks settings, not provider connectivity. Start `npm run api:local` (port 8002) and `npx trigger.dev@4.8.10 dev --env-file .env` in separate terminals. Wait for the development task `runspell-workflow` to register. Keep preview port 8000 running.

1. With the one-node draft above, switch to the **Prompt Studio** tab. In **Connected Prompt Studio**, use **Sign in / load workspaces** and select your authorized test workspace.
2. Select **Save draft to workspace**. Wait for the saved notice. Select **List saved workflows**, choose First workflow in **Saved workflow**, and select **Load selected workflow**. Check that the graph still contains only Return result. Reload the browser and recover the linked draft; resolve any revision conflict before continuing.
3. In **Execution toolbar**, choose **Read-only live**. Read the permissions/free-allowance confirmation and check it only if true. Select **Activate reviewed version**; confirm an active revision appears. If you edit again, review and activate the new revision.
4. Enter `{}` in **Manual run inputs (JSON)** and select **Start manual run** once. Observe the recorded run ID and status. Switch to **Run Details** to inspect the real run and node state. If needed, return to the toolbar and choose **Reconnect run state**.
5. Expect `succeeded` and the return value `{"ok":true}` inside the node output's `data` field. Select **Download actual receipt**. Inspect the recorded run ID, pinned version, node outcome and evidence; use Flight Recorder's **Open receipt** for a local receipt view. Do not publish a private receipt.

If the run remains `accepted`, check worker registration and dispatch errors before starting another run. See [Troubleshooting](../README.md#troubleshooting). Without credentials, `npm run test:db` exercises local executor/admission with a test dispatcher, not the hosted handoff.

## Evidence checklist

Record the commit, OS, Node version, offline import/validation/reload, connected save/reopen, activated revision, final run status and sanitized receipt observations. Mark each check Passed, Failed or Blocked. Report the first divergent step using the [testing feedback guide](TESTING_FEEDBACK.md). No new browser or provider acceptance is asserted by this documentation.
