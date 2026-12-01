import { expect, test, type Page } from '@playwright/test';
import type { StudioDocument } from '../../studio/model';

async function openBlankScenario(page: Page) {
  await page.goto('/app/#/overview');
  await page.getByRole('button', { name: 'New scenario', exact: true }).click();
  await page.getByRole('button', { name: 'Blank scenario', exact: true }).click();
  await expect(page).toHaveURL(/#\/canvas\/draft-[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { name: 'Runspell Canvas', exact: true })).toBeVisible();
  return page.locator('#studio-host');
}

async function saved(page: Page): Promise<StudioDocument> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('relay.studio.v1.' + location.hash.split('/').at(-1))!));
}

async function addNode(page: Page, action: string, config: unknown, inputs: unknown) {
  const category = page.locator('.canvas-category').filter({has:page.getByRole('button', {name: new RegExp(action.replace('.', '\\.')), includeHidden:true})});
  if (await category.getAttribute('open') === null) await category.locator('summary').click();
  await category.getByRole('button', {name: new RegExp(action.replace('.', '\\.'))}).click();
  const placed=(await saved(page)).snapshot.workflow.nodes.at(-1)!;
  expect(placed.actionType).toBe(action);
  expect(placed.config).toEqual({});
  expect(placed.inputs).toEqual({});
  await expect(page.getByRole('dialog', {name:'Configure new action'})).toHaveCount(0);
  const node=page.locator(`.react-flow__node[data-id="${placed.id}"]`);
  await expect(node).toBeVisible();
  await expect(node.getByText('Needs configuration')).toBeVisible();
  await node.click();
  await expect(page.getByRole('heading',{name:'Step details',exact:true})).toBeVisible();
  if(await page.locator('.node-advanced').getAttribute('open')===null)await page.locator('.node-advanced > summary').click();
  await page.getByLabel('Configuration JSON',{exact:true}).fill(JSON.stringify(config));
  await page.getByLabel('Typed input mappings JSON',{exact:true}).fill(JSON.stringify(inputs));
  await page.getByRole('button',{name:'Save step changes'}).click();
  await expect.poll(async()=> (await saved(page)).snapshot.workflow.nodes.find(n=>n.id===placed.id)?.config).toEqual(config);
  await expect.poll(async()=> (await saved(page)).snapshot.workflow.nodes.find(n=>n.id===placed.id)?.inputs).toEqual(inputs);
}

test('blank scenario opens the unified three-panel React Flow canvas with real categories and controls', async ({ page }) => {
  const host = await openBlankScenario(page);
  await expect(page.locator('#builder')).toHaveCount(0);
  await expect(host.locator('.react-flow')).toHaveCount(1);
  await expect(host.locator('.react-flow__node')).toHaveCount(0);
  for (const category of ['Triggers','Browser Automation','API Actions','AI Processing','Logic','Human Approvals','Integrations','Outputs']) {
    await expect(host.locator('.canvas-library summary').filter({hasText: category})).toBeVisible();
  }
  const library = (await host.locator('.canvas-library').boundingBox())!;
  const canvas = (await host.locator('.canvas-surface').boundingBox())!;
  const prompt = (await host.locator('.studio-right-sidebar').boundingBox())!;
  expect(library.x + library.width).toBeLessThanOrEqual(canvas.x + 1);
  expect(canvas.x + canvas.width).toBeLessThanOrEqual(prompt.x + 1);
  await expect(host.getByRole('heading', { name: 'Prompt Studio', exact: true })).toBeVisible();
  await expect(host.getByLabel('Message', {exact:true})).toBeVisible();
  await expect(host.getByRole('button',{name:'Connect workspace',exact:true})).toBeVisible();
  await expect(host.getByPlaceholder('Describe your workflow...')).toBeVisible();
  await expect(host.locator('.canvas-category[open]')).toHaveCount(0);
  await expect(host.locator('.canvas-category[data-active=true] > summary')).toHaveText('Browser Automation');
  await expect(host.locator('.reference-canvas')).toHaveCSS('background-color','rgb(18, 23, 20)');
  await expect(host.locator('.studio-main-actions .studio-accent').first()).toHaveCSS('background-color','rgb(217, 245, 139)');
  await host.locator('.canvas-category > summary').filter({hasText:'Browser Automation'}).click();
  await expect(host.getByRole('button',{name:/browser\.navigate/})).toBeVisible();
  await host.locator('.canvas-category > summary').filter({hasText:'Browser Automation'}).click();
  await expect(host.locator('.canvas-category[open]')).toHaveCount(0);
  await host.getByRole('button', { name: 'GHOST', exact: true }).click();
  await expect(host.getByRole('region', { name: 'GHOST browser recorder' })).toBeVisible();
  await expect(host.getByRole('button', { name: 'Start consented recording' })).toBeDisabled();
  await host.getByRole('button', {name:'Run',exact:true}).click();
  const controls = host.getByRole('region', {name:'Authorized execution controls'});
  await expect(controls).toBeVisible();
  await expect(controls.getByRole('button', {name:'Start manual run'})).toBeDisabled();
  await host.getByRole('button', {name:'Validate',exact:true}).click();
  await expect(host.getByRole('alert').filter({hasText:'Definition is not ready'})).toBeVisible();
});

test('trigger changes, configured browser nodes, input mappings and undo persist in the same canvas', async ({ page }) => {
  const host = await openBlankScenario(page);
  await host.locator('.canvas-category > summary').filter({hasText:'Triggers'}).click();
  await host.locator('.canvas-library').getByRole('button',{name:'Webhook',exact:true}).click();
  await host.locator('.canvas-library').getByRole('button',{name:'Schedule',exact:true}).click();
  await host.locator('.canvas-library').getByRole('button',{name:'Manual',exact:true}).click();
  expect((await saved(page)).snapshot.workflow.triggers.map(t=>t.type)).toEqual(['webhook','schedule']);
  await addNode(page,'browser.navigate',{url:'https://portal.example/invoice/known'},{});
  await addNode(page,'browser.fill',{selector:'#search'},{value:{kind:'trigger',field:'search'}});
  await expect(host.locator('.react-flow__node')).toHaveCount(2);
  const first = await saved(page);
  expect(first.snapshot.workflow.nodes.map(n=>n.actionType)).toEqual(['browser.navigate','browser.fill']);
  expect(first.snapshot.workflow.nodes[1]?.inputs.value).toEqual({kind:'trigger',field:'search'});
  await host.locator('.canvas-toolbar-menu > summary').click();
  await host.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(host.locator('.react-flow__node')).toHaveCount(1);
  await host.getByRole('button',{name:'Redo',exact:true}).click();
  await expect(host.locator('.react-flow__node')).toHaveCount(2);
  await page.reload();
  await expect(host.locator('.react-flow__node')).toHaveCount(2);
  expect((await saved(page)).snapshot.workflow.nodes).toEqual(first.snapshot.workflow.nodes);
  await host.getByRole('button',{name:'Validate',exact:true}).click();
  await expect(host.getByRole('alert').filter({hasText:'Definition is not ready'})).toBeVisible(); // disconnected graph cannot run
});

test('separate blank scenarios do not overwrite earlier canvases and legacy data is retained', async ({ page }) => {
  const legacy = JSON.stringify({blank:{name:'Previous prototype',steps:[{app:'Storefront'}]}});
  await page.addInitScript(value=>{if(!localStorage.getItem('brisko.workflow.drafts'))localStorage.setItem('brisko.workflow.drafts',value)},legacy);
  const host = await openBlankScenario(page);
  await host.locator('.studio-workflow-settings > summary').click();
  await host.getByRole('textbox',{name:'Workflow name',exact:true}).fill('First workflow');
  await addNode(page,'output.return',{}, {data:{kind:'literal',value:{ok:true}}});
  const firstUrl = page.url();
  const first = await saved(page);
  await host.getByRole('link',{name:/Back/}).click();
  await expect(page.getByRole('heading',{name:'Scenarios',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'New scenario',exact:true}).first().click();
  await page.getByRole('button',{name:'Blank scenario',exact:true}).click();
  await expect(page).not.toHaveURL(firstUrl);
  await expect(host.locator('.react-flow__node')).toHaveCount(0);
  await page.goto(firstUrl);
  await expect(host.locator('.studio-workflow-settings > summary')).toContainText('First workflow');
  await expect(host.locator('.react-flow__node')).toHaveCount(1);
  expect((await saved(page)).snapshot.workflow).toEqual(first.snapshot.workflow);
  expect(await page.evaluate(()=>localStorage.getItem('brisko.workflow.drafts'))).toBe(legacy);
});

test('desktop canvas fits the viewport, and nodes can be placed before setting their parameters', async ({page})=>{
  await page.setViewportSize({width:1366,height:768});
  const host=await openBlankScenario(page);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1 && document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  const library=(await host.locator('.canvas-library').boundingBox())!;
  const right=(await host.locator('.studio-right-sidebar').boundingBox())!;
  expect(library.y+library.height).toBeLessThanOrEqual(768);
  expect(right.y+right.height).toBeLessThanOrEqual(768);
  await host.locator('.canvas-category > summary').filter({hasText:'Browser Automation'}).click();
  await host.getByRole('button',{name:/browser\.navigate/}).click();
  const draft=await saved(page);
  const node=host.locator('.react-flow__node').first();
  expect(draft.snapshot.workflow.nodes[0]?.config).toEqual({});
  await expect(node.getByText('Needs configuration')).toBeVisible();
  await expect(host.getByRole('heading',{name:'Prompt Studio',exact:true})).toBeVisible();
  await host.getByRole('button',{name:'Validate',exact:true}).click();
  await expect(host.getByRole('alert')).toContainText('Definition is not ready');
  await page.reload();
  await expect(node).toBeVisible();
  await node.click();
  await host.getByRole('textbox',{name:'Url',exact:true}).fill('https://portal.example/invoice/known');
  await host.getByRole('button',{name:'Save step changes'}).click();
  await expect.poll(async()=> (await saved(page)).snapshot.workflow.nodes[0]?.config.url).toBe('https://portal.example/invoice/known');
  await expect(node.getByText('Needs configuration')).toHaveCount(0);
  await host.getByRole('button',{name:'Validate',exact:true}).click();
  await expect(host.getByRole('status').filter({hasText:'Definition valid:'})).toBeVisible();
});

test('AI configuration is reviewed before applying to only the selected node',async({page})=>{
  const workspace='00000000-0000-4000-8000-000000000111';
  let requests=0;
  await page.addInitScript(()=>Object.assign(window,{Clerk:{session:{getToken:async()=>'test-session'}}}));
  await page.route('http://127.0.0.1:8002/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(path.endsWith('/me'))return route.fulfill({headers,json:{workspaces:[{id:workspace,name:'Test workspace'}]}});
    if(path.endsWith('/node-catalog'))return route.fulfill({headers,json:{allowedOrigins:['https://portal.example'],connections:[]}});
    if(path.endsWith('/ai/node-configuration')){
      requests++;
      const body=route.request().postDataJSON();
      expect(body.freeAllowanceConfirmed).toBe(true);
      const node=body.workflow.nodes.find((item:{id:string})=>item.id===body.nodeId);
      expect(node.actionType).toBe('browser.navigate');
      return route.fulfill({status:201,headers,json:{status:'node_configuration',node:{...node,config:{url:'https://portal.example/invoice/reviewed'}},assumptions:[],usage:{totalTokens:30}}});
    }
    return route.fulfill({status:404,headers,json:{code:'UNEXPECTED_TEST_ROUTE'}});
  });
  const host=await openBlankScenario(page);
  await host.getByRole('button',{name:'Connect workspace',exact:true}).click();
  await expect(host.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(workspace);
  await host.locator('.canvas-category > summary').filter({hasText:'Browser Automation'}).click();
  await host.getByRole('button',{name:/browser\.navigate/}).click();
  await host.locator('.react-flow__node').first().click();
  const panel=host.getByRole('region',{name:'AI node configuration'});
  await panel.getByLabel('Describe node behavior').fill('Open the approved invoice portal');
  await expect(panel.getByRole('button',{name:'Suggest configuration'})).toBeDisabled();
  await panel.getByRole('checkbox').check();
  await panel.getByRole('button',{name:'Suggest configuration'}).click();
  await expect(panel.getByText('Proposed settings', { exact: true })).toBeVisible();
  expect((await saved(page)).snapshot.workflow.nodes[0]?.config).toEqual({});
  await panel.getByRole('button',{name:'Discard',exact:true}).click();
  expect((await saved(page)).snapshot.workflow.nodes[0]?.config).toEqual({});
  await panel.getByRole('button',{name:'Suggest configuration'}).click();
  await panel.getByRole('button',{name:'Apply configuration'}).click();
  await expect.poll(async()=> (await saved(page)).snapshot.workflow.nodes[0]?.config.url).toBe('https://portal.example/invoice/reviewed');
  await expect(host.getByRole('textbox',{name:'Url',exact:true})).toHaveValue('https://portal.example/invoice/reviewed');
  expect(requests).toBe(2);
  await page.reload();
  expect((await saved(page)).snapshot.workflow.nodes[0]?.config.url).toBe('https://portal.example/invoice/reviewed');
});

test('actual node wrappers have no white backing and horizontal handles connect and follow drag',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 const host=await openBlankScenario(page);
 await host.locator('.canvas-category > summary').filter({hasText:'Browser Automation'}).click();
 await host.getByRole('button',{name:/browser\.navigate/}).click();
 await host.getByRole('button',{name:/browser\.click/}).click();
 const cards=host.locator('.react-flow__node-workflow');
 await expect(cards).toHaveCount(2);
 await host.locator('.canvas-toolbar-menu > summary').click();
 await host.getByRole('button',{name:'Fit view',exact:true}).click();
 await host.locator('.canvas-toolbar-menu > summary').click();
 const first=cards.nth(0),second=cards.nth(1);
 await expect(first).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
 await expect(first).toHaveCSS('padding','0px');
 await expect(first.locator('.workflow-node')).toHaveCSS('background-color','rgb(34, 45, 38)');
 await expect.poll(async()=>{
   const a=await first.boundingBox(),b=await first.locator('.workflow-node').boundingBox();
   return a&&b?Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y),Math.abs(a.width-b.width),Math.abs(a.height-b.height)):999;
 }).toBeLessThan(2);
 const output=first.locator('[data-handleid="flow-out"]'),input=second.locator('[data-handleid="flow-in"]');
 const from=(await output.boundingBox())!,to=(await input.boundingBox())!;
 const sx=from.x+from.width/2,sy=from.y+from.height/2,tx=to.x+to.width/2,ty=to.y+to.height/2;
 await page.mouse.move(sx,sy);await page.mouse.down();await page.mouse.move(tx,ty,{steps:18});await page.mouse.up();
 await expect.poll(async()=> (await saved(page)).snapshot.workflow.edges.length).toBe(1);
 const path=host.locator('.react-flow__edge-path');
 await expect(path).toHaveCount(1);
 async function endpointError(){
   const a=(await output.boundingBox())!,b=(await input.boundingBox())!;
   return path.evaluate((element,handles)=>{
     const line=element as unknown as SVGPathElement;
     const matrix=line.getScreenCTM()!;
     const start=line.getPointAtLength(0).matrixTransform(matrix),end=line.getPointAtLength(line.getTotalLength()).matrixTransform(matrix);
     return Math.max(Math.hypot(start.x-handles[0],start.y-handles[1]),Math.hypot(end.x-handles[2],end.y-handles[3]));
   },[a.x+a.width/2,a.y+a.height/2,b.x+b.width/2,b.y+b.height/2]);
 }
 await expect.poll(endpointError).toBeLessThan(5);
 const card=(await second.locator('.node-card-heading').boundingBox())!;
 await page.mouse.move(card.x+card.width/2,card.y+card.height/2);
 await page.mouse.down();await page.mouse.move(card.x+card.width/2+30,card.y+card.height/2+95,{steps:12});await page.mouse.up();
 await expect.poll(endpointError).toBeLessThan(5);
 await page.reload();
 await expect(host.locator('.react-flow__edge-path')).toHaveCount(1);
 await expect.poll(endpointError).toBeLessThan(5);
});
