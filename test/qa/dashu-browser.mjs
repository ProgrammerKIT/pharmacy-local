// Full UI acceptance on fictional data with every network request intercepted.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import * as c from '../../public/core.js';
import {v2Document} from './monthly-analysis-v2-fixture.mjs';
import {dashuDocument} from './dashu-fixture.mjs';
const require=createRequire(import.meta.url),pw=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),publicDir=path.join(root,'public'),out=path.join(root,'work/dashu-browser');fs.mkdirSync(out,{recursive:true});
const origin='http://localhost:18643',browser=await pw.chromium.launch({headless:true,...(process.env.QA_BROWSER_EXECUTABLE?{executablePath:process.env.QA_BROWSER_EXECUTABLE}:{})}),results=[];
try{
for(const width of [1280,393]){
 const context=await browser.newContext({hasTouch:width===393,viewport:{width,height:width===393?852:1000},serviceWorkers:'block',permissions:['clipboard-read','clipboard-write']}),page=await context.newPage(),errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 let remote={version:1,envelope:null};
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());if(url.origin!==origin){external.push(url.origin);return route.abort();}
  if(url.pathname==='/seed')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated fictional Dashu</title>'});
  if(url.pathname==='/qa-fixture.js')return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(root,'test/qa/dashu-fixture.mjs'))});
  const respond=json=>route.fulfill({json,headers:{'X-Pharmacy-Version':'1.5.131'}});
  if(url.pathname==='/api/version')return respond({version:remote.version});
  if(url.pathname==='/api/snapshot'){
    if(route.request().method()==='PUT'){
      const body=route.request().postDataJSON();assert.equal(body.expectedVersion,remote.version);
      remote={version:remote.version+1,envelope:body.envelope};
      return respond({version:remote.version,backupOK:true});
    }
    return respond(remote);
  }
  if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{"error":"isolated synthetic only"}'});
  const file=path.resolve(publicDir,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(publicDir+path.sep)||!fs.existsSync(file))return route.abort();
  return route.fulfill({contentType:{'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
 });
 const openAnalysisManagement=async()=>{const panel=page.locator('#monthly-view details.analysis-management');if(!await panel.evaluate(element=>element.open))await panel.locator('summary').first().click();};
 const openStoreFeedback=async()=>{const button=page.locator('#review [data-feedback-open]').first();const summaries=await button.evaluate(element=>{const labels=[];for(let parent=element.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS'&&!parent.open)labels.unshift(parent.querySelector('summary').textContent.trim());return labels;});for(const label of summaries)await page.locator('#review summary').filter({hasText:label}).first().click();if(width===393)await button.tap();else await button.click();
  await page.locator('#monthly-feedback-form').waitFor({state:'visible'});
 };
 await page.goto(origin+'/seed');
 const initial=await page.evaluate(async()=>{
  const c=await import('/core.js'),db=await import('/db.js'),f=await import('/qa-fixture.js'),meta=c.newMeta(),key=await c.derive('fictional-dashu-only',meta),{b}=await f.dashuFixture(c,c.monthlyVisitMonth());b.vaultId=meta.vaultId;b.ops=b.ops.filter(o=>!o.data.monthlyAnalysis);b.blobs={};
  await db.writeLocal(await c.seal({schema:1,device:'fictional-dashu',deviceName:'Fictional Dashu',token:'isolated',bundle:b,dirty:false,pendingSync:{entities:[],unknown:false},serverVersion:1,lastSync:null,lastHealthAudit:new Date().toISOString()},key,meta,'device'),0,key);return b;
 });
 const snapshot=()=>page.evaluate(async()=>{const c=await import('/core.js'),db=await import('/db.js'),s=await db.readLocal();return c.unseal(s.envelope,s.unlockKey,'device');});
 const waitSaved=async predicate=>{for(let i=0;i<60;i++){const p=await snapshot();if(predicate(p))return p;await page.waitForTimeout(100);}throw Error('encrypted save timed out');};
 await page.goto(origin+'/');await page.locator('#workspace').waitFor({state:'visible'});
 await page.getByRole('button',{name:'每月拜訪',exact:true}).click();await openAnalysisManagement();await page.locator('[data-analysis-open]').click();
 const doc=dashuDocument(c.shiftMonthlyVisitMonth(c.monthlyVisitMonth(),-1));
 await page.locator('#analysis-files').setInputFiles({name:'fictional-dashu.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
 await page.waitForFunction(()=>document.querySelector('#analysis-error').textContent.includes('預填'));
 await page.locator('[data-analysis-preview]').click();await page.locator('[data-analysis-choice="0:0"]').selectOption('a');await page.locator('[data-analysis-choice="0:1"]').selectOption('b');await page.locator('[data-analysis-final]').click();
 await page.locator('[data-analysis-save]').click();assert.match(await page.locator('#analysis-error').textContent(),/勾選/);
 await page.locator('#analysis-ack').check();await page.locator('[data-analysis-save]').click();await page.waitForFunction(()=>!document.querySelector('#monthly-analysis-dialog').open);
 await waitSaved(p=>!p.dirty);await openAnalysisManagement();await page.locator('#monthly-view .monthly-alert-list [data-visit-brief="a"]').click();await openStoreFeedback();
 assert.equal(await page.locator('#monthly-feedback-form input[type="radio"]:checked').count(),0);
 const other=page.locator('input[name="dashu-choice-0"][value="其他"]');
 if(width===393)await other.locator('..').tap();else await other.check();
 assert.ok(await other.isChecked());// iOS sends compositionend and input in varying order. A disabled field loses the keyboard.
 for(const selector of ['#dashu-text-0','#dashu-value-2','#monthly-feedback-notes']){
  const field=page.locator(selector);
  if(width===393)await field.tap();else await field.click();
  const phrase='連續中文輸入保持焦點';
  for(const [index,char] of [...phrase].entries()){
   const result=await field.evaluate((el,{char,index})=>{
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    el.setRangeText(char,el.selectionStart,el.selectionEnd,'end');
    el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:char}));
    el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:char}));
    if(index%2)el.dispatchEvent(new InputEvent('input',{bubbles:true,data:char}));
    return [document.activeElement===el,el.disabled,el.selectionStart];
   },{char,index});
   assert.deepEqual(result,[true,false,index+1],selector+' lost focus or caret');
  }
  await waitSaved(p=>[p.monthlyFeedbackDraft?.rawAnswers[0].text,p.monthlyFeedbackDraft?.rawAnswers[2].value,p.monthlyFeedbackDraft?.note][['#dashu-text-0','#dashu-value-2','#monthly-feedback-notes'].indexOf(selector)]===phrase);
  assert.equal(await field.evaluate(el=>document.activeElement===el && !el.disabled),true);
  await field.fill('');
 }
 await page.locator('#dashu-unknown-1').click();assert.ok(await page.locator('#dashu-value-1').isDisabled());
 await page.locator('[data-dashu-clear="1"]').click();assert.ok(await page.locator('#dashu-value-1').isEnabled());
 await page.locator('#dashu-text-0').fill('虛構選項說明');await page.locator('#dashu-value-1').fill('0');await page.locator('#monthly-feedback-notes').fill('只在回報的虛構補充');
 await page.locator('[data-feedback-close]').click();const draft=await waitSaved(p=>p.monthlyFeedbackDraft?.rawAnswers[1].value==='0');assert.deepEqual(draft.bundle.ops.filter(o=>o.type!=='source'),initial.ops);
 await page.reload();await page.locator('#workspace').waitFor({state:'visible'});await page.getByRole('button',{name:'每月拜訪',exact:true}).click();await page.locator('[data-feedback-resume]').click();assert.equal(await page.locator('#dashu-value-1').inputValue(),'0');assert.equal(await page.locator('#dashu-text-0').inputValue(),'虛構選項說明');
 await page.screenshot({path:path.join(out,`form-${width}.png`),fullPage:true});
 await page.locator('#monthly-feedback-form button[type="submit"]').click();await page.locator('#visit-attendance-dialog').waitFor({state:'visible'});assert.equal(await page.locator('#visit-attendance-check').isChecked(),false);await page.locator('#visit-attendance-cancel').click();assert.ok((await snapshot()).monthlyFeedbackDraft);
 await page.locator('#monthly-feedback-form button[type="submit"]').click();await page.locator('#visit-attendance-confirm').click();
 const saved=await waitSaved(p=>p.bundle.ops.some(o=>o.data.dashuFeedback));const value=saved.bundle.ops.find(o=>o.data.dashuFeedback).data.dashuFeedback;assert.equal(value.answers.q2.value,0);assert.equal(value.answers.q3.value,null);assert.equal(saved.bundle.ops.some(o=>o.data.manualVisitAttendance),false);assert.deepEqual(saved.bundle.ops.filter(o=>o.type!=='source'),initial.ops);
 // Save a second entirely unanswered report, not a second attendance.
 await openStoreFeedback();await page.locator('#monthly-feedback-form button[type="submit"]').click();await page.locator('#visit-attendance-confirm').click();await waitSaved(p=>p.bundle.ops.filter(o=>o.data.dashuFeedback).length===2);
 await page.locator('#review [data-close="review"]').first().click();await page.getByRole('button',{name:'每月拜訪',exact:true}).click();await openAnalysisManagement();await page.locator('[data-dashu-export-open]').click();await page.locator('[data-dashu-export-preview]').click();await page.locator('#dashu-export-ack').check();
 // A separate client saves one more report after consent.
 await waitSaved(p=>!p.dirty);
 const next=await page.evaluate(async encrypted=>{
   const c=await import('/core.js'),db=await import('/db.js'),slot=await db.readLocal();
   const b=await c.unseal(encrypted,slot.unlockKey);
   const src=c.monthlyAnalysisSources(b)[0],plan=c.prepareDashuFeedback(b,src.id,1);
   const updated=await c.applyDashuFeedback(b,plan,{answers:{q1:{value:'正常'},q2:{value:3},q3:{value:null}},note:''},'fictional-phone');
   return c.seal(updated,slot.unlockKey,encrypted);
 },remote.envelope);
 remote={version:remote.version+1,envelope:next};
 let unexpected=0;
 const count=()=>unexpected++;page.on('download',count);
 await page.locator('[data-dashu-export-download]').click();
 await page.getByText(/已更新預覽/).waitFor({timeout:7000});
 assert.equal(unexpected,0);page.off('download',count);
 assert.equal(await page.locator('#dashu-export-ack').isChecked(),false);
 await page.locator('#dashu-export-ack').check();
 const downloadPromise=page.waitForEvent('download');await page.locator('[data-dashu-export-download]').click();const download=await downloadPromise;const downloaded=fs.readFileSync(await download.path(),'utf8');await page.locator('[data-dashu-export-copy]').click();await page.getByText(/已複製與下載/).waitFor({timeout:6000});const copied=await page.evaluate(()=>navigator.clipboard.readText());assert.equal(copied,downloaded);
 const report=JSON.parse(downloaded);assert.equal(report.stores[0].visits.length,2);assert.equal(report.stores[1].visits.length,1);assert.equal(report.stores[0].name,'虛構青禾');assert.equal(downloaded.includes('私有原筆記'),false);
 await page.screenshot({path:path.join(out,`export-${width}.png`),fullPage:true});
 await page.locator('#monthly-analysis-dialog [data-close]').click();
 // Same file reason-only reimport warns before replacing the active display.
 await openAnalysisManagement();await page.locator('[data-analysis-open]').click();doc.stores[0].reason='虛構原因修正';await page.locator('#analysis-files').setInputFiles({name:'fictional-revised.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});await page.waitForFunction(()=>document.querySelector('#analysis-error').textContent.includes('預填'));await page.locator('[data-analysis-preview]').click();await page.locator('[data-analysis-final]').click();await page.locator('#analysis-ack').check();await page.locator('[data-analysis-save]').click();assert.match(await page.locator('#analysis-error').textContent(),/稍後匯出/);await page.locator('#dashu-import-ack').check();await page.locator('[data-analysis-save]').click();await page.waitForFunction(()=>!document.querySelector('#monthly-analysis-dialog').open);
 const final=await waitSaved(p=>!p.dirty);assert.equal(final.bundle.ops.filter(o=>o.data.dashuFeedback).length,3);const byId=(a,b)=>a.id.localeCompare(b.id);assert.deepEqual(final.bundle.ops.filter(o=>o.type!=='source').sort(byId),initial.ops.slice().sort(byId));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 // A new structured report on the second client must not inherit note consent.
 const yq=await page.evaluate(async({encrypted,doc})=>{
   const c=await import('/core.js'),db=await import('/db.js'),slot=await db.readLocal();
   const b=await c.unseal(encrypted,slot.unlockKey);
   const raw=new TextEncoder().encode(JSON.stringify(doc));
   const added=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[{name:'fictional-yq.json',raw}],doc.salesMonth,doc.visitMonth),[['y']],'fictional-phone');
   return c.seal(added,slot.unlockKey,encrypted);
 },{encrypted:remote.envelope,doc:v2Document(c)});
 remote={version:remote.version+1,envelope:yq};
 await openAnalysisManagement();await page.locator('[data-feedback-export-open]').click();
 await page.locator('#feedback-export-month').fill('2026-11');
 await page.locator('#feedback-export-format').selectOption('typed');
 await page.locator('[data-feedback-export-preview]').click();
 await page.locator('#feedback-export-ack').check({timeout:6000});
 const revision=await page.evaluate(async encrypted=>{
   const c=await import('/core.js'),db=await import('/db.js'),slot=await db.readLocal();
   const b=await c.unseal(encrypted,slot.unlockKey);
   const src=c.monthlyAnalysisSources(b).find(s=>s.channel==='佑全');
   const p=c.prepareTypedFeedback(b,src.id,0,'r1','2026-11');
   const answers=p.questions.map(()=>({value:null,otherText:null}));answers[0].value=0;
   const updated=await c.applyTypedVisit(b,p,{answers,note:{store:'y',date:'2026-11-08',text:'OMIT-ME',next:'',source:'人工',people:[],topics:[],attachments:[]},noteId:'n1',noteParents:[]},'fictional-phone',undefined,'2026-11-08T05:00:00.000Z');
   return c.seal(updated,slot.unlockKey,encrypted);
 },remote.envelope);
 remote={version:remote.version+1,envelope:revision};
 page.on('download',count);
 await page.locator('[data-feedback-export-download]').click();
 await page.locator('[data-yq-export-note]').waitFor({timeout:6000});
 assert.equal(await page.locator('#feedback-export-ack').isChecked(),false);
 assert.equal(await page.locator('[data-yq-export-note]').isChecked(),false);
 assert.equal(unexpected,0);page.off('download',count);
 await page.locator('#feedback-export-ack').check();
 const pending=page.waitForEvent('download',{timeout:6000});await page.locator('[data-feedback-export-download]').click();
 const json=fs.readFileSync(await (await pending).path(),'utf8');
 assert.equal(JSON.parse(json).stores[0].reports[0].answers['core.shelf_haud'].value,0);
 assert.equal(json.includes('OMIT-ME'),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 results.push({width,checks:['single-open','ime-focus-three-fields','unknown-clear','manual-import-ack','zero-null','conditional-text','encrypted-draft-reload','cancel','empty-save','no-implicit-attendance','cross-device-repreview','yq-new-report-consent-reset','download-copy-identical','reason-reimport-retains','export-reminder','originals-unchanged','no-horizontal-overflow'],realIPhone:false});await context.close();
}
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(results));
}finally{await browser.close();}
