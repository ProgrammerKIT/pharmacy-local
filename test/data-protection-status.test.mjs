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
