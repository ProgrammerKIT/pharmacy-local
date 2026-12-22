import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as c from '../public/core.js';
import { dashuFixture } from './qa/dashu-fixture.mjs';
const app=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
async function harness(){
 const {b,source}=await dashuFixture(c,c.monthlyVisitMonth()),plan=c.prepareDashuFeedback(b,source.id,0),nodes=new Map(),writes=[],downloads=[],copies=[];
 const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,textContent:'',open:true,hidden:true,close(){this.open=false;},focus(){},select(){}});return nodes.get(id);};
 const raw={rawAnswers:[{value:'其他',text:'虛構',unknown:false},{value:'0',text:'',unknown:false},{value:'',text:'',unknown:false}],note:'獨立補充'};
 const ctx=vm.createContext({...c,JSON,Date,Number,Promise,Set,Map,structuredClone,clearTimeout,setTimeout,payload:{bundle:b,device:'qa'},key:{},meta:{},syncEpoch:0,pendingLock:false,updateHolding:false,syncInProgress:false,monthlyFeedbackContext:null,APP_VERSION:'1.5.102',$,document:{hidden:false},navigator:{clipboard:{writeText:async text=>copies.push(text)}},
 run:async fn=>fn(),confirm:()=>true,confirmStoreSave:async()=>{ctx.duringConfirm?.();return ctx.accept?{attendance:ctx.attendance}:null;},render(){},openVisitBrief(){},toast:value=>ctx.message=value,syncScheduler:{wake(){}},
 persist:async(next,{guard}={})=>{ctx.beforePersist?.(next);guard?.();writes.push(next);ctx.payload=next;},download:(text,name)=>downloads.push({text,name})});
 vm.runInContext(app.slice(app.indexOf('function assertMonthlyFeedbackCurrent('),app.indexOf('async function openMonthlyFeedback(')),ctx);
 vm.runInContext(app.slice(app.indexOf('async function closeMonthlyFeedback('),app.indexOf('async function saveMonthlyFeedback(')),ctx);
 vm.runInContext(app.slice(app.indexOf('function dashuStatusText('),app.indexOf("$('monthly-analysis-dialog').addEventListener('change',event=>{if(event.target.id==='dashu-export-source')")),ctx);
 ctx.dashuFeedbackInput=()=>structuredClone(raw);
 ctx.monthlyFeedbackContext={plan,bundle:b,key:ctx.key,meta:ctx.meta,epoch:0,chain:Promise.resolve(),generation:0};
 return {ctx,$,b,source,plan,raw,writes,downloads,copies};
}
test('Dashu actual save handler cancels without formal writes; zero and missing stay distinct',async()=>{
 const h=await harness();h.ctx.accept=false;await h.ctx.saveDashuFeedback({preventDefault(){}});assert.equal(h.ctx.payload.bundle,h.b);assert.equal(h.ctx.payload.monthlyFeedbackDraft.format,'dashu-feedback-draft-1');
 h.ctx.accept=true;await h.ctx.saveDashuFeedback({preventDefault(){}});const v=h.ctx.payload.bundle.ops.at(-1).data.dashuFeedback;
 assert.equal(v.answers.q2.value,0);assert.equal(v.answers.q3.value,null);assert.equal(h.ctx.payload.monthlyFeedbackDraft,null);assert.deepEqual(h.ctx.payload.bundle.ops.slice(0,h.b.ops.length),h.b.ops);
});
test('invalid partial numbers stay in the encrypted draft, not coerced into zero/null',async()=>{
 const h=await harness();h.raw.rawAnswers[1].value='1.';h.ctx.accept=true;await assert.rejects(h.ctx.saveDashuFeedback({preventDefault(){}}),/整數/);assert.equal(h.ctx.payload.bundle,h.b);assert.equal(h.ctx.payload.monthlyFeedbackDraft.rawAnswers[1].value,'1.');
});
test('hidden, lock, sync race, input changes and disk failure keep the draft without success',async()=>{
 for(const mode of ['hidden','lock','epoch','input','disk']){
  const h=await harness();h.ctx.accept=true;
  if(mode==='disk')h.ctx.beforePersist=p=>{if(p.bundle!==h.b)throw Error('fictional disk failure');};
  else h.ctx.duringConfirm=()=>{if(mode==='hidden')h.ctx.document.hidden=true;if(mode==='lock')h.ctx.pendingLock=true;if(mode==='epoch')h.ctx.syncEpoch++;if(mode==='input')h.raw.note+='changed';};
  await assert.rejects(h.ctx.saveDashuFeedback({preventDefault(){}}));assert.equal(h.ctx.payload.bundle,h.b);assert.ok(h.ctx.payload.monthlyFeedbackDraft);assert.equal(h.ctx.message,undefined);
 }
});
test('close preserves raw draft and explicit discard only clears device draft',async()=>{
 const h=await harness();await h.ctx.closeMonthlyFeedback(false);assert.equal(h.ctx.payload.monthlyFeedbackDraft.rawAnswers[1].value,'0');assert.equal(h.ctx.payload.bundle,h.b);
 const t=await harness();await t.ctx.closeMonthlyFeedback(true);assert.equal(t.ctx.payload.monthlyFeedbackDraft,null);assert.equal(t.ctx.payload.bundle,t.b);
});
test('download and clipboard use identical reviewed JSON; scope changes block both',async()=>{
 const h=await harness(),result=c.exportDashuFeedback(h.b,h.source.id,{appVersion:'1.5.102'}),text=JSON.stringify(result,null,2);
 h.ctx.dashuExportPreview={bundle:h.b,basis:JSON.stringify(h.b),key:h.ctx.key,meta:h.ctx.meta,epoch:0,sourceId:h.source.id,result,text};h.$('dashu-export-source').value=h.source.id;
 await assert.rejects(h.ctx.deliverDashuExport(false),/勾選/);h.$('dashu-export-ack').checked=true;
 await h.ctx.deliverDashuExport(false);await h.ctx.deliverDashuExport(true);assert.equal(h.downloads[0].text,h.copies[0]);assert.equal(h.copies[0],text);assert.equal(h.writes.length,0);
 h.$('dashu-export-source').value='changed';await assert.rejects(h.ctx.deliverDashuExport(false),/重新預覽/);await assert.rejects(h.ctx.deliverDashuExport(true),/重新預覽/);
});
test('clipboard denial exposes the identical text for manual copying without claiming success',async()=>{
 const h=await harness(),result=c.exportDashuFeedback(h.b,h.source.id,{appVersion:'1.5.102'}),text=JSON.stringify(result,null,2);
 h.ctx.dashuExportPreview={bundle:h.b,basis:JSON.stringify(h.b),key:h.ctx.key,meta:h.ctx.meta,epoch:0,sourceId:h.source.id,result,text};h.$('dashu-export-source').value=h.source.id;h.$('dashu-export-ack').checked=true;
 h.ctx.navigator.clipboard.writeText=async()=>{throw Error('denied');};await h.ctx.deliverDashuExport(true);assert.equal(h.$('dashu-copy-fallback').value,text);assert.equal(h.$('dashu-copy-fallback').hidden,false);assert.match(h.$('dashu-copy-status').textContent,/未確認成功/);
});
test('monthly overview renders Dashu empty/saved state without legacy answer assumptions',async()=>{
 const h=await harness();h.ctx.esc=v=>String(v??'');h.ctx.analysisCodeManagementHTML=()=>'';
 vm.runInContext(app.slice(app.indexOf('function analysisOverviewHTML('),app.indexOf('function analysisCodeManagementHTML(')),h.ctx);
 assert.match(h.ctx.analysisOverviewHTML(c.monthlyVisitMonth()),/無回報（不代表未到店）/);
 h.ctx.payload.bundle=await c.applyDashuFeedback(h.b,h.plan,{answers:{},note:''},'qa');
 assert.match(h.ctx.analysisOverviewHTML(c.monthlyVisitMonth()),/回報無有效內容/);
 const p=c.prepareDashuFeedback(h.ctx.payload.bundle,h.source.id,0);h.ctx.payload.bundle=await c.applyDashuFeedback(h.ctx.payload.bundle,p,{answers:{q2:{value:0}},note:''},'qa');
 assert.match(h.ctx.analysisOverviewHTML(c.monthlyVisitMonth()),/已回報 · 2 次存檔/);
});

test('Chinese composition coalesces final input, preserves typed text and never takes the global form lock',async()=>{
 const h=await harness(),listeners={},timers=new Map();let next=0;
 const target={matches:selector=>selector.includes('#monthly-feedback-notes')};
 h.$('monthly-analysis-dialog').addEventListener=(type,fn)=>{listeners[type]=fn;};
 Object.assign(h.ctx,{run:()=>assert.fail('typing must not lock the page'),
  setTimeout:fn=>{timers.set(++next,fn);return next;},clearTimeout:id=>timers.delete(id)});
 vm.runInContext(app.slice(app.indexOf('function scheduleFeedbackDraft('),app.indexOf('// Dashu shares the existing modal')),h.ctx);
 h.raw.note='';
 for(const char of '連續中文輸入保持焦點'){
  listeners.compositionstart({target});h.raw.note+=char;
  listeners.input({target,isComposing:true});assert.equal(timers.size,0);
  listeners.compositionend({target});listeners.input({target,isComposing:false});
  assert.equal(timers.size,1);
 }
 assert.equal(h.writes.length,0);
 [...timers.values()][0]();await h.ctx.monthlyFeedbackContext.chain;
 assert.equal(h.ctx.payload.monthlyFeedbackDraft.note,h.raw.note);
 await h.ctx.flushMonthlyFeedbackDraft();assert.equal(h.writes.length,1);
});

test('read-only draft closes without rewriting, and a draft for another store stays protected',async()=>{
 const h=await harness();h.ctx.monthlyFeedbackContext.readOnly=true;
 await h.ctx.closeMonthlyFeedback(false);assert.equal(h.writes.length,0);
 assert.equal(h.ctx.monthlyFeedbackContext,null);
 h.ctx.payload.monthlyFeedbackDraft={format:'dashu-feedback-draft-1',analysisId:h.source.id,rowIndex:1};
 assert.throws(()=>h.ctx.openDashuFeedback(h.source.id,0),/另有未完成/);
 assert.equal(h.ctx.payload.monthlyFeedbackDraft.rowIndex,1);
});
