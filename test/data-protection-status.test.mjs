import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataProtectionStatus } from '../public/core.js';
import { recoveryProtectionMetadata } from '../server.mjs';

const at = '2026-12-11T15:34:47.993Z';
const local = { paired: true, dirty: false, serverVersion: 8, lastSync: at };
const weekly = {
  sourceVersion: 8, sourceSha256: 'current', status: 'success', config: { id: 'configured' },
  lastSuccess: { sourceVersion: 7, sourceSha256: 'old', at },
  protection: {
    formalAt: at, syncSnapshot: { version: 8, at },
    recoveryPackage: { version: 7, at, programVersion: '1.5.126', matchesFormal: false },
  },
};

test('four independently verified versions remain visible and a stale backup prompts for the configured app', () => {
  const model = dataProtectionStatus({ weekly, local, checked: true, backupConfiguredHere: false });
  assert.deepEqual(model.rows.map(row => row.version), [8, 8, 7, 7]);
  assert.deepEqual(model.rows.map(row => row.at), [at, at, at, at]);
  assert.match(model.rows[1].note, /涵蓋/);
  assert.match(model.rows[2].note, /落差/);
  assert.match(model.rows[3].note, /落差/);
  assert.match(model.hint, /打開已設定每週備份的 App.*解鎖/);
  const offline = dataProtectionStatus({ weekly, local, online: false });
  assert.match(offline.rows[1].note, /上次查到/);
  assert.match(offline.hint, /無法連線/);
  assert.match(dataProtectionStatus({ weekly, local: { ...local, dirty: true } }).hint, /按「同步」/);
  assert.match(dataProtectionStatus().hint, /解鎖/);
});

test('matching version with wrong source hash never means current; prepared copy waits for the schedule', () => {
  const lastSuccess = { sourceVersion: 8, sourceSha256: 'different', at };
  const stage = { sourceVersion: 8, sourceSha256: 'current' };
  const model = dataProtectionStatus({ local, weekly: { ...weekly, lastSuccess, stage, due: true } });
  assert.match(model.rows[2].note, /落差/);
  assert.match(model.hint, /副本已備妥/);
  const fresh = dataProtectionStatus({ local, weekly: { ...weekly, lastSuccess: { ...lastSuccess, sourceSha256: 'current' } } });
  assert.match(fresh.hint, /復原包仍待整合/);
});

test('Mac shows only locally recognized recovery receipts and snapshots of this vault generation', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharmacy-protection-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'backups'));
  fs.writeFileSync(path.join(dir, 'snapshot.json'), '{}');
  for (const name of ['2026-12-10T15-34-47-993Z-v6.pharmabackup', '2026-12-11T15-34-47-993Z-v8.pharmabackup', '2026-12-11T15-35-47-993Z-v9.pharmabackup']) {
    fs.writeFileSync(path.join(dir, 'backups', name), '{}');
  }
  const receipt = {
    format: 'pharmacy-full-recovery-receipt-1', dataVersion: 7, programVersion: '1.5.126',
    completedAt: at, sourceSHA256: 'old', backupSHA256: 'verified', privatePath: '/not-exposed',
  };
  const filename = path.join(dir, 'full-recovery-receipt.json');
  fs.writeFileSync(filename, JSON.stringify(receipt), { mode: 0o600 });
  const snapshot = { envelope: {}, version: 8 };
  const status = recoveryProtectionMetadata(dir, snapshot, weekly, value => value.backupSHA256 === 'verified');
  assert.ok(status.formalAt);
  assert.deepEqual(status.syncSnapshot, { version: 8, at });
  assert.deepEqual(status.recoveryPackage, { version: 7, at, programVersion: '1.5.126', matchesFormal: false });
  assert.equal(recoveryProtectionMetadata(dir, snapshot, weekly, () => false).recoveryPackage, null);
  const rebuilt = { ...snapshot, rebuild: { at: '2026-12-12T00:00:00.000Z' } };
  assert.equal(recoveryProtectionMetadata(dir, rebuilt, weekly, () => false).syncSnapshot, null);
  fs.chmodSync(filename, 0o644);
  assert.equal(recoveryProtectionMetadata(dir, snapshot, weekly, () => true).recoveryPackage, null);
});

test('manual package needs completed local evidence and survives stage rotation without promoting weekly success', async t => {
  const { createScheduledRecoveryStore } = await import('../server.mjs');
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-proof-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const data = path.join(parent, 'app'), dir = path.join(data, 'scheduled-recovery-backups');
  const root = path.join(parent, 'PharmacyWeeklyRecovery');
  const name = '20261211233500_v1.5.126_data8_full-recovery_1234abcd';
  const run = path.join(root, 'runs', name), zip = path.join(root, 'packages', name + '.zip');
  for (const folder of [dir, run, path.dirname(zip)]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const write = (file, value) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 });
  const config = { id: '00000000-0000-4000-8000-000000000000', vaultId: 'fixture', timeZone: 'Asia/Taipei',
    createdAt: '2026-11-01T00:00:00Z', weekday: 5, hour: 21, minute: 0 };
  const snapshot = { version: 8, envelope: { vaultId: config.vaultId } };
  const state = path.join(dir, 'state.json'), stage = path.join(dir, 'staged-' + config.id + '.json');
  write(state, { format: 'pharmacy-scheduled-recovery-1', config, records: [], lastSuccess: weekly.lastSuccess });
  const original = fs.readFileSync(state);
  const receipt = { format: 'pharmacy-full-recovery-receipt-1', dataVersion: 8, programVersion: '1.5.126',
    completedAt: '2026-12-11T15:35:30.123456+00:00', sourceSHA256: 'a'.repeat(64), backupSHA256: 'b'.repeat(64) };
  write(path.join(data, 'full-recovery-receipt.json'), receipt);
  const read = () => {
    const store = createScheduledRecoveryStore({ dataDir: data, getSnapshot: () => snapshot });
    return recoveryProtectionMetadata(data, snapshot, { sourceSha256: receipt.sourceSHA256 }, store.recognizesBackup).recoveryPackage;
  };
  write(stage, { configId: config.id, sourceVersion: 8, sourceSha256: receipt.sourceSHA256, sha256: receipt.backupSHA256 });
  assert.equal(read(), null);
  const proof = { eligible: true, signatureAndRuntimeVerified: true, programVersion: receipt.programVersion,
    dataVersion: 8, backupVersion: 8, backupOrigin: 'app-prepared-current-encrypted-copy', backupFile: stage,
    sourceSHA256: receipt.sourceSHA256, backupSHA256: receipt.backupSHA256, backupSavedAt: at };
  const result = { manual: true, success: true, zipReadbackVerified: true, publishedAt: receipt.completedAt,
    programVersion: receipt.programVersion, dataVersion: 8, backupSavedAt: at, finalPreflight: proof, zip, zipSHA256: 'c'.repeat(64) };
  const file = path.join(run, 'result.json');
  write(file, result); write(zip, 'fixture');
  assert.equal(read(), null);
  write(zip + '.sha256', result.zipSHA256 + '  ' + name + '.zip\n');
  assert.deepEqual(read(), { version: 8, at: receipt.completedAt, programVersion: receipt.programVersion, backupSavedAt: at, matchesFormal: true });
  assert.equal(dataProtectionStatus({ weekly: { ...weekly, protection: { recoveryPackage: read() } } }).rows[3].backupSavedAt, at);
  snapshot.version++; write(stage, { sourceVersion: 9 });
  assert.equal(read().matchesFormal, false);
  for (const change of [{ success: false }, { zipReadbackVerified: false }, { publishedAt: at }, { zipSHA256: 'd'.repeat(64) },
    ...[{ backupFile: 'other' }, { sourceSHA256: 'd'.repeat(64) }, { backupSHA256: 'e'.repeat(64) }, { backupVersion: 9 },
      { signatureAndRuntimeVerified: false }].map(fields => ({ finalPreflight: { ...proof, ...fields } }))]) {
    write(file, { ...result, ...change }); assert.equal(read(), null);
  }
  write(file, result); fs.chmodSync(file, 0o644); assert.equal(read(), null);
  assert.deepEqual(fs.readFileSync(state), original);
});

test('mirror confirmation must match the exact published package and readback', async t => {
  const { externalCopyStatus } = await import('../server.mjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'mirror-audit-'));
  t.after(() => fs.rmSync(base, {recursive:true, force:true}));
  const root = path.join(base,'PharmacyWeeklyRecovery'), runs = path.join(root,'runs');
  const name = '20261211233447_v1.5.126_data7_full-recovery_abcdef12';
  const dir = path.join(runs,name);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const receipt = {programVersion:'1.5.126',dataVersion:7,completedAt:'2020-01-01T00:00:00Z',sourceSHA256:'a'.repeat(64),backupSHA256:'b'.repeat(64)};
  const item = {file:name+'.zip',sha256:'c'.repeat(64),dataVersion:7,action:'matched'};
  const result = { ...receipt, success:true,zipReadbackVerified:true,publishedAt:receipt.completedAt,
    zipSHA256:item.sha256,zip:path.join(root,'packages',item.file),finalPreflight:receipt };
  const write = (file,value) => fs.writeFileSync(file,JSON.stringify(value),{mode:0o600});
  write(path.join(dir,'result.json'),result);
  const read = () => externalCopyStatus(path.join(base,'data'),receipt);
  const file=path.join(runs,'external-status.json');
  assert.equal(read(),'unknown');
  write(file,{status:'waiting-drive'}); assert.equal(read(),'waiting-drive');
  const status={status:'verified',checkedAt:'2020-01-02T00:00:00Z',verified:[item]};
  write(file,status); assert.equal(read(),'verified');
  for (const change of [{sha256:'d'.repeat(64)},{dataVersion:6},{file:'../'+item.file}]) {
    write(file,{...status,verified:[{...item,...change}]}); assert.equal(read(),'pending');
  }
  write(file,{...status,checkedAt:'2019-12-31T00:00:00Z'}); assert.equal(read(),'pending');
  write(file,status);fs.chmodSync(file,0o644);assert.equal(read(),'unknown');
});
