import { writeFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { createStudioDocument } from '../../studio/model';
import { invoiceWorkflow } from '../../fixtures/m0/invoice';

test('manual node editing, history, and explicit layout preserve graph identity',async({page})=>{
 await page.goto('/app/#/studio');
 await page.locator('.canvas-category > summary').filter({hasText:'Browser Automation'}).click();
 await page.getByRole('button',{name:'browser.navigate',exact:true}).click();
 await expect(page.locator('.studio-step-strip button')).toHaveCount(1);
 await page.locator('.canvas-engine').focus();
 await page.locator('.canvas-engine').press('Control+d');
 await expect(page.locator('.studio-step-strip button')).toHaveCount(2);
 const copied=await page.evaluate(()=>JSON.parse(localStorage.getItem('relay.studio.v1')!).snapshot.workflow.nodes.map((node:{id:string})=>node.id));
 expect(new Set(copied).size).toBe(2);
 await page.locator('.canvas-toolbar-menu > summary').click();
 await page.getByRole('button',{name:'Undo',exact:true}).click();
 await expect(page.locator('.studio-step-strip button')).toHaveCount(1);
 const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('relay.studio.v1')!));
 await page.getByRole('button',{name:'Undo',exact:true}).click();
 await expect(page.locator('.studio-step-strip button')).toHaveCount(0);
 await page.getByRole('button',{name:'Redo',exact:true}).click();
 await expect(page.locator('.studio-step-strip button')).toHaveCount(1);
 await page.getByRole('button',{name:'Horizontal layout',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('relay.studio.v1')!).positions).length)).toBe(1);
 const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('relay.studio.v1')!));
 expect(after.snapshot.workflow.id).toBe(before.snapshot.workflow.id);
 expect(after.snapshot.workflow.nodes).toEqual(before.snapshot.workflow.nodes);
 expect(after.snapshot.revision).toBeGreaterThanOrEqual(before.snapshot.revision);
});

test('record interaction samples for representative graph sizes',async({page},info)=>{
 const samples=[];
 for(const count of [10,25,50]) {
  const draft=createStudioDocument();
  draft.snapshot.workflow.nodes=Array.from({length:count},(_,index)=>({...structuredClone(invoiceWorkflow.nodes[0]!),id:`sample_${index}`,label:`Sample ${index}`}));
  draft.positions=Object.fromEntries(draft.snapshot.workflow.nodes.map((n,index)=>[n.id,{x:(index%5)*260,y:Math.floor(index/5)*150}]));
  await page.goto('/');
  await page.evaluate(value=>localStorage.setItem('relay.studio.v1',value),JSON.stringify(draft));
  const start=Date.now();await page.goto('/app/#/studio');
  await expect(page.locator('.studio-step-strip button')).toHaveCount(count);
  const loadMs=Date.now()-start,selectionMs=[];
  for(let i=0;i<3;i++){const start=Date.now();await page.locator('.studio-step-strip button').nth(i).click();await expect(page.getByRole('textbox',{name:'Step label',exact:true})).toHaveValue(`Sample ${i}`);selectionMs.push(Date.now()-start);}
  samples.push({count,loadMs,selectionMs,renderedNodes:await page.locator('.react-flow__node').count()});
 }
 await writeFile(info.outputPath('canvas-interaction-samples.json'),JSON.stringify({measurement:'Driver end-to-end wall time',samples},null,2));
 console.log(JSON.stringify({canvasBenchmark:samples}));
 await info.attach('canvas-interaction-samples.json',{body:JSON.stringify({measurement:'Browser driver end-to-end wall time, not isolated render CPU',samples},null,2),contentType:'application/json'});
});
