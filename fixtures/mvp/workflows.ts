import type { Workflow, WorkflowNode } from '../../shared/index.js';

export const acceptancePrompts = {
  research: 'Every morning, open the approved product page, extract its visible name and price, save them to my test Google Sheet and email me a report.',
  developer: 'When a pull request is opened in my test GitHub repository, fetch its details, summarize the changes and notify my Slack channel.',
  invoice: 'When an invoice request arrives, open the authorized invoice portal, extract the invoice ID and amount, request approval if the amount is above INR 50,000, download the invoice and submit the result to the approved API.',
};
const literal = (value: any) => ({ kind: 'literal' as const, value });
const output = (nodeId: string, field: string) => ({ kind: 'output' as const, nodeId, field });
const node = (id: string, actionType: string, config: WorkflowNode['config'], inputs: WorkflowNode['inputs'] = {}): WorkflowNode => ({ id, label: id.replaceAll('_', ' '), actionType, actionVersion: 1, config, inputs });
const graph = (id: string, name: string, nodes: WorkflowNode[], trigger: 'manual' | 'webhook' | 'schedule'): Workflow => ({
  schemaVersion: 1, id, workspaceId: 'template_workspace', name, triggers: [{ id: 'manual', type: 'manual' }, ...(trigger === 'manual' ? [] : [{ id: 'automatic', type: trigger }])], nodes,
  edges: nodes.slice(1).map((item, index) => ({ id: `edge_${index}`, source: nodes[index]!.id, target: item.id })),
  budget: { maxSteps: 50, maxDurationSeconds: 1800, maxCostUsd: 1 },
});

// Callers must supply approved test destinations, locators, recipients and their own connections.
export function researchTemplate(options: { pageUrl: string; nameSelector: string; priceSelector: string; spreadsheetId: string; range: string; from: string; to: string }) {
  return graph('research_template', 'Scheduled research report', [
    node('open_product', 'browser.navigate', { url: options.pageUrl }),
    node('extract_product', 'browser.extract', { fields: { name: options.nameSelector, price: options.priceSelector } }),
    node('report_row', 'data.to_rows', { columns: ['name', 'price'] }, { data: output('extract_product', 'data') }),
    node('save_sheet', 'sheets.update', { spreadsheetId: options.spreadsheetId, range: options.range }, { rows: output('report_row', 'rows') }),
    node('send_report', 'resend.send', { from: options.from, to: options.to }, { subject: literal('Research report available'), text: literal('The verified research values are available in the configured test sheet.') }),
  ], 'schedule');
}
export function developerTemplate(options: { owner: string; repository: string }) {
  return graph('developer_template', 'Pull request summary to Slack', [
    node('read_pr', 'github.read_pr', options, { number: { kind: 'trigger', field: 'number' } }),
    node('summarize_pr', 'ai.summarize', { maxCharacters: 2000 }, { text: output('read_pr', 'body') }),
    node('notify_slack', 'slack.notify', {}, { text: output('summarize_pr', 'text') }),
  ], 'webhook');
}
export function invoiceTemplate(options: { pageUrl: string; invoiceIdSelector: string; amountSelector: string; downloadSelector: string; receiverUrl: string }) {
  const workflow = graph('invoice_template', 'Controlled invoice approval', [
    node('open_invoice', 'browser.navigate', { url: options.pageUrl }),
    node('extract_invoice', 'browser.read_invoice', { invoiceIdSelector: options.invoiceIdSelector, amountSelector: options.amountSelector }),
    node('check_amount', 'condition.compare', { operator: 'gt', threshold: 50000 }, { value: output('extract_invoice', 'amount') }),
    node('approve_invoice', 'human.approval', { expiresInSeconds: 3600 }, { invoiceId: output('extract_invoice', 'invoiceId'), amount: output('extract_invoice', 'amount') }),
    node('download_invoice', 'browser.download', { selector: options.downloadSelector }),
    node('submit_invoice', 'api.request', { url: options.receiverUrl, method: 'POST' }, { invoiceId: output('extract_invoice', 'invoiceId'), artifactId: output('download_invoice', 'artifactId') }),
  ], 'webhook');
  workflow.edges = [
    { id: 'open_read', source: 'open_invoice', target: 'extract_invoice' },
    { id: 'read_check', source: 'extract_invoice', target: 'check_amount' },
    { id: 'needs_approval', source: 'check_amount', target: 'approve_invoice', branch: 'true' },
    { id: 'skip_approval', source: 'check_amount', target: 'download_invoice', branch: 'false' },
    { id: 'approved_download', source: 'approve_invoice', target: 'download_invoice' },
    { id: 'download_submit', source: 'download_invoice', target: 'submit_invoice' },
  ];
  return workflow;
}
