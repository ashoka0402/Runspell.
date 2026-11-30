# Runspell implementation plan for ChatGPT and GitHub

Use this plan for small repository changes you can review in a GitHub pull request, pull locally, and test yourself. The [Codex implementation plan](IMPLEMENTATION_PLAN_CODEX.md) owns runtime behavior, cross-system integration, and release acceptance. The [Optimization and Reliability Roadmap](OPTIMIZATION_ROADMAP.md) remains separate.

## Pick the right work

| Use ChatGPT with GitHub | Use Codex with the workspace |
| --- | --- |
| Setup documentation, troubleshooting, examples, and existing UI copy or accessible labels with a clear manual check | Setup scripts, dependency changes, build or CI configuration, performance work, and reducing code that has multiple callers |
| A small presentational adjustment within the existing editor theme, with behavior and layout contracts preserved | Canvas interactions and layout, editor state or history, revision conflicts, streaming, and anything affecting execution evidence |
| A walkthrough of an existing fixture, a review checklist, or a sanitized reproduction of a bug | Database changes, authentication, credentials, provider calls, worker/trigger behavior, network policy, and backup/restore or soak qualification |

Start with one observable change and a short file list. If a copy or documentation task exposes a functional defect, file the reproduction for Codex. Keep `.env` values, provider tokens, real records, and sensitive run output out of chat, commits, and PRs.

## Light backlog in order

| Order | GitHub change | Verify after pulling |
| --- | --- | --- |
| 1. First workflow guide | Turn the confirmed manual `output.return` path into a copyable walkthrough linked from README. Use actual screen labels and show the offline versus signed-in development paths. Use the [Codex plan](IMPLEMENTATION_PLAN_CODEX.md#where-to-start) and source for any live prerequisites. | Open Prompt Studio and follow the offline section. If your development worker is configured, save, reload, activate, run, and find the receipt. Record the first step that diverges. |
| 2. Troubleshooting | Add the errors you actually see to the existing README troubleshooting table. Cover missing workspace enrollment, the preview/API ports, `LIVE_ACCEPTANCE_GATE_BLOCKED`, and a run that stays `accepted`. Label a prerequisite as verified only when supported by evidence. | Find the matching error in the guide and follow its read-only check. If a fix requires code or credentials, report the exact blocker. |
| 3. Editor wording and accessible labels | Clarify the difference between **Build mock draft** and **Start manual run**, and remove stale text in the editor that claims implemented controls are universally unavailable. Adjust labels only where the state already exists. | Check the offline and connected views, switch the three right tabs, and reach each changed control by keyboard. Rebuild the editor if the change touches `canvas/src/`. |
| 4. Example walkthroughs | Write short instructions for importing and reviewing the existing research, GitHub, and invoice templates. Use the exact agreed prompts and mark provider acceptance using the evidence log. | Compare the instructions with `fixtures/mvp/` and verify the visible registry actions and required connections. |
| 5. Testing feedback | Turn testing friction into one issue per reproducible problem. Include the commit, platform, screen or command, expected result, actual result, and a sanitized error. | Confirm each issue is reproducible or clearly marked as observed once. Link fixes and update evidence only after verification. |

Before opening a PR, check for existing work on the same files. If the actual fix requires changing contracts, authorization, dependencies, or persistent state, move the item to Codex with the reproduction and expected outcome.

## GitHub handoff

1. Start a chat with the current repository and base branch. Request a focused change on a branch, with a pull request and a test checklist, if your ChatGPT GitHub session has write access. If it only has read access, ask for a patch and apply or submit it from GitHub or locally.
2. Review the PR diff and its **Quality gates** results. To test before merging, run `git fetch origin` and switch to the PR branch shown in GitHub. For a merged PR, pull the updated revision into a clean local `main`.

   ```powershell
   git status --short
   git switch main
   git pull --ff-only origin main
   ```

3. For a small canvas change, run `npm run build` and `py scripts/preview.py`, then open the changed screen on port 8000. For documentation, follow the edited steps and click the changed links. Use the full baseline from the Codex plan when a change crosses the light-work boundary.
4. Attach the actual result and commit to the PR or issue. Use **Passed**, **Failed**, or **Blocked**, with the exact missing prerequisite for a blocked check. A chat-generated diff is a proposal until CI or local testing confirms it.

## Copyable first task

> In this repository, document the first manual `output.return` workflow using labels from the current Prompt Studio. Explain how to open the offline editor, then how an already configured Clerk and Trigger.dev development setup can save, reload, activate, and run it. Link the existing setup commands. Edit only the relevant documentation. If GitHub write access is available, open a small pull request. Include what changed, what you verified, and the exact local steps I should run. Use placeholders for private configuration.
