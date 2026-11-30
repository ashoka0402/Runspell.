import assert from 'node:assert/strict';
import test from 'node:test';
import { actionRegistry, BindingSchema, compileWorkflow } from '../../shared/index.js';
import { invoiceWorkflow, invoicePolicy } from '../../fixtures/m0/invoice.js';

const make = (actionType: string, config: Record<string, unknown>, inputs: Record<string, unknown>) => ({
  ...structuredClone(invoiceWorkflow), nodes: [{ id: 'single', label: 'Single', actionVersion: 1, actionType, config, inputs }], edges: [],
});

test('general HTTP supports approved methods but retains conservative write retry policy', () => {
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    const result = compileWorkflow(make('http.request', { url: 'https://notify.example/test', method, timeoutMs: 1000 }, { body: { kind: 'literal', value: null } }), invoicePolicy);
    assert.equal(result.connectionRequirements.length, 1);
  }
  assert.equal(actionRegistry['http.request'].manifest.retry, 'verify_before_retry');
  assert.throws(() => actionRegistry['http.request'].config.parse({ url: 'https://notify.example', method: 'CONNECT', timeoutMs: 1000 }));
});

test('browser interactions require bounded selectors and verification targets', () => {
  assert.throws(() => actionRegistry['browser.click'].config.parse({ selector: 'button' }));
  assert.throws(() => actionRegistry['browser.extract'].config.parse({ fields: {} }));
  assert.equal(actionRegistry['browser.click'].manifest.sideEffect, 'unsafe_write');
  assert.equal(actionRegistry['browser.fill'].manifest.scopes[0], 'browser:write');
  assert.throws(() => actionRegistry['browser.fill'].input.parse({ value: 'x'.repeat(10001) }));
});

test('trigger fields can supply typed runtime inputs without fake trigger action nodes', () => {
  const result = compileWorkflow(make('github.read_pr', { owner: 'example', repository: 'demo' }, { number: { kind: 'trigger', field: 'number' } }), invoicePolicy);
  assert.equal(result.order[0], 'single');
  assert.throws(() => BindingSchema.parse({ kind: 'trigger', field: '__proto__' }));
  assert.throws(() => compileWorkflow(make('trigger.manual', {}, {}), invoicePolicy));
});

test('transform mappings cannot contain executable code or reserved fields', () => {
  assert.throws(() => actionRegistry['data.transform'].config.parse({ mappings: { value: 'eval(code)' } }));
  assert.throws(() => actionRegistry['data.transform'].config.parse({ mappings: { prototype: 'value' } }));
  assert.deepEqual(actionRegistry['data.transform'].config.parse({ mappings: { total: 'amount' } }).mappings, { total: 'amount' });
});

test('connectors enforce bounded rows, addresses, identifiers and output evidence', () => {
  assert.throws(() => actionRegistry['resend.send'].config.parse({ from: 'bad', to: 'person@example.com' }));
  assert.throws(() => actionRegistry['sheets.read'].config.parse({ spreadsheetId: '../secret', range: 'A1' }));
  assert.throws(() => actionRegistry['sheets.append'].input.parse({ rows: [[{ formula: '=bad' }]], recordKey: 'test' }));
  assert.throws(() => actionRegistry['github.read_pr'].config.parse({ owner: '../private', repository: 'demo' }));
  assert.throws(() => actionRegistry['resend.send'].output.parse({ accepted: true }));
  assert.equal(actionRegistry['slack.notify'].manifest.retry, 'verify_before_retry');
  assert.equal(actionRegistry['sheets.append'].manifest.retry, 'verify_before_retry');
});

test('artifact filenames and outgoing destinations reject path traversal and credentials', () => {
  assert.throws(() => actionRegistry['output.save_artifact'].config.parse({ filename: '../secret' }));
  assert.throws(() => actionRegistry['output.webhook'].config.parse({ url: 'https://user:password@example.com' }));
  assert.throws(() => compileWorkflow(make('output.webhook', { url: 'https://evil.example' }, { data: { kind: 'literal', value: {} } }), invoicePolicy));
});
