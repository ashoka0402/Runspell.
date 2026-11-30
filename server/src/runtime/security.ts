import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request } from 'node:https';

/** Secret-bearing output is not a valid workflow data channel. Fail before checkpointing. */
export function assertSafeOutput(value:unknown,secrets:readonly string[]=[]):void{
  if(typeof value==='string'){
    if(secrets.some(secret=>secret.length>=8&&value.includes(secret))||/\bBearer\s+[A-Za-z0-9._-]+|[?&](?:api[_-]?key|access[_-]?token|token)=|\b(?:ghp_|gho_|sk_live_)[A-Za-z0-9]+/i.test(value))throw new Error('SECRET_OUTPUT_REJECTED');
  }else if(Array.isArray(value)){for(const item of value)assertSafeOutput(item,secrets);}
  else if(value!==null&&typeof value==='object')for(const [key,item]of Object.entries(value)){
    if(/password|secret|authorization|cookie|access.?token|refresh.?token|api.?key|cdp|websocketurl/i.test(key)&&item!==null&&item!==''&&item!==undefined)throw new Error('SECRET_OUTPUT_REJECTED');
    assertSafeOutput(item,secrets);
  }
}

export function sealCredential(secret: string, key: Buffer, workspace: string, connection: string): string {
  if (key.length !== 32 || !secret || secret.length > 16384) throw new Error('INVALID_CREDENTIAL');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([workspace, connection])));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function openCredential(envelope: string, key: Buffer, workspace: string, connection: string): string {
  if (key.length !== 32) throw new Error('INVALID_KEY');
  const bytes = Buffer.from(envelope, 'base64');
  if (bytes.length < 29) throw new Error('INVALID_CREDENTIAL');
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  cipher.setAAD(Buffer.from(JSON.stringify([workspace, connection])));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
}

export function verifyGitHubSignature(body: Buffer, signature: string, secret: string): boolean {
  if (!secret || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

export function verifyIncomingSignature(body: Buffer, timestamp: string, signature: string, secret: string, now = Date.now(), eventId?:string): boolean {
  if (!/^\d{10}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  return verifyGitHubSignature(Buffer.concat([Buffer.from(eventId===undefined?`${timestamp}.`:`${timestamp}.${eventId}.`), body]), signature, secret);
}

// Conservatively deny all IPv6 destinations until the egress layer supports IPv6 policy.
export function isPublicAddress(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254
    || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 || b === 2)
    || a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)
    || a === 203 && b === 0 && c === 113);
}

export async function approvedDestination(input: string, origins: readonly string[]) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port && url.port !== '443' || !origins.includes(url.origin)) throw new Error('DESTINATION_NOT_ALLOWED');
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('DESTINATION_NOT_PUBLIC');
  return { url, address: addresses[0]!.address };
}

/** DNS address is pinned on the actual connection; redirects never inherit approval. */
export async function secureRequest(input: string, origins: readonly string[], options: { method?: string; body?: string; headers?: Record<string, string>; signal?: AbortSignal } = {}) {
  const signal = options.signal ? AbortSignal.any([options.signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const { url, address } = await Promise.race([approvedDestination(input, origins),new Promise<never>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('REQUEST_TIMEOUT')),{once:true}))]);
  if (options.body && Buffer.byteLength(options.body) > 1_048_576) throw new Error('PAYLOAD_TOO_LARGE');
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(url, { method: options.method ?? 'GET', headers: options.headers, signal,
      lookup: (_hostname, _options, callback) => callback(null, address, 4), timeout: 15000 }, response => {
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 1_048_576) response.destroy(new Error('RESPONSE_TOO_LARGE')); else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) reject(new Error('REDIRECT_NOT_ALLOWED'));
        else resolve({ status, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('timeout', () => req.destroy(new Error('REQUEST_TIMEOUT')));
    req.on('error', reject);
    req.end(options.body);
  });
}
