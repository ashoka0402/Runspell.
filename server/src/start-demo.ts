import Fastify from 'fastify';
import { resolve } from 'node:path';
import { registerDemoPortal } from './runtime/demo.js';

const token = process.env.RUNSPELL_DEMO_RECEIVER_TOKEN;
if (!token || token.length < 32 || /[\r\n]/.test(token)) throw new Error('Set a private RUNSPELL_DEMO_RECEIVER_TOKEN of at least 32 characters.');
const app = Fastify({ bodyLimit: 64 * 1024 });
registerDemoPortal(app, resolve('.runtime/demo'), token);
await app.listen({ host: '127.0.0.1', port: 8003 });
console.log('Controlled test invoices: http://127.0.0.1:8003/invoices/above and /invoices/below. Receiver credentials are never printed.');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close(); });
