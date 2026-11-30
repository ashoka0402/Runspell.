import { WorkflowSchema } from './workflow.js';

/** Stable serialization shared by private server receipts and browser version matching. */
export function canonicalWorkflow(input: unknown): string {
  const workflow = WorkflowSchema.parse(input);
  function ordered(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(ordered);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered((value as Record<string, unknown>)[key])]));
    return value;
  }
  return JSON.stringify(ordered(workflow));
}

export async function workflowFingerprint(input: unknown): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalWorkflow(input)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
