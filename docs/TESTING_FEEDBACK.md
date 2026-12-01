# Testing feedback and GitHub handoff

Use one issue per reproducible defect; search existing issues first. A configuration or provider prerequisite is a blocked check, not proof of a runtime defect. Keep all credentials, private records, account IDs, URLs containing secrets and unsanitized receipts out of issues.

## Local verification before merge

From a clean checkout, fetch the PR branch and switch to it. Do not overwrite unrelated local changes.

```powershell
git status --short
git fetch origin
git switch --track origin/chatgpt/onboarding-and-editor-copy
npm ci
npm run typecheck
npm run build
py scripts/preview.py
```

In a separate terminal use `npm run test:browser -- tests/m1/studio.spec.ts` with the repository's required browser setup. On macOS/Linux use `python3 scripts/preview.py` for manual preview; the existing browser configuration may require the Windows launcher. Review the PR's Quality gates and the [full baseline](../IMPLEMENTATION_PLAN_CODEX.md#operational-release-checks) when needed.

| Check | Expected |
| --- | --- |
| [First workflow](FIRST_WORKFLOW.md) | One-node local import, validation and recovery; no provider calls |
| Offline mock | Build mock draft assembles only invoice fixture; sample is explicitly illustrative |
| Keyboard and editor labels | Tab reaches enabled controls; switch Prompt Studio, Node Inspector and Run Details; description distinguishes build from execution |
| Connected controls | Save, reopen and explicitly activate a reviewed immutable version; only run with approved credentials and free capacity |
| [Three fixtures](MVP_EXAMPLE_WALKTHROUGHS.md) | Imported actions and missing connections match template; record import errors verbatim after sanitizing |
| Troubleshooting | Follow read-only checks for port, enrollment, gate and accepted-state errors |

Use **Passed**, **Failed** or **Blocked**, plus exact missing prerequisite or sanitized observation. Source review alone is not a pass for a runtime test.

## Copyable issue body

```markdown
## Environment
- Commit:
- OS and browser:
- Node/Python versions:
- Mode: offline / configured development
- Screen or command:
- Status: reproducible / observed once / source-review hypothesis

## Reproduction
1.
2.
3.

## Expected

## Actual

## Sanitized error or evidence
(No tokens, keys, real records or private receipts.)

## Scope
- Documentation/copy or Codex runtime/contract work:
- Related issue or PR:
```

Before filing, verify against the same commit when possible. Record a source-review hypothesis as unverified rather than inventing a browser observation. Link a fixing PR and update the evidence log only after the relevant test has actually passed.
