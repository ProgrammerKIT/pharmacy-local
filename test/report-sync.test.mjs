import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as c from '../public/core.js';
import {dashuFixture} from './qa/dashu-fixture.mjs';
import {v2Document} from './qa/monthly-analysis-v2-fixture.mjs';

const app=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
function section(start,end){
 const i=app.indexOf(start),j=app.indexOf(end,i+1);
 assert.ok(i>=0 && j>i);
 return app.slice(i,j);
}
async function devices(dashu){
 let {b,source}=await dashuFixture(c);
 if(!dashu){
   const raw=new TextEncoder().encode(JSON.stringify(v2Document(c)));
   b=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[{name:'test.json',raw}],'2026-10','2026-11'),[['y']],'device1');
   source=c.monthlyAnalysisSources(b).find(s=>s.channel==='佑全');
 }
 const meta={...c.newMeta(),vaultId:b.vaultId},key=await c.derive('fictional-test-only',meta);
 const nodes=new Map(),out=[],box={dataset:{yqExportNote:'r1'},checked:true};
 const $=id=>{
   if(!nodes.has(id))nodes.set(id,{open:true,value:'',checked:false,querySelectorAll:()=>[box],
     replaceChildren(){this.innerHTML='';},scrollIntoView(){},focus(){},select(){}});
   return nodes.get(id);
 };
 $('dashu-export-source').value=source.id;
 $('feedback-export-channel').value='佑全';$('feedback-export-month').value='2026-11';$('feedback-export-format').value='typed';
 const mac={version:1,envelope:await c.seal(b,key,meta)};
 const ctx=vm.createContext({...c,key,meta,$,APP_VERSION:'1.5.129',esc:String,dateText:String,render(){},renderDataSafetyEntry(){},toast(){},
   payload:{bundle:b,serverVersion:1,token:'fictional',device:'device1',dirty:false},localRevision:1,syncEpoch:0,
   syncWarning:'',lastError:'',records:[],syncInProgress:false,autoFetching:false,weeklyRunning:false,peopleBatchRunning:false,monthlyFeedbackContext:null,
   pendingLock:false,updateHolding:false,inlineTextContext:null,editorContext:null,reminderContext:null,dayPlanContext:null,monthlyVisitContext:null,singleStoreContext:null,attendancePrompt:null,
   document:{hidden:false,querySelectorAll:()=>[box]},navigator:{clipboard:{writeText:async text=>out.push(text)}},download:text=>out.push(text),
   persist:async next=>{ctx.payload=next;ctx.localRevision++;},readLocal:async()=>({revision:ctx.localRevision}),
   api:async(path,opts)=>{
     if(path==='/api/version')return {version:mac.version};
     assert.equal(path,'/api/snapshot');
     if(opts?.method==='PUT'){assert.equal(opts.body.expectedVersion,mac.version);mac.envelope=opts.body.envelope;mac.version++;}
     return {...mac,backupOK:true};
   }
 });
 vm.runInContext(section('function syncSession()', 'async function autoSync()')+
   section('async function recordUnchangedSync()', 'function recordSyncFailure(')+
   section('function dashuOptions(', 'function openMonthlyFeedbackExport(')+
   section('let monthlyExportPreview=null;', 'function downloadMonthlyFeedbackExport()')+
   section('var dashuExportPreview=null;', "$('monthly-analysis-dialog').addEventListener('change',event=>{if(event.target.id==='dashu-export-source')"),ctx);
 async function phone(){
   let other=await c.unseal(mac.envelope,key);
   const at='2026-11-08T05:00:00.000Z';
   if(dashu)other=await c.applyDashuFeedback(other,c.prepareDashuFeedback(other,source.id,0,'2026-11'),{answers:{q1:{value:'正常'},q2:{value:0},q3:{value:null}},note:''},'device2',undefined,at);
   else{
     const p=c.prepareTypedFeedback(other,source.id,0,'r1','2026-11'),answers=p.questions.map(()=>({value:null,otherText:null}));answers[0].value=0;
     other=await c.applyTypedVisit(other,p,{answers,note:{store:'y',date:'2026-11-08',text:'OMIT-ME',next:'',source:'人工',people:[],topics:[],attachments:[]},noteId:'n1',noteParents:[]},'device2',undefined,at);
   }
   mac.envelope=await c.seal(other,key,meta);mac.version++;
 }
 const prefix=dashu?'dashu':'feedback';
 return {ctx,mac,phone,box,out,act:a=>ctx.checkedReportExport(dashu,a),ack:$(prefix+'-export-ack'),notice:$(prefix+'-export-check'),panel:$(prefix+'-export-preview')};
}
for(const dashu of [true,false])test((dashu?'Dashu':'You Chuan')+' new remote save invalidates prior consent and rebuilds exact preview',async()=>{
 const h=await devices(dashu);
 await h.act('preview');h.ack.checked=true;
 await h.phone();await h.act(dashu?'copy':'download');
 assert.equal(h.out.length,0);assert.equal(h.ack.checked,false);assert.equal(h.ctx.payload.serverVersion,2);
 assert.match(h.notice.textContent,/本機 2 · Mac 2/);assert.match(h.notice.textContent,/已保存回報 1 間/);
 await assert.rejects(h.act('download'),/勾選/);
 h.ack.checked=true;await h.act('download');
 const result=JSON.parse(h.out[0]);
 if(dashu){
   assert.equal(result.format,'dashu.visit-report/2');assert.equal(result.stores[0].visits[0].answers.q2.value,0);
   assert.deepEqual(result.stores[1].visits,[]);await h.act('copy');assert.equal(h.out[1],h.out[0]);
 }else{
   assert.equal(result.format,'yq-report-1');assert.equal(h.box.checked,false);
   assert.equal(result.stores[0].reports[0].answers['core.shelf_haud'].value,0);assert.ok(!h.out[0].includes('OMIT-ME'));
 }
});
test('offline, changed local slot, interrupted session and continuous writes fail closed',async()=>{
 const h=await devices(true),api=h.ctx.api,read=h.ctx.readLocal;
 for(const mode of ['offline','disk','lock','racing']){
   h.ctx.api=api;h.ctx.readLocal=read;h.ctx.pendingLock=false;
   await h.act('preview');h.ack.checked=true;
   if(mode==='disk')h.ctx.readLocal=async()=>({revision:999});
   else h.ctx.api=async(...args)=>{
     if(mode==='offline')throw Error('offline');
     if(mode==='lock')h.ctx.pendingLock=true;
     if(mode==='racing'&&args[0]==='/api/version')h.mac.version++;
     return api(...args);
   };
   await assert.rejects(h.act('download'));assert.equal(h.out.length,0);assert.equal(h.panel.innerHTML,'');
 }
});
test('all UI export actions are gated, no unreviewed fallback',()=>{
 const buttons=app.split('\n').filter(l=>/hasAttribute\('data-(feedback|dashu)-export-(preview|download|copy)'/.test(l));
 assert.equal(buttons.length,5);for(const line of buttons)assert.match(line,/checkedReportExport/);
});
test('local unsent reports sync before preview and remote rollback never overwrites the Mac',async()=>{
 const h=await devices(true);
 const original=h.mac.envelope;
 await h.phone();
 h.ctx.payload.bundle=await c.unseal(h.mac.envelope,h.ctx.key);
 h.ctx.payload.dirty=true;
 h.mac.envelope=original;h.mac.version=1;
 await h.act('preview');
 assert.equal(h.mac.version,2);assert.equal(h.ctx.payload.dirty,false);
 assert.match(h.notice.textContent,/已保存回報 1 間/);
 h.ack.checked=true;h.mac.version=1;
 await assert.rejects(h.act('copy'),/比上次舊/);
 assert.equal(h.mac.version,1);assert.equal(h.out.length,0);
});
