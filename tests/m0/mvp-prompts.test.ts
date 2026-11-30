import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceGeneration, createStudioDocument, startGeneration } from '../../studio/model.js';

// These qualify the offline fixture's explicit boundary, not live Gemini planning.
const prompts: Array<[string, 'ready' | 'needs_clarification']> = [
  ['Collect one invoice', 'ready'],
  ['Download one invoice', 'ready'],
  ['Collect one invoice and notify my team', 'ready'],
  ['Collect one invoice and request approval above 50000', 'ready'],
  ['Please collect one invoice then download it', 'ready'],
  ['Every morning, collect product prices, update Google Sheets and email me a report.', 'needs_clarification'],
  ['When a pull request is opened in my test GitHub repository, fetch its details, summarize the changes and notify my Slack channel.', 'needs_clarification'],
  ['When an invoice request arrives, open the authorized invoice portal, extract the invoice ID and amount, request approval if the amount is above INR 50,000, download the invoice and submit the result to the approved API.', 'needs_clarification'],
  ['Collect all invoices', 'needs_clarification'],
  ['Collect one invoice every morning', 'needs_clarification'],
  ['Collect one invoice and post to Slack', 'needs_clarification'],
  ['Collect one invoice from Gmail', 'needs_clarification'],
  ['Collect one invoice from Outlook', 'needs_clarification'],
  ['Collect one invoice and make a payment', 'needs_clarification'],
  ['Collect one invoice and delete it', 'needs_clarification'],
  ['Collect one invoice and execute arbitrary code', 'needs_clarification'],
  ['Collect one invoice and send email', 'needs_clarification'],
  ['Collect one invoice using webhook', 'needs_clarification'],
  ['Collect one invoice and write spreadsheet', 'needs_clarification'],
  ['Build an autonomous deployment agent', 'needs_clarification'],
];
for (const [prompt, expected] of prompts) {
  test(`offline prompt boundary: ${prompt}`, () => {
    let draft = startGeneration(createStudioDocument(), prompt);
    while (draft.pendingEvents.length) draft = advanceGeneration(draft);
    assert.equal(draft.snapshot.status, expected);
    if (expected === 'needs_clarification') {
      assert.ok(draft.snapshot.clarification?.question);
      assert.equal(draft.snapshot.workflow.nodes.length, 0);
    } else assert.equal(draft.snapshot.workflow.nodes.length, 6);
  });
}
