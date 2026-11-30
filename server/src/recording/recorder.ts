import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { z } from 'zod';
import { NodeSchema, type WorkflowNode } from '../../../shared/index.js';

const locator = z.string().regex(/^(?:#[A-Za-z][A-Za-z0-9_-]{0,63}|\[data-testid="[A-Za-z][A-Za-z0-9_-]{0,63}"\])$/);
const interaction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('click'), selector: locator }),
  z.strictObject({ kind: z.literal('fill'), selector: locator }),
]);
export type RecordedAction = z.infer<typeof interaction> | { kind: 'navigate'; url: string };
export type Recording = { actions: RecordedAction[]; warnings: string[]; stopped: boolean };
export type RecordingPolicy = {
  workspaceId: string; actorWorkspaceId: string; consent: boolean; managedSession: boolean;
  // Exact server-reviewed URLs avoid capturing token-bearing queries or sensitive paths.
  allowedUrls: string[]; lifetimeMs?: number;
};

/** Only attach after authenticating the session owner. No browser/session URL is returned. */
export async function startRecording(page: Page, policy: RecordingPolicy) {
  if (!policy.consent || !policy.managedSession || !policy.workspaceId || policy.workspaceId !== policy.actorWorkspaceId) throw new Error('RECORDING_NOT_AUTHORIZED');
  const allowed = new Set(policy.allowedUrls.map(value => {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('UNSAFE_RECORDING_URL');
    return url.href;
  }));
  const lifetime = policy.lifetimeMs ?? 120000;
  if (lifetime < 100 || lifetime > 120000) throw new Error('INVALID_RECORDING_LIFETIME');
  const recording: Recording = { actions: [], warnings: [], stopped: false };
  const bridge = `runspell_record_${randomUUID().replaceAll('-', '')}`;
  const warn = (message: string) => { if (!recording.warnings.includes(message)) recording.warnings.push(message); };
  function append(action: RecordedAction) {
    if (recording.stopped) return;
    if (recording.actions.length >= 500) { warn('Recording limit reached. Start a new recording.'); recording.stopped = true; return; }
    const last = recording.actions.at(-1);
    if (action.kind === 'fill' && last?.kind === 'fill' && last.selector === action.selector) return;
    if (action.kind === 'navigate' && last?.kind === 'navigate' && last.url === action.url) return;
    recording.actions.push(action);
  }
  await page.exposeBinding(bridge, (source, payload: unknown) => {
    if (recording.stopped || source.frame !== page.mainFrame() || !allowed.has(source.frame.url())) return;
    const parsed = interaction.safeParse(payload);
    if (parsed.success) append(parsed.data); else warn('Unsupported interaction omitted.');
  });
  async function install() {
    if (recording.stopped || page.isClosed()) return;
    if (!allowed.has(page.url())) { warn('Navigation outside reviewed recording pages omitted.'); return; }
    append({ kind: 'navigate', url: page.url() });
    await page.evaluate(`(({ bridge }) => {
      const host = window;
      const sensitive = /password|passwd|secret|token|otp|mfa|verification|credit|card|ssn|authorization/i;
      function selector(target) {
        const testId = target.getAttribute('data-testid');
        if (testId && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(testId)) return \`[data-testid="\${testId}"]\`;
        if (/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(target.id)) return \`#\${target.id}\`;
        return null;
      }
      function capture(event) {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (event.type === 'input') {
          if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
          // Never inspect .value, even for an apparently safe field.
          if (target instanceof HTMLInputElement && !['text', 'search', 'email', 'tel', 'url', 'number'].includes(target.type)) return;
          if (sensitive.test([target.id, target.getAttribute('name'), target.getAttribute('autocomplete'), target.getAttribute('aria-label')].join(' '))) return;
          const chosen = selector(target); if (chosen) void host[bridge]({ kind: 'fill', selector: chosen });
          return;
        }
        const clickable = target.closest('button,a,[role="button"]');
        if (!clickable || sensitive.test([clickable.id, clickable.getAttribute('name')].join(' '))) return;
        const chosen = selector(clickable); if (chosen) void host[bridge]({ kind: 'click', selector: chosen });
      }
      document.addEventListener('click', capture, true); document.addEventListener('input', capture, true);
      host[\`\${bridge}_stop\`] = () => {
        document.removeEventListener('click', capture, true); document.removeEventListener('input', capture, true);
        delete host[\`\${bridge}_stop\`];
      };
    })(${JSON.stringify({ bridge })})`);
  }
  const onDocument = () => { void install().catch(() => warn('Page changed before capture was ready. Review this navigation.')); };
  page.on('domcontentloaded', onDocument);
  try { await install(); } catch (error) { recording.stopped = true; page.off('domcontentloaded', onDocument); throw error; }
  const timer = setTimeout(() => { void stop(); }, lifetime); timer.unref();
  async function stop(): Promise<Recording> {
    recording.stopped = true; clearTimeout(timer); page.off('domcontentloaded', onDocument);
    if (!page.isClosed()) await page.evaluate(bridge => {
      const host = window as unknown as Record<string, any>; host[`${bridge}_stop`]?.();
    }, bridge).catch(() => {});
    return structuredClone(recording);
  }
  return { stop, snapshot: () => structuredClone(recording) };
}

/** Captures are proposals: callers must review assertions and approve writes before replay. */
export function recordingToNodes(recording: Recording): { nodes: WorkflowNode[]; warnings: string[] } {
  const warnings = [...recording.warnings];
  const nodes = recording.actions.map((action, index) => {
    const id = `recorded_${index + 1}`;
    if (action.kind === 'navigate') {
      if (!action.url.startsWith('https:')) { warnings.push('Local HTTP recording must be replayed only in the controlled test browser; live graph requires approved HTTPS.'); return null; }
      return NodeSchema.parse({ id, label: 'Recorded navigation', actionType: 'browser.navigate', actionVersion: 1, config: { url: action.url }, inputs: {} });
    }
    const parsed = interaction.parse(action);
    if (parsed.kind === 'click') {
      warnings.push(`${id}: configure an expected result selector and approve the click before replay.`);
      return NodeSchema.parse({ id, label: 'Recorded click · review assertion', actionType: 'browser.click', actionVersion: 1, config: { selector: parsed.selector, expectedSelector: '' }, inputs: {} });
    }
    return NodeSchema.parse({ id, label: 'Recorded fill · parameter required', actionType: 'browser.fill', actionVersion: 1, config: { selector: parsed.selector }, inputs: { value: { kind: 'trigger', field: `recorded_input_${index + 1}` } } });
  }).filter((node): node is WorkflowNode => node !== null);
  return { nodes, warnings };
}
