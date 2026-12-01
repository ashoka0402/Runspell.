# Review the three MVP example workflows

These are fixture-based authoring walkthroughs, not a live execution report. The [Codex acceptance plan](../IMPLEMENTATION_PLAN_CODEX.md#three-mandatory-end-to-end-workflows) defines the agreed product prompts and real gates. The [30 November evidence log](MVP_PROGRESS.md) records all three external workflows as open. The source [template factories](../fixtures/mvp/workflows.ts) produce canonical workflow objects; the [template test](../tests/m0/mvp-templates.test.ts) checks compilation with explicit connection requirements, not provider success.

## Import a template for review

Use a disposable browser profile because import replaces the current Studio draft. Complete [Quick start](../README.md#quick-start), then run one of the following commands from the repository root (Node 24+, after npm ci). They print synthetic canonical JSON only; they do not contact providers. The workspace identifier and HTTPS origins are adapted to the offline [fixture policy](../fixtures/m0/invoice.ts), without changing the factory source. Do not substitute private credentials or destinations into these offline examples.

**Research:**

```sh
node --import tsx --input-type=module -e "import {researchTemplate} from './fixtures/mvp/workflows.ts'; console.log(JSON.stringify({...researchTemplate({pageUrl:'https://portal.example/product',nameSelector:'#name',priceSelector:'#price',spreadsheetId:'test_sheet',range:'Sheet1!A1:B1',from:'test@example.com',to:'approved@example.com'}),workspaceId:'fixture_workspace'},null,2))"
```

**Developer:**

```sh
node --import tsx --input-type=module -e "import {developerTemplate} from './fixtures/mvp/workflows.ts'; console.log(JSON.stringify({...developerTemplate({owner:'test-owner',repository:'test-repository'}),workspaceId:'fixture_workspace'},null,2))"
```

**Invoice:**

```sh
node --import tsx --input-type=module -e "import {invoiceTemplate} from './fixtures/mvp/workflows.ts'; console.log(JSON.stringify({...invoiceTemplate({pageUrl:'https://portal.example/invoices/above',invoiceIdSelector:'#invoice-id',amountSelector:'#amount',downloadSelector:'#download',receiverUrl:'https://notify.example/results'}),workspaceId:'fixture_workspace'},null,2))"
```

Open [Prompt Studio](http://localhost:8000/app/#/studio), select **Node Inspector**, expand **Import an existing draft**, paste the generated JSON into **Canonical workflow JSON**, and select **Import workflow JSON**. Select **Validate draft**. Inspect each step's action, configuration, typed input mappings, required scopes and declared outputs. Missing connections are expected. If a template is rejected by offline validation, record the exact error; do not broaden the policy or force import.

In an authorized connected development workspace, replace synthetic destinations only with approved test values and use workspace connection IDs, not secrets. Review actual connection scopes and trigger settings before any activation. The offline **Build mock draft** button only builds the invoice mock; it does not implement general prompt-to-workflow generation. Connected **Propose workflow changes** is the planner entry point when Gemini and free-allowance gates are configured; compare any proposal to the registry before accepting it. No live planner test is required for this review.

## 1. Automated market research

Agreed prompt:

> Every day at 9 AM, open the approved product listing website, extract product names, prices and URLs, append the results to my Google Sheet and send me an email summary.

Fixture prompt (narrower):

> Every morning, open the approved product page, extract its visible name and price, save them to my test Google Sheet and email me a report.

Review manual and schedule triggers; `browser.navigate` → `browser.extract` → `data.to_rows` → `sheets.update` → `resend.send`. Check the name/price selectors, row mapping, test range, and recipients. Required provider access: authorized browser, Sheets write and Resend send. The template updates a configured range, extracts a single product's name/price, and sends fixed report text; it does not yet demonstrate multi-product URL extraction, append semantics or 9 AM scheduling. Do not mark the agreed prompt fulfilled until those gaps and actual scheduled execution, deduplication, Sheet state and message ID are verified.

## 2. Developer automation

Agreed and fixture prompt:

> When a pull request is opened in my test GitHub repository, fetch its details, summarize the changes and notify my Slack channel.

Review manual and webhook triggers; `github.read_pr` → `ai.summarize` → `slack.notify`. Check the test owner/repository, trigger input `number` (positive PR number), bounded summary and Slack text mapping. Required provider access: GitHub read, AI generation and Slack notification. The current summary maps the PR body, not a verified summary of every changed file. For real acceptance verify a signed test PR delivery, deduplication, actual PR details and Slack delivery; don't treat successful validation as delivery evidence.

## 3. Invoice processing

Agreed and fixture prompt:

> When an invoice request arrives, open the authorized invoice portal, extract the invoice ID and amount, request approval if the amount is above INR 50,000, download the invoice and submit the result to the approved API.

Review manual and webhook triggers; `browser.navigate` → `browser.read_invoice` → `condition.compare`; true branch goes through `human.approval`, false branch skips approval; both reach `browser.download` → `api.request`. Confirm greater-than 50000 (not greater-than-or-equal), 3600-second approval expiry, download selector and invoice/artifact mappings. Required provider access: browser and authorized receiver API; approval requires an authorized human. Test actual outcomes below, at and above threshold, rejection and expiry, private artifact, and idempotent submission only under the controlled provider gate.

## Acceptance record

| Check | Status at source checkpoint |
| --- | --- |
| Template compilation | Test exists; not rerun for this documentation change |
| Offline import of each synthetic fixture | Pending local verification |
| Connected prompt generation and provider execution | Open for all three |
| Actual external state, signed delivery/schedule and deduplication | Open |

Record failures using [Testing feedback](TESTING_FEEDBACK.md). Do not paste private records, credentials or unsanitized receipts into an issue.
