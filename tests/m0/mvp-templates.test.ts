import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileWorkflow } from '../../shared/index.js';
import { developerTemplate, invoiceTemplate, researchTemplate } from '../../fixtures/mvp/workflows.js';

test('three acceptance templates compile with explicit connection requirements and bounded actions', () => {
  const workflows = [
    researchTemplate({ pageUrl: 'https://portal.example/product', nameSelector: '#name', priceSelector: '#price', spreadsheetId: 'test_sheet', range: 'Sheet1!A1:B1', from: 'test@example.com', to: 'approved@example.com' }),
    developerTemplate({ owner: 'test-owner', repository: 'test-repository' }),
    invoiceTemplate({ pageUrl: 'https://portal.example/invoices/above', invoiceIdSelector: '#invoice-id', amountSelector: '#amount', downloadSelector: '#download', receiverUrl: 'https://receiver.example/results' }),
  ];
  for (const workflow of workflows) {
    const compiled = compileWorkflow(workflow, { workspaceId: workflow.workspaceId, connections: [], allowedOrigins: ['https://portal.example', 'https://receiver.example'] });
    assert.ok(compiled.connectionRequirements.length > 0);
    assert.equal(compiled.order.length, workflow.nodes.length);
  }
  assert.equal(workflows[2].nodes.find(item => item.id === 'check_amount')?.config.threshold, 50000);
  assert.ok(workflows[1].nodes.some(item => Object.values(item.inputs).some(binding => binding.kind === 'trigger')));
});
