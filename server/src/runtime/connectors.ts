import { secureRequest } from './security.js';
import type { ActionAdapter } from './executor.js';
import type { PrivateArtifactStore } from './artifacts.js';

type Connection = { secret: string; origin: string; destination?: string };
export function connectorAdapters(options: { connection: (id: string) => Promise<Connection>; allowedOrigins: string[]; workspace: string; artifacts: PrivateArtifactStore; approvedEmailRecipients?: string[] }): Record<string,ActionAdapter> {
  const execute: ActionAdapter = async(node,inputs,operationId,signal)=>{
    const connection=await options.connection(node.connectionId!);
    const call=async(url:string,method='GET',body?:unknown,headers:Record<string,string>={})=>{
      if(new URL(url).origin!==connection.origin)throw new Error('CONNECTION_ORIGIN_MISMATCH');
      const response=await secureRequest(url,options.allowedOrigins,{method,signal,body:body===undefined?undefined:JSON.stringify(body),headers:{Authorization:`Bearer ${connection.secret}`,'Content-Type':'application/json',...headers}});
      if(response.status<200||response.status>=300)throw new Error('PROVIDER_REQUEST_FAILED');
      return response;
    };
    const json=(body:string):Record<string,unknown>=>JSON.parse(body);
    switch(node.actionType){
      case 'http.request': {const response=await call(String(node.config.url),String(node.config.method),node.config.method==='GET'?undefined:inputs.body);return {status:response.status,data:json(response.body)};}
      case 'api.request': {const response=await call(String(node.config.url),String(node.config.method),node.config.method==='GET'?undefined:inputs,{'Idempotency-Key':operationId});return {status:response.status,externalId:json(response.body).externalId};}
      case 'output.webhook': {const response=await call(String(node.config.url),'POST',inputs.data,{'Idempotency-Key':operationId});return {status:response.status,externalId:json(response.body).externalId??null};}
      case 'slack.notify': {
        const destination=connection.destination??connection.secret;
        if(new URL(destination).hostname!=='hooks.slack.com'||new URL(destination).origin!==connection.origin)throw new Error('INVALID_SLACK_WEBHOOK');
        const response=await secureRequest(destination,options.allowedOrigins,{method:'POST',signal,body:JSON.stringify({text:inputs.text}),headers:{'Content-Type':'application/json'}});
        if(response.status!==200||response.body.trim()!=='ok')throw new Error('SLACK_NOT_ACCEPTED');
        return {status:response.status,accepted:true};
      }
      case 'resend.send': {if(!options.approvedEmailRecipients?.includes(String(node.config.to)))throw new Error('EMAIL_RECIPIENT_NOT_APPROVED');const response=await call('https://api.resend.com/emails','POST',{from:node.config.from,to:[node.config.to],subject:inputs.subject,text:inputs.text},{'Idempotency-Key':operationId});return {messageId:json(response.body).id};}
      case 'github.read_pr': {
        const base=`https://api.github.com/repos/${node.config.owner}/${node.config.repository}/pulls/${inputs.number}`;
        const headers={'Accept':'application/vnd.github+json','User-Agent':'Runspell'};
        const pr=json((await call(base,'GET',undefined,headers)).body);
        const files: string[]=[];
        for(let page=1;page<=3;page++){
          const response=await call(`${base}/files?per_page=100&page=${page}`,'GET',undefined,headers);
          const values=JSON.parse(response.body) as Array<{filename:string}>;
          if(!Array.isArray(values))throw new Error('INVALID_GITHUB_RESPONSE');
          files.push(...values.map(item=>item.filename));if(values.length<100)break;
        }
        return {number:pr.number,title:pr.title,body:pr.body??'',url:pr.html_url,files};
      }
      case 'sheets.read': case 'sheets.update': case 'sheets.append': {
        const base=`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(String(node.config.spreadsheetId))}/values/${encodeURIComponent(String(node.config.range))}`;
        if(node.actionType==='sheets.append'){
          const rows=inputs.rows as Array<Array<string|number|boolean|null>>;
          if(rows.length!==1||String(rows[0]?.[0])!==inputs.recordKey)throw new Error('APPEND_REQUIRES_SINGLE_ROW_WITH_RECORD_KEY_FIRST');
          const current=json((await call(base)).body);const existing=(current.values??[]) as Array<Array<unknown>>;
          const matches=existing.map((row,index)=>({row,index})).filter(item=>String(item.row[0])===inputs.recordKey);
          if(matches.length>1)throw new Error('DUPLICATE_SHEET_RECORD_KEY');
          if(matches.length){if(JSON.stringify(matches[0]!.row.map(String))!==JSON.stringify(rows[0]!.map(String)))throw new Error('SHEET_RECORD_CONFLICT');return {range:String(current.range),updatedRows:0};}
          const response=json((await call(base+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS','POST',{majorDimension:'ROWS',values:rows})).body);
          const updates=response.updates as Record<string,unknown>;
          const verified=json((await call(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(String(node.config.spreadsheetId))}/values/${encodeURIComponent(String(updates.updatedRange))}`)).body);
          if(JSON.stringify(((verified.values??[]) as unknown[][]).map(row=>row.map(String)))!==JSON.stringify(rows.map(row=>row.map(String))))throw new Error('SHEET_APPEND_VERIFICATION_FAILED');
          return {range:updates.updatedRange,updatedRows:updates.updatedRows};
        }
        const data=json((await call(base+(node.actionType==='sheets.update'?'?valueInputOption=RAW':''),node.actionType==='sheets.read'?'GET':'PUT',node.actionType==='sheets.read'?undefined:{range:node.config.range,majorDimension:'ROWS',values:inputs.rows})).body);
        return node.actionType==='sheets.read'?{range:data.range,rows:data.values??[]}:{range:data.updatedRange,updatedRows:data.updatedRows??0};
      }
      default: throw new Error('ADAPTER_NOT_CONFIGURED');
    }
  };
  return Object.fromEntries(['http.request','api.request','output.webhook','slack.notify','resend.send','github.read_pr','sheets.read','sheets.update','sheets.append'].map(name=>[name,execute]).concat([
    ['output.save_artifact',async(_node,inputs)=>({artifactId:await options.artifacts.put(options.workspace,Buffer.from(String(inputs.text)))})],
    ['data.transform',async(node,inputs)=>({data:Object.fromEntries(Object.entries(node.config.mappings as Record<string,string>).map(([target,source])=>[target,(inputs.data as Record<string,unknown>)[source]]))})],
    ['data.to_rows',async(node,inputs)=>({rows:[(node.config.columns as string[]).map(field=>{const value=(inputs.data as Record<string,unknown>)[field];if(value!==null&&!['string','number','boolean'].includes(typeof value))throw new Error('INVALID_CELL_VALUE');return value;})]})],
  ] as Array<[string,ActionAdapter]>));
}
