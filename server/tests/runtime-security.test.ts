import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { sealCredential, openCredential, verifyGitHubSignature, verifyIncomingSignature, isPublicAddress, approvedDestination } from '../src/runtime/security.js';
import { PrivateArtifactStore } from '../src/runtime/artifacts.js';
import { registerDemoPortal } from '../src/runtime/demo.js';

test('credential ciphertext is authenticated and bound to workspace and connection', () => {
  const key = randomBytes(32); const envelope = sealCredential('private-token', key, 'a', 'b');
  assert.equal(openCredential(envelope,key,'a','b'),'private-token');
  assert.throws(()=>openCredential(envelope,key,'other','b'));
  assert.throws(()=>openCredential(envelope,key,'a','other'));
  assert.throws(()=>openCredential(envelope,randomBytes(32),'a','b'));
  assert.ok(!envelope.includes('private-token'));
});
test('signatures validate exact raw bytes and generic timestamp freshness', () => {
  const body=Buffer.from('{"x":1}'); const secret='test-secret';
  const signature='sha256='+createHmac('sha256',secret).update(body).digest('hex');
  assert.ok(verifyGitHubSignature(body,signature,secret));
  assert.ok(!verifyGitHubSignature(Buffer.from('{"x":2}'),signature,secret));
  assert.ok(!verifyGitHubSignature(body,'sha256=bad',secret));
  const timestamp=String(Math.floor(Date.now()/1000));
  const generic='sha256='+createHmac('sha256',secret).update(timestamp+'.').update(body).digest('hex');
  assert.ok(verifyIncomingSignature(body,timestamp,generic,secret));
  assert.ok(!verifyIncomingSignature(body,timestamp,generic,secret,Date.now()+600000));
  const signedId='event-one';const signedEvent='sha256='+createHmac('sha256',secret).update(timestamp+'.'+signedId+'.').update(body).digest('hex');
  assert.ok(verifyIncomingSignature(body,timestamp,signedEvent,secret,Date.now(),signedId));
  assert.ok(!verifyIncomingSignature(body,timestamp,signedEvent,secret,Date.now(),'forged-event'));
});
test('outbound destinations deny private, reserved, ipv6, credentials and unapproved origins',async()=>{
  for(const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.0.1','192.168.1.1','100.64.0.1','::1','::ffff:127.0.0.1','198.18.0.1']) assert.equal(isPublicAddress(ip),false,ip);
  assert.equal(isPublicAddress('8.8.8.8'),true);
  await assert.rejects(approvedDestination('https://127.0.0.1',['https://127.0.0.1']));
  await assert.rejects(approvedDestination('https://example.com',[]));
  await assert.rejects(approvedDestination('https://user:password@example.com',['https://example.com']));
});
test('private artifacts isolate workspaces and reject traversal',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'runspell-artifact-'));
  try { const store=new PrivateArtifactStore(directory); const id=await store.put('workspace',Buffer.from('private'));
    assert.equal((await store.get('workspace',id)).toString(),'private');
    await assert.rejects(store.get('other',id)); await assert.rejects(store.get('../escape',id)); await assert.rejects(store.get('workspace','../../escape'));
  } finally { await rm(directory,{recursive:true,force:true}); }
});
test('controlled portal has actual download and durable idempotent receiver',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'runspell-demo-')); const app=Fastify(); const token='x'.repeat(32);
  registerDemoPortal(app,directory,token);
  try { const page=await app.inject('/invoices/above'); assert.match(page.body,/64000/);
    const file=await app.inject('/invoices/above/download'); assert.match(file.headers['content-disposition']!,/attachment/);
    const send=(artifactId='artifact')=>app.inject({method:'POST',url:'/results',headers:{authorization:`Bearer ${token}`,'idempotency-key':'logical-operation'},payload:{invoiceId:'TEST-ABOVE',artifactId}});
    const first=await send(); const second=await send(); assert.equal(first.statusCode,200);assert.deepEqual(first.json(),second.json());
    assert.equal((await send('different')).statusCode,409);
    const read=await app.inject({url:`/results/${first.json().externalId}`,headers:{authorization:`Bearer ${token}`}});assert.equal(read.json().invoiceId,'TEST-ABOVE');
    assert.equal((await app.inject(`/results/${first.json().externalId}`)).statusCode,401);
  } finally { await app.close();await rm(directory,{recursive:true,force:true}); }
});
