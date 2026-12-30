import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../public/core.js';
import * as r from '../public/relations.js';
import {makeAliasFixture} from './qa/people-alias-fixture.mjs';

test('MDPF is opt-in per store and preserves visits, attendance, people, and recovery history',async()=>{
  const {bundle}=await makeAliasFixture(c,r);
  const first=await c.appendMDPF(bundle,'s',[],'第一段\n第二段','a');
  const basis=c.mdpfState(first,'s').basis;
  const second=await c.appendMDPF(first,'s',basis,'新版','a');
  assert.deepEqual(c.mdpfState(second,'t').heads,[]);
  assert.equal(c.mdpfState(second,'s').history[0].text,'第一段\n第二段');
  assert.deepEqual(second.ops.slice(0,-2),bundle.ops);
  assert.deepEqual(c.visitAttendanceForStore(second,'s'),c.visitAttendanceForStore(bundle,'s'));
  assert.deepEqual(r.peopleReadingRequest(second,'s'),r.peopleReadingRequest(bundle,'s'));
  assert.equal(await c.appendMDPF(second,'s',c.mdpfState(second,'s').basis,'新版','b'),second);
  const pass=crypto.randomUUID();
  const {text}=await c.createRecoveryBackup(second,pass,pass);
  const {envelope}=JSON.parse(text);
  const restored=await c.planBackupImport(null,await c.unseal(envelope,await c.derive(pass,envelope)));
  assert.deepEqual(c.mdpfState(restored.bundle,'s'),c.mdpfState(second,'s'));
});
test('MDPF offline writes converge without silently overwriting a sibling',async()=>{
  const {bundle}=await makeAliasFixture(c,r);
  const left=await c.appendMDPF(bundle,'s',[],'甲','a'),right=await c.appendMDPF(bundle,'s',[],'乙','b');
  const both=c.merge(left,right), state=c.mdpfState(both,'s');
  assert.equal(state.heads.length,2);
  assert.deepEqual(c.mdpfState(c.merge(right,left),'s'),state);
  await assert.rejects(c.appendMDPF(both,'s',c.mdpfState(left,'s').basis,'丙','a'),/新版本/);
  const linked=await c.appendMDPF(both,'s',state.basis,'甲乙','a');
  const result=c.mdpfState(c.merge(linked,right),'s');
  assert.equal(result.heads.length,1);assert.equal(result.history.length,2);
  assert.equal(result.heads[0].text,'甲乙');
});
test('MDPF rejects empty, missing, altered or cross-store records',async()=>{
  const {bundle}=await makeAliasFixture(c,r);
  await assert.rejects(c.appendMDPF(bundle,'s',[],'  ','a'));
  await assert.rejects(c.appendMDPF(bundle,'missing',[],'test','a'));
  const saved=await c.appendMDPF(bundle,'s',[],'test','a');
  const changed=structuredClone(saved);
  changed.ops.at(-1).data.mdpf2027.text='modified';
  assert.throws(()=>c.validateBundle(changed),/MDPF/);
  for (const store of ['t','s']) {
    const bad=structuredClone(await c.appendMDPF(saved,store,c.mdpfState(saved,store).basis,'next','b')), op=bad.ops.at(-1);
    op.data.mdpf2027={store,text:'test',previous:[store==='t'?saved.ops.at(-1).id:op.id]};
    bad.blobs[op.data.blob]=Buffer.from(JSON.stringify(op.data.mdpf2027)).toString('base64');
    assert.throws(()=>c.validateBundle(bad),/循環|MDPF/);
  }
});
