import { z } from 'zod';

export const IdentifierSchema = z.string().regex(/^(?!(?:constructor|prototype)$)[a-z][a-z0-9_]{0,63}$/);
export const FieldNameSchema = z.string().regex(/^(?!(?:constructor|prototype)$)[A-Za-z][A-Za-z0-9_]{0,63}$/);
export const HttpsUrlSchema = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
}, 'An HTTPS URL without credentials or fragment is required');

export const ManifestSchema = z.strictObject({
  actionType: z.string().regex(/^[a-z]+\.[a-z_]+$/),
  version: z.literal(1),
  runtime: z.enum(['browser', 'api', 'engine', 'human']),
  sideEffect: z.enum(['read_only', 'idempotent_write', 'unsafe_write']),
  connection: z.enum(['browser', 'api']).nullable(),
  scopes: z.array(z.string().min(1)).max(10),
  budget: z.strictObject({ maxDurationSeconds: z.number().int().positive().max(3600), maxCostUsd: z.number().nonnegative().max(10) }),
  retry: z.enum(['safe', 'verify_before_retry', 'never']),
  evidence: z.array(z.enum(['structured_output', 'masked_screenshot', 'artifact', 'external_reference', 'decision'])).min(1),
  configSchema: z.record(z.string(), z.json()),
  inputSchema: z.record(z.string(), z.json()),
  outputSchema: z.record(z.string(), z.json()),
}).superRefine((manifest, context) => {
  if (manifest.sideEffect === 'unsafe_write' && manifest.retry === 'safe') {
    context.addIssue({ code: 'custom', message: 'Unsafe writes cannot declare automatic safe retries' });
  }
  if (manifest.connection && manifest.runtime !== manifest.connection) {
    context.addIssue({ code: 'custom', message: 'Connection kind must match runtime' });
  }
});

const selector = z.string().trim().min(1).max(256);
const text = z.string().max(32000);
const record = z.record(FieldNameSchema, z.json());
const browserRead = { runtime: 'browser', connection: 'browser', scopes: ['browser:read'], sideEffect: 'read_only', retry: 'safe', evidence: ['structured_output'] } as const;
const browserWrite = { runtime: 'browser', connection: 'browser', scopes: ['browser:write'], sideEffect: 'unsafe_write', retry: 'verify_before_retry', evidence: ['structured_output'] } as const;
const apiRead = { runtime: 'api', connection: 'api', scopes: ['api:request'], sideEffect: 'read_only', retry: 'safe', evidence: ['structured_output'] } as const;
const apiWrite = { runtime: 'api', connection: 'api', scopes: ['api:request'], sideEffect: 'unsafe_write', retry: 'verify_before_retry', evidence: ['external_reference'] } as const;
const engine = { runtime: 'engine', connection: null, scopes: [], sideEffect: 'read_only', retry: 'safe', evidence: ['structured_output'] } as const;
const ai = { ...apiRead, scopes: ['ai:generate'] } as const;
const sheetConfig = z.strictObject({ spreadsheetId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), range: z.string().min(1).max(256) });
const sheetRows = z.array(z.array(z.union([z.string().max(50000), z.number().finite(), z.boolean(), z.null()])).max(100)).max(1000);

const actionDefinitions = {
  'browser.navigate': {
    config: z.strictObject({ url: HttpsUrlSchema }),
    input: z.strictObject({}), output: z.strictObject({ url: z.string() }),
    runtime: 'browser', connection: 'browser', scopes: ['browser:read'], sideEffect: 'read_only', retry: 'safe', evidence: ['masked_screenshot'],
  },
  'browser.read_invoice': {
    config: z.strictObject({ invoiceIdSelector: z.string().min(1).max(256), amountSelector: z.string().min(1).max(256) }),
    input: z.strictObject({}), output: z.strictObject({ invoiceId: z.string(), amount: z.number() }),
    runtime: 'browser', connection: 'browser', scopes: ['browser:read'], sideEffect: 'read_only', retry: 'safe', evidence: ['structured_output'],
  },
  'condition.compare': {
    config: z.strictObject({ operator: z.literal('gt'), threshold: z.number() }),
    input: z.strictObject({ value: z.number() }), output: z.strictObject({ result: z.boolean() }),
    runtime: 'engine', connection: null, scopes: [], sideEffect: 'read_only', retry: 'safe', evidence: ['structured_output'],
  },
  'human.approval': {
    config: z.strictObject({ expiresInSeconds: z.number().int().positive().max(86400) }),
    input: z.strictObject({ invoiceId: z.string(), amount: z.number() }), output: z.strictObject({ approved: z.boolean() }),
    runtime: 'human', connection: null, scopes: [], sideEffect: 'read_only', retry: 'never', evidence: ['decision'],
  },
  'browser.download': {
    config: z.strictObject({ selector: z.string().min(1).max(256) }),
    input: z.strictObject({}), output: z.strictObject({ artifactId: z.string() }),
    runtime: 'browser', connection: 'browser', scopes: ['browser:read'], sideEffect: 'unsafe_write', retry: 'verify_before_retry', evidence: ['artifact'],
  },
  'api.request': {
    config: z.strictObject({ url: HttpsUrlSchema, method: z.enum(['GET', 'POST']) }),
    input: z.strictObject({ invoiceId: z.string(), artifactId: z.string() }), output: z.strictObject({ status: z.number(), externalId: z.string() }),
    runtime: 'api', connection: 'api', scopes: ['api:request'], sideEffect: 'unsafe_write', retry: 'verify_before_retry', evidence: ['external_reference'],
  },
  'browser.click': {
    ...browserWrite, config: z.strictObject({ selector, expectedSelector: selector }),
    input: z.strictObject({}), output: z.strictObject({ matched: z.boolean() }),
  },
  'browser.fill': {
    ...browserWrite, config: z.strictObject({ selector }),
    input: z.strictObject({ value: z.string().max(10000) }), output: z.strictObject({ filled: z.boolean() }),
  },
  'browser.extract': {
    ...browserRead, config: z.strictObject({ fields: z.record(FieldNameSchema, selector).refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 30) }),
    input: z.strictObject({}), output: z.strictObject({ data: z.record(FieldNameSchema, z.string().max(32000)), url: HttpsUrlSchema }),
  },
  'http.request': {
    ...apiWrite, config: z.strictObject({ url: HttpsUrlSchema, method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), timeoutMs: z.number().int().min(100).max(30000) }),
    input: z.strictObject({ body: z.json() }), output: z.strictObject({ status: z.number().int().min(100).max(599), data: z.json() }),
  },
  'data.to_rows': {
    ...engine, config: z.strictObject({ columns: z.array(FieldNameSchema).min(1).max(100) }),
    input: z.strictObject({ data: record }), output: z.strictObject({ rows: sheetRows }),
  },
  'data.transform': {
    ...engine, config: z.strictObject({ mappings: z.record(FieldNameSchema, FieldNameSchema).refine(value => Object.keys(value).length <= 50) }),
    input: z.strictObject({ data: record }), output: z.strictObject({ data: record }),
  },
  'ai.generate': {
    ...ai, config: z.strictObject({ instruction: z.string().min(1).max(4000) }),
    input: z.strictObject({ text }), output: z.strictObject({ text }),
  },
  'ai.summarize': {
    ...ai, config: z.strictObject({ maxCharacters: z.number().int().min(100).max(8000) }),
    input: z.strictObject({ text }), output: z.strictObject({ text }),
  },
  'ai.extract': {
    ...ai, config: z.strictObject({ fields: z.array(FieldNameSchema).min(1).max(30) }),
    input: z.strictObject({ text }), output: z.strictObject({ data: record }),
  },
  'slack.notify': {
    ...apiWrite, config: z.strictObject({}), input: z.strictObject({ text: z.string().min(1).max(8000) }),
    output: z.strictObject({ status: z.number().int(), accepted: z.boolean() }),
  },
  'sheets.read': {
    ...apiRead, config: sheetConfig, input: z.strictObject({}), output: z.strictObject({ range: z.string(), rows: sheetRows }),
  },
  'sheets.append': {
    ...apiWrite, config: sheetConfig, input: z.strictObject({ rows: sheetRows, recordKey: z.string().min(1).max(128) }),
    output: z.strictObject({ range: z.string(), updatedRows: z.number().int().nonnegative() }),
  },
  'sheets.update': {
    ...apiWrite, config: sheetConfig, input: z.strictObject({ rows: sheetRows }),
    output: z.strictObject({ range: z.string(), updatedRows: z.number().int().nonnegative() }),
  },
  'resend.send': {
    ...apiWrite, config: z.strictObject({ from: z.email(), to: z.email() }),
    input: z.strictObject({ subject: z.string().min(1).max(256), text }), output: z.strictObject({ messageId: z.string().min(1) }),
  },
  'github.read_pr': {
    ...apiRead, config: z.strictObject({ owner: z.string().regex(/^[A-Za-z0-9-]{1,39}$/), repository: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/) }),
    input: z.strictObject({ number: z.number().int().positive() }),
    output: z.strictObject({ number: z.number().int().positive(), title: z.string(), body: z.string(), url: HttpsUrlSchema, files: z.array(z.string()).max(300) }),
  },
  'output.return': {
    ...engine, config: z.strictObject({}), input: z.strictObject({ data: z.json() }), output: z.strictObject({ data: z.json() }),
  },
  'output.save_artifact': {
    ...engine, config: z.strictObject({ filename: z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/) }),
    input: z.strictObject({ text }), output: z.strictObject({ artifactId: z.string() }),
  },
  'output.webhook': {
    ...apiWrite, config: z.strictObject({ url: HttpsUrlSchema }), input: z.strictObject({ data: z.json() }),
    output: z.strictObject({ status: z.number().int(), externalId: z.string().nullable() }),
  },
} as const;

export type ActionType = keyof typeof actionDefinitions;
export const actionRegistry = Object.fromEntries(Object.entries(actionDefinitions).map(([actionType, definition]) => {
  const manifest = ManifestSchema.parse({
    actionType, version: 1, runtime: definition.runtime, connection: definition.connection,
    scopes: definition.scopes, sideEffect: definition.sideEffect, retry: definition.retry, evidence: definition.evidence,
    // Fixture admission budgets are declarations, not measured provider prices or approval wait time.
    budget: { maxDurationSeconds: definition.runtime === 'human' ? 10 : 30, maxCostUsd: .05 },
    configSchema: z.toJSONSchema(definition.config), inputSchema: z.toJSONSchema(definition.input), outputSchema: z.toJSONSchema(definition.output),
  });
  return [actionType, { manifest, config: definition.config, input: definition.input, output: definition.output }];
})) as { [K in ActionType]: { manifest: z.infer<typeof ManifestSchema> } & typeof actionDefinitions[K] };

export const manifestSchemas = Object.values(actionRegistry).map((entry) => entry.manifest);

/** HTTP GET is read-only; generic requests retain conservative write manifests. */
export function nodeHasExternalWrite(node: { actionType: string; config: Record<string, unknown> }): boolean {
  if (!Object.hasOwn(actionRegistry, node.actionType)) throw new Error('UNSUPPORTED_ACTION');
  if (node.actionType === 'http.request' || node.actionType === 'api.request') {
    actionRegistry[node.actionType].config.parse(node.config);
    return node.config.method !== 'GET';
  }
  return actionRegistry[node.actionType as ActionType].manifest.sideEffect !== 'read_only';
}
