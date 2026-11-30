const base = 'http://127.0.0.1:8002/api/v1';
type Clerk = { load(options?: unknown): Promise<void>; openSignIn(): void; session?: { getToken(): Promise<string | null> } };
declare global { interface Window { Clerk?: Clerk; __internal_ClerkUICtor?: unknown } }

function script(src: string, key?: string) {
  return new Promise<void>((resolve, reject) => {
    const element = document.createElement('script');
    element.src = src; element.crossOrigin = 'anonymous';
    if (key) element.dataset.clerkPublishableKey = key;
    const timer = setTimeout(() => { element.remove(); reject(new Error('Identity script timed out.')); }, 10000);
    element.onload = () => { clearTimeout(timer); resolve(); };
    element.onerror = () => { clearTimeout(timer); element.remove(); reject(new Error('Identity script could not load.')); };
    document.head.append(element);
  });
}
let loading: Promise<Clerk> | undefined;
export async function identity(): Promise<Clerk> {
  if (window.Clerk?.session) return window.Clerk;
  if (!loading) loading = (async () => {
    if (location.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(location.hostname) || location.port !== '8000') throw new Error('Live local editing requires the documented preview on port 8000.');
    const response = await fetch(`${base}/auth/config`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Start the configured local API first.');
    const config = await response.json();
    const encoded = /^pk_test_([A-Za-z0-9+/_-]+={0,2})$/.exec(config.publishableKey ?? '')?.[1];
    const host = encoded ? atob(encoded.replaceAll('-', '+').replaceAll('_', '/')) : '';
    if (config.provider !== 'clerk' || !/^[a-z0-9-]+\.clerk\.accounts\.dev\$$/i.test(host) || config.frontendApi !== `https://${host.slice(0, -1)}`) throw new Error('Live editing requires configured Clerk development identity. Read-only preview cannot edit.');
    await script(`${config.frontendApi}/npm/@clerk/ui@1/dist/ui.browser.js`);
    await script(`${config.frontendApi}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, config.publishableKey);
    if (!window.Clerk) throw new Error('Identity did not initialize.');
    await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
    return window.Clerk;
  })().catch(error => { loading = undefined; throw error; });
  return loading;
}
async function request(path: string, options: RequestInit) {
  const clerk = await identity();
  const token = await clerk.session?.getToken();
  if (!token) { clerk.openSignIn(); throw new Error('Complete sign-in, then retry.'); }
  const response = await fetch(base + path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers, Authorization: `Bearer ${token}` }, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: options.signal ?? AbortSignal.timeout(35000) });
  if (!response.ok) {
    const result = await response.json();
    throw new Error(result.code ?? 'API request failed.');
  }
  return response;
}

export async function api(path: string, options: RequestInit = {}) {
  return (await request(path, options)).json();
}

export async function graphEvents(path: string, cursor: number, signal: AbortSignal) {
  return (await request(path, { headers: { 'Last-Event-ID': String(cursor) }, signal })).text();
}
