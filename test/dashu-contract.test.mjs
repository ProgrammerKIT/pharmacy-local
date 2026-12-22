import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../public/core.js';
import { dashuDocument, dashuFile, dashuFixture } from './qa/dashu-fixture.mjs';
import { v2Document } from './qa/monthly-analysis-v2-fixture.mjs';
const now='2026-11-15T06:30:00.000Z',opts={appVersion:'1.5.102',at:now};
const input={answers:{q1:{value:'其他',text:'虛構原因'},q2:{value:0},q3:{value:null}},note:'獨立補充'};
async function save(b,value=input,at=now){const s=c.monthlyAnalysisSources(b).filter(s=>s.format==='dashu.visit/2').at(-1);return c.applyDashuFeedback(b,c.prepareDashuFeedback(b,s.id,0,'2026-11'),value,'qa',undefined,at);}

test('Dashu parser keeps exact names/text and dispatches independently of You Chuan and v1',()=>{
 const d=dashuDocument();d.stores[0].name=' 虛構青禾 店';assert.deepEqual(c.parseMonthlyAnalysisDocument(dashuFile(d).raw),d);
 assert.equal(c.parseMonthlyAnalysisDocument(dashuFile(v2Document(c)).raw).format,'yq-alert-2');
 assert.equal(c.parseMonthlyAnalysisDocument(dashuFile({stores:[{name:'虛構',channel:'大樹',reason:'原樣',checkpoints:['舊題']}]}).raw).format,'yq-alert-1');
});
test('Dashu rejects unknown fields, BOM, bad dates, duplicate names/ids and invalid question shapes',()=>{
 for(const mutate of [d=>d.format='dashu.visit/3',d=>d.channel='佑全',d=>d.stores[0].channel='佑全',d=>d.period='2026-13',d=>d.issued='2026-02-30',d=>d.extra=1,d=>d.stores[1].name=d.stores[0].name,d=>d.stores[0].questions.pop(),d=>d.stores[0].questions[1].id='q1',d=>d.stores[0].questions[0].options=['甲','乙'],d=>d.stores[0].questions[0].text_on=['不存在'],d=>d.stores[0].questions[1].min=0]){
  const d=dashuDocument();mutate(d);assert.throws(()=>c.parseMonthlyAnalysisDocument(dashuFile(d).raw));
 }
 const raw=dashuFile(dashuDocument()).raw,bom=new Uint8Array(raw.length+3);bom.set([239,187,191]);bom.set(raw,3);assert.throws(()=>c.parseMonthlyAnalysisDocument(bom),/BOM/);
});
test('answer validation distinguishes null, zero and unknown, and enforces conditional text',()=>{
 const q=dashuDocument().stores[0].questions;
 assert.deepEqual(c.dashuFeedbackAnswers(q,{}),{q1:{value:null},q2:{value:null},q3:{value:null}});
 for(const value of [0,23,'未確認'])assert.equal(c.dashuFeedbackAnswers(q,{q2:{value}}).q2.value,value);
 for(const value of ['',-1,1.5,Infinity,NaN,'0',true,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>c.dashuFeedbackAnswers(q,{q2:{value}}));
 for(const a of [{q1:{value:'其他'}},{q1:{value:'其他',text:' '}},{q1:{value:'正常',text:'殘留'}},{q3:{value:''}},{q3:{value:'字'.repeat(201)}},{q9:{value:1}},{q1:{value:null,text:'殘留'}}])assert.throws(()=>c.dashuFeedbackAnswers(q,a));
 assert.equal(c.dashuFeedbackAnswers(q,{q3:{value:'😀'.repeat(200)}}).q3.value.length,400);
});
test('every explicit save appends, including empty reports; exact output excludes all unrelated data',async()=>{
 const {b,source,doc}=await dashuFixture(c),before=structuredClone(b);
 const once=await save(b),twice=await save(once),three=await save(twice,{answers:{},note:''});
 assert.deepEqual(b,before);assert.deepEqual(three.ops.slice(0,b.ops.length),b.ops);assert.equal(three.ops.length,b.ops.length+3);
 const out=c.exportDashuFeedback(three,source.id,opts);
 assert.deepEqual(Object.keys(out),['format','channel','period','source_file_id','exported_at','app_version','stores']);
 assert.equal(out.source_file_id,doc.file_id);assert.equal(out.stores[0].visits.length,3);assert.deepEqual(out.stores[1].visits,[]);
 assert.equal(out.stores[0].visits.filter(v=>v.answers.q2.value===0).length,2);
 assert.equal(JSON.stringify(out).includes('私有'),false);assert.equal(JSON.stringify(out).includes('不可外傳'),false);assert.equal(JSON.stringify(out).includes('原提醒'),false);
 assert.equal(c.dashuExportFilename(out),'大樹_拜訪回報_202610_20261115.json');
 assert.equal(three.ops.some(o=>o.data.manualVisitAttendance),false);
});
test('same file reason-only reimport retains answers; changed definitions/period/names cannot reuse id',async()=>{
 let {b,doc,source}=await dashuFixture(c);b=await save(b);
 const revised=structuredClone(doc);revised.stores[0].reason='原因修正';
 const next=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[dashuFile(revised)],doc.period,'2026-11'),[['a','b']],'qa',true);
 assert.equal(c.exportDashuFeedback(next,c.monthlyAnalysisSources(next).at(-1).id,opts).stores[0].visits.length,1);
 assert.equal(c.exportDashuFeedback(next,source.id,opts).stores[0].visits.length,1);
 for(const mutate of [d=>d.stores[0].questions[0].text='新問題',d=>d.stores[0].questions[0].options[0]='新選項',d=>d.stores.pop(),d=>d.stores[0].name+='店',d=>d.period='2026-09']){
  const d=structuredClone(doc);mutate(d);await assert.rejects(c.prepareMonthlyAnalysis(next,[dashuFile(d)],d.period,'2026-11'),/file_id/);
 }
 await assert.rejects(c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[dashuFile(revised)],doc.period,'2026-11'),[['b','a']],'qa',true),/對應/);
});
test('new file id never inherits answers and historical file remains separately exportable',async()=>{
 let {b,doc,source}=await dashuFixture(c);b=await save(b);doc.file_id+='-new';doc.stores[0].questions[0].text='新題目';
 const next=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[dashuFile(doc)],doc.period,'2026-11'),[['a','skip']],'qa',true);
 const out=c.exportDashuFeedback(next,c.monthlyAnalysisSources(next).at(-1).id,opts);assert.equal(out.stores.length,2);assert.ok(out.stores.every(s=>!s.visits.length));
 assert.equal(c.exportDashuFeedback(next,source.id,opts).stores[0].visits.length,1);
 assert.throws(()=>c.prepareDashuFeedback(next,source.id,0,'2026-11'),/過期/);
 assert.throws(()=>c.exportMonthlyFeedback(next,'大樹','2026-11'),/v2/);
 assert.throws(()=>c.prepareMonthlyFeedback(next,c.monthlyAnalysisSources(next).at(-1).id,0,'2026-11'),/專用/);
});
test('stale plans, changed identity and concurrent source revisions stop without overwriting',async()=>{
 let {b,doc,source}=await dashuFixture(c);const plan=c.prepareDashuFeedback(b,source.id,0,'2026-11'),next=await save(b);
 await assert.rejects(c.applyDashuFeedback(next,plan,input,'qa',undefined,now),/變更/);
 const s=c.project(next).find(s=>s.id==='a'),changed=structuredClone(next);changed.ops.push(c.revision('store','a',{...s.heads[0].data,address:'不同地址'},s.heads.map(h=>h.id),'qa'));
 assert.throws(()=>c.exportDashuFeedback(changed,source.id,opts),/身分/);
 const left=structuredClone(doc),right=structuredClone(doc);left.stores[0].reason='左修訂';right.stores[0].reason='右修訂';
 const a=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[dashuFile(left)],doc.period,'2026-11'),[['a','b']],'left',true);
 const z=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[dashuFile(right)],doc.period,'2026-11'),[['a','b']],'right',true);
 const joined=c.merge(a,z);assert.equal(c.dashuFeedbackState(joined,source.id,0).conflict,true);assert.throws(()=>c.exportDashuFeedback(joined,source.id,opts),/分歧/);
});
test('independent concurrent saves survive merge, encryption, backup and keep You Chuan unchanged',async()=>{
 let {b,source}=await dashuFixture(c);
 const yq=v2Document(c);b=await c.applyMonthlyAnalysis(b,await c.prepareMonthlyAnalysis(b,[dashuFile(yq)],'2026-10','2026-11'),[['y']],'qa');
 const yBefore=c.exportTypedFeedback(b,'佑全','2026-11',{appVersion:'1.5.102',at:now});
 const joined=c.merge(await save(b),await save(b,{answers:{q2:{value:'未確認'}},note:''},'2026-11-15T07:30:00.000Z'));
 assert.equal(c.exportDashuFeedback(joined,source.id,opts).stores[0].visits.length,2);
 assert.deepEqual(c.exportTypedFeedback(joined,'佑全','2026-11',{appVersion:'1.5.102',at:now}),yBefore);
 const meta=c.newMeta(),key=await c.derive('fictional-only',meta),opened=await c.unseal(await c.seal(joined,key,meta),key);
 assert.deepEqual(opened,joined);assert.deepEqual((await c.planBackupImport(null,opened)).bundle,joined);
 assert.deepEqual(joined.ops.filter(o=>o.type!=='source').sort((a,b)=>a.id.localeCompare(b.id)),b.ops.filter(o=>o.type!=='source').sort((a,b)=>a.id.localeCompare(b.id)));
});
test('explicit attendance is atomic, wrong day is rejected and report timestamp never implies a visit',async()=>{
 const {b,source}=await dashuFixture(c),plan=c.prepareDashuFeedback(b,source.id,0,'2026-11');
 const a={store:'a',date:'2026-11-15',at:now};
 const next=await c.applyDashuFeedback(b,plan,input,'qa',a,now);assert.equal(next.ops.length,b.ops.length+2);assert.equal(next.ops.at(-1).data.manualVisitAttendance.date,a.date);
 await assert.rejects(c.applyDashuFeedback(b,plan,input,'qa',{...a,date:'2026-11-14'},now),/日期/);
 const corrupt=structuredClone(next);corrupt.ops.find(o=>o.data.dashuFeedback).data.dashuFeedback.answers.q2.value=1.5;assert.throws(()=>c.validateBundle(corrupt));
 const wrong=structuredClone(next);wrong.ops.find(o=>o.data.dashuFeedback).data.peopleReading={};assert.throws(()=>c.validateBundle(wrong));
});

test('fast form holds exact immutable attachment values and rejects in-place replacements before save',async()=>{
 const {b,source}=await dashuFixture(c);
 const plan=c.dashuFeedbackForm(b,source.id,0,'2026-11');
 assert.deepEqual(plan,c.prepareDashuFeedback(b,source.id,0,'2026-11'));
 const key=Object.keys(b.blobs)[0];assert.ok(key);
 assert.equal(plan.basis.includes(b.blobs[key]),false);
 b.blobs[key]='YWJj';
 await assert.rejects(c.applyDashuFeedback(b,plan,input,'qa',undefined,now),/變更/);
});
