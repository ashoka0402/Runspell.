import { chromium, type Browser, type Page } from '@playwright/test';
import { z } from 'zod';
import { secureRequest, approvedDestination } from './security.js';
import type { PrivateArtifactStore } from './artifacts.js';
import type { ActionAdapter } from './executor.js';

/** Remote egress controls must be proven separately; page interception alone cannot constrain DNS. */
export async function steelBrowser(options: { key: string; allowedOrigins: string[]; readOnly: boolean; networkPolicyVerified: boolean; freeAllowanceVerified: boolean; onSession?: (id: string) => Promise<void>; onReleased?: (id: string) => Promise<void> }) {
  if (!options.networkPolicyVerified || !options.freeAllowanceVerified) throw new Error('LIVE_BROWSER_GATE_BLOCKED');
  let browser: Browser | undefined;
  const response = await secureRequest('https://api.steel.dev/v1/sessions', ['https://api.steel.dev'], {
    method: 'POST', headers: { 'steel-api-key': options.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeout: 120000, persistProfile: false, recording: false, debugConfig: { interactive: false } }),
  });
  if (response.status < 200 || response.status >= 300) throw new Error('STEEL_SESSION_FAILED');
  const raw=JSON.parse(response.body);
  const session=z.object({id:z.uuid()}).passthrough().parse(raw);
  const release=async()=>{
    try { await browser?.close(); } catch { /* the provider release is authoritative */ }
    try {
      const released=await secureRequest(`https://api.steel.dev/v1/sessions/${encodeURIComponent(session.id)}/release`,['https://api.steel.dev'],{method:'POST',headers:{'steel-api-key':options.key}});
      if(released.status<200||released.status>=300) throw new Error('STEEL_CLEANUP_FAILED');
      await options.onReleased?.(session.id);
    } catch { throw new Error('STEEL_CLEANUP_FAILED'); }
  };
  try {
    await options.onSession?.(session.id);
    const websocketUrl=z.string().url().parse(session.websocketUrl);
    const endpoint=new URL(websocketUrl);
    if(endpoint.origin!=='wss://connect.steel.dev' || endpoint.username || endpoint.password || endpoint.hash) throw new Error('INVALID_STEEL_CDP_ENDPOINT');
    browser=await chromium.connectOverCDP(websocketUrl,{timeout:15000});
    const context=browser.contexts()[0];
    if (!context) throw new Error('STEEL_CONTEXT_MISSING');
    await context.route('**/*',async route=>{
      try {
        const request = route.request();
        if (options.readOnly && !['GET', 'HEAD'].includes(request.method())) return await route.abort('blockedbyclient');
        await approvedDestination(request.url(), options.allowedOrigins);
        await route.continue();
      }
      catch { await route.abort('blockedbyclient'); }
    });
    const page=context.pages()[0] ?? await context.newPage(); page.setDefaultTimeout(15000);
    return {page,release,id:session.id};
  } catch { await release(); throw new Error('STEEL_BROWSER_SETUP_FAILED'); }
}

export async function verifyPublicBrowser(key: string, origin: string, url: string, selector: string) {
  await approvedDestination(url, [origin]);
  const session = await steelBrowser({ key, allowedOrigins: [origin], readOnly: true, networkPolicyVerified: true, freeAllowanceVerified: true });
  try {
    const response = await session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (!response?.ok() || new URL(session.page.url()).origin !== origin) throw new Error('BROWSER_CHECK_FAILED');
    await session.page.locator(selector).waitFor({ state: 'visible', timeout: 10000 });
  } finally {
    await session.release();
  }
}

export function browserAdapters(page: Page, workspace: string, artifacts: PrivateArtifactStore, allowedOrigins: string[]): Record<string,ActionAdapter> {
  const adapters:Record<string,ActionAdapter> = {
    'browser.navigate':async node=>{const url=String(node.config.url);await approvedDestination(url,allowedOrigins);await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});return {url:page.url()};},
    'browser.read_invoice':async node=>({invoiceId:await page.locator(String(node.config.invoiceIdSelector)).innerText(),amount:Number((await page.locator(String(node.config.amountSelector)).innerText()).replace(/[^0-9.-]/g,''))}),
    'browser.click':async node=>{await page.locator(String(node.config.selector)).click();await page.locator(String(node.config.expectedSelector)).waitFor({state:'visible'});return {matched:true};},
    'browser.fill':async(node,inputs)=>{await page.locator(String(node.config.selector)).fill(String(inputs.value));return {filled:true};},
    'browser.extract':async node=>{const fields=node.config.fields as Record<string,string>;const data:Record<string,string>={};for(const [key,selector] of Object.entries(fields))data[key]=await page.locator(selector).innerText();return {data,url:page.url()};},
    'browser.download':async node=>{const pending=page.waitForEvent('download');await page.locator(String(node.config.selector)).click();const download=await pending;const stream=await download.createReadStream();if(!stream)throw new Error('DOWNLOAD_FAILED');const chunks:Buffer[]=[];let size=0;for await(const chunk of stream){size+=chunk.length;if(size>10*1024*1024){stream.destroy();throw new Error('ARTIFACT_TOO_LARGE');}chunks.push(chunk);}return {artifactId:await artifacts.put(workspace,Buffer.concat(chunks))};},
  };
  return Object.fromEntries(Object.entries(adapters).map(([name,adapter])=>[name,async(...args:Parameters<ActionAdapter>)=>{
    const signal=args[3];signal.throwIfAborted();
    const cancel=()=>{void page.close().catch(()=>{});};signal.addEventListener('abort',cancel,{once:true});
    try{const result=await adapter(...args);signal.throwIfAborted();return result;}finally{signal.removeEventListener('abort',cancel);}
  }]));
}
