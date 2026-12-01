import { expect, test } from '@playwright/test';
import { workflowFingerprint } from '../../shared/fingerprint';
import { createStudioDocument, importWorkflow } from '../../studio/model';
import { invoiceWorkflow } from '../../fixtures/m0/invoice';
import { randomUUID } from 'node:crypto';

test('pinned replay highlights only the observed conditional edge and shows sanitized diagnostics', async ({page}) => {
  const draft = importWorkflow(createStudioDocument(), invoiceWorkflow, 0);
  draft.positions = Object.fromEntries(draft.snapshot.workflow.nodes.map(({id}, index) => [id,{x:(index % 3)*235,y:Math.floor(index / 3)*175}]));
  const workflowDigest = await workflowFingerprint(draft.snapshot.workflow);
  await page.addInitScript(value => localStorage.setItem('relay.studio.v1', value), JSON.stringify(draft));
  await page.goto('/app/#/studio');
  await page.getByRole('button', {name:'Flight Recorder',exact:true}).click();
  await page.getByLabel('Import execution receipt').setInputFiles({name:'observed.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
    runId:'recorded-test',mode:'read_only',workflowDigest,timeline:[
      {kind:'step',nodeId:'check_amount',status:'succeeded',durationMs:7,attempt:1,outputFields:['result']},
      {kind:'edge',edgeId:'check_download',sourceId:'check_amount',targetId:'download_invoice',branch:'false'},
      {kind:'step',nodeId:'download_invoice',status:'failed',diagnosticCode:'ARTIFACT_UNAVAILABLE',durationMs:13,attempt:1},
    ],
  }))});
  await page.getByRole('button',{name:/ARTIFACT_UNAVAILABLE/}).click();
  const observedStroke = 'rgb(129, 201, 138)';
  await expect(page.locator('[data-testid="rf__edge-check_download"] path').first()).toHaveCSS('stroke',observedStroke);
  await expect(page.locator('[data-testid="rf__edge-check_approve"] path').first()).not.toHaveCSS('stroke',observedStroke);
  await page.locator('.studio-step-strip').getByRole('button',{name:/Download invoice/}).click();
  await page.getByRole('tab',{name:'Run Details'}).click();
  await expect(page.getByText('13 ms',{exact:true})).toBeVisible();
  await expect(page.getByText('download_invoice · failed · ARTIFACT_UNAVAILABLE',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Reset replay'}).click();
  await expect(page.locator('[data-testid="rf__edge-check_download"] path').first()).not.toHaveCSS('stroke',observedStroke);
});

test('connected execution sends the reviewed version and opens its observed run', async ({page}) => {
  const workspace = randomUUID(), workflowId = randomUUID(), versionId = randomUUID(), runId = randomUUID();
  const first = importWorkflow(createStudioDocument(), {
    ...invoiceWorkflow, name: 'First workflow', edges:[],
    nodes:[{id:'return',label:'Return result',actionType:'output.return',actionVersion:1,config:{},inputs:{data:{kind:'literal',value:{ok:true}}}}],
  }, 0);
  const definition = {...first.snapshot.workflow,id:`workflow_${workflowId.replaceAll('-','')}`,workspaceId:`workspace_${workspace.replaceAll('-','')}`};
  const workflowDigest = await workflowFingerprint(definition);
  let runBody: unknown;
  let finishRun=false;
  let pollStatus='running';
  await page.addInitScript(value => {
    localStorage.setItem('relay.studio.v1', value);
    Object.assign(window, { Clerk:{ session:{getToken:async () => 'test-session'} } });
  }, JSON.stringify(first));
  await page.route('http://127.0.0.1:8002/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
    if (method === 'OPTIONS') return route.fulfill({status:204,headers});
    let json: unknown = {code:'UNEXPECTED_TEST_ROUTE'};
    let status = 404;
    if (path.endsWith('/me')) {json = {workspaces:[{id:workspace,name:'Test workspace'}]}; status=200;}
    if (method === 'POST' && path.endsWith('/workflows')) {json = {id:workflowId,revision:0,definition}; status=201;}
    if (path.endsWith('/activate')) {json = {id:versionId,mode:'read_only',draftRevision:0}; status=200;}
    if (method === 'POST' && path.endsWith('/runs')) {
      runBody = route.request().postDataJSON(); json = {id:runId,status:'accepted'}; status=202;
    }
    if (path.endsWith('/runs/'+runId)) {pollStatus=finishRun?'succeeded':'running';json = {id:runId,mode:'read_only',status:pollStatus,workflowDigest,version_id:versionId,source:'manual'}; status=200;}
    if (path.endsWith('/events')) {
      const after=new URL(route.request().url()).searchParams.get('after');
      const events=after==='0'?[{at:'2026-12-01T00:00:00Z',event:{kind:'step',nodeId:'return',status:'running',attempt:1}}]:pollStatus==='succeeded'&&after==='1'?[{at:'2026-12-01T00:00:01Z',event:{kind:'step',nodeId:'return',status:'succeeded',durationMs:2,attempt:1,outputFields:['data']}}]:[];
      json={nextCursor:after==='0'?'1':pollStatus==='succeeded'?'2':after??'0',events};status=200;
    }
    await route.fulfill({status,headers,json});
  });
  await page.goto('/app/#/studio');
  await page.getByRole('button',{name:'Sign in / load workspaces'}).click();
  await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(workspace);
  await page.getByRole('button',{name:'Run',exact:true}).click();
  const toolbar = page.getByRole('region',{name:'Authorized execution controls'});
  await toolbar.getByRole('checkbox').check();
  await toolbar.getByRole('button',{name:'Activate reviewed version'}).click();
  await toolbar.getByRole('button',{name:'Start manual run'}).click();
  const running=page.locator('.workflow-node[data-status="running"]');
  await expect(running).toHaveAttribute('data-running-motion','true');
  await expect(running).toHaveCSS('animation-name','run-node-pulse');
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(running).toHaveCSS('animation-name','none');
  finishRun=true;
  await expect(toolbar.getByText(`Run ${runId}: succeeded`)).toBeVisible();
  await expect(page.locator('.workflow-node[data-status="succeeded"]')).toHaveAttribute('data-running-motion','false');
  expect(runBody).toEqual({inputs:{},versionId});
  await expect(page.locator('.workflow-node[data-status="succeeded"]')).toHaveCount(1);
});
