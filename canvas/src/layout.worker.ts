import ELK from 'elkjs/lib/elk.bundled.js';
self.onmessage = async (event: MessageEvent) => {
  try { self.postMessage({ graph: await new ELK().layout(event.data) }); }
  catch { self.postMessage({ error: 'Layout failed' }); }
};
