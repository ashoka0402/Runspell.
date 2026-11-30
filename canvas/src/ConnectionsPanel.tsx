import { useState } from 'react';
import { api } from './live-client';

export function ConnectionsPanel({workspace}:{workspace:string}) {
  const [items,setItems]=useState<Array<{id:string;label:string;kind:string;status:string}>>([]);
  const [label,setLabel]=useState(''),[kind,setKind]=useState('api'),[origin,setOrigin]=useState(''),[id,setId]=useState(''),[secret,setSecret]=useState(''),[verify,setVerify]=useState('{"url":"https://api.github.com/user"}'),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const root=`/workspaces/${workspace}/connections`;
  async function work(callback:()=>Promise<void>){if(busy)return;setBusy(true);try{await callback();}catch(error){setNotice((error as Error).message);}finally{setBusy(false);}}
  async function list(){setItems((await api(root)).connections);}
  return <details className="studio-panel"><summary>Authorized connections</summary>
    <p>Never paste credentials into Prompt Studio. Verification may make an explicitly approved test request; paid overages must be disabled first.</p>
    <button type="button" disabled={!workspace||busy} onClick={()=>work(list)}>Load connection metadata</button>
    <ul>{items.map(item=><li key={item.id}><button type="button" onClick={()=>setId(item.id)}>{item.label} · {item.kind} · {item.status}</button><small>{item.id}</small></li>)}</ul>
    <label>Connection label<input value={label} onChange={event=>setLabel(event.target.value)} maxLength={100}/></label>
    <label>Kind<select value={kind} onChange={event=>setKind(event.target.value)}><option value="api">API</option><option value="browser">Browser</option></select></label>
    <label>Approved origin<input value={origin} onChange={event=>setOrigin(event.target.value)} placeholder="https://api.github.com"/></label>
    <button type="button" disabled={!workspace||!label||!origin||busy} onClick={()=>work(async()=>{const created=await api(root,{method:'POST',body:JSON.stringify({label,kind,origin})});setId(created.id);setNotice('Metadata created; credentials remain unverified.');await list();})}>Create connection metadata</button>
    <label>Selected connection ID<input value={id} onChange={event=>setId(event.target.value)}/></label><p>Graph reference: {id?'connection_'+id.replaceAll('-',''):'select a connection'}</p>
    <label>Private credential<input type="password" autoComplete="off" value={secret} onChange={event=>setSecret(event.target.value)}/></label>
    <button type="button" disabled={!workspace||!id||!secret||busy} onClick={()=>work(async()=>{await api(`${root}/${id}/credentials`,{method:'POST',body:JSON.stringify({secret})});setSecret('');setNotice('Encrypted credential attached; verification is required.');})}>Attach encrypted credential</button>
    <label>Provider verification request<textarea rows={4} value={verify} onChange={event=>setVerify(event.target.value)}/></label>
    <button type="button" disabled={!workspace||!id||busy} onClick={()=>work(async()=>{const result=await api(`${root}/${id}/verify`,{method:'POST',body:JSON.stringify(JSON.parse(verify))});setNotice(`Connection ${result.status}; ${result.evidence} evidence. Metadata status is separate from verification.`);})}>Run explicit verification request</button>
    <button type="button" disabled={!workspace||!id||busy} onClick={()=>work(async()=>{await api(`${root}/${id}`,{method:'DELETE'});setNotice('Connection revoked.');await list();})}>Revoke connection</button><p role="status">{notice}</p>
  </details>;
}
