import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as core from '../public/core.js';
import {peopleBriefSourcePlan,validatePeopleBriefResult,peopleAliasLayout,PEOPLE_BRIEF_FORMAT} from '../public/relations.js';
const app=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const source=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)+a.length));
const model={format:PEOPLE_BRIEF_FORMAT,storeId:'s',basis:'basis',coveredRevisions:['r'],people:[{name:'雨晴',kind:'local',candidateGroup:'same',items:[{category:'interaction',text:'曾分享使用經驗。',evidence:[{visitId:'v',revisionId:'r',quote:'雨晴說曾分享使用經驗。'}]}]},{name:'雨清',kind:'local',candidateGroup:'same',items:[{category:'background',text:'曾任測試業務。',evidence:[{visitId:'v',revisionId:'r',quote:'雨清曾任測試業務。'}]}]},{name:'博文',kind:'historical',items:[{category:'background',text:'前藥師。',evidence:[{visitId:'v',revisionId:'r',quote:'前藥師博文'}]}]}]};
function harness(){const nodes=new Map();const $=id=>{if(!nodes.has(id))nodes.set(id,{open:false,dataset:{},innerHTML:'original-editor',querySelectorAll:()=>[]});return nodes.get(id);};const ctx=vm.createContext({Map,Set,JSON,Date,peopleBriefSourcePlan,validatePeopleBriefResult,peopleAliasLayout,$,document:{hidden:false},pendingLock:false,inlineTextContext:null,editorContext:null,singleStoreContext:null,esc:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),dateText:v=>v,insightChangeBadgeHTML:()=>'',confirmedVisitHighlightsHTML:()=>'',payload:null});vm.runInContext(source('const peopleReadingViews','function loadPeopleReadingView('),ctx);return{ctx,$,set:value=>vm.runInContext(`peopleReadingViews.set('s',${JSON.stringify(value)})`,ctx)};}
test('names show concrete memory, same-color candidates stay separate; details/history default collapsed',()=>{const h=harness();h.set({basis:'basis',state:'success',result:model});const html=h.ctx.peopleReadingHTML('s');assert.match(html,/已核對至目前筆記版本/);assert.equal((html.match(/people-reading-same/g)||[]).length,2);assert.match(html,/data-reading-person="雨晴"/);assert.match(html,/data-reading-person="雨清"/);assert.match(html,/<summary><strong>雨晴<\/strong><span>曾分享使用經驗。<\/span><\/summary>/);assert.doesNotMatch(html,/<details[^>]*\sopen/);assert.match(html,/歷史人物/);assert.match(html,/精確版本 r/);assert.equal(model.people.length,3);});
test('model text cannot inject HTML; stale/failure states never advertise current completion',()=>{const h=harness(),copy=structuredClone(model);copy.people[0].items[0].text='<script>bad()</script>';h.set({basis:'new-basis',state:'failed',result:copy});let html=h.ctx.peopleReadingHTML('s');assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);assert.match(html,/目前保留前次速覽/);assert.doesNotMatch(html,/已核對至目前筆記版本/);h.set({basis:'new-basis',state:'success',result:copy});assert.doesNotMatch(h.ctx.peopleReadingHTML('s'),/已核對至目前筆記版本/);});
test('automatic refresh cannot replace original text or rerender while editing/locked',()=>{for(const state of ['inlineTextContext','editorContext','singleStoreContext','pendingLock']){const h=harness();h.$('review').open=true;h.$('review').dataset.singleStoreId='s';h.ctx[state]=true;h.ctx.refreshPeopleReadingPanel('s');assert.equal(h.$('people-reading-panel').innerHTML,'original-editor');}});
test('reminder overlap preserves independent raw editor for short overlapping notes only',()=>{const c=vm.createContext({});vm.runInContext(source('function readingReminderOverlap(', 'function openVisitBrief('),c);assert.equal(c.readingReminderOverlap('分享 虛構葉黃素燕麥試用品的成功案例','分享「買C送 虛構葉黃素燕麥」試用品的成功案例（未提出）'),true);assert.equal(c.readingReminderOverlap('另一位客人的完整拜訪紀錄','下次帶試用品'),false);assert.equal(c.readingReminderOverlap('x'.repeat(100),'x'.repeat(100)),false);});
function reviewHarness(){const nodes=new Map(),writes=[];const $=id=>{if(!nodes.has(id))nodes.set(id,{open:true,dataset:{},innerHTML:'',hidden:false,checked:false,replaceChildren(){this.innerHTML='';},close(){this.open=false;}});return nodes.get(id);};const payload={device:'fictional-device',dirty:false,bundle:{}};const plan={storeId:'s',storeName:'虛構測試店',result:model,previous:null,priorResults:[],conflict:false};const ctx=vm.createContext({JSON,Date,TextEncoder,peopleReadingEpoch:0,peopleReadingPreview:null,key:{},payload,pendingLock:false,document:{hidden:false},inlineTextContext:null,editorContext:null,singleStoreContext:null,syncInProgress:false,$,preparePeopleReading:()=>plan,applyPeopleReading:async()=>({only:'new-source'}),forgetBriefSearchQuery(){},peopleEvidenceHTML:()=>'',esc:x=>String(x),render(){},openVisitBrief(){},toast(){},persist:async(next,{guard})=>{guard();writes.push(next);}});vm.runInContext(source('function assertPeopleReadingIdle(', 'function readingReminderOverlap('),ctx);return{ctx,$,writes,payload,file:{size:20,text:async()=>JSON.stringify({result:{storeId:'s'}})}};}
test('real manual preview never saves; acknowledgement and same session/payload are required for commit',async()=>{const h=reviewHarness();await h.ctx.previewPeopleReadingFile(h.file,'s');assert.equal(h.writes.length,0);assert.match(h.$('review-body').innerHTML,/尚無已保存/);await assert.rejects(h.ctx.commitPeopleReading(),/工作階段/);h.$('people-reading-ack').checked=true;h.ctx.payload={...h.payload};await assert.rejects(h.ctx.commitPeopleReading(),/工作階段/);assert.equal(h.writes.length,0);});
test('real manual commit retains preview on disk failure and saves only after explicit retry',async()=>{const h=reviewHarness();await h.ctx.previewPeopleReadingFile(h.file,'s');h.$('people-reading-ack').checked=true;const original=h.ctx.persist;h.ctx.persist=async()=>{throw Error('fictional disk failure');};await assert.rejects(h.ctx.commitPeopleReading(),/disk failure/);assert.ok(h.ctx.peopleReadingPreview);h.ctx.persist=original;await h.ctx.commitPeopleReading();assert.equal(h.writes.length,1);assert.deepEqual(h.writes[0].bundle,{only:'new-source'});assert.equal(h.ctx.peopleReadingPreview,null);});
test('app/server never launch a model or call an external AI API',()=>{const server=fs.readFileSync(new URL('../server.mjs',import.meta.url),'utf8');assert.doesNotMatch(server,/people-model|OLLAMA_|api\/people-reading|analyzeLocalPeople/);assert.doesNotMatch(app,/api\/people-reading|readPeopleReading|writePeopleReading/);const h=harness();h.set({basis:'basis',state:'success',result:{...model,people:model.people.map(p=>({...p,candidateGroup:undefined}))}});assert.doesNotMatch(h.ctx.peopleReadingHTML('s'),/people-reading-same/);});

test('single-store cards precede routine status, while actionable warnings remain outside tools',()=>{
 const h=harness();
 const render=view=>{
   h.set(view);
   const html=h.ctx.peopleReadingHTML('s'), boundary=html.indexOf('<details class="people-reading-tools"');
   assert.ok(boundary>=0);
   return [html.slice(0,boundary),html.slice(boundary)];
 };
 const [first,tools]=render({basis:'basis',state:'automatic',result:model,generatedAt:'2025-01-01'});
 assert.match(first,/曾分享使用經驗/);
 assert.doesNotMatch(first,/已更新|AI 已整理|2025-01-01|到店前先掃|手動單店工具/);
 assert.match(tools,/整理狀態與來源/);
 assert.match(tools,/AI 已整理至目前筆記版本/);
 assert.match(tools,/2025-01-01/);
 assert.match(tools,/已更新/);
 assert.match(render({state:'conflict'})[0],/版本分歧/);
 const job={storeId:'s',state:'queued',resumeAt:1};
 h.ctx.peopleBatchStatus={enabled:true,entries:[job]};
 assert.match(render({state:'stale',basis:'changed',result:model})[0],/整理逾期/);
 job.state='ready';delete job.resumeAt;
 assert.match(render({state:'missing'})[0],/保持解鎖並同步/);
 job.state='failed';
 assert.match(render({state:'missing'})[0],/重試已達上限/);
});
