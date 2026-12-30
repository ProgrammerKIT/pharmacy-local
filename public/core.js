export const FORMAT = 'pharmacy-vault-1';
export const ITERATIONS = 600000;
const MIB = 1024 * 1024;
const LEGACY_MAX_BYTES = 24 * MIB;
export const MAX_BYTES = 48 * MIB;
const MAX_DEVICE_BYTES = MAX_BYTES + 8 * MIB;
const AUTH_TAG_BYTES = 16;
const base64Size = bytes => 4 * Math.ceil(bytes / 3);
export const MAX_BACKUP_FILE_BYTES = base64Size(MAX_BYTES + AUTH_TAG_BYTES) + 64 * 1024;
export const NEXT_REMINDER_OPTIONS = Object.freeze(['HAUD', 'Complete', '陳列盒（中）', '陳列盒（小）']);
function reminderItem(value) { return String(value ?? '').replace(/[\r\n]+/g, ' ').trim(); }
export function reminderHasOption(value, option) {
  const item = reminderItem(option);
  return !!item && String(value ?? '').split(/\r\n|\n|\r/).some(line => line.trim() === item);
}
export function setReminderOption(value, option, selected) {
  const source = String(value ?? ''), item = reminderItem(option);
  if (!item) return source;
  if (selected) {
    if (reminderHasOption(source, item)) return source;
    if (!source) return item;
    return source + (/[\r\n]$/.test(source) ? '' : source.includes('\r\n') ? '\r\n' : '\n') + item;
  }
  if (!reminderHasOption(source, item)) return source;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  return source.split(/\r\n|\n|\r/).filter(line => line.trim() !== item).join(newline);
}
const enc = new TextEncoder();
const dec = new TextDecoder();
export const uuid = () => crypto.randomUUID();
export function b64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function unb64(str) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(str);
  const binary = atob(str), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < bytes.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

const mergeDiffSegments = segments => {
  const out = [];
  for (const segment of segments) {
    if (!segment.text) continue;
    const last = out.at(-1);
    if (last?.kind === segment.kind) last.text += segment.text;
    else out.push({ kind: segment.kind, text: segment.text });
  }
  return out;
};
function inlineDiff(before, after) {
  const a = [...before], b = [...after]; let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1, endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
  const prefix = a.slice(0, start).join(''), suffix = a.slice(endA + 1).join('');
  return {
    before: mergeDiffSegments([
      { kind: 'same', text: prefix },
      { kind: 'removed', text: a.slice(start, endA + 1).join('') },
      { kind: 'same', text: suffix }
    ]),
    after: mergeDiffSegments([
      { kind: 'same', text: prefix },
      { kind: 'added', text: b.slice(start, endB + 1).join('') },
      { kind: 'same', text: suffix }
    ])
  };
}
// Display-only text diff for the quick-edit confirmation screen.
// It never rewrites either input. Normal notes use a line LCS, then highlight the changed
// portion within paired replacement lines. Very large comparisons fall back to a safe
// prefix/suffix diff rather than allocating an unbounded matrix.
export function diffTextSegments(before, after) {
  before = String(before ?? ''); after = String(after ?? '');
  if (before === after) return { before: [{ kind: 'same', text: before }], after: [{ kind: 'same', text: after }] };
  const oldLines = before.split('\n'), newLines = after.split('\n');
  if (oldLines.length * newLines.length > 120000) return inlineDiff(before, after);
  const rows = Array.from({ length: oldLines.length + 1 }, () => new Uint16Array(newLines.length + 1));
  for (let i = oldLines.length - 1; i >= 0; i--) for (let j = newLines.length - 1; j >= 0; j--) {
    rows[i][j] = oldLines[i] === newLines[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
  }
  const ops = []; let i = 0, j = 0;
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) { ops.push({ kind: 'same', old: oldLines[i], next: newLines[j] }); i++; j++; }
    else if (j < newLines.length && (i === oldLines.length || rows[i][j + 1] >= rows[i + 1][j])) { ops.push({ kind: 'added-line', next: newLines[j++] }); }
    else { ops.push({ kind: 'removed-line', old: oldLines[i++] }); }
  }
  const beforeSegments = [], afterSegments = [];
  const pushLine = (target, segments, needsBreak) => {
    if (needsBreak) target.push({ kind: 'same', text: '\n' });
    target.push(...segments);
  };
  let beforeLine = 0, afterLine = 0, k = 0;
  while (k < ops.length) {
    if (ops[k].kind === 'same') {
      pushLine(beforeSegments, [{ kind: 'same', text: ops[k].old }], beforeLine++ > 0);
      pushLine(afterSegments, [{ kind: 'same', text: ops[k].next }], afterLine++ > 0);
      k++; continue;
    }
    const removed = [], added = [];
    while (k < ops.length && ops[k].kind !== 'same') {
      if (ops[k].kind === 'removed-line') removed.push(ops[k].old);
      else added.push(ops[k].next);
      k++;
    }
    const count = Math.max(removed.length, added.length);
    for (let n = 0; n < count; n++) {
      if (n < removed.length && n < added.length) {
        const changed = inlineDiff(removed[n], added[n]);
        pushLine(beforeSegments, changed.before, beforeLine++ > 0);
        pushLine(afterSegments, changed.after, afterLine++ > 0);
      } else if (n < removed.length) {
        pushLine(beforeSegments, [{ kind: 'removed', text: removed[n] }], beforeLine++ > 0);
      } else {
        pushLine(afterSegments, [{ kind: 'added', text: added[n] }], afterLine++ > 0);
      }
    }
  }
  return { before: mergeDiffSegments(beforeSegments), after: mergeDiffSegments(afterSegments) };
}
export function newMeta() { return { format: FORMAT, vaultId: uuid(), salt: b64(crypto.getRandomValues(new Uint8Array(16))), iterations: ITERATIONS }; }
// Encoded size is sufficient for capacity checks without allocating a
// decoded copy on the ciphertext-only Mac service.
function envelopeCipherBytes(envelope) {
  const cipher = envelope.ciphertext;
  const padding = cipher.endsWith('==') ? 2 : cipher.endsWith('=') ? 1 : 0;
  return cipher.length / 4 * 3 - padding;
}
export function checkEnvelope(e, purpose = 'shared') {
  const limit = purpose === 'device' ? MAX_DEVICE_BYTES : MAX_BYTES;
  const cipher = e?.ciphertext;
  const invalid = () => new Error('加密檔案格式不符或超過支援大小。');
  if (!e || e.format !== FORMAT || typeof e.vaultId !== 'string' || e.vaultId.length > 100
    || e.iterations !== ITERATIONS || typeof e.salt !== 'string' || e.salt.length !== 24
    || typeof e.iv !== 'string' || e.iv.length !== 16
    || typeof cipher !== 'string' || cipher.length % 4 !== 0
    || cipher.length > base64Size(limit + AUTH_TAG_BYTES)) throw invalid();
  const bytes = envelopeCipherBytes(e), padding = cipher.length / 4 * 3 - bytes;
  if (unb64(e.salt).length !== 16 || unb64(e.iv).length !== 12
    || bytes < AUTH_TAG_BYTES || bytes > limit + AUTH_TAG_BYTES
    || /[^A-Za-z0-9+/=]/.test(cipher)
    || cipher.indexOf('=') !== (padding ? cipher.length - padding : -1)) throw invalid();
  return e;
}
export const exceedsLegacyCapacity = envelope => !!envelope && envelopeCipherBytes(envelope) > LEGACY_MAX_BYTES + AUTH_TAG_BYTES;
export async function derive(password, meta) {
  if (meta.iterations !== ITERATIONS || unb64(meta.salt).length !== 16) throw new Error('金鑰設定不符。');
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(meta.salt), iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const aad = (m, purpose) => enc.encode(JSON.stringify([FORMAT, m.vaultId, m.salt, m.iterations, purpose]));
export async function seal(value, key, meta, purpose = 'shared') {
  const raw = enc.encode(JSON.stringify(value));
  const device = purpose === 'device';
  if (raw.length > (device ? MAX_DEVICE_BYTES : MAX_BYTES)
    || device && value.bundle && raw.length > MAX_BYTES && enc.encode(JSON.stringify(value.bundle)).length > MAX_BYTES)
    throw new Error('資料已達此版容量上限。這次變更未儲存。');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('本機加密逾時；目前輸入未確認保存，請保留文字後再試。')), 30000);
    // Encryption cannot write to storage. A late result is ignored after timeout,
    // so the caller can release busy controls without a delayed database write.
    Promise.resolve().then(() => crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(meta, purpose) }, key, raw))
      .then(resolve, reject).finally(() => clearTimeout(timer));
  });
  return { format: FORMAT, vaultId: meta.vaultId, salt: meta.salt, iterations: ITERATIONS, iv: b64(iv), ciphertext: b64(new Uint8Array(data)) };
}
export async function unseal(e, key, purpose = 'shared') {
  checkEnvelope(e, purpose);
  try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(e.iv), additionalData: aad(e, purpose) }, key, unb64(e.ciphertext)))); }
  catch { throw new Error('密碼不正確，或檔案已損毀；原資料未被覆蓋。'); }
}
export const emptyBundle = vaultId => ({ schema: 2, vaultId, ops: [], blobs: {} });
export async function openRebuiltSnapshot(paired, currentVaultId, password, deviceName) {
  const remote = paired?.snapshot;
  if (!remote?.rebuild?.id || !remote.envelope || remote.envelope.vaultId === currentVaultId) throw new Error('Mac 尚未重建為另一個資料庫；本機資料保持原樣。');
  if (!Number.isSafeInteger(remote.version) || remote.version < 1 || typeof paired.token !== 'string' || !paired.token || typeof paired.id !== 'string') throw new Error('新資料庫的配對回應不完整。');
  const meta = remote.envelope, key = await derive(password, meta), bundle = validateBundle(await unseal(meta, key));
  if (bundle.vaultId !== meta.vaultId) throw new Error('新資料庫身分不符。');
  return { key, meta, payload: { schema: 1, device: paired.id, deviceName, token: paired.token, bundle, dirty: false, serverVersion: remote.version, lastSync: new Date().toISOString() } };
}
const types = ['store', 'visit', 'topic', 'person', 'source'];
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const str = (s, max = 20000) => typeof s === 'string' && s.length <= max;
const ids = a => Array.isArray(a) && a.length <= 100 && a.every(x => str(x, 100));
const taskTime = value => str(value, 40) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
const attendanceCalendar = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit', era: 'short' });
function attendanceInstant(value) {
  if (!taskTime(value)) return false;
  return new Date(value).toISOString() === value;
}
export function attendanceTaipeiDate(value) {
  const timestamp = typeof value === 'number' ? value : value instanceof Date ? value.getTime() : attendanceInstant(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp)) throw new Error('拜訪確認時間不正確。');
  const instant = new Date(timestamp);
  if (!Number.isFinite(instant.getTime())) throw new Error('拜訪確認時間不正確。');
  const parts = Object.fromEntries(attendanceCalendar.formatToParts(instant).map(part => [part.type, part.value]));
  const date = `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
  if (parts.era !== 'AD' || !/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('拜訪確認日期超出支援範圍。');
  return date;
}
export function makeVisitAttendance(store, at = new Date().toISOString()) {
  if (!str(store, 100) || !store.trim() || !attendanceInstant(at)) throw new Error('拜訪確認資料不完整。');
  return { store, date: attendanceTaipeiDate(at), at };
}
function validVisitAttendance(op) {
  const attendance = op?.visitAttendance;
  if (!plain(attendance) || Object.keys(attendance).length !== 3 || !['store', 'date', 'at'].every(field => Object.hasOwn(attendance, field)) ||
      !str(attendance.store, 100) || !attendance.store.trim() || !attendanceInstant(attendance.at) || attendance.at !== op.at ||
      op.deleted !== false || !str(op.entity, 100) || !op.entity.trim() ||
      !(op.type === 'store' && op.entity === attendance.store || op.type === 'visit' && op.data?.store === attendance.store)) return false;
  try { return attendance.date === attendanceTaipeiDate(attendance.at); } catch { return false; }
}
// An explicit human confirmation is a separate immutable source. It does not
// create a note/store revision or invalidate any existing people-reading basis.
const manualAttendanceFormat = 'pharmacy-manual-visit-attendance-1';
function validManualVisitAttendance(op) {
  const a = op?.data?.manualVisitAttendance, d = op?.data;
  if (op?.type !== 'source' || op.deleted !== false || op.parents?.length !== 0 || !plain(a) ||
      Object.keys(a).sort().join(',') !== 'at,date,format,store' || a.format !== manualAttendanceFormat ||
      !str(a.store, 100) || !a.store.trim() || !attendanceInstant(a.at) || a.at !== op.at ||
      d.file !== '人工拜訪確認.json' || d.list !== '人工拜訪確認' || d.rows !== 1 ||
      d.encoding !== 'UTF-8' || d.delimiter !== '' || d.headers?.length !== 0 ||
      Object.keys(d).sort().join(',') !== 'batch,blob,delimiter,encoding,file,headers,list,manualVisitAttendance,rows') return false;
  try { return a.date === attendanceTaipeiDate(a.at); } catch { return false; }
}
export function visitAttendanceEvidence(op) {
  if (validVisitAttendance(op)) return op.visitAttendance;
  if (validManualVisitAttendance(op)) { const { store, date, at } = op.data.manualVisitAttendance; return { store, date, at }; }
  return null;
}
// Read evidence from all retained revisions, not only the current head. A later
// ordinary edit or restore neither copies an attendance event nor erases it.
// Bundles are validated at their input boundary; this read never validates or
// rewrites the full graph, and ignores malformed attendance evidence locally.
export function visitAttendanceForStore(bundle, storeId, now = Date.now()) {
  const today = attendanceTaipeiDate(now), dates = new Map(), ops = noteAttendanceOps(bundle);
  for (const op of ops) {
    const attendance = visitAttendanceEvidence(op);
    if (attendance?.store !== storeId || !str(op.id, 100) || !op.id || !validData(op.type, op.data)) continue;
    if (!dates.has(attendance.date)) dates.set(attendance.date, []);
    dates.get(attendance.date).push({ entityId: op.entity, type: op.type, revisionId: op.id, at: attendance.at });
  }
  const history = [...dates].sort(([a], [b]) => b.localeCompare(a)).map(([date, occurrences]) => ({ date, occurrences: occurrences.sort((a, b) => b.at.localeCompare(a.at) || b.revisionId.localeCompare(a.revisionId)) }));
  const latestDate = history[0]?.date || '', hasFutureDates = !!latestDate && latestDate > today;
  // Compare UTC ordinals of the two Taipei calendar dates, not elapsed hours.
  const daysSince = !latestDate || hasFutureDates ? null : (Date.parse(today + 'T00:00:00.000Z') - Date.parse(latestDate + 'T00:00:00.000Z')) / 86400000;
  return { today, latestDate, daysSince, hasFutureDates, history };
}

// Membership is explicit for one calendar month and remains independent of
// attendance. Optional store data keeps schema-2 backup/sync append-only; opening
// a new month never copies a roster or creates a visit confirmation.
export function monthlyVisitMonth(value = Date.now()) {
  if (typeof value === 'string' && /^\d{4}-\d\d$/.test(value)) {
    if (value.startsWith('0000') || Number(value.slice(5)) < 1 || Number(value.slice(5)) > 12) throw new Error('每月拜訪月份不正確。');
    return value;
  }
  return attendanceTaipeiDate(value).slice(0, 7);
}
export function shiftMonthlyVisitMonth(month, delta) {
  month = monthlyVisitMonth(month);
  if (!Number.isSafeInteger(delta) || Math.abs(delta) > 120000) throw new Error('每月拜訪月份位移不正確。');
  const ordinal = (Number(month.slice(0, 4)) - 1) * 12 + Number(month.slice(5)) - 1 + delta;
  if (ordinal < 0 || ordinal >= 9999 * 12) throw new Error('每月拜訪月份超出支援範圍。');
  return `${String(Math.floor(ordinal / 12) + 1).padStart(4, '0')}-${String(ordinal % 12 + 1).padStart(2, '0')}`;
}
const validMonthlyVisitMonth = value => {
  try { return typeof value === 'string' && /^\d{4}-\d\d$/.test(value) && monthlyVisitMonth(value) === value; } catch { return false; }
};
// User-authored monthly planning is append-only and independent of stores/visits.
function validMonthlyPlanning(d) {
  return plain(d) && ['roster', 'focus'].includes(d.kind) && validMonthlyVisitMonth(d.month)
    && d.format === 'pharmacy-monthly-planning-1' && ids(d.supersedes) && new Set(d.supersedes).size === d.supersedes.length
    && Object.keys(d).sort().join(',') === (d.kind === 'roster' ? 'format,kind,month,storeIds,supersedes' : 'format,kind,month,supersedes,text')
    && (d.kind === 'roster' ? ids(d.storeIds) && d.storeIds.length <= 1500 && new Set(d.storeIds).size === d.storeIds.length : str(d.text, 1000));
}
function monthlyPlanningEvents(bundle) { return bundle.ops.filter(o => o.type === 'source' && o.data.monthlyPlanning); }
export function monthlyPlanningState(bundle, kind, month) {
  month = monthlyVisitMonth(month);
  const events = monthlyPlanningEvents(bundle).filter(o => o.data.monthlyPlanning.kind === kind && (kind === 'roster' ? o.data.monthlyPlanning.month <= month : o.data.monthlyPlanning.month === month));
  const effectiveMonth = events.map(o => o.data.monthlyPlanning.month).sort().at(-1) || null;
  const selected = events.filter(o => o.data.monthlyPlanning.month === effectiveMonth), replaced = new Set(selected.flatMap(o => o.data.monthlyPlanning.supersedes));
  const heads = selected.filter(o => !replaced.has(o.entity)).sort((a,b) => a.entity.localeCompare(b.entity));
  return { effectiveMonth, heads: heads.map(o => o.entity), conflict: heads.length > 1, document: heads.length === 1 ? structuredClone(heads[0].data.monthlyPlanning) : null,
    storeIds: [...new Set(heads.flatMap(o => o.data.monthlyPlanning.storeIds || []))] };
}
export function monthlyPlanningBasis(bundle, kind, month) {
  return JSON.stringify({ kind, month: monthlyVisitMonth(month), events: monthlyPlanningEvents(bundle).map(o => o.id).sort(), stores: monthlyVisitBasis(project(bundle), month) });
}
export async function applyMonthlyPlanning(bundle, request, device, at = new Date().toISOString()) {
  validateBundle(bundle);
  if (!plain(request) || !['roster','focus'].includes(request.kind) || !validMonthlyVisitMonth(request.month) || !attendanceInstant(at) || !str(device,100) || !device.trim()
    || Object.keys(request).sort().join(',') !== (request.kind === 'roster' ? 'expectedBasis,kind,month,storeIds' : 'expectedBasis,kind,month,text')) throw new Error('每月規劃資料不完整，尚未寫入。');
  if (request.month < monthlyVisitMonth(at)) throw new Error('過去月份保留歷史，不能改寫。');
  if (request.expectedBasis !== monthlyPlanningBasis(bundle,request.kind,request.month)) throw new Error('名單、重點或門市已有新版本，請重新核對；尚未寫入。');
  const state = monthlyPlanningState(bundle,request.kind,request.month), doc = {format:'pharmacy-monthly-planning-1',kind:request.kind,month:request.month,supersedes:state.effectiveMonth === request.month ? state.heads : []};
  if (request.kind === 'roster') {
    if (!ids(request.storeIds) || request.storeIds.length>1500 || new Set(request.storeIds).size!==request.storeIds.length) throw new Error('固定門市識別重複或格式不符。');
    const stores = new Map(project(bundle).filter(r=>r.type==='store').map(r=>[r.id,r]));
    for (const id of request.storeIds) if (!stores.has(id) || monthlyVisitUnavailable(stores.get(id))) throw new Error('固定名單含不存在、回收桶、整併、身分待核對或衝突門市；請重新核對。');
    doc.storeIds = [...request.storeIds].sort();
    if (!state.conflict && state.document && JSON.stringify([...state.document.storeIds].sort())===JSON.stringify(doc.storeIds)) return bundle;
  } else {
    if (!str(request.text,1000)) throw new Error('本月重點最多1000字，原輸入保留。');
    doc.text = request.text.trim();
    if (!state.conflict && state.document?.text === doc.text) return bundle;
  }
  const raw=enc.encode(JSON.stringify(doc)),blob=await hashBytes(raw),next=structuredClone(bundle);
  next.blobs[blob]=b64(raw);
  const op=revision('source',uuid(),{file:'user-monthly-planning.json',list:'人工每月規劃',blob,batch:uuid(),rows:doc.storeIds?.length||0,headers:[],encoding:'UTF-8',delimiter:'',monthlyPlanning:doc},[],device);
  op.at=at;next.ops.push(op);validateBundle(next);
  if(enc.encode(JSON.stringify(next)).length>MAX_BYTES)throw new Error('資料超過安全上限，尚未儲存；原資料保留。');
  return next;
}
function validateMonthlyPlanningSources(bundle, sources, stores) {
  const events=new Map([...sources].filter(([,o])=>o.data.monthlyPlanning)),degree=new Map(),children=new Map();
  for(const [id,o] of events){const doc=o.data.monthlyPlanning;
    if(dec.decode(unb64(bundle.blobs[o.data.blob]||''))!==JSON.stringify(doc))throw new Error('每月規劃原件不一致。');
    if(doc.storeIds?.some(id=>!stores.has(id)))throw new Error('每月固定門市不存在。');
    degree.set(id,doc.supersedes.length);
    for(const prev of doc.supersedes){const before=events.get(prev)?.data.monthlyPlanning;if(!before||before.kind!==doc.kind||before.month!==doc.month||prev===id)throw new Error('每月規劃歷史鏈結不符。');if(!children.has(prev))children.set(prev,[]);children.get(prev).push(id);}
  }
  const queue=[...degree].filter(([,n])=>!n).map(([id])=>id);let count=0;
  for(let i=0;i<queue.length;i++){count++;for(const id of children.get(queue[i])||[]){degree.set(id,degree.get(id)-1);if(!degree.get(id))queue.push(id);}}
  if(count!==events.size)throw new Error('每月規劃歷史不可循環。');
}
function validMonthlyVisits(entries) {
  return Array.isArray(entries) && entries.length <= 1000 && new Set(entries.map(entry => entry?.month)).size === entries.length
    && entries.every(entry => plain(entry) && Object.keys(entry).sort().join(',') === 'active,month,updatedAt'
      && validMonthlyVisitMonth(entry.month) && typeof entry.active === 'boolean' && attendanceInstant(entry.updatedAt));
}
export function monthlyVisitForStore(store, month) {
  month = monthlyVisitMonth(month);
  const entries = store?.monthlyVisits;
  if (entries === undefined || !validMonthlyVisits(entries)) return null;
  const entry = entries.find(entry => entry.month === month);
  return entry ? structuredClone(entry) : null;
}
function monthlyVisitUnavailable(store) {
  if (store.mergedInto) return '門市已整併，每月名單歸屬需另行核對';
  if (store.deleted) return '門市已在回收桶，保留每月名單供核對';
  if (store.conflict) return '門市有同步衝突，請先核對版本';
  if (store.csvIdentityPending) return '門市身分待確認，暫不判定本月完成';
  return '';
}
function historicalMonthlyVisit(store, month) {
  // Walk parent links instead of trusting clocks: two saves can share one
  // timestamp, and a device clock may move backwards. The first surviving
  // membership on each ancestry branch is the nearest historical decision.
  const index = new Map(store.versions.map(op => [op.id, op])), queue = [...store.heads], seen = new Set(), entries = [];
  for (let i = 0; i < queue.length; i++) {
    const op = queue[i];
    if (!op || seen.has(op.id)) continue;
    seen.add(op.id);
    const entry = monthlyVisitForStore(op.data, month);
    if (entry) entries.push(entry);
    else queue.push(...op.parents.map(id => index.get(id)));
  }
  const conflicting = new Set(entries.map(entry => entry.active)).size > 1;
  return { entry: entries.find(entry => entry.active) || entries[0] || null, conflicting };
}
export function monthlyVisitOverview(bundle, month, now = Date.now()) {
  month = monthlyVisitMonth(month);
  const today = attendanceTaipeiDate(now), past = month < today.slice(0, 7), stores = [], removedStores = [];
  const recurring=monthlyPlanningState(bundle,'roster',month);
  for (const store of project(bundle).filter(record => record.type === 'store')) {
    let entry = monthlyVisitForStore(store, month), historical = false, historicalConflict = false;
    // A restored older store version cannot erase the evidence of past rosters.
    // Current/future memberships use current heads only, never a historical guess.
    if (!entry && past) {
      const previous = historicalMonthlyVisit(store, month);
      entry = previous.entry; historical = !!entry; historicalConflict = previous.conflicting;
    }
    // Any active conflicting head keeps a visible warning row. Do not quietly
    // choose the removed branch or claim completion while identity is uncertain.
    if (!entry?.active && store.conflict) {
      const active = store.heads.map(head => monthlyVisitForStore(head.data, month)).find(candidate => candidate?.active);
      if (active) { entry = active; historical = false; }
    }
    if (!entry && recurring.storeIds.includes(store.id)) entry={month,active:true};
    if (!entry) continue;
    const unavailableReason = (recurring.conflict && recurring.storeIds.includes(store.id) ? '固定名單有同步分歧，請先核對' : '') || monthlyVisitUnavailable(store) || (historicalConflict ? '保留的每月名單歷史不一致，請先核對版本' : ''), available = !unavailableReason;
    const dates = visitAttendanceForStore(bundle, store.id, now).history.map(item => item.date).filter(date => date.slice(0, 7) === month && date <= today);
    const row = { storeId: store.id, name: store.name, city:store.city, district: store.district, channel: store.channel,
      available, unavailableReason, active: entry.active, historical, dates, completed: available && dates.length > 0 };
    (entry.active ? stores : removedStores).push(row);
  }
  const compare = (a, b) => String(a.city||'').localeCompare(String(b.city||''),'zh-Hant') || a.district.localeCompare(b.district, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant') || a.storeId.localeCompare(b.storeId);
  stores.sort(compare); removedStores.sort(compare);
  const completed = stores.filter(row => row.completed), pending = stores.filter(row => !row.completed);
  return { month, today, past, stores, removedStores, pending, completed, total: stores.length, completedCount: completed.length, recurringConflict:recurring.conflict, recurringMonth:recurring.effectiveMonth };
}
// Include all store heads: an open picker must not write over a newly changed
// store, even if that store was not yet selected for this month.
export function monthlyVisitBasis(records, month) {
  month = monthlyVisitMonth(month);
  return JSON.stringify({ month, planning:records.filter(record=>record.type==='source'&&record.monthlyPlanning).map(r=>r.id).sort(), stores: records.filter(record => record.type === 'store').map(store => [store.id, store.heads.map(head => head.id).sort()]).sort((a, b) => a[0].localeCompare(b[0])) });
}
export function applyMonthlyVisitAction(bundle, request, device, at = new Date().toISOString()) {
  validateBundle(bundle);
  if (!attendanceInstant(at) || !str(device, 100) || !device.trim() || !plain(request)
    || Object.keys(request).sort().join(',') !== 'action,expectedBasis,month,storeId'
    || !validMonthlyVisitMonth(request.month) || !str(request.storeId, 100) || !request.storeId.trim()
    || typeof request.expectedBasis !== 'string' || !['add', 'remove'].includes(request.action)) throw new Error('每月名單修改資料不完整，尚未寫入。');
  const { month, storeId, action, expectedBasis } = request, records = project(bundle);
  if (month < monthlyVisitMonth(at)) throw new Error('過去月份保留歷史，不能新增或移除必訪門市。');
  if (monthlyVisitBasis(records, month) !== expectedBasis) throw new Error('門市或每月名單已有新版本，請重新開啟名單；尚未寫入。');
  const store = records.find(record => record.type === 'store' && record.id === storeId);
  if (!store || monthlyVisitUnavailable(store)) throw new Error('每月名單門市不存在、已刪除、整併、身分待確認或有衝突；請先核對。');
  const before = monthlyVisitForStore(store, month) || (monthlyPlanningState(bundle,'roster',month).storeIds.includes(storeId) ? {active:true} : null), active = action === 'add';
  if (before?.active === active || !before && !active) return bundle;
  const data = structuredClone(store.heads[0].data);
  data.monthlyVisits = [...(data.monthlyVisits || []).filter(entry => entry.month !== month), { month, active, updatedAt: at }].sort((a, b) => a.month.localeCompare(b.month));
  if (!validMonthlyVisits(data.monthlyVisits)) throw new Error('每月名單超過安全上限，全部歷史保留，本次尚未寫入。');
  const next = structuredClone(bundle), op = revision('store', storeId, data, store.heads.map(head => head.id), device);
  op.at = at; next.ops.push(op); validateBundle(next);
  if (enc.encode(JSON.stringify(next)).length > MAX_BYTES) throw new Error('每月名單儲存後資料超過容量上限；全部原資料保留，本次尚未寫入。');
  return next;
}
function validReminderTasks(d) {
  const tasks = d.nextRememberTasks;
  if (tasks !== undefined && (!Array.isArray(tasks) || tasks.length > 1000 || !tasks.every(t => plain(t) && str(t.id, 100) && t.id && str(t.text, 2000) && t.text.trim() && taskTime(t.createdAt) && (t.completedAt === '' || taskTime(t.completedAt))) || new Set(tasks.map(t => t.id)).size !== tasks.length)) return false;
  const imports = d.nextRememberImports;
  return imports === undefined || Array.isArray(imports) && imports.length <= 1000 && imports.every(item => plain(item) && str(item.text, 2000) && item.text.trim() && taskTime(item.at) && Array.isArray(item.taskIds) && item.taskIds.length > 0 && item.taskIds.length <= 1000 && new Set(item.taskIds).size === item.taskIds.length && item.taskIds.every(id => str(id, 100) && tasks?.some(t => t.id === id)));
}
// Split only at explicit line breaks. Keep exact source bytes in the import record.
export function reminderTaskLines(text) {
  if (!str(text, 2000)) throw new Error('新增待辦最多 2000 個字；尚未寫入。');
  return text.split(/\r\n|\n|\r/).filter(line => line.trim());
}
export function addReminderTasks(data, text, at = new Date().toISOString(), makeId = uuid) {
  if (!validReminderTasks(data) || !taskTime(at)) throw new Error('任務資料格式不符，尚未寫入。');
  const lines = reminderTaskLines(text), next = structuredClone(data);
  if (!lines.length) return next;
  next.nextRememberTasks = [...(next.nextRememberTasks || []), ...lines.map(line => ({ id: makeId(), text: line, createdAt: at, completedAt: '' }))];
  if (!validReminderTasks(next)) throw new Error('任務超過 1000 項或識別重複；歷史保留，本次尚未加入。');
  return next;
}
export function convertReminderTasks(data, at = new Date().toISOString(), makeId = uuid) {
  const text = data.nextRemember || '', lines = reminderTaskLines(text);
  if (!lines.length) return structuredClone(data);
  const next = addReminderTasks(data, text, at, makeId);
  next.nextRememberImports = [...(next.nextRememberImports || []), { text, at, taskIds: next.nextRememberTasks.slice(-lines.length).map(t => t.id) }];
  next.nextRemember = '';
  if (!validReminderTasks(next)) throw new Error('轉換歷史超過上限，原提醒保留，本次尚未轉換。');
  return next;
}
// Edit existing pending tasks in place; identity, creation/completion and import provenance stay exact.
export function editReminderTasks(data, edits) {
  if (!validReminderTasks(data) || !Array.isArray(edits) || edits.length>1000 || new Set(edits.map(e=>e?.id)).size!==edits.length) throw new Error('待辦修改格式不符或識別重複，尚未寫入。');
  const next=structuredClone(data);
  for(const edit of edits) {
    if(!plain(edit) || !str(edit.id,100) || !edit.id || !str(edit.text,2000) || !edit.text.trim()) throw new Error('待辦文字不可空白，每項最多2000個字；請保留原文後重試。');
    const task=next.nextRememberTasks?.find(t=>t.id===edit.id);
    if(!task || task.completedAt) throw new Error('待辦已不存在或已完成，請重新核對；原歷史保留。');
    task.text=edit.text;
  }
  return next;
}
export function completeReminderTask(data, taskId, at = new Date().toISOString()) {
  if (!validReminderTasks(data) || !taskTime(at)) throw new Error('任務資料格式不符，尚未寫入。');
  const next = structuredClone(data), task = next.nextRememberTasks?.find(t => t.id === taskId);
  if (!task) throw new Error('找不到這項任務，請重新開啟門市。');
  if (!task.completedAt) task.completedAt = at;
  return next;
}
// Completion evidence remains inspectable even after an explicit store-version restore.
export function reminderTaskHistory(record) {
  const history = new Map(), current = record.nextRememberTasks || [];
  for (const data of [...(record.versions || []).map(v => v.data), record]) for (const task of data.nextRememberTasks || []) {
    if (!task.completedAt) continue;
    const key = JSON.stringify([task.id, task.completedAt, task.text]);
    history.set(key, { ...task, historical: !current.some(t => t.id === task.id && t.completedAt === task.completedAt && t.text === task.text) });
  }
  return [...history.values()].sort((a, b) => b.completedAt.localeCompare(a.completedAt) || a.id.localeCompare(b.id));
}

// Day plans are an optional store field so schema-2 clients can preserve them
// without introducing an entity type that would block their entire sync bundle.
// They are preparation evidence only: never visitAttendance or task completion.
export function dayPlanDate(value = Date.now()) {
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)) {
    const parsed = new Date(value + 'T00:00:00.000Z');
    if (value.startsWith('0000') || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error('行程日期不正確。');
    return value;
  }
  return attendanceTaipeiDate(value);
}
export function shiftDayPlanDate(date, days) {
  if (!Number.isSafeInteger(days) || Math.abs(days) > 36600) throw new Error('行程日期位移不正確。');
  const instant = new Date(dayPlanDate(date) + 'T00:00:00.000Z');
  instant.setUTCDate(instant.getUTCDate() + days);
  return dayPlanDate(instant.toISOString().slice(0, 10));
}
const validPlanDate = value => { try { return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && dayPlanDate(value) === value; } catch { return false; } };
const validPlanSource = source => plain(source) && Object.keys(source).sort().join(',') === 'id,kind,text' && ['task', 'legacy', 'every'].includes(source.kind) && str(source.id, 100) && !!source.id && str(source.text, 2000) && !!source.text.trim();
export function dayPlanSourceKey(source) { return JSON.stringify([source?.kind, source?.id, source?.text]); }
export function dayPlanSources(store) {
  const sources = (store?.nextRememberTasks || []).filter(task => !task.completedAt).map(task => ({ kind: 'task', id: task.id, text: task.text }));
  for (const [kind, field] of [['legacy', 'nextRemember'], ['every', 'everyTimeMust']]) {
    String(store?.[field] || '').split(/\r\n|\n|\r/).forEach((text, index) => { if (text.trim()) sources.push({ kind, id: String(index), text }); });
  }
  return sources;
}
const validPlanSources = sources => Array.isArray(sources) && sources.length <= 3000 && sources.every(validPlanSource) && new Set(sources.map(dayPlanSourceKey)).size === sources.length;
function validDatePlans(plans) {
  return Array.isArray(plans) && plans.length <= 1000 && new Set(plans.map(plan => plan?.date)).size === plans.length && plans.every(plan => plain(plan)
    && Object.keys(plan).every(field => ['date', 'active', 'items', 'acknowledged', 'sourceSnapshot', 'updatedAt'].includes(field))
    && validPlanDate(plan.date) && typeof plan.active === 'boolean' && attendanceInstant(plan.updatedAt)
    && validPlanSources(plan.acknowledged) && validPlanSources(plan.sourceSnapshot)
    && Array.isArray(plan.items) && plan.items.length <= 300 && new Set(plan.items.map(item => item?.id)).size === plan.items.length
    && plan.items.every(item => plain(item) && Object.keys(item).sort().join(',') === 'id,name,packedAt,quantity,source,unit'
      && str(item.id, 100) && !!item.id && str(item.name, 200) && !!item.name.trim() && item.name === item.name.trim()
      && (item.quantity === null || typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity > 0 && item.quantity <= 100000)
      && str(item.unit, 40) && item.unit === item.unit.trim() && (item.source === null || validPlanSource(item.source))
      && (item.packedAt === '' || attendanceInstant(item.packedAt))));
}
// Keep ranks outside datePlans: v1.5.63–v1.5.65 clients reject extra plan keys.
const MAX_DAY_PLAN_POSITION = 1000000;
function validDatePlanOrder(order) {
  return Array.isArray(order) && order.length <= 1000 && new Set(order.map(entry => entry?.date)).size === order.length && order.every(entry => plain(entry)
    && Object.keys(entry).sort().join(',') === 'date,position' && validPlanDate(entry.date) && Number.isSafeInteger(entry.position) && entry.position >= 0 && entry.position <= MAX_DAY_PLAN_POSITION);
}
const dayPlanPosition = (data, date) => data?.datePlanOrder?.find(entry => entry.date === date)?.position ?? null;
const compareDayPlanNames = (a, b) => a.name.localeCompare(b.name, 'zh-Hant') || a.storeId.localeCompare(b.storeId);
const compareDayPlanRows = (a, b) => a.orderPosition - b.orderPosition || compareDayPlanNames(a, b);
function positionDayPlanRows(rows) {
  // Legacy rows fill unoccupied slots in their existing name order, without a
  // write. Include cancelled rows so cancellation does not shift their slot.
  const used = new Set(rows.filter(row => row.position !== null).map(row => row.position));
  let available = 0;
  for (const row of [...rows].sort(compareDayPlanNames)) {
    if (row.position !== null) { row.orderPosition = row.position; continue; }
    while (used.has(available)) available++;
    row.orderPosition = available; used.add(available++);
  }
}
export function dayPlanForStore(store, date) { const plan = store?.datePlans?.find(plan => plan.date === dayPlanDate(date)); return plan ? structuredClone(plan) : null; }
export function dayPlanSuggestion(source) {
  if (!validPlanSource(source)) return null;
  const match = /^(HAUD|Complete|陳列盒（中）|陳列盒（小）)(?:[ \t]*(?:[×xX][ \t]*)?(\d+(?:\.\d+)?)[ \t]*(盒|個|瓶|支|份|包))?$/.exec(source.text.trim());
  if (!match) return null;
  const quantity = match[2] === undefined ? null : Number(match[2]);
  if (quantity !== null && (!(quantity > 0) || quantity > 100000)) return null;
  return { name: match[1], quantity, unit: match[3] || '', source: structuredClone(source) };
}
function dayPlanUnavailable(store) {
  if (store.deleted) return '門市已在回收桶，保留行程供核對';
  if (store.conflict) return '門市有同步衝突，請先核對版本';
  if (store.mergedInto) return '門市已整併，行程歸屬需另行核對';
  if (store.csvIdentityPending) return '門市身分待確認，暫不核定準備數量';
  return '';
}
// Past views use the saved sources, not today's changing task list. A previous
// store restore can remove a current plan, but its old evidence stays viewable.
export function dayPlanOverview(records, date, now = Date.now()) {
  date = dayPlanDate(date); const past = date < dayPlanDate(now), stores = [], cancelledStores = [], groups = new Map();
  const unknownItems = [], staleItems = [], unclassifiedSources = [], unavailableStores = [];
  for (const store of records.filter(record => record.type === 'store')) {
    let plan = dayPlanForStore(store, date), historical = false, position = dayPlanPosition(store, date);
    if (!plan && past) {
      const version = [...(store.versions || [])].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)).find(op => op.data.datePlans?.some(entry => entry.date === date));
      plan = version?.data.datePlans.find(entry => entry.date === date) || null; historical = !!plan; position = dayPlanPosition(version?.data, date);
    }
    // A conflicting head must not silently hide the day's arrangement.
    if (!plan?.active && store.conflict) {
      const head = store.heads.find(head => head.data.datePlans?.some(entry => entry.date === date && entry.active));
      if (head) { plan = head.data.datePlans.find(entry => entry.date === date); position = dayPlanPosition(head.data, date); }
    }
    if (!plan) continue;
    const unavailableReason = dayPlanUnavailable(store), available = !unavailableReason;
    const sources = structuredClone(past ? plan.sourceSnapshot : dayPlanSources(store)), currentKeys = new Set(sources.map(dayPlanSourceKey));
    const items = plan.items.map(item => {
      const stale = item.source !== null && !currentKeys.has(dayPlanSourceKey(item.source));
      return { ...structuredClone(item), stale, packed: available && !stale && !!item.packedAt };
    });
    const classified = new Set([...plan.acknowledged.map(dayPlanSourceKey), ...items.filter(item => !item.stale && item.source).map(item => dayPlanSourceKey(item.source))]);
    const row = { storeId: store.id, name: store.name, plan: structuredClone(plan), position, historical, available, unavailableReason, sources, items, unclassifiedSources: sources.filter(source => !classified.has(dayPlanSourceKey(source))) };
    if (!plan.active) { cancelledStores.push(row); continue; }
    stores.push(row);
    if (!available) unavailableStores.push(row);
    const allocationBase = { storeId: store.id, storeName: store.name };
    for (const source of row.unclassifiedSources) unclassifiedSources.push({ ...allocationBase, ...source });
    for (const item of items) {
      const allocation = { ...allocationBase, itemId: item.id, name: item.name, unit: item.unit, quantity: item.quantity, packed: item.packed, source: item.source };
      if (item.stale) { staleItems.push(allocation); continue; }
      if (!available) continue;
      if (item.quantity === null || !item.unit) { unknownItems.push(allocation); continue; }
      const key = JSON.stringify([item.name, item.unit]);
      if (!groups.has(key)) groups.set(key, { key, name: item.name, unit: item.unit, quantity: 0, packed: true, allocations: [] });
      const group = groups.get(key); group.quantity = Number((group.quantity + item.quantity).toPrecision(15)); group.packed &&= item.packed; group.allocations.push(allocation);
    }
  }
  positionDayPlanRows([...stores, ...cancelledStores]);
  stores.sort(compareDayPlanRows); cancelledStores.sort(compareDayPlanRows);
  return { date, past, stores, cancelledStores, groups: [...groups.values()], unknownItems, staleItems, unclassifiedSources, unavailableStores };
}
// All store heads participate, including unselected/cancelled candidates: a stale
// screen cannot reorder against a newly changed reminder, store, or arrangement.
export function dayItineraryBasis(records, date) {
  date = dayPlanDate(date);
  return JSON.stringify({ date, stores: records.filter(record => record.type === 'store').map(store => [store.id, store.heads.map(head => head.id).sort()]).sort((a, b) => a[0].localeCompare(b[0])) });
}
export function applyDayItineraryAction(bundle, request, device, at = new Date().toISOString()) {
  validateBundle(bundle);
  if (!attendanceInstant(at) || !str(device, 100) || !device || !plain(request) || Object.keys(request).sort().join(',') !== 'action,date,expectedBasis,storeId'
    || !validPlanDate(request.date) || !str(request.storeId, 100) || !request.storeId || typeof request.expectedBasis !== 'string'
    || !['add', 'cancel', 'restore', 'up', 'down'].includes(request.action)) throw new Error('行程修改資料不完整，尚未寫入。');
  const { date, storeId, action, expectedBasis } = request, records = project(bundle), index = new Map(records.filter(record => record.type === 'store').map(store => [store.id, store]));
  if (date < dayPlanDate(at)) throw new Error('過去行程保留歷史，不能重新安排或調整順序。');
  if (dayItineraryBasis(records, date) !== expectedBasis) throw new Error('門市、提醒或行程已有新版本，請重新開啟行程；尚未寫入。');
  const store = index.get(storeId);
  if (!store || dayPlanUnavailable(store)) throw new Error('行程門市不存在、已刪除、整併、身分待確認或有衝突；請先核對。');
  const before = dayPlanForStore(store, date), drafts = new Map();
  const draft = id => {
    if (!index.has(id) || dayPlanUnavailable(index.get(id))) throw new Error('順序涉及已刪除、整併、身分待確認或有衝突的門市；請先核對。');
    if (!drafts.has(id)) drafts.set(id, structuredClone(index.get(id).heads[0].data));
    return drafts.get(id);
  };
  const setPlan = plan => { const data = draft(storeId); data.datePlans = [...(data.datePlans || []).filter(entry => entry.date !== date), plan].sort((a, b) => a.date.localeCompare(b.date)); };
  const setPosition = (id, position) => {
    if (dayPlanPosition(drafts.get(id) || index.get(id), date) === position) return;
    const data = draft(id); data.datePlanOrder = [...(data.datePlanOrder || []).filter(entry => entry.date !== date), { date, position }].sort((a, b) => a.date.localeCompare(b.date));
  };
  if (action === 'cancel' || action === 'restore') {
    if (action === 'restore' && !before) throw new Error('找不到可復原的安排，尚未寫入。');
    if (!before || before.active === (action === 'restore')) return bundle;
    // Cancellation/restoration never recalculate sources or reset old packedAt.
    setPlan({ ...before, active: action === 'restore', updatedAt: at });
  } else {
    if (action === 'add' && before?.active) return bundle;
    if (action !== 'add' && !before?.active) throw new Error('門市尚未安排於當日，不能調整順序。');
    const overview = dayPlanOverview(records, date, at), rows = [...overview.stores, ...overview.cancelledStores].sort(compareDayPlanRows);
    const activeIndex = overview.stores.findIndex(row => row.storeId === storeId), neighborIndex = activeIndex + (action === 'up' ? -1 : 1);
    if (action !== 'add' && (neighborIndex < 0 || neighborIndex >= overview.stores.length)) return bundle;
    if (action !== 'add' && dayPlanUnavailable(index.get(overview.stores[neighborIndex].storeId))) throw new Error('順序涉及已刪除、整併、身分待確認或有衝突的門市；請先核對。');
    // Cancelled slots are read-only. Restoring a store retains its saved rank;
    // moving active neighbors must never create a cancelled-store revision.
    if (action === 'add') {
      // Appending only changes this store. An unrelated legacy/conflicting row
      // must not prevent adding a safe store or silently get a new revision.
      const position = Math.max(-1, ...rows.map(row => row.orderPosition)) + 1;
      if (position > MAX_DAY_PLAN_POSITION) throw new Error('當日順序已達安全上限（含保留的已取消順位）；本次無法新增，既有行程尚未變更。');
      setPlan(before ? { ...before, active: true, updatedAt: at } : { date, active: true, items: [], acknowledged: [], sourceSnapshot: dayPlanSources(store), updatedAt: at });
      setPosition(storeId, position);
    } else {
      const activeRows = overview.stores, neighbor = activeRows[neighborIndex];
      if (new Set(activeRows.map(row => row.orderPosition)).size === activeRows.length && !activeRows.some(row => row.orderPosition === MAX_DAY_PLAN_POSITION)) {
        // The overview already gives legacy rows deterministic virtual slots.
        // Persist only the two exchanged slots when no rank needs compaction.
        setPosition(storeId, neighbor.orderPosition); setPosition(neighbor.storeId, activeRows[activeIndex].orderPosition);
      } else {
        // Concurrent additions can give active stores equal ranks; MAX ranks
        // need compaction to leave space for later additions. Only the day's
        // active set is normalized; unavailable active stores make
        // the entire operation fail closed before any draft is prepared.
        if (activeRows.some(row => dayPlanUnavailable(index.get(row.storeId)))) throw new Error('順序涉及已刪除、整併、身分待確認或有衝突的門市；請先核對。');
        const reordered = [...activeRows], reserved = new Set(overview.cancelledStores.map(row => row.orderPosition));
        [reordered[activeIndex], reordered[neighborIndex]] = [reordered[neighborIndex], reordered[activeIndex]];
        let position = 0;
        for (const row of reordered) {
          while (reserved.has(position)) position++;
          if (position > MAX_DAY_PLAN_POSITION) throw new Error('當日順序已達安全上限；尚未寫入。');
          setPosition(row.storeId, position++);
        }
      }
    }
  }
  if (!drafts.size) return bundle;
  const next = structuredClone(bundle);
  for (const [id, data] of drafts) {
    const op = revision('store', id, data, index.get(id).heads.map(head => head.id), device); op.at = at; next.ops.push(op);
  }
  validateBundle(next);
  if (enc.encode(JSON.stringify(next)).length > MAX_BYTES) throw new Error('行程儲存後資料超過容量上限；全部原資料保留，本次尚未寫入。');
  return next;
}
const planItemSpec = item => JSON.stringify([item.name, item.quantity, item.unit, item.source]);
export function applyDayPlanChanges(bundle, changes, device, at = new Date().toISOString()) {
  validateBundle(bundle);
  if (!attendanceInstant(at) || !str(device, 100) || !device || !Array.isArray(changes) || changes.length > 1000) throw new Error('行程修改資料不完整，尚未寫入。');
  const index = new Map(project(bundle).filter(record => record.type === 'store').map(store => [store.id, store]));
  const drafts = new Map(), requested = new Set(), today = dayPlanDate(at);
  for (const change of changes) {
    if (!plain(change) || !str(change.storeId, 100) || !plain(change.plan) || !Array.isArray(change.expectedHeads)) throw new Error('行程修改資料不完整，尚未寫入。');
    const store = index.get(change.storeId);
    if (!store || dayPlanUnavailable(store)) throw new Error('行程門市不存在、已刪除、整併、身分待確認或有衝突；請先核對。');
    if (JSON.stringify([...change.expectedHeads].sort()) !== JSON.stringify(store.heads.map(head => head.id).sort())) throw new Error('門市或行程已有新版本，請重新核對；尚未寫入。');
    const date = dayPlanDate(change.plan.date), requestKey = JSON.stringify([store.id, date]);
    if (date < today) throw new Error('過去行程保留歷史，不能重新安排或改寫已帶上狀態。');
    if (requested.has(requestKey)) throw new Error('同一門市同一天的修改重複，尚未寫入。');
    requested.add(requestKey);
    const data = drafts.get(store.id) || structuredClone(store.heads[0].data), before = dayPlanForStore(data, date);
    const plan = { ...structuredClone(change.plan), date, sourceSnapshot: dayPlanSources(store), updatedAt: at };
    // Accept caller round-trips of our own plan, but never an invented source snapshot.
    if (!validDatePlans([plan])) throw new Error('行程品項、數量或來源格式不正確；尚未寫入。');
    const currentSources = new Set(plan.sourceSnapshot.map(dayPlanSourceKey));
    for (const source of plan.acknowledged) if (!currentSources.has(dayPlanSourceKey(source)) && !before?.acknowledged.some(old => dayPlanSourceKey(old) === dayPlanSourceKey(source))) throw new Error('事項來源已變更，請重新核對。');
    for (const item of plan.items) {
      const old = before?.items.find(previous => previous.id === item.id), stale = item.source && !currentSources.has(dayPlanSourceKey(item.source));
      if (stale && (!old || dayPlanSourceKey(old.source) !== dayPlanSourceKey(item.source))) throw new Error('備品來源已變更，請重新核對。');
      if (!before?.active || !plan.active || !old || planItemSpec(old) !== planItemSpec(item) || stale || item.quantity === null || !item.unit) item.packedAt = '';
      else if (item.packedAt && item.packedAt !== old.packedAt) item.packedAt = at;
    }
    // Do not create a revision just for recomputing timestamps or reopening a plan.
    const comparable = value => { if (!value) return null; const copy = structuredClone(value); delete copy.updatedAt; return copy; };
    if (JSON.stringify(comparable(before)) === JSON.stringify(comparable(plan))) continue;
    data.datePlans = [...(data.datePlans || []).filter(previous => previous.date !== date), plan].sort((a, b) => a.date.localeCompare(b.date));
    if (!validDatePlans(data.datePlans)) throw new Error('行程超過安全上限；保留全部歷史，本次尚未寫入。');
    drafts.set(store.id, data);
  }
  if (!drafts.size) return bundle;
  const next = structuredClone(bundle);
  for (const [storeId, data] of drafts) { const op = revision('store', storeId, data, index.get(storeId).heads.map(head => head.id), device); op.at = at; next.ops.push(op); }
  validateBundle(next);
  if (enc.encode(JSON.stringify(next)).length > MAX_BYTES) throw new Error('行程儲存後資料超過容量上限；全部原資料保留，本次尚未寫入。');
  return next;
}
// Exclusion memory is an explicit decision about one exact Google place
// identity. These comparison keys never replace the original source strings.
export function csvExclusionIdentity(profile) {
  if (!plain(profile) || !str(profile.name, 200) || !profile.name.trim() || !str(profile.address, 2000) || !str(profile.mapUrl, 2000)) return null;
  let mapKey = '';
  try {
    const url = new URL(profile.mapUrl.trim());
    if (url.protocol !== 'https:' || !['www.google.com', 'maps.google.com', 'www.google.com.tw', 'maps.google.com.tw'].includes(url.hostname)) return null;
    const place = url.searchParams.get('query_place_id') || (url.searchParams.get('q') || '').match(/^place_id:(.+)$/)?.[1];
    const cid = url.searchParams.get('cid'), feature = decodeURIComponent(url.pathname + url.search).match(/!1s([^!&/?]+)/)?.[1];
    if (place) mapKey = 'place:' + place;
    else if (cid && /^\d+$/.test(cid)) mapKey = 'cid:' + BigInt(cid).toString();
    else if (feature) mapKey = 'feature:' + feature;
  } catch { return null; }
  if (!mapKey || mapKey.length > 500) return null;
  const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '').replaceAll('臺', '台');
  return { mapKey, name: normalize(profile.name), address: normalize(profile.address) };
}
const csvEventKeys = (value, fields) => plain(value) && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const csvEventIdentityKey = identity => JSON.stringify([identity.mapKey, identity.name, identity.address]);
function validCSVExclusionEvent(event) {
  if (!plain(event) || !str(event.id, 100) || !event.id) return false;
  if (event.action === 'revoke') return csvEventKeys(event, ['id', 'action', 'target']) && str(event.target, 100) && !!event.target && event.target !== event.id;
  if (event.action !== 'exclude' || !csvEventKeys(event, ['id', 'action', 'identity', 'profile', 'line', 'fingerprint', 'seenRevocations']) ||
    !csvEventKeys(event.profile, ['name', 'address', 'mapUrl']) || !csvEventKeys(event.identity, ['mapKey', 'name', 'address'])) return false;
  const identity = csvExclusionIdentity(event.profile);
  return !!identity && csvEventIdentityKey(identity) === csvEventIdentityKey(event.identity) &&
    Number.isSafeInteger(event.line) && event.line > 0 && event.line <= 2097152 && /^[a-f0-9]{64}$/.test(event.fingerprint || '') &&
    Array.isArray(event.seenRevocations) && event.seenRevocations.length <= 2000 && new Set(event.seenRevocations).size === event.seenRevocations.length &&
    event.seenRevocations.every(id => str(id, 100) && !!id && id !== event.id);
}
function validateCSVExclusionEvents(sourceEntities) {
  const events = new Map(), owners = new Map();
  for (const source of sourceEntities.values()) for (const event of source.data.csvExclusionEvents || []) {
    if (events.has(event.id)) throw new Error('CSV 排除事件識別重複；不能覆寫排除或撤銷歷史。');
    events.set(event.id, event); owners.set(event.id, source);
  }
  const dependencies = new Map();
  for (const source of sourceEntities.values()) {
    const list = source.data.csvExclusionEvents || [];
    if (source.data.csvExclusionAuditOf !== undefined) {
      const original = sourceEntities.get(source.data.csvExclusionAuditOf);
      if (!original || original === source || original.data.csvExclusionAuditOf !== undefined || !list.length || list.some(event => event.action !== 'revoke') ||
        ['file', 'list', 'blob', 'rows', 'headers', 'encoding', 'delimiter'].some(field => JSON.stringify(source.data[field]) !== JSON.stringify(original.data[field]))) throw new Error('CSV 撤銷稽核未連到完整原始來源。');
    } else if (list.some(event => event.action !== 'exclude')) throw new Error('CSV 撤銷事件缺少原始來源稽核連結。');
    for (const event of list) {
      if (event.action === 'revoke') {
        const target = events.get(event.target);
        if (!target || target.action !== 'exclude' || owners.get(event.target).entity !== source.data.csvExclusionAuditOf) throw new Error('CSV 撤銷事件的排除依據不存在或不一致。');
        dependencies.set(event.id, [event.target]);
      } else {
        for (const id of event.seenRevocations) {
          const revoked = events.get(id), target = events.get(revoked?.target);
          if (!revoked || revoked.action !== 'revoke' || !target || target.action !== 'exclude' || csvEventIdentityKey(target.identity) !== csvEventIdentityKey(event.identity)) throw new Error('CSV 重新排除引用了不同地點或不存在的撤銷。');
        }
        dependencies.set(event.id, event.seenRevocations);
      }
    }
  }
  // Imported/merged history can be long; validate causality without recursion.
  const degrees = new Map(), children = new Map(), queue = [];
  for (const [id, parents] of dependencies) {
    degrees.set(id, parents.length);
    if (!parents.length) queue.push(id);
    for (const parent of parents) { const list = children.get(parent) || []; list.push(id); children.set(parent, list); }
  }
  for (let index = 0; index < queue.length; index++) for (const child of children.get(queue[index]) || []) {
    const degree = degrees.get(child) - 1; degrees.set(child, degree); if (!degree) queue.push(child);
  }
  if (queue.length !== events.size) throw new Error('CSV 排除與撤銷歷史形成循環。');
}
const supervisionText = (value, max) => str(value, max) && !!value.trim() && value === value.trim();
const supervisionKeys = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const supervisionMimes = ['image/jpeg', 'image/png', 'image/webp'];
function supervisionDate(value) {
  return value === '' || str(value, 10) && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00.000Z')) && new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) === value;
}
function validSupervisionDocument(value) {
  return supervisionKeys(value, ['blob', 'name', 'mime']) && /^[a-f0-9]{64}$/.test(value.blob || '')
    && supervisionText(value.name, 500) && supervisionMimes.includes(value.mime);
}
function validStoreSupervision(value) {
  return supervisionKeys(value, ['organization', 'areaCode', 'areaName', 'personId', 'storeCode', 'sourceLabel', 'sourceDocument', 'recordedAt', 'effectiveDate'])
    && ['organization', 'areaName'].every(key => supervisionText(value[key], 200))
    && ['areaCode', 'personId'].every(key => supervisionText(value[key], 100))
    && str(value.storeCode, 100) && supervisionText(value.sourceLabel, 500)
    && validSupervisionDocument(value.sourceDocument) && attendanceInstant(value.recordedAt) && supervisionDate(value.effectiveDate);
}
function validPeopleReadingDocument(v) {
  if(!plain(v)||Object.keys(v).some(k=>!['format','storeId','basis','result','replaces','approvedAt','generatedAt','mode'].includes(k)))return false;
  const r=v.result;
  return v.format==='pharmacy-reviewed-reading-1'&&str(v.storeId,100)&&!!v.storeId&&str(v.basis,500000)&&ids(v.replaces)&&new Set(v.replaces).size===v.replaces.length&&(v.mode==='automatic'?v.approvedAt===undefined&&attendanceInstant(v.generatedAt):v.mode===undefined&&attendanceInstant(v.approvedAt))
    &&plain(r)&&r.format==='people-reading-1'&&r.storeId===v.storeId&&r.basis===v.basis&&ids(r.coveredRevisions)&&Array.isArray(r.people)&&r.people.length<=100&&JSON.stringify(r).length<=500000
    &&r.people.every(p=>plain(p)&&str(p.name,100)&&!!p.name&&(p.candidateReason===undefined||!!p.candidateGroup&&supervisionText(p.candidateReason,3000))&&['local','historical','mentioned','uncertain'].includes(p.kind)&&Array.isArray(p.items)&&p.items.length>0&&p.items.length<=100&&p.items.every(i=>plain(i)&&['background','interaction','relationship','topic'].includes(i.category)&&str(i.text,20000)&&Array.isArray(i.evidence)&&i.evidence.length>0&&i.evidence.length<=100&&i.evidence.every(e=>plain(e)&&str(e.visitId,100)&&str(e.revisionId,100)&&str(e.quote,100000))));
}
function validPeopleRelationshipReview(v) {
  return supervisionKeys(v, ['format','readingId','personIndex','itemIndex','status','replaces','reviewedAt','reviewedBy'])
    && v.format === 'pharmacy-people-relationship-review-1' && supervisionText(v.readingId,100)
    && Number.isSafeInteger(v.personIndex) && v.personIndex >= 0 && v.personIndex < 100
    && Number.isSafeInteger(v.itemIndex) && v.itemIndex >= 0 && v.itemIndex < 100
    && ['confirmed','rejected','pending'].includes(v.status) && ids(v.replaces)
    && new Set(v.replaces).size === v.replaces.length && attendanceInstant(v.reviewedAt) && v.reviewedBy === 'Kit';
}
// Exact statement and evidence identity; never match people or claims by name alone.
export function peopleRelationshipKey(storeId, person, item) {
  return JSON.stringify([storeId,person.name,person.kind,person.candidateGroup || '',item.category,item.text,
    item.evidence.map(e=>[e.visitId,e.revisionId,e.quote]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
}
function relationshipTarget(sourceEntities, review) {
  const reading=sourceEntities.get(review.readingId)?.data.peopleReading;
  const person=reading?.result.people[review.personIndex],item=person?.items[review.itemIndex];
  if (!item || item.category !== 'relationship') throw new Error('關係審核缺少對應速覽、人物或原句。');
  return {reading,person,item,key:peopleRelationshipKey(reading.storeId,person,item)};
}
function validatePeopleRelationshipReviews(sourceEntities, bundle) {
  const events=new Map([...sourceEntities].filter(([,o])=>o.data.peopleRelationshipReview));
  const keys=new Map([...events].map(([id,o])=>[id,relationshipTarget(sourceEntities,o.data.peopleRelationshipReview).key]));
  const degrees=new Map(),children=new Map(),queue=[];
  for(const [id,op] of events) {
    const event=op.data.peopleRelationshipReview;
    if(op.data.peopleReading || JSON.stringify(JSON.parse(dec.decode(unb64(bundle.blobs[op.data.blob] || ''))))!==JSON.stringify(event)) throw new Error('關係審核原件與保存內容不符。');
    degrees.set(id,event.replaces.length);if(!event.replaces.length)queue.push(id);
    for(const parent of event.replaces) {
      if(!events.has(parent)||keys.get(parent)!==keys.get(id))throw new Error('關係審核不可接替其他人物、關係或來源版本的判斷。');
      if(!children.has(parent))children.set(parent,[]);children.get(parent).push(id);
    }
  }
  for(let i=0;i<queue.length;i++)for(const id of children.get(queue[i])||[]) {
    degrees.set(id,degrees.get(id)-1);if(!degrees.get(id))queue.push(id);
  }
  if(queue.length!==events.size)throw new Error('關係審核歷史不可循環。');
}
export function peopleRelationshipReviewState(bundle, readingId, personIndex, itemIndex) {
  const sources=new Map(bundle.ops.filter(o=>o.type==='source').map(o=>[o.entity,o]));
  const target=relationshipTarget(sources,{readingId,personIndex,itemIndex});
  const history=[...sources.values()].filter(o=>o.data.peopleRelationshipReview &&
    relationshipTarget(sources,o.data.peopleRelationshipReview).key===target.key);
  const superseded=new Set(history.flatMap(o=>o.data.peopleRelationshipReview.replaces));
  const heads=history.filter(o=>!superseded.has(o.entity));
  const statuses=new Set(heads.map(o=>o.data.peopleRelationshipReview.status));
  return {...target,history,heads,status:statuses.size===1?[...statuses][0]:null,conflict:statuses.size>1};
}
// Alias decisions are independent, append-only reading links. They never rewrite
// person entities, statements, evidence or relationship decisions.
export function peopleAliasGroups(result) {
  const groups=new Map();
  for(const [index,person] of result.people.entries())if(person.candidateGroup){
    if(!groups.has(person.candidateGroup))groups.set(person.candidateGroup,[]);
    groups.get(person.candidateGroup).push(index);
  }
  return [...groups.values()].filter(indices=>indices.length>1);
}
function validPeopleAliasReview(v) {
  return supervisionKeys(v,['format','readingId','personIndices','status','primaryName','replaces','reviewedAt','reviewedBy'])
    &&v.format==='pharmacy-people-alias-review-1'&&supervisionText(v.readingId,100)
    &&Array.isArray(v.personIndices)&&v.personIndices.length>=2&&v.personIndices.length<=100
    &&v.personIndices.every((n,i)=>Number.isSafeInteger(n)&&n>=0&&n<100&&(!i||n>v.personIndices[i-1]))
    &&['confirmed','rejected','pending'].includes(v.status)&&str(v.primaryName,100)
    &&(v.status==='confirmed'?!!v.primaryName.trim():v.primaryName==='')
    &&ids(v.replaces)&&new Set(v.replaces).size===v.replaces.length&&attendanceInstant(v.reviewedAt)&&v.reviewedBy==='Kit';
}
function aliasTarget(sources,review) {
  const reading=sources.get(review.readingId)?.data.peopleReading,indices=review.personIndices;
  if(!reading||!peopleAliasGroups(reading.result).some(g=>JSON.stringify(g)===JSON.stringify(indices)))throw new Error('同人審核缺少完整的疑似人物組。');
  const people=indices.map(i=>reading.result.people[i]);
  if(new Set(people.map(p=>p.name)).size!==people.length)throw new Error('疑似人物組必須保留不同原稱呼。');
  if(review.status==='confirmed'&&!people.some(p=>p.name===review.primaryName))throw new Error('主要稱呼必須是這組原有姓名。');
  // Group labels and list order are provider metadata, not identity. Carry a
  // decision only when every member, interpretation and exact evidence match.
  const members=people.map(p=>[p.name,p.kind,p.items.map(i=>[i.category,i.text,i.evidence.map(e=>[e.visitId,e.revisionId,e.quote]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {reading,people,indices,key:JSON.stringify([reading.storeId,members])};
}
function validatePeopleAliasReviews(sources,bundle) {
  const events=new Map([...sources].filter(([,o])=>o.data.peopleAliasReview)),keys=new Map();
  for(const [id,op] of events){
    keys.set(id,aliasTarget(sources,op.data.peopleAliasReview).key);
    if(JSON.stringify(JSON.parse(dec.decode(unb64(bundle.blobs[op.data.blob]||''))))!==JSON.stringify(op.data.peopleAliasReview))throw new Error('同人審核原件不符。');
  }
  const degrees=new Map(),children=new Map(),queue=[];
  for(const [id,op] of events){const e=op.data.peopleAliasReview;degrees.set(id,e.replaces.length);if(!e.replaces.length)queue.push(id);
    for(const parent of e.replaces){if(!events.has(parent)||keys.get(parent)!==keys.get(id))throw new Error('同人審核不可接替其他人物組或來源版本。');if(!children.has(parent))children.set(parent,[]);children.get(parent).push(id);}}
  for(let i=0;i<queue.length;i++)for(const id of children.get(queue[i])||[]){degrees.set(id,degrees.get(id)-1);if(!degrees.get(id))queue.push(id);}
  if(queue.length!==events.size)throw new Error('同人審核歷史不可循環。');
}
export function peopleAliasReviewState(bundle,readingId,personIndices) {
  const sources=new Map(bundle.ops.filter(o=>o.type==='source').map(o=>[o.entity,o]));
  const target=aliasTarget(sources,{readingId,personIndices});
  const history=[...sources.values()].filter(o=>o.data.peopleAliasReview&&aliasTarget(sources,o.data.peopleAliasReview).key===target.key);
  const superseded=new Set(history.flatMap(o=>o.data.peopleAliasReview.replaces)),heads=history.filter(o=>!superseded.has(o.entity));
  const decisions=new Set(heads.map(o=>JSON.stringify([o.data.peopleAliasReview.status,o.data.peopleAliasReview.primaryName])));
  const chosen=decisions.size===1?heads[0].data.peopleAliasReview:null;
  return {...target,history,heads,status:chosen?.status||null,primaryName:chosen?.primaryName||'',conflict:decisions.size>1};
}
function validExternalCSV(value) {
  return plain(value) && Object.keys(value).sort().join(',')==='format,mappings,supersedes' && value.format==='pharmacy-external-csv-1' &&
    ids(value.supersedes) && new Set(value.supersedes).size===value.supersedes.length && Array.isArray(value.mappings) && value.mappings.length<=1500 &&
    new Set(value.mappings.map(m=>m?.rowIndex)).size===value.mappings.length && value.mappings.every(m=>plain(m)&&Object.keys(m).sort().join(',')==='line,rowIndex,storeHead,storeId'&&Number.isSafeInteger(m.rowIndex)&&m.rowIndex>=0&&Number.isSafeInteger(m.line)&&m.line>=1&&str(m.storeId,100)&&!!m.storeId&&str(m.storeHead,100)&&!!m.storeHead);
}
function validateExternalCSVSources(sources,seen) {
  const docs=[...sources.values()].filter(s=>s.data.externalCSV),degree=new Map(),children=new Map();
  for(const op of docs){
    const doc=op.data.externalCSV;degree.set(op.entity,doc.supersedes.length);
    for(const mapping of doc.mappings){const head=seen.get(mapping.storeHead);if(mapping.rowIndex>=op.data.rows||!head||head.type!=='store'||head.entity!==mapping.storeId||head.deleted)throw Error('外部CSV對應的門市版本不存在，原資料未改動。');}
    for(const id of doc.supersedes){const old=sources.get(id);if(!old?.data.externalCSV||id===op.entity||old.data.list!==op.data.list)throw Error('外部CSV歷史鏈結不完整。');if(!children.has(id))children.set(id,[]);children.get(id).push(op.entity);}
  }
  const queue=docs.filter(s=>!s.data.externalCSV.supersedes.length).map(s=>s.entity);let count=0;
  for(let i=0;i<queue.length;i++){count++;for(const id of children.get(queue[i])||[]){degree.set(id,degree.get(id)-1);if(!degree.get(id))queue.push(id);}}
  if(count!==docs.length)throw Error('外部CSV來源歷史不可循環。');
}
export function validData(type, d) {
  if (!plain(d)) return false;
  if (d.mdpf2027 !== undefined && (type !== "source" || !validMDPF(d))) return false;
  if (d.readingIdentities!==undefined&&(type!=='source'||!plain(d.readingIdentities)||!supervisionKeys(d,['file','list','blob','batch','rows','headers','encoding','delimiter','readingIdentities'])))return false;
  if (d.externalCSV !== undefined && (type !== 'source' || !validExternalCSV(d.externalCSV) || Object.keys(d).some(k=>!['file','list','batch','blob','rows','headers','encoding','delimiter','externalCSV'].includes(k)))) return false;
  if (d.monthlyPlanning !== undefined && (type !== 'source' || !validMonthlyPlanning(d.monthlyPlanning) || Object.keys(d).some(k=>!['file','list','blob','batch','rows','headers','encoding','delimiter','monthlyPlanning'].includes(k)))) return false;
  if (d.nearbyCoordinate !== undefined && (type !== 'source' || !validNearbyCoordinate(d.nearbyCoordinate) || Object.keys(d).some(k => !['file','list','blob','batch','rows','headers','encoding','delimiter','nearbyCoordinate'].includes(k)))) return false;
  if (d.manualVisitAttendance !== undefined && !validManualVisitAttendance({ type, data: d, deleted: false, parents: [], at: d.manualVisitAttendance?.at })) return false;
  if(d.peopleAliasReview!==undefined&&(type!=='source'||!validPeopleAliasReview(d.peopleAliasReview)||['peopleReading','peopleRelationshipReview','monthlyAnalysis','monthlyFeedback','csvExclusionEvents','csvExclusionAuditOf'].some(k=>d[k]!==undefined)))return false;
  if (d.dashuFeedback !== undefined && (type!=='source' || !validDashuFeedback(d.dashuFeedback) || Object.keys(d).some(k=>!['file','list','blob','batch','rows','headers','encoding','delimiter','dashuFeedback'].includes(k)))) return false;
  if (d.monthlyTypedFeedback !== undefined && (type!=='source' || !validMonthlyTypedFeedback(d.monthlyTypedFeedback) || ['analysisStoreCode','monthlyAnalysis','monthlyFeedback','peopleReading','peopleRelationshipReview','peopleAliasReview','manualVisitAttendance'].some(key=>d[key]!==undefined))) return false;
  if (d.analysisStoreCode !== undefined && (type !== 'source' || !validAnalysisStoreCode(d.analysisStoreCode) || ['monthlyAnalysis','monthlyFeedback','peopleReading','peopleRelationshipReview','peopleAliasReview','manualVisitAttendance','csvExclusionEvents'].some(key=>d[key]!==undefined))) return false;
  if (d.monthlyFeedback !== undefined && (type !== 'source' || !validMonthlyFeedback(d.monthlyFeedback) || d.monthlyAnalysis !== undefined || d.peopleReading !== undefined || d.peopleRelationshipReview !== undefined)) return false;
  if (d.peopleRelationshipReview !== undefined && (type !== 'source' || !validPeopleRelationshipReview(d.peopleRelationshipReview))) return false;
  if (d.peopleReading !== undefined && (type !== 'source' || !validPeopleReadingDocument(d.peopleReading))) return false;
  if (d.monthlyAnalysis !== undefined && (type !== 'source' || !validMonthlyAnalysis(d.monthlyAnalysis))) return false;
  if (d.supervision !== undefined && (type !== 'store' || !validStoreSupervision(d.supervision))) return false;
  if (d.relationshipNotes !== undefined && (type !== 'person' || !str(d.relationshipNotes, 20000))) return false;
  if (d.relationshipReviews !== undefined && (type !== 'person' || !Array.isArray(d.relationshipReviews) || d.relationshipReviews.length > 2000 || !d.relationshipReviews.every(validSupervisorReview))) return false;
  if (d.supervisorKey !== undefined && (type !== 'person' || !supervisionText(d.supervisorKey, 200))) return false;
  if (d.monthlyVisits !== undefined && (type !== 'store' || !validMonthlyVisits(d.monthlyVisits))) return false;
  if (d.datePlans !== undefined && (type !== 'store' || !validDatePlans(d.datePlans))) return false;
  if (d.datePlanOrder !== undefined && (type !== 'store' || !validDatePlanOrder(d.datePlanOrder))) return false;
  if (d.storeMergeHistory !== undefined && (type !== 'store' || !validStoreMergeHistory(d.storeMergeHistory))) return false;
  if (d.storeMergeStaleEntries !== undefined && (type !== 'store' || !Array.isArray(d.storeMergeStaleEntries) || d.storeMergeStaleEntries.length > 20 || !d.storeMergeStaleEntries.every(item => plain(item) && insightId(item.id) && str(item.key, 300000)))) return false;
  if (d.preVisitInsights !== undefined && (type !== 'store' || !validStoreInsights(d.preVisitInsights))) return false;
  if (d.preVisitInsightReviews !== undefined && (type !== 'store' || !validInsightReviews(d.preVisitInsightReviews))) return false;
  if (d.preVisitInsightRelations !== undefined && (type !== 'store' || !validInsightRelations(d.preVisitInsightRelations))) return false;
  if ((d.nextRememberTasks !== undefined || d.nextRememberImports !== undefined) && (type !== 'store' || !validReminderTasks(d))) return false;
  if (d.csvIdentityPending !== undefined && (type !== 'store' || typeof d.csvIdentityPending !== 'boolean')) return false;
  if (d.csvExclusionEvents !== undefined && (type !== 'source' || !Array.isArray(d.csvExclusionEvents) || d.csvExclusionEvents.length > 1500 || !d.csvExclusionEvents.every(validCSVExclusionEvent))) return false;
  if (d.csvExclusionAuditOf !== undefined && (type !== 'source' || !str(d.csvExclusionAuditOf, 100) || !d.csvExclusionAuditOf)) return false;
  if (d.mergedInto !== undefined && (type !== 'store' || !str(d.mergedInto, 100) || !d.mergedInto)) return false;
  if (d.mergeDecision !== undefined && (type !== 'store' || !str(d.mergeDecision, 200) || !d.mergeDecision)) return false;
  if (d.csvDecisionGroups !== undefined && (type !== 'store' || !Array.isArray(d.csvDecisionGroups) || d.csvDecisionGroups.length > 200 || !d.csvDecisionGroups.every(v => str(v, 200)))) return false;
  if (d.csvAliases !== undefined && (type !== 'store' || !Array.isArray(d.csvAliases) || d.csvAliases.length > 100 || !d.csvAliases.every(v => str(v, 200)))) return false;
  if (d.csvIdentityRules !== undefined && (type !== 'store' || !Array.isArray(d.csvIdentityRules) || d.csvIdentityRules.length > 200 || !d.csvIdentityRules.every(r => plain(r) && r.decision === 'same' && str(r.mapKey, 500) && r.mapKey && str(r.label, 200) && r.label.trim() && str(r.source, 200) && str(r.decidedAt, 40) && Array.isArray(r.names) && r.names.length > 1 && r.names.length <= 100 && r.names.every(v => str(v, 200) && v.trim()) && Array.isArray(r.addresses) && r.addresses.length <= 100 && r.addresses.every(v => str(v, 2000) && v.trim())))) return false;
  if (d.qualityDistinct !== undefined && (type !== 'store' || !Array.isArray(d.qualityDistinct) || d.qualityDistinct.length > 200 || !d.qualityDistinct.every(r => plain(r) && str(r.store, 100) && str(r.self, 6000) && str(r.other, 6000)))) return false;
  if (d.enrichmentSources !== undefined && (type !== 'store' || !Array.isArray(d.enrichmentSources) || d.enrichmentSources.length > 50 || !d.enrichmentSources.every(r => plain(r) && r.provider === 'Google Maps 公開資料' && /^0x[a-f0-9]+:0x[a-f0-9]+$/.test(r.featureId || '') && str(r.sourceUrl, 2000) && coordinateFeature(r.sourceUrl) === r.featureId && str(r.sourceAddress, 2000) && !!r.sourceAddress.trim() && str(r.address, 2000) && !!r.address.trim() && str(r.city, 500) && !!r.city.trim() && str(r.district, 500) && !!r.district.trim() && str(r.checkedAt, 40) && Number.isFinite(Date.parse(r.checkedAt))))) return false;
  if (['ruleKey', 'csvTag', 'mentionTerm'].some(k => d[k] !== undefined && !str(d[k], 200))) return false;
  if (d.csvStream !== undefined && !str(d.csvStream, 500)) return false;
  if (d.googleText !== undefined && !str(d.googleText)) return false;
  if (d.sourceMissing !== undefined && typeof d.sourceMissing !== 'boolean') return false;
  if (d.googleUpdatePending !== undefined && typeof d.googleUpdatePending !== 'boolean') return false;
  if (d.csvSources !== undefined && (!Array.isArray(d.csvSources) || d.csvSources.length > 20000 || !d.csvSources.every(s => plain(s) && str(s.file, 500) && str(s.fingerprint, 64) && str(s.batch, 100) && str(s.list, 200) && str(s.at, 40) && str(s.blob, 64) && (s.sourceSnapshot === undefined || str(s.sourceSnapshot, 100)) && Number.isInteger(s.line) && s.line > 0 && Array.isArray(s.headers) && Array.isArray(s.cells) && s.headers.length === s.cells.length && s.headers.length <= 100 && s.headers.every(h => str(h, 20000)) && s.cells.every(c => str(c, 2097152))))) return false;
  if (type === 'source') return str(d.file, 500) && !!d.file.trim() && str(d.list, 200) && /^[a-f0-9]{64}$/.test(d.blob || '') && str(d.batch, 100) && !!d.batch && Number.isInteger(d.rows) && d.rows >= 0 && d.rows <= 1500 && Array.isArray(d.headers) && d.headers.length <= 100 && d.headers.every(h => str(h, 20000)) && str(d.encoding, 20) && str(d.delimiter, 10) && (d.reviewPackageId === undefined || str(d.reviewPackageId, 100));
  if (type === 'visit') return str(d.store, 100) && str(d.date, 20) && (d.date === '' || /^\d{4}-\d{2}-\d{2}$/.test(d.date)) && str(d.text) && str(d.next) && str(d.source, 100) && ids(d.topics) && ids(d.people) && Array.isArray(d.attachments) && d.attachments.length <= 20 && d.attachments.every(a => plain(a) && str(a.blob, 100) && str(a.name, 200) && str(a.mime, 100));
  if (!str(d.name, 200) || !d.name.trim()) return false;
  if (type === 'store') return ['district', 'city', 'channel', 'attr', 'contact'].every(k => str(d[k], 500)) && ['address', 'mapUrl', 'nextRemember', 'everyTimeMust'].every(k => d[k] === undefined || str(d[k], 2000)) && (d.lists === undefined || Array.isArray(d.lists) && d.lists.length <= 2000 && d.lists.every(x => str(x, 200)));
  if (type === 'person') return str(d.role, 500) && str(d.desc) && typeof d.confirmed === 'boolean' && str(d.sameAs ?? '', 100);
  return str(d.desc);
}
// Schema 3 stores irreversible note-removal receipts separately from the active
// graph. Exact versions already referenced by analysis survive as evidence only.
export function notePurgeReceipts(bundle) { return Array.isArray(bundle?.purgedNotes) ? bundle.purgedNotes : []; }
export function noteAttendanceOps(bundle) { return [...(bundle?.ops || []), ...notePurgeReceipts(bundle).flatMap(r => r.attendance)]; }
export function noteEvidenceOps(bundle) { return [...bundle.ops, ...notePurgeReceipts(bundle).flatMap(r => r.retained)]; }
function validateNotePurges(bundle) {
  const receipts = bundle.purgedNotes;
  if (receipts === undefined) return;
  if (bundle.schema !== 3 || !Array.isArray(receipts) || receipts.length > 30000) throw new Error('筆記永久移除紀錄格式不符，請更新程式。');
  const ids = new Set(), retainedIds = new Set(), stores = new Set(bundle.ops.filter(op => op.type === 'store').map(op => op.entity));
  for (const r of receipts) {
    if (!plain(r) || Object.keys(r).sort().join(',') !== 'attendance,deletedAt,deletedHead,id,purgedAt,retained,revisionIds,storeId' || !str(r.id,100) || !r.id || ids.has(r.id) || !str(r.storeId,100) || !r.storeId || !stores.has(r.storeId) || !idsArray(r.revisionIds) || !r.revisionIds.includes(r.deletedHead) || !attendanceInstant(r.deletedAt) || !attendanceInstant(r.purgedAt) || Date.parse(r.purgedAt) < Date.parse(r.deletedAt) + 30*86400000 || !Array.isArray(r.retained) || r.retained.length > r.revisionIds.length || !Array.isArray(r.attendance) || r.attendance.length > r.revisionIds.length) throw new Error('筆記永久移除依據不完整。');
    ids.add(r.id);
    for (const op of r.retained) {
      if (op?.type !== 'visit' || op.entity !== r.id || !stores.has(op.data?.store) || !r.revisionIds.includes(op.id) || retainedIds.has(op.id)) throw new Error('分析保留版本與永久移除筆記不符。');
      retainedIds.add(op.id);
    }
    if (r.retained.length) {
      const head = r.retained.find(op => op.id === r.deletedHead);
      if (r.retained.length !== r.revisionIds.length || !head?.deleted || head.at !== r.deletedAt || head.data.store !== r.storeId || head.trashRetentionDays !== 30) throw new Error('分析留存缺少完整的刪除版本依據。');
    }
    const marks = new Set();
    for (const op of r.attendance) {
      if (op?.type !== 'visit' || op.entity !== r.id || !stores.has(op.data?.store) || !r.revisionIds.includes(op.id) || !validVisitAttendance(op) || !validData('visit',op.data) || op.data.text || op.data.next || op.data.source || op.data.attachments.length || op.data.people.length || op.data.topics.length || marks.has(op.id)) throw new Error('永久移除後的拜訪確認不符。');
      marks.add(op.id);
    }
    if (bundle.ops.some(op => op.type === 'visit' && op.entity === r.id)) throw new Error('永久移除的筆記不能重新加入有效或回收桶版本。');
  }
}
function idsArray(value) { return Array.isArray(value) && value.length > 0 && value.length <= 30000 && value.every(id=>str(id,100)&&!!id) && new Set(value).size===value.length; }
function combineNotePurges(a,b) {
  const map=new Map();
  for(const r of [...notePurgeReceipts(a),...notePurgeReceipts(b)]) {
    const old=map.get(r.id);
    if(old && JSON.stringify({...old,purgedAt:''})!==JSON.stringify({...r,purgedAt:''}))throw new Error('同筆永久移除依據不同，保留兩端資料，請人工核對。');
    if(!old || r.purgedAt<old.purgedAt)map.set(r.id,r);
  }
  return [...map.values()].sort((x,y)=>x.id.localeCompare(y.id));
}
function excludePurgedNoteOps(ops,receipts) {
  const byId=new Map(receipts.map(r=>[r.id,r]));
  return ops.filter(op=>{
    const r=op.type==='visit'&&byId.get(op.entity);if(!r)return true;
    if(!r.revisionIds.includes(op.id))throw new Error('已永久移除的筆記在另一端有不同版本；本機內容保留，不自動覆蓋或恢復。');
    const retained=r.retained.find(v=>v.id===op.id);if(retained&&JSON.stringify(retained)!==JSON.stringify(op))throw new Error('分析保留原句的版本內容不同，停止合併。');
    return false;
  });
}
function referencedNoteIds(bundle) {
  const visitIds=new Set(bundle.ops.filter(o=>o.type==='visit').map(o=>o.entity)),revisionToVisit=new Map(bundle.ops.filter(o=>o.type==='visit').map(o=>[o.id,o.entity])),found=new Set();
  const walk=(value,depth=0)=>{
    if(depth>30)return;
    if(typeof value==='string') {
      if(visitIds.has(value))found.add(value);if(revisionToVisit.has(value))found.add(revisionToVisit.get(value));
      if(value.startsWith('[')||value.startsWith('{')){try{walk(JSON.parse(value),depth+1);}catch{}}
    } else if(Array.isArray(value))for(const child of value)walk(child,depth+1);
    else if(value&&typeof value==='object')for(const child of Object.values(value))walk(child,depth+1);
  };
  for(const op of bundle.ops)if(op.type!=='visit')walk(op.data);
  return found;
}
function referencedBlobs(ops) {
  const blobs=new Set();
  const walk=value=>{if(typeof value==='string'&&/^[a-f0-9]{64}$/.test(value))blobs.add(value);else if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')Object.values(value).forEach(walk);};
  ops.forEach(op=>walk(op.data));return blobs;
}
export function expiredVisitTrash(bundle,now=Date.now()) {
  const time=typeof now==='number'?now:Date.parse(now);if(!Number.isFinite(time))throw new Error('清除時間無法核對。');
  return project(bundle).filter(v=>v.type==='visit'&&v.deleted&&!v.conflict&&v.heads.length===1&&v.heads[0].trashRetentionDays===30&&attendanceInstant(v.heads[0].at)&&time>=Date.parse(v.heads[0].at)+30*86400000);
}
export function purgeExpiredVisitNotes(bundle,now=Date.now()) {
  validateBundle(bundle);const due=expiredVisitTrash(bundle,now);if(!due.length)return bundle;
  const next=structuredClone(bundle),referenced=referencedNoteIds(bundle),at=new Date(typeof now==='number'?now:Date.parse(now)).toISOString(),receipts=[...notePurgeReceipts(bundle)],removed=new Set(due.map(v=>v.id));
  const dropped=bundle.ops.filter(o=>o.type==='visit'&&removed.has(o.entity));
  for(const visit of due){
    const versions=visit.versions.slice().sort((a,b)=>a.id.localeCompare(b.id));
    const attendance=versions.filter(op=>validVisitAttendance(op)).map(op=>({...structuredClone(op),parents:[],data:{store:op.data.store,date:'',text:'',next:'',source:'',people:[],topics:[],attachments:[]}}));
    receipts.push({id:visit.id,storeId:visit.store,deletedAt:visit.heads[0].at,deletedHead:visit.heads[0].id,purgedAt:at,revisionIds:versions.map(o=>o.id),retained:referenced.has(visit.id)?structuredClone(versions):[],attendance});
  }
  next.schema=3;next.purgedNotes=receipts.sort((a,b)=>a.id.localeCompare(b.id));next.ops=next.ops.filter(o=>o.type!=='visit'||!removed.has(o.entity));
  const needed=referencedBlobs(noteEvidenceOps(next));
  for(const id of referencedBlobs(dropped))if(!needed.has(id))delete next.blobs[id];
  return validateBundle(next);
}
export function validateBundle(b) {
  if (!plain(b) || ![1,2,3].includes(b.schema) || !Array.isArray(b.ops)) throw new Error('資料庫格式不符，或需要更新程式。');
  validateNotePurges(b);
  const {purgedNotes,...validation}=b;
  validateBundleContents({...validation,ops:noteEvidenceOps(b)});
  return b;
}
function validateBundleContents(b) {
  if (!plain(b) || ![1, 2, 3].includes(b.schema) || !str(b.vaultId, 100) || !Array.isArray(b.ops) || b.ops.length > 30000 || !plain(b.blobs)) throw new Error('資料庫格式不符，或需要更新至支援此資料的程式版本。');
  const seen = new Map(), sourceEntities = new Map(), storeEntities = new Set(), reviewEvents = new Map(), relationDefinitions = new Map();
  for (const o of b.ops) {
    if (!plain(o) || !str(o.id, 100) || !o.id || seen.has(o.id) || !types.includes(o.type) || !str(o.entity, 100) || !ids(o.parents) || new Set(o.parents).size !== o.parents.length || !str(o.device, 100) || !str(o.at, 40) || typeof o.deleted !== 'boolean' || !validData(o.type, o.data)) throw new Error('紀錄或版本資訊不完整。');
    if (o.type === 'source' && (o.deleted || o.parents.length || sourceEntities.has(o.entity))) throw new Error('原始來源快照只能新增一次，不能修改或刪除。');
    if (o.type === 'source') sourceEntities.set(o.entity, o);
    if (o.type === 'store') storeEntities.add(o.entity);
    for (const relation of o.data.preVisitInsightRelations || []) {
      const fingerprint = insightRelationKey(relation);
      if (!relation.members.some(member => member.storeId === o.entity) || relationDefinitions.has(relation.id) && relationDefinitions.get(relation.id) !== fingerprint) throw new Error('人物關係對應識別或內容不一致；既有對應不得改寫。');
      relationDefinitions.set(relation.id, fingerprint);
    }
    for (const event of o.data.preVisitInsightReviews || []) {
      const fingerprint = JSON.stringify([o.entity, canonicalInsightReview(event)]);
      if (!event.entry.evidence.some(source => source.storeId === o.entity) || reviewEvents.has(event.id) && reviewEvents.get(event.id) !== fingerprint) throw new Error('分析審核歷史識別或內容不一致；尚未寫入任何資料。');
      reviewEvents.set(event.id, fingerprint);
    }
    if (Object.hasOwn(o, 'visitAttendance') && !validVisitAttendance(o)) throw new Error('拜訪確認資料不完整或與紀錄不符。');
    if (o.trashRetentionDays !== undefined && (o.type !== 'visit' || !o.deleted || o.trashRetentionDays !== 30 || !attendanceInstant(o.at))) throw new Error('筆記回收桶保護期限不符。');
    seen.set(o.id, o);
  }
  const readingDocs=[...sourceEntities.values()].filter(o=>o.data.peopleReading),readingByEntity=new Map(readingDocs.map(o=>[o.entity,o]));
  const readingDegree=new Map(),readingChildren=new Map();
  for(const op of readingDocs){
    const doc=op.data.peopleReading;readingDegree.set(op.entity,doc.replaces.length);
    if(!storeEntities.has(doc.storeId))throw new Error('人物速覽所屬門市不存在。');
    for(const id of doc.replaces){const before=readingByEntity.get(id);if(!before||id===op.entity||before.data.peopleReading.storeId!==doc.storeId)throw new Error('人物速覽歷史鏈結不完整。');if(!readingChildren.has(id))readingChildren.set(id,[]);readingChildren.get(id).push(op.entity);}
    for(const person of doc.result.people)for(const item of person.items)for(const evidence of item.evidence){const source=seen.get(evidence.revisionId);if(!source||source.type!=='visit'||source.entity!==evidence.visitId||source.data.store!==doc.storeId||!evidence.quote.trim()||!source.data.text.includes(evidence.quote))throw new Error('人物速覽引句或精確版本不符。');}
  }
  const readingQueue=readingDocs.filter(o=>!o.data.peopleReading.replaces.length).map(o=>o.entity);let readingCount=0;
  for(let i=0;i<readingQueue.length;i++){readingCount++;for(const id of readingChildren.get(readingQueue[i])||[]){readingDegree.set(id,readingDegree.get(id)-1);if(!readingDegree.get(id))readingQueue.push(id);}}
  if(readingCount!==readingDocs.length)throw new Error('人物速覽歷史不可循環。');
  validateExternalCSVSources(sourceEntities,seen);
  validateMonthlyPlanningSources(b,sourceEntities,storeEntities);
  validatePeopleRelationshipReviews(sourceEntities, b);
  validatePeopleAliasReviews(sourceEntities,b);
  validateReadingIdentities(sourceEntities,b);
  validateSupervisorReviews(b, seen);
  validateStoreMergeProvenance(b, seen);
  validateCSVExclusionEvents(sourceEntities);
  for (const o of b.ops) if (Object.hasOwn(o, 'visitAttendance') && !storeEntities.has(o.visitAttendance.store)) throw new Error('拜訪確認所屬門市不存在。');
  for (const o of b.ops) for (const p of o.parents) {
    const parent = seen.get(p);
    if (!parent || parent.entity !== o.entity || parent.type !== o.type || parent.id === o.id) throw new Error('版本鏈結不完整。');
  }
  for (const op of sourceEntities.values()) {
    const note = op.data.mdpf2027;
    if (!note) continue;
    if (!storeEntities.has(note.store) || !Object.hasOwn(b.blobs, op.data.blob) ||
        dec.decode(unb64(b.blobs[op.data.blob])) !== JSON.stringify(note) ||
        note.previous.some(id => seen.get(id)?.data.mdpf2027?.store !== note.store))
      throw Error('MDPF 門市、歷史版本或原件不符。');
  }
  const dependencies = o => o.data.mdpf2027?.previous ?? o.parents;
  // Kahn's algorithm checks cycles without recursive stack growth.
  const degree = new Map(b.ops.map(o => [o.id, dependencies(o).length])), children = new Map();
  for (const o of b.ops) for (const p of dependencies(o)) { if (!children.has(p)) children.set(p, []); children.get(p).push(o.id); }
  const queue = b.ops.filter(o => !dependencies(o).length).map(o => o.id); let count = 0;
  for (let i = 0; i < queue.length; i++) { count++; for (const c of children.get(queue[i]) || []) { degree.set(c, degree.get(c) - 1); if (!degree.get(c)) queue.push(c); } }
  if (count !== b.ops.length) throw new Error('版本鏈結形成循環。');
  for (const [id, blob] of Object.entries(b.blobs)) if (!/^[a-f0-9]{64}$/.test(id) || typeof blob !== 'string' || blob.length > 4200000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(blob)) throw new Error('附件格式或大小不符。');
  for (const o of b.ops) if (o.type === 'visit') for (const a of o.data.attachments) if (!Object.hasOwn(b.blobs, a.blob)) throw new Error('附件不完整，停止合併。');
  for (const o of b.ops) for (const s of o.data.csvSources || []) {
    if (!Object.hasOwn(b.blobs, s.blob)) throw new Error('匯入原始 CSV 不完整，停止合併。');
    if (s.sourceSnapshot !== undefined) { const snapshot = sourceEntities.get(s.sourceSnapshot); if (!snapshot || snapshot.data.blob !== s.blob) throw new Error('來源列與原始 CSV 快照連結不完整，停止合併。'); }
  }
  for (const o of b.ops) if (o.type === 'source' && !Object.hasOwn(b.blobs, o.data.blob)) throw new Error('原始 CSV 快照缺少檔案內容，停止合併。');
  for (const o of b.ops) if (o.data.nearbyCoordinate && (!storeEntities.has(o.data.nearbyCoordinate.storeId) || dec.decode(unb64(b.blobs[o.data.blob])) !== JSON.stringify(o.data.nearbyCoordinate))) throw new Error('獨立座標門市或原件不符。');
  for (const o of b.ops) if (Object.hasOwn(o.data, 'manualVisitAttendance')) {
    if (!validManualVisitAttendance(o) || !storeEntities.has(o.data.manualVisitAttendance.store)) throw new Error('人工拜訪確認資料或門市不符。');
    if (dec.decode(unb64(b.blobs[o.data.blob])) !== JSON.stringify(o.data.manualVisitAttendance)) throw new Error('人工拜訪確認與原件不符。');
  }
  for (const o of b.ops) if (o.data.supervision && !Object.hasOwn(b.blobs, o.data.supervision.sourceDocument.blob)) throw new Error('督導分區來源圖缺少檔案內容，停止合併。');
  for (const source of b.ops.filter(op => op.data.monthlyAnalysis)) {
    const data = source.data, info = data.monthlyAnalysis;
    for (const id of info.supersedes) {
      const prior = sourceEntities.get(id);
      if (!prior || prior.entity === source.entity || !prior.data.monthlyAnalysis || prior.data.monthlyAnalysis.channel !== info.channel || prior.data.monthlyAnalysis.visitMonth !== info.visitMonth || prior.data.monthlyAnalysis.supersedes.includes(source.entity)) throw new Error('每月分析修訂鏈不一致。');
    }
    const document = parseMonthlyAnalysisDocument(unb64(b.blobs[data.blob])), rows=document.stores;
    if(document.format==='dashu.visit/2' && document.period!==info.salesMonth) throw new Error('大樹 period 與銷量期別不一致。');
    if(document.format==='yq-alert-2' && (document.salesMonth!==info.salesMonth || document.visitMonth!==info.visitMonth)) throw new Error('分析原件月份與保存期別不一致。');
    if (rows.length !== info.assignments.length || rows.length !== data.rows || rows.some(row => analysisChannel(row.channel) !== info.channel)) throw new Error('每月分析原文與配對資料不一致。');
    const assigned = new Set();
    for (const match of info.assignments) if (match.storeId) {
      const head = seen.get(match.head);
      if (!head || head.type !== 'store' || head.entity !== match.storeId || head.deleted || head.data.csvIdentityPending || head.data.mergedInto || head.data.name !== match.name || (head.data.address || '') !== match.address || analysisStoreChannel(head.data) !== info.channel || assigned.has(match.storeId)) throw new Error('每月分析配對缺少正確門市依據。');
      assigned.add(match.storeId);
    }
  }
  const analysisAncestors = new Map();
  for (const source of b.ops.filter(op => op.data.monthlyAnalysis)) analysisAncestors.set(source.entity, source.data.monthlyAnalysis.supersedes);
  const analysisDegrees = new Map(), analysisChildren = new Map(), analysisQueue = [];
  for (const [id, parents] of analysisAncestors) {
    analysisDegrees.set(id, parents.length); if (!parents.length) analysisQueue.push(id);
    for (const parent of parents) { const list = analysisChildren.get(parent) || []; list.push(id); analysisChildren.set(parent, list); }
  }
  for (let i = 0; i < analysisQueue.length; i++) for (const child of analysisChildren.get(analysisQueue[i]) || []) { const degree = analysisDegrees.get(child) - 1; analysisDegrees.set(child, degree); if (!degree) analysisQueue.push(child); }
  if (analysisQueue.length !== analysisAncestors.size) throw new Error('每月分析修訂鏈形成循環。');
  validateAnalysisStoreCodes(b, sourceEntities, seen);
  validateMonthlyFeedbackSources(b, sourceEntities, seen);
  validateMonthlyTypedFeedbackSources(b, sourceEntities, seen);
  validateDashuFeedbackSources(b, sourceEntities, seen);
  return b;
}
export function merge(a, b) {
  validateBundle(a); validateBundle(b);
  if (a.vaultId !== b.vaultId) throw new Error('這是不同的資料庫，不能直接合併。');
  const all = new Map(a.ops.map(o => [o.id, o]));
  for (const o of b.ops) { if (all.has(o.id) && JSON.stringify(all.get(o.id)) !== JSON.stringify(o)) throw new Error('相同版本編號的內容不同，停止同步。'); all.set(o.id, o); }
  const purgedNotes = combineNotePurges(a,b);
  const ops = excludePurgedNoteOps([...all.values()],purgedNotes);
  const blobs = { ...a.blobs };
  for (const [id, data] of Object.entries(b.blobs)) { if (Object.hasOwn(blobs, id) && blobs[id] !== data) throw new Error('附件識別衝突。'); blobs[id] = data; }
  const needed=referencedBlobs([...ops,...purgedNotes.flatMap(r=>r.retained)]);
  for(const id of referencedBlobs([...all.values()].filter(op=>op.type==='visit'&&purgedNotes.some(r=>r.id===op.entity))))if(!needed.has(id))delete blobs[id];
  return validateBundle({ schema: Math.max(a.schema, b.schema), vaultId: a.vaultId, ops: ops.sort((x, y) => x.id.localeCompare(y.id)), blobs, ...(purgedNotes.length?{purgedNotes}:{}) });
}
export function project(b) {
  const groups = new Map(), superseded = new Set(b.ops.flatMap(o => o.parents));
  const purgedIds=new Set(notePurgeReceipts(b).map(r=>r.id));
  for (const o of b.ops) { if(o.type==='visit'&&purgedIds.has(o.entity))continue; const k = `${o.type}:${o.entity}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); }
  return [...groups.values()].map(versions => {
    const heads = versions.filter(o => !superseded.has(o.id)).sort((a, b) => a.id.localeCompare(b.id));
    const current = heads.find(o => !o.deleted) || heads[0];
    return { ...current.data, id: current.entity, type: current.type, deleted: current.deleted, conflict: heads.length > 1, heads, versions };
  });
}
// Literal, read-only search of current visit text. Offsets address UTF-16 text
// with DOM-style LF line endings; the original record and version stay intact.
export function searchStoreVisitText(visits, storeId, query, limit = 500) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('搜尋筆數上限須為非負整數。');
  const needle = String(query ?? '').trim(), matches = [];
  if (!needle) return { query: needle, matches, truncated: false };
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const ordered = visits.filter(visit => visit.type === 'visit' && visit.store === storeId && !visit.deleted && !visit.conflict)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id.localeCompare(a.id));
  for (const visit of ordered) {
    const text = String(visit.text ?? '').replace(/\r\n?/g, '\n');
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text))) {
      if (matches.length === limit) return { query: needle, matches, truncated: true };
      matches.push({ visitId: visit.id, headId: visit.heads?.[0]?.id || '', start: match.index, end: match.index + match[0].length, text: match[0], date: visit.date || '', source: visit.source || '' });
    }
  }
  return { query: needle, matches, truncated: false };
}
export function revision(type, entity, data, parents, device, deleted = false, attendance) {
  if (!validData(type, data)) throw new Error('欄位內容不完整或超過長度限制。');
  const op = { id: uuid(), type, entity, data: structuredClone(data), parents: [...parents], device, deleted, at: new Date().toISOString() };
  if (attendance !== undefined) {
    op.visitAttendance = structuredClone(attendance); op.at = attendance?.at;
    if (!validVisitAttendance(op)) throw new Error('拜訪確認資料不完整或與紀錄不符。');
  }
  return op;
}
// Trash and restore append revisions. Only explicit 30-day trash markers
// authorize expiry; analysis evidence survives separately from recoverable notes.
export function visitTrashState(visit, now = Date.now()) {
  if (visit?.type !== 'visit' || !visit.deleted || visit.conflict || visit.heads?.length !== 1 || !visit.heads[0].deleted) return null;
  const removed = Date.parse(visit.heads[0].at), time = typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(removed) || !Number.isFinite(time)) return { removedAt: null, protectedUntil: null, daysRemaining: null };
  const until = removed + 30 * 86400000;
  return { removedAt: new Date(removed).toISOString(), protectedUntil: new Date(until).toISOString(), daysRemaining: Math.max(0, Math.ceil((until - time) / 86400000)) };
}
export function applyVisitTrashAction(bundle, { visitId, action, expectedHeads }, device) {
  validateBundle(bundle);
  if (!['trash', 'restore'].includes(action)) throw new Error('不支援的筆記回收桶操作。');
  const visit = project(bundle).find(row => row.type === 'visit' && row.id === visitId);
  if (!visit || visit.conflict || visit.heads.length !== 1) throw new Error('筆記不存在或有版本衝突，請先核對；本次沒有變更。');
  if (!Array.isArray(expectedHeads) || expectedHeads.length !== 1 || expectedHeads[0] !== visit.heads[0].id) throw new Error('筆記已有新版本，請重新開啟核對；本次沒有變更。');
  if ((action === 'trash' && visit.deleted) || (action === 'restore' && !visit.deleted)) throw new Error('筆記狀態已變更，請重新開啟核對。');
  const next = structuredClone(bundle); next.schema = Math.max(2,bundle.schema);
  const op=revision('visit', visitId, visit.heads[0].data, expectedHeads, device, action === 'trash');
  if(action==='trash')op.trashRetentionDays=30;
  next.ops.push(op);
  return validateBundle(next);
}
// Display-only device safety summary. No timestamps, writes, or inferred Mac receipts.
// drafts includes reminderDrafts; all drafts are device-only, outside the shared bundle.
export function dataProtectionStatus({ weekly, local, online = true, checked = false, readIssue = null, backupConfiguredHere } = {}) {
  const formalVersion = weekly?.sourceVersion > 0 ? weekly.sourceVersion : null;
  const protection = weekly?.protection;
  const snapshot = protection?.syncSnapshot;
  const backup = weekly?.lastSuccess;
  const recovery = protection?.recoveryPackage;
  const covers = (version, matches = true) => formalVersion !== null && version === formalVersion && matches;
  const stageMatches = covers(weekly?.stage?.sourceVersion, weekly?.stage?.sourceSha256 === weekly?.sourceSha256);
  const backupMatches = covers(backup?.sourceVersion, backup?.sourceSha256 === weekly?.sourceSha256);
  const recoveryMatches = covers(recovery?.version, recovery?.matchesFormal === true);
  const unsynced = local?.dirty || formalVersion !== null && local?.lastSync && local.serverVersion !== formalVersion;
  const hint = !local ? '請打開 App 並解鎖，以查看資料與備份狀態。' :
    !local.paired ? '這台裝置尚未配對。連接 Mac 並同步後可查看狀態。' :
    readIssue === 'pairing' ? 'Mac 無法確認這台裝置的配對。請開啟連線檢查。' :
    readIssue === 'maintenance' ? 'Mac 暫時無法提供備份狀態。請等服務恢復後再檢查。' :
    readIssue === 'response' ? 'Mac 的備份狀態暫時無法核對。請開啟連線檢查。' :
    !online ? '無法連線到 Mac。請確認 Mac 已開啟、此裝置在線，再同步。' :
    (unsynced || formalVersion !== null && !local.lastSync) ? '這台裝置與 Mac 的資料有落差。請按「同步」。' :
    weekly?.status === 'failed' ? '每週備份發生錯誤。請查看下方備份詳情。' :
    weekly?.status === 'unconfigured' ? '每週新密碼備份尚未設定。請在下方啟用。' :
    weekly?.config && !backupMatches && !stageMatches && backupConfiguredHere === false ?
      '請打開已設定每週備份的 App，解鎖、保持前景並完成同步。' :
    weekly?.config && !backupMatches && !stageMatches ?
      '請讓已設定每週備份的 App 保持開啟、解鎖並完成同步，好讓 App 準備最新副本。' :
    weekly?.due && stageMatches ? '最新副本已備妥，等待 Mac 完成本週備份。' :
    !backupMatches && stageMatches ? '最新加密副本已備妥，等待下次每週備份。' :
    backupMatches && !recoveryMatches ? '最新資料已完成每週備份，完整復原包仍待整合。' : '';
  const waiting = checked ? '尚無可核對的紀錄' : '等待 Mac 確認';
  const coverage = (present, matches) => !present ? waiting :
    !online ? '上次查到的版本' : matches ? '涵蓋目前正式資料' : '與目前正式資料有落差';
  return {
    hint,
    rows: [
      { version: formalVersion, at: protection?.formalAt, note: formalVersion ?
        online ? 'Mac 已收到的正式紀錄' : '上次查到的版本' : waiting },
      { version: snapshot?.version, at: snapshot?.at, note: coverage(snapshot, covers(snapshot?.version)) },
      { version: backup?.sourceVersion, at: backup?.at, note: coverage(backup, backupMatches) },
      { version: recovery?.version, at: recovery?.at, backupSavedAt: recovery?.backupSavedAt, programVersion: recovery?.programVersion, note: coverage(recovery, recoveryMatches) },
    ],
  };
}

export function dataSafetySummary(input = {}) {
  const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
  const localState = ['saved', 'saving', 'failed'].includes(input.localState) ? input.localState : 'unknown';
  const local = { saved: '本機已保存', saving: '本機保存中', failed: '本機保存失敗', unknown: '本機保存尚待確認' }[localState];
  const pending = count(input.pending?.count), unknownPending = input.pending?.unknown === true;
  const waiting = input.dirty === true || pending > 0 || unknownPending;
  const acknowledged = typeof input.lastSync === 'string' && Number.isFinite(Date.parse(input.lastSync));
  const conflicts = count(input.conflicts), reminderDrafts = count(input.reminderDrafts), drafts = Math.max(count(input.drafts), reminderDrafts);
  const issues = [];
  const mac = input.syncing ? '正在與 Mac 交換' : !input.paired ? '尚未配對 Mac' : input.syncError ? '本次同步未完成' : waiting
    ? unknownPending ? '等待 Mac，數量待確認' : pending ? `${pending} 項等待 Mac` : '等待 Mac 確認'
    : acknowledged ? 'Mac 已確認收到正式紀錄' : 'Mac 尚無成功確認';
  let state = 'healthy', title = 'Mac 已確認收到';
  if (localState === 'failed') { state = 'warning'; title = '本機保存失敗'; }
  else if (localState === 'unknown') { state = 'unknown'; title = '保存狀態待確認'; }
  else if (localState === 'saving') { state = 'pending'; title = '正在保存本機'; }
  else if (conflicts) { state = 'action'; title = `${conflicts} 筆衝突待核對`; }
  else if (input.syncError && !input.syncing) { state = 'warning'; title = '同步尚未完成'; }
  else if (input.backupWarning) { state = 'warning'; title = '備份需要檢查'; }
  else if (input.syncing) { state = 'syncing'; title = '正在同步'; }
  else if (!input.paired) { state = 'action'; title = '需要配對 Mac'; }
  else if (waiting) { state = 'pending'; title = '等待 Mac 確認'; }
  else if (!acknowledged) { state = 'pending'; title = '尚無成功同步確認'; }
  if (conflicts && !title.includes('衝突')) issues.push(`${conflicts} 筆衝突待核對`);
  if (input.backupWarning && title !== '備份需要檢查') issues.push('備份需檢查');
  if (input.syncError && input.syncing) issues.push('上次同步未完成');
  if (drafts) issues.push(drafts === reminderDrafts ? `提醒草稿 ${drafts} 份僅本機` : `草稿 ${drafts} 份僅本機${reminderDrafts ? `（提醒 ${reminderDrafts} 份）` : ''}`);
  return { state, title, detail: [local, mac, ...issues].join(' · ') };
}
export function readonlyHealthAudit(input) {
  const now = Number.isFinite(input.now) ? input.now : Date.now(), week = 7 * 24 * 60 * 60 * 1000;
  const age = value => { const time = Date.parse(value || ''); return Number.isFinite(time) ? now - time : null; };
  const checks = [];
  if (input.pendingUnknown) checks.push({ code: 'pending-unknown', level: 'warning', text: '待同步數量尚未建立精確基準；完成一次同步後即可精確計算。' });
  else if (input.pendingCount > 0) checks.push({ code: 'pending', level: 'action', text: `${input.pendingCount} 筆資料等待 Mac 確認。` });
  else checks.push({ code: 'pending', level: 'ok', text: '沒有資料等待 Mac 確認。' });
  checks.push(input.conflicts > 0 ? { code: 'conflicts', level: 'action', text: `${input.conflicts} 筆同步衝突待核對。` } : { code: 'conflicts', level: 'ok', text: '沒有待核對衝突。' });
  checks.push(input.identityPending > 0 ? { code: 'identity', level: 'action', text: `${input.identityPending} 間門市身分待確認。` } : { code: 'identity', level: 'ok', text: '沒有門市身分待確認。' });
  const syncAge = age(input.lastSync);
  checks.push(syncAge === null ? { code: 'sync-age', level: 'warning', text: '這台裝置尚未完成成功同步。' } : syncAge > week ? { code: 'sync-age', level: 'warning', text: '最近成功同步已超過 7 天。' } : { code: 'sync-age', level: 'ok', text: '最近 7 天內曾成功同步。' });
  // The caller only supplies weekly state after checking its vault identity.
  // Manual exports, scheduled Mac files and off-device copies remain distinct.
  const weekly = input.weeklyBackup && input.weeklyBackup.status !== 'unconfigured'
    && (input.weeklyBackup.config || ['ready', 'success', 'waiting-current-copy', 'failed'].includes(input.weeklyBackup.status)) ? input.weeklyBackup : null;
  const weeklyAge = weekly?.lastSuccess ? age(weekly.lastSuccess.at) : null;
  const sameWeeklyConfig = !weekly?.config?.id || !weekly?.lastSuccess?.configId || weekly.config.id === weekly.lastSuccess.configId;
  const recentWeekly = !!weekly && sameWeeklyConfig && weekly.status !== 'failed' && weeklyAge !== null && weeklyAge >= 0 && weeklyAge <= week;
  const backupAge = age(input.lastBackup);
  const manualBackup = backupAge === null ? { code: 'backup-age', level: 'warning', text: '這台裝置尚無由 App 匯出加密備份的紀錄。' } : backupAge > week ? { code: 'backup-age', level: 'warning', text: '最近由 App 匯出加密備份已超過 7 天。' } : { code: 'backup-age', level: 'ok', text: '最近 7 天內曾由 App 匯出加密備份。' };
  if (recentWeekly && manualBackup.level === 'warning') {
    manualBackup.level = 'info';
    manualBackup.text = '手動匯出為選用功能。最近 7 天內已有自動備份成功紀錄。';
  }
  checks.push(manualBackup);
  if (weekly) {
    let level = 'ok', text;
    if (weekly.status === 'failed') { level = 'warning'; text = '每週自動備份最近一次失敗，請查看失敗原因；先前成功紀錄不代表本次已完成。'; }
    else if (!sameWeeklyConfig || !weekly.lastSuccess) { level = 'warning'; text = '目前每週自動備份設定尚無成功保存紀錄，等待可執行時補做。'; }
    else if (weeklyAge === null || weeklyAge < 0) { level = 'warning'; text = '每週自動備份成功時間不正確或晚於目前時間，尚無法確認最近備份。'; }
    else if (weeklyAge > week) { level = 'warning'; text = '最近成功的每週自動備份已超過 7 天，請查看服務與補做狀態。'; }
    else if (weekly.due === true || (weekly.status === 'waiting-current-copy' && weekly.due !== false)) { level = 'warning'; text = '本次每週自動備份已到期，等待最新正式資料加密後補做；先前成功備份仍保留。'; }
    else {
      const lastVersion = weekly.lastSuccess.sourceVersion, versionKnown = Number.isSafeInteger(lastVersion) && lastVersion >= 0;
      text = `最近 7 天內每週自動備份已在 Mac 保存成功${versionKnown ? `（資料版本 ${lastVersion}）` : ''}。`;
      if (versionKnown && Number.isSafeInteger(weekly.sourceVersion) && weekly.sourceVersion > lastVersion) {
        level = 'info'; text += `Mac 目前版本 ${weekly.sourceVersion} 較新，等待下一次排程；最近成功備份尚未涵蓋此版本。`;
      }
    }
    const critical = weekly.status === 'failed' || (sameWeeklyConfig && weeklyAge > week);
    checks.push({ code: 'weekly-backup', level, critical, text: text + ' Mac 上的保存不等於離機備份。未同步的手機資料不包含在內。' });
    const pack = weekly.protection?.recoveryPackage;
    if (input.offline) {
      checks.push({ code: 'external-copy', level: 'info', text: '目前無法連線核對外接碟副本。連回 Mac 後再檢查。' });
    } else if (pack?.version > 0) {
      const copy = weekly.protection.externalCopy;
      const message = copy === 'verified' ? '外接碟副本已通過 SHA-256 核對。' :
        copy === 'blocked' ? '外接碟複製或核對受阻，請檢查磁碟空間與存取權限。' :
        copy === 'waiting-drive' ? '尚未確認離機副本。請接上備份外接碟，等待自動複製與核對。' :
        '尚未取得相符的外接碟核對紀錄。請接上備份外接碟，稍後重新檢查。';
      checks.push({ code: 'external-copy', level: copy === 'verified' ? 'ok' : 'warning',
        text: `完整復原包（資料 ${pack.version}）· ${message}` });
    }
  }
  if (!input.macVersion) checks.push({ code: 'program', level: 'info', text: 'Mac 程式版本尚待連線確認。' });
  else checks.push(input.macVersion === input.appVersion ? { code: 'program', level: 'ok', text: `本機與 Mac 程式版本一致（v${input.appVersion}）。` } : { code: 'program', level: 'warning', text: `版本不一致：本機 v${input.appVersion}，Mac v${input.macVersion}。` });
  const attention = checks.filter(check => ['action', 'warning'].includes(check.level)).length;
  return { checkedAt: new Date(now).toISOString(), attention, state: attention ? 'attention' : checks.some(check => check.level === 'info') ? 'partial' : 'healthy', checks };
}
export async function hashBytes(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join(''); }

const backupTypeCounts = () => Object.fromEntries(types.map(type => [type, 0]));
function backupCounts(bundle, records) {
  const entities = backupTypeCounts(), active = backupTypeCounts(), deleted = backupTypeCounts();
  for (const record of records) { entities[record.type]++; (record.deleted ? deleted : active)[record.type]++; }
  return { entities, active, deleted, conflicts: records.filter(record => record.conflict).length, revisions: bundle?.ops.length || 0, blobs: Object.keys(bundle?.blobs || {}).length };
}
function backupReferenceWarnings(bundle) {
  const known = new Set(noteEvidenceOps(bundle).map(op => JSON.stringify([op.type, op.entity]))), revisions = new Map(noteEvidenceOps(bundle).map(op => [op.id, op])), missing = new Map();
  for (const op of bundle.ops) {
    const references = op.type === 'visit' ? [['store', op.data.store], ...op.data.people.map(id => ['person', id]), ...op.data.topics.map(id => ['topic', id])]
      : op.type === 'person' && op.data.sameAs ? [['person', op.data.sameAs]]
      : op.type === 'store' && op.data.mergedInto ? [['store', op.data.mergedInto]] : [];
    if (op.data.supervision) references.push(['person', op.data.supervision.personId]);
    if (op.type === 'store') for (const relation of op.data.preVisitInsightRelations || []) for (const member of relation.members) {
      references.push(['store', member.storeId]);
      if (!bundle.ops.some(other => other.type === 'store' && other.entity === member.storeId && other.data.preVisitInsights?.entries.some(entry => insightEntryKey(entry) === insightEntryKey(member.entry)))) {
        const id = JSON.stringify(['relation-card', op.entity, relation.id, member.storeId]);
        if (!missing.has(id)) missing.set(id, { code: 'missing-insight-relation-card', type: 'store', entity: op.entity, targetType: 'store', targetId: member.storeId, revisionIds: [] });
        if (!missing.get(id).revisionIds.includes(op.id)) missing.get(id).revisionIds.push(op.id);
      }
    }
    if (op.type === 'store') for (const entry of [...(op.data.preVisitInsights?.entries || []), ...(op.data.preVisitInsightReviews || []).map(event => event.entry), ...(op.data.preVisitInsightRelations || []).flatMap(relation => relation.members.map(member => member.entry))]) for (const source of entry.evidence) {
      references.push(['store', source.storeId], ['visit', source.visitId]);
      const revision = revisions.get(source.revisionId);
      if (!revision || revision.type !== 'visit' || revision.entity !== source.visitId || revision.data.store !== source.storeId) {
        const id = JSON.stringify(['insight-revision', op.entity, source.storeId, source.visitId, source.revisionId]);
        if (!missing.has(id)) missing.set(id, { code: 'missing-insight-source-revision', type: 'store', entity: op.entity, targetType: 'visit', targetId: source.visitId, sourceRevisionId: source.revisionId, revisionIds: [] });
        if (!missing.get(id).revisionIds.includes(op.id)) missing.get(id).revisionIds.push(op.id);
      }
    }
    for (const [targetType, targetId] of references) {
      if (known.has(JSON.stringify([targetType, targetId]))) continue;
      const id = JSON.stringify([op.type, op.entity, targetType, targetId]);
      if (!missing.has(id)) missing.set(id, { code: 'missing-reference', type: op.type, entity: op.entity, targetType, targetId, revisionIds: [] });
      const warning = missing.get(id);
      if (!warning.revisionIds.includes(op.id)) warning.revisionIds.push(op.id);
    }
  }
  return [...missing.values()].sort((a, b) => JSON.stringify([a.type, a.entity, a.targetType, a.targetId]).localeCompare(JSON.stringify([b.type, b.entity, b.targetType, b.targetId])));
}
function freezeBackupPlan(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value); for (const child of Object.values(value)) freezeBackupPlan(child, seen);
  return Object.freeze(value);
}
// Read-only planning: no new revision IDs, writes, source repairs or automatic resolutions.
// The caller must separately validate the encrypted envelope/session and obtain confirmation,
// then revalidate this plan against the still-current local revision before committing it.
export async function planBackupImport(currentBundle, incomingBundle) {
  const incoming = structuredClone(incomingBundle), current = currentBundle == null ? null : structuredClone(currentBundle);
  validateBundle(incoming); if (current) validateBundle(current);
  const bundle = current ? merge(current, incoming) : incoming;
  if (enc.encode(JSON.stringify(bundle)).length > MAX_BYTES) throw new Error('合併後資料超過容量上限；尚未寫入任何資料。');
  for (const [id, encoded] of Object.entries(bundle.blobs)) {
    let bytes; try { bytes = unb64(encoded); } catch { throw new Error('備份附件或原始 CSV 的編碼損毀；尚未寫入任何資料。'); }
    if (await hashBytes(bytes) !== id) throw new Error('備份附件或原始 CSV 的內容與識別不符；尚未寫入任何資料。');
  }
  const beforeRecords = current ? project(current) : [], incomingRecords = project(incoming), afterRecords = project(bundle);
  const recordKey = record => JSON.stringify([record.type, record.id]);
  const beforeByKey = new Map(beforeRecords.map(record => [recordKey(record), record]));
  const existingOps = new Set((current?.ops || []).map(op => op.id));
  const addedOps = bundle.ops.filter(op => !existingOps.has(op.id));
  const attendanceOps = ops => ops.flatMap(op => { const attendance = visitAttendanceEvidence(op); return attendance ? [{ ...op, visitAttendance: attendance }] : []; });
  const beforeAttendance = attendanceOps(noteAttendanceOps(current)), afterAttendance = attendanceOps(noteAttendanceOps(bundle));
  const attendanceDay = op => JSON.stringify([op.visitAttendance.store, op.visitAttendance.date]);
  const beforeAttendanceDays = new Set(beforeAttendance.map(attendanceDay)), afterAttendanceDays = new Set(afterAttendance.map(attendanceDay));
  const addedAttendanceByEntity = new Map();
  for (const op of attendanceOps(addedOps)) {
    const key = JSON.stringify([op.type, op.entity]);
    if (!addedAttendanceByEntity.has(key)) addedAttendanceByEntity.set(key, []);
    addedAttendanceByEntity.get(key).push(op);
  }
  const affected = new Set(addedOps.map(op => JSON.stringify([op.type, op.entity])));
  const newEntities = backupTypeCounts(), changes = [];
  let changedExistingEntities = 0, historyOnlyEntities = 0, newConflicts = 0, resolvedConflicts = 0, movedToTrash = 0, revived = 0;
  for (const after of afterRecords) {
    const key = recordKey(after), before = beforeByKey.get(key);
    if (!before) newEntities[after.type]++;
    if (after.conflict && !before?.conflict) newConflicts++;
    if (before?.conflict && !after.conflict) resolvedConflicts++;
    if (before && !before.deleted && after.deleted) movedToTrash++;
    if (before?.deleted && !after.deleted) revived++;
    if (!affected.has(key)) continue;
    const beforeHeads = before?.heads || [], afterHeads = after.heads;
    const headsChanged = JSON.stringify(beforeHeads.map(op => op.id)) !== JSON.stringify(afterHeads.map(op => op.id));
    const kind = !before ? 'added' : headsChanged ? 'heads-changed' : 'history-only';
    if (before && headsChanged) changedExistingEntities++;
    if (kind === 'history-only') historyOnlyEntities++;
    changes.push({ type: after.type, entity: after.id, kind, beforeHeads, afterHeads, beforeDeleted: before?.deleted || false, afterDeleted: after.deleted, beforeConflict: before?.conflict || false, afterConflict: after.conflict, addedVisitAttendance: addedAttendanceByEntity.get(key) || [] });
  }
  const previousPurges = new Set(notePurgeReceipts(current).map(receipt => receipt.id));
  const addedPurges = notePurgeReceipts(bundle).filter(receipt => !previousPurges.has(receipt.id));
  for (const receipt of addedPurges) {
    const before = beforeByKey.get(JSON.stringify(['visit', receipt.id]));
    changes.push({type:'visit', entity:receipt.id, kind:'permanent-removal', beforeHeads:before?.heads || [], afterHeads:[], beforeDeleted:before?.deleted || false, afterDeleted:true, beforeConflict:before?.conflict || false, afterConflict:false, addedVisitAttendance:[], purge:{deletedAt:receipt.deletedAt,purgedAt:receipt.purgedAt,storeId:receipt.storeId}});
  }
  changes.sort((a, b) => JSON.stringify([a.type, a.entity]).localeCompare(JSON.stringify([b.type, b.entity])));
  const before = backupCounts(current, beforeRecords), after = backupCounts(bundle, afterRecords);
  const newBlobs = Object.keys(bundle.blobs).filter(id => !Object.hasOwn(current?.blobs || {}, id)).length;
  const summary = {
    mode: current ? 'merge' : 'restore', hasChanges: !current || addedOps.length > 0 || newBlobs > 0 || bundle.schema !== current.schema || JSON.stringify(notePurgeReceipts(bundle)) !== JSON.stringify(notePurgeReceipts(current)),
    before, incoming: backupCounts(incoming, incomingRecords), after,
    addedRevisions: addedOps.length, identicalRevisions: incoming.ops.filter(op=>existingOps.has(op.id)).length, permanentlyRemovedNotes: addedPurges.length, totalPermanentlyRemovedNotes: notePurgeReceipts(bundle).length, newBlobs, newEntities,
    changedExistingEntities, historyOnlyEntities, conflictsBefore: before.conflicts, conflictsAfter: after.conflicts,
    visitAttendance: { beforeMarks: beforeAttendance.length, afterMarks: afterAttendance.length, addedMarks: afterAttendance.length - beforeAttendance.length, beforeDays: beforeAttendanceDays.size, afterDays: afterAttendanceDays.size, addedDays: [...afterAttendanceDays].filter(day => !beforeAttendanceDays.has(day)).length },
    newConflicts, resolvedConflicts, movedToTrash, revived, warnings: backupReferenceWarnings(bundle)
  };
  return freezeBackupPlan({ bundle, summary, changes });
}

// Independent recovery export: keep the complete bundle and vault identity unchanged.
// A fresh salt/key belongs only to this file, never to the paired live database.
export async function createRecoveryBackup(bundle, password, confirmation) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) throw new Error('新備份密碼需為 12 至 1024 個字元。');
  if (password !== confirmation) throw new Error('兩次新密碼不同。');
  const copy = structuredClone(bundle), original = JSON.stringify(copy);
  const plan = await planBackupImport(null, copy); // Includes source/attachment hashes.
  const recoveryMeta = { ...newMeta(), vaultId: copy.vaultId };
  let recoveryKey;
  try {
    recoveryKey = await derive(password, recoveryMeta);
    password = confirmation = '';
    const envelope = await seal(copy, recoveryKey, recoveryMeta);
    if (JSON.stringify(await unseal(envelope, recoveryKey)) !== original) throw new Error('新備份完整性驗證失敗；未產生下載。');
    const text = JSON.stringify({ format: 'pharmacy-backup-1', envelope });
    return { text, sha256: await hashBytes(enc.encode(text)), summary: plan.summary.incoming, warnings: plan.summary.warnings.length };
  } finally { password = confirmation = ''; recoveryKey = null; }
}

function weeklyRecoveryMeta(value) {
  let salt;
  try { salt = typeof value?.salt === 'string' ? unb64(value.salt) : null; } catch {}
  if (!value || typeof value.vaultId !== 'string' || !value.vaultId || value.vaultId.length > 100 || value.iterations !== ITERATIONS || salt?.length !== 16 || b64(salt) !== value.salt) throw new Error('每週備份的加密設定不正確。');
  return { vaultId: value.vaultId, salt: value.salt, iterations: value.iterations };
}
function weeklyRecoveryKey(key) {
  if (typeof CryptoKey === 'undefined' || !(key instanceof CryptoKey) || key.type !== 'secret' || key.extractable !== false || key.algorithm?.name !== 'AES-GCM' || key.algorithm.length !== 256 || !key.usages.includes('encrypt') || !key.usages.includes('decrypt')) throw new Error('每週備份需要此裝置安全保存的備份金鑰，請重新驗證備份密碼。');
  return key;
}
function separateWeeklyRecoveryMeta(source, backup) {
  if (source.vaultId !== backup.vaultId) throw new Error('這份復原備份屬於不同資料庫；每週備份設定未變更。');
  if (source.salt === backup.salt) throw new Error('請選取使用新備份密碼另存的復原備份，不能沿用正式資料庫的加密設定。');
}
// Prove the privately entered password against an existing recovery file. Only
// its nonextractable key and public encryption metadata leave this function.
export async function setupWeeklyRecovery(proofText, password, sourceMeta) {
  let key;
  try {
    if (typeof proofText !== 'string' || proofText.length > MAX_BACKUP_FILE_BYTES || enc.encode(proofText).length > MAX_BACKUP_FILE_BYTES) throw new Error('復原備份超過此版可讀取的大小。');
    if (typeof password !== 'string' || !password.length || password.length > 1024) throw new Error('請自行輸入這份復原備份的密碼。');
    const source = weeklyRecoveryMeta(sourceMeta);
    let proof;
    try { proof = JSON.parse(proofText); } catch { throw new Error('復原備份不是有效的 JSON 檔案。'); }
    if (proof?.format !== 'pharmacy-backup-1') throw new Error('請選取已驗證的新密碼復原備份。');
    checkEnvelope(proof.envelope);
    const meta = weeklyRecoveryMeta(proof.envelope);
    separateWeeklyRecoveryMeta(source, meta);
    key = weeklyRecoveryKey(await derive(password, meta));
    password = '';
    const bundle = validateBundle(await unseal(proof.envelope, key));
    if (bundle.vaultId !== meta.vaultId) throw new Error('復原備份內容與資料庫身分不符。');
    await planBackupImport(null, bundle);
    return { key, meta, proofSha256: await hashBytes(enc.encode(proofText)) };
  } finally { password = ''; key = null; }
}
// Encrypt precisely the shared snapshot supplied by the caller. Device payloads,
// drafts, pairing tokens and database writes are deliberately outside this API.
export async function prepareWeeklyRecovery(sourceEnvelope, sourceKey, backupConfig) {
  const source = structuredClone(sourceEnvelope), meta = weeklyRecoveryMeta(backupConfig?.meta), key = weeklyRecoveryKey(backupConfig?.key);
  checkEnvelope(source);
  separateWeeklyRecoveryMeta(weeklyRecoveryMeta(source), meta);
  weeklyRecoveryKey(sourceKey);
  const bundle = validateBundle(await unseal(source, sourceKey));
  if (bundle.vaultId !== source.vaultId) throw new Error('來源快照內容與資料庫身分不符。');
  const original = JSON.stringify(bundle), plan = await planBackupImport(null, bundle);
  const envelope = await seal(bundle, key, meta);
  if (JSON.stringify(await unseal(envelope, key)) !== original) throw new Error('每週備份完整性驗證失敗；尚未交付保存。');
  return { envelope, sha256: await hashBytes(enc.encode(JSON.stringify({ format: 'pharmacy-backup-1', envelope }))), summary: plan.summary.incoming, warnings: plan.summary.warnings.length };
}

// Nearby-store calculations are read-only. Map viewports and opaque place IDs are
// not coordinates of a store, and must never be guessed into distance rankings.
export function mobileLocationDevice(nav = {}) {
  return /iPhone|iPad|iPod|Android/i.test(nav.userAgent || '') ||
    (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}
export function validCoordinates(latitude, longitude) {
  return typeof latitude === 'number' && typeof longitude === 'number' &&
    Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}
export function distanceMeters(a, b) {
  const rad = Math.PI / 180, dlat = (b.latitude - a.latitude) * rad, dlon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dlon / 2) ** 2;
  return 6371008.8 * 2 * Math.atan2(Math.sqrt(Math.min(1, Math.max(0, h))), Math.sqrt(Math.max(0, 1 - h)));
}
export function mapCoordinates(value) {
  let url; try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['www.google.com', 'maps.google.com', 'www.google.com.tw', 'maps.google.com.tw'].includes(url.hostname)) return null;
  if (!url.hostname.startsWith('maps.') && !/^\/maps(?:\/|$)/.test(url.pathname)) return null;
  let text; try { text = decodeURIComponent(url.pathname + url.search + url.hash); } catch { return null; }
  const points = [...text.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=[!&#/?]|$)/g)]
    .map(m => ({ latitude: Number(m[1]), longitude: Number(m[2]) }));
  // Coordinate-only /maps/search/lat,lng is an explicit pin, not a camera viewport.
  const searchPin = decodeURIComponent(url.pathname).match(/^\/maps\/search\/(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:\/data=|\/?$)/);
  if (searchPin) points.push({ latitude: Number(searchPin[1]), longitude: Number(searchPin[2]) });
  {
    // Check every explicit pin; conflicting pins must not silently win by precedence.
    for (const field of ['query', 'q']) {
      const m = (url.searchParams.get(field) || '').trim().match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
      if (m) points.push({ latitude: Number(m[1]), longitude: Number(m[2]) });
    }
  }
  if (!points.length || points.some(p => !validCoordinates(p.latitude, p.longitude)) || points.some(p => distanceMeters(points[0], p) > 25)) return null;
  return points[0];
}
function originalStoreCoordinates(store) {
  const direct = mapCoordinates(store.mapUrl || '');
  if (direct) return direct;
  const points = [];
  for (const source of store.csvSources || []) {
    for (let i = 0; i < (source.headers || []).length; i++) {
      if (!/^(網址|地圖網址|google\s*maps(?:\s*網址)?|url|map\s*url)$/i.test(source.headers[i].trim())) continue;
      const p = mapCoordinates(source.cells?.[i] || ''); if (p) points.push(p);
    }
  }
  if (!points.length || points.some(p => distanceMeters(points[0], p) > 25)) return null;
  return points[0];
}
function validNearbyCoordinate(v) {
  return plain(v) && Object.keys(v).length===8 && v.format==='pharmacy-nearby-coordinate-1' && str(v.storeId,100) && !!v.storeId && str(v.basis,2097152) && !!v.basis && str(v.googleName,500) && !!v.googleName.trim() && str(v.address,2000) && str(v.checkedAt,40) && Number.isFinite(Date.parse(v.checkedAt)) && str(v.mapUrl,2000) && !!mapCoordinates(v.mapUrl) && typeof v.featureId==='string' && !!v.featureId && coordinateFeature(v.mapUrl)===v.featureId;
}
// Independent, immutable map evidence; never writes back to store/note/person data.
export function nearbyCoordinateBasis(store) {
  return JSON.stringify({name:store.name || '',address:store.address || '',mapUrl:store.mapUrl || '',urls:nearbyStoreURLs(store)});
}
function nearbyStoreURLs(store) {
  return [...new Set([store.mapUrl, ...(store.csvSources || []).flatMap(source => (source.headers || []).flatMap((h,i) => /^(網址|地圖網址|google\s*maps(?:\s*網址)?|url|map\s*url)$/i.test(h.trim()) ? [source.cells?.[i]] : []))].filter(Boolean))].sort();
}
function nearbyStoreFeature(store) {
  const ids=[...new Set(nearbyStoreURLs(store).map(coordinateFeature).filter(Boolean))];
  return ids.length===1 ? ids[0] : '';
}
export function nearbyCoordinateEvidence(bundle) {
  return bundle.ops.filter(op=>op.type==='source' && !op.deleted && op.data.nearbyCoordinate?.format==='pharmacy-nearby-coordinate-1').flatMap(op=>{
    const v=op.data.nearbyCoordinate;
    try {
      if(JSON.stringify(JSON.parse(dec.decode(unb64(bundle.blobs[op.data.blob]))))!==JSON.stringify(v))return [];
      return [v];
    } catch { return []; }
  });
}
export function storeCoordinates(store, evidence=[]) {
  if(store.deleted || store.conflict || store.mergedInto || store.csvIdentityPending)return null;
  const points=evidence.filter(v=>v.storeId===store.id && v.basis===nearbyCoordinateBasis(store) && v.featureId===nearbyStoreFeature(store) && coordinateFeature(v.mapUrl)===v.featureId).map(v=>mapCoordinates(v.mapUrl)).filter(Boolean);
  const original=originalStoreCoordinates(store);
  if(original)points.unshift(original);
  if(!points.length || points.some(p=>distanceMeters(points[0],p)>25))return null;
  return points[0];
}
export function planNearbyCoordinates(bundle,input,nameConfirmations=[]) {
  validateBundle(bundle);
  if(!Array.isArray(nameConfirmations) || nameConfirmations.some(key=>typeof key!=='string'))throw new Error('名稱核對狀態不正確，請重新預覽。');
  const items=validateCoordinateReview(input), stores=project(bundle).filter(s=>s.type==='store' && !s.deleted && !s.mergedInto);
  const changes=[],skipped=[],nameReviews=[],evidence=nearbyCoordinateEvidence(bundle);
  for(const item of items) {
    const matches=stores.filter(s=>nearbyStoreFeature(s)===item.featureId);
    if(matches.length!==1){skipped.push({name:item.googleName,reason:'地點識別未唯一對應門市，需核對'});continue;}
    const store=matches[0];
    const originalNames=[store.name,...(store.csvAliases || []),...(store.csvSources || []).flatMap(source=>(source.headers || []).flatMap((h,i)=>/^(標題|名稱|門市名稱|name|title)$/i.test(h.trim())?[source.cells?.[i]]:[]))].filter(Boolean).map(n=>n.trim());
    let reason='';
    if(store.conflict || store.csvIdentityPending)reason='版本衝突或身分待確認';
    else if(!item.sourceNames.includes(store.name))reason='目前名稱缺少核對依據，需重新準備檔案';
    else if(store.address?.trim() && (splitTaiwanAddress(store.address)?.address || store.address.trim())!==(splitTaiwanAddress(item.address)?.address || item.address.trim()))reason='現有地址與公開地址不一致，需核對';
    const old=storeCoordinates(store,evidence);
    if(!reason && old)reason=distanceMeters(old,item.point)<=25?'已有可靠座標，不需新增':'現有座標與補查結果不一致';
    if(!reason && nearbyStoreURLs(store).some(u=>mapCoordinates(u) && distanceMeters(mapCoordinates(u),item.point)>25))reason='原始來源座標不一致，需核對';
    if(reason){skipped.push({name:store.name,reason});continue;}
    const basis=nearbyCoordinateBasis(store), reviewKey=JSON.stringify([store.id,basis,item.mapUrl,item.googleName,item.address,item.checkedAt]);
    const manualNameConfirmation=!originalNames.includes(item.googleName.trim());
    if(manualNameConfirmation && !item.address.trim()){skipped.push({name:store.name,reason:'公開名稱變動且未提供地址，不能人工放行'});continue;}
    if(manualNameConfirmation){
      const confirmed=nameConfirmations.includes(reviewKey);
      nameReviews.push({id:store.id,name:store.name,googleName:item.googleName,address:item.address,featureId:item.featureId,mapUrl:item.mapUrl,reviewKey,confirmed});
      if(!confirmed){skipped.push({name:store.name,reason:'公開名稱已變動，等待人工勾選同店確認'});continue;}
    }
    changes.push({id:store.id,name:store.name,googleName:item.googleName,basis,featureId:item.featureId,before:store.mapUrl || '',after:item.mapUrl,point:item.point,address:item.address,checkedAt:item.checkedAt,manualNameConfirmation});
  }
  return {vaultId:bundle.vaultId,changes,skipped,nameReviews};
}
export async function applyNearbyCoordinates(bundle,input,expected,device,nameConfirmations=[]) {
  const plan=planNearbyCoordinates(bundle,input,nameConfirmations);
  if(JSON.stringify(plan)!==JSON.stringify(expected))throw new Error('資料或補查結果已改變，請重新預覽；尚未套用。');
  const next=structuredClone(bundle);
  for(const change of plan.changes){
    const value={format:'pharmacy-nearby-coordinate-1',storeId:change.id,basis:change.basis,featureId:change.featureId,mapUrl:change.after,googleName:change.googleName,address:change.address,checkedAt:change.checkedAt};
    const raw=enc.encode(JSON.stringify(value)),blob=await hashBytes(raw);next.blobs[blob]=b64(raw);
    next.ops.push(revision('source',uuid(),{file:change.manualNameConfirmation?'人工確認改名門市位置.json':'門市位置補查.json',list:change.manualNameConfirmation?'人工確認改名門市位置':'門市位置補查',blob,batch:uuid(),rows:1,headers:change.manualNameConfirmation?['人工已核對公開名稱、地址及地圖識別為同一門市']:[],encoding:'UTF-8',delimiter:'',nearbyCoordinate:value},[],device));
  }
  return validateBundle(next);
}
export function nearestStores(stores, position, limit = 3, evidence = []) {
  if (!validCoordinates(position?.latitude, position?.longitude)) return [];
  return stores.filter(s => !s.deleted && !s.conflict).map(store => ({ store, point: storeCoordinates(store, evidence) }))
    .filter(x => x.point).map(({ store, point }) => ({ store, distance: distanceMeters(position, point) }))
    .sort((a, b) => a.distance - b.distance || a.store.name.localeCompare(b.store.name, 'zh-Hant') || a.store.id.localeCompare(b.store.id))
    .slice(0, limit);
}


// Coordinate review packages are private local inputs, never bundled with code.
export function coordinateFeature(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !['www.google.com','maps.google.com','www.google.com.tw','maps.google.com.tw'].includes(u.hostname)) return '';
    if (!u.hostname.startsWith('maps.') && !/^\/maps(?:\/|$)/.test(u.pathname)) return '';
    const matches = [...decodeURIComponent(u.pathname + u.search).matchAll(/!1s(0x[a-f0-9]+:0x[a-f0-9]+)(?=[!&#/?]|$)/gi)].map(m => m[1].toLowerCase());
    const ftid = u.searchParams.get('ftid'); if (/^0x[a-f0-9]+:0x[a-f0-9]+$/i.test(ftid || '')) matches.push(ftid.toLowerCase());
    return matches.length && new Set(matches).size === 1 ? matches[0] : '';
  } catch { return ''; }
}
export function validateCoordinateReview(input) {
  const fail = () => { throw new Error('座標補查檔案格式或地點證據不完整，未修改資料。'); };
  if (!input || input.format !== 'pharmacy-coordinate-review-1' || !Array.isArray(input.items) || !input.items.length || input.items.length > 2000) fail();
  const seen = new Set();
  const items = input.items.map(item => {
    if (!item || typeof item.featureId !== 'string' || !/^0x[a-f0-9]+:0x[a-f0-9]+$/.test(item.featureId) || seen.has(item.featureId) || typeof item.resolvedUrl !== 'string' || item.resolvedUrl.length > 2000 || coordinateFeature(item.resolvedUrl) !== item.featureId || typeof item.googleName !== 'string' || !item.googleName.trim() || item.googleName.length > 500 || !Array.isArray(item.sourceNames) || !item.sourceNames.length || item.sourceNames.length > 100 || item.sourceNames.some(n => typeof n !== 'string' || n.length > 500) || !Number.isFinite(Date.parse(item.checkedAt))) fail();
    const point = mapCoordinates(item.resolvedUrl);
    if (!point || !validCoordinates(item.latitude,item.longitude) || Math.abs(point.latitude-item.latitude)>1e-8 || Math.abs(point.longitude-item.longitude)>1e-8) fail();
    if (item.address != null && (typeof item.address !== 'string' || item.address.length > 2000)) fail();
    seen.add(item.featureId);
    return { featureId:item.featureId, mapUrl:item.resolvedUrl, googleName:item.googleName, sourceNames:[...item.sourceNames], checkedAt:item.checkedAt, address:item.address || '', point };
  });
  return items;
}
export function planCoordinates(bundle, input) {
  validateBundle(bundle);
  const items = validateCoordinateReview(input), lookup = new Map(items.map(i => [i.featureId,i]));
  const stores = project(bundle).filter(s => s.type === 'store' && (!s.deleted || s.conflict));
  const evidence = store => {
    const urls = (store.csvSources || []).flatMap(s => s.headers.flatMap((h,i) => /^(網址|地圖網址|google\s*maps(?:\s*網址)?|url|map\s*url)$/i.test(h.trim()) ? [s.cells[i]] : []));
    const direct = coordinateFeature(store.mapUrl || '');
    const ids = [...new Set([direct,...urls.map(coordinateFeature)].filter(Boolean))];
    return {id:ids.length===1 ? ids[0] : '', ambiguous:ids.length>1 || !!store.mapUrl && !direct};
  };
  const evidenceById = new Map(stores.map(s => [s.id,evidence(s)]));
  const counts = new Map(); for (const e of evidenceById.values()) if(e.id) counts.set(e.id,(counts.get(e.id)||0)+1);
  const changes=[], skipped=[];
  for (const store of stores) {
    const e=evidenceById.get(store.id), item=lookup.get(e.id);
    let reason='';
    if(store.conflict || store.csvIdentityPending || store.deleted || store.mergedInto) reason='版本衝突或身分待確認';
    else if(e.ambiguous) reason='地圖識別不一致或人工連結無法核對';
    else if(!item) reason='補查檔案沒有相同地點識別碼';
    else if(counts.get(e.id)>1) reason='相同地點識別碼對應多筆門市，需核對';
    else if(store.name.trim()!==item.googleName.trim() || !item.sourceNames.some(n=>n.trim()===item.googleName.trim())) reason='名稱變動，需重新核對身分';
    else if(store.address?.trim() && store.address.trim() !== item.address.trim()) reason='現有地址與 Google 地址不同，需核對';
    else {
      const old=storeCoordinates(store);
      if(old) reason=distanceMeters(old,item.point)<=25 ? '已有可靠座標，不需修改' : '現有座標與補查結果不一致';
      // Check each source separately: an ambiguous aggregate must not hide disagreement.
      else if((store.csvSources||[]).some(source=>source.headers.some((h,i)=>/^(網址|地圖網址|google\s*maps(?:\s*網址)?|url|map\s*url)$/i.test(h.trim()) && mapCoordinates(source.cells[i]) && distanceMeters(mapCoordinates(source.cells[i]),item.point)>25))) reason='來源座標不一致';
    }
    if(reason) skipped.push({id:store.id,name:store.name,reason});
    else changes.push({id:store.id,name:store.name,parents:store.heads.map(h=>h.id).sort(),before:store.mapUrl||'',after:item.mapUrl,point:item.point,checkedAt:item.checkedAt});
  }
  return {vaultId:bundle.vaultId,changes,skipped};
}
export function applyCoordinates(bundle, input, expected, device) {
  const current=planCoordinates(bundle,input);
  if(JSON.stringify(current)!==JSON.stringify(expected)) throw new Error('資料或補查結果已改變，請重新預覽；尚未套用。');
  const next=structuredClone(bundle), stores=new Map(project(bundle).map(s=>[s.id,s]));
  for(const change of current.changes) {
    const store=stores.get(change.id);
    next.ops.push(revision('store',store.id,{...store.heads[0].data,mapUrl:change.after},change.parents,device));
  }
  return validateBundle(next);
}

const TAIWAN_CITIES = ['臺北市','新北市','桃園市','臺中市','臺南市','高雄市','基隆市','新竹市','嘉義市','新竹縣','苗栗縣','彰化縣','南投縣','雲林縣','嘉義縣','屏東縣','宜蘭縣','花蓮縣','臺東縣','澎湖縣','金門縣','連江縣'];
export function splitTaiwanAddress(value) {
  if (typeof value !== 'string') return null;
  let address = value.trim().replace(/^中華民國(?:\s*（?臺灣）?)?\s*/, '').replace(/^臺灣(?:省)?\s*/, '').replace(/^台灣(?:省)?\s*/, '').replace(/^\d{3,6}\s*/, '');
  address = address.replace(/^台北市/, '臺北市').replace(/^台中市/, '臺中市').replace(/^台南市/, '臺南市').replace(/^台東縣/, '臺東縣');
  const city = TAIWAN_CITIES.find(name => address.startsWith(name));
  if (!city) return null;
  const district = address.slice(city.length).match(/^(.{1,5}?(?:區|鄉|鎮|市))/)?.[1] || '';
  if (!district) return null;
  return { address, city, district };
}
export function buildStoreEnrichmentRequest(bundle, generatedAt = new Date().toISOString()) {
  validateBundle(bundle);
  if (!Number.isFinite(Date.parse(generatedAt))) throw new Error('補查清單時間不正確。');
  const stores = project(bundle).filter(store => store.type === 'store' && !store.deleted && !store.conflict && !store.csvIdentityPending && !store.mergedInto);
  const items = [];
  for (const store of stores) {
    const urls = [store.mapUrl, ...(store.csvSources || []).flatMap(source => source.headers.flatMap((header, index) => /^(網址|地圖網址|google\s*maps(?:\s*網址)?|url|map\s*url)$/i.test(header.trim()) ? [source.cells[index]] : []))].filter(Boolean);
    const ids = [...new Set(urls.map(coordinateFeature).filter(Boolean))];
    if (ids.length !== 1 || store.address?.trim() && store.city?.trim() && store.district?.trim()) continue;
    const sourceUrl = urls.find(url => coordinateFeature(url) === ids[0]);
    items.push({ featureId: ids[0], sourceUrl, sourceNames: [...new Set([store.name, ...(store.csvAliases || [])].map(name => name.trim()).filter(Boolean))] });
  }
  items.sort((a, b) => a.featureId.localeCompare(b.featureId));
  return { format: 'pharmacy-store-enrichment-request-1', generatedAt, items };
}
export function validateStoreEnrichment(input) {
  const fail = () => { throw new Error('門市資料補查檔案格式或地點證據不完整，未修改資料。'); };
  if (!input || input.format !== 'pharmacy-store-enrichment-1' || !Array.isArray(input.items) || input.items.length > 2000 || input.unresolved !== undefined && (!Array.isArray(input.unresolved) || input.unresolved.length > 2000) || !input.items.length && !input.unresolved?.length) fail();
  const seen = new Set();
  const items = input.items.map(item => {
    if (!plain(item) || typeof item.featureId !== 'string' || !/^0x[a-f0-9]+:0x[a-f0-9]+$/.test(item.featureId) || seen.has(item.featureId) || typeof item.resolvedUrl !== 'string' || item.resolvedUrl.length > 2000 || coordinateFeature(item.resolvedUrl) !== item.featureId || typeof item.googleName !== 'string' || !item.googleName.trim() || item.googleName.length > 500 || !Array.isArray(item.sourceNames) || !item.sourceNames.length || item.sourceNames.length > 100 || item.sourceNames.some(name => typeof name !== 'string' || !name.trim() || name.length > 500) || !item.sourceNames.some(name => name.trim() === item.googleName.trim()) || typeof item.address !== 'string' || !item.address.trim() || item.address.length > 2000 || !Number.isFinite(Date.parse(item.checkedAt))) fail();
    const location = splitTaiwanAddress(item.address); if (!location) fail();
    seen.add(item.featureId);
    return { featureId: item.featureId, resolvedUrl: item.resolvedUrl, googleName: item.googleName.trim(), sourceNames: [...item.sourceNames], sourceAddress: item.address.trim(), checkedAt: item.checkedAt, ...location };
  });
  for (const item of input.unresolved || []) {
    if (!plain(item) || typeof item.featureId !== 'string' || !/^0x[a-f0-9]+:0x[a-f0-9]+$/.test(item.featureId) || seen.has(item.featureId) || !Array.isArray(item.sourceNames) || !item.sourceNames.length || item.sourceNames.length > 100 || item.sourceNames.some(name => typeof name !== 'string' || !name.trim() || name.length > 500) || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 1000) fail();
    seen.add(item.featureId);
  }
  return items;
}
export function planStoreEnrichment(bundle, input) {
  validateBundle(bundle);
  const items = validateStoreEnrichment(input), lookup = new Map(items.map(item => [item.featureId, item]));
  const stores = project(bundle).filter(store => store.type === 'store' && (!store.deleted || store.conflict));
  const evidence = store => {
    const urls = [store.mapUrl, ...(store.csvSources || []).flatMap(source => source.headers.flatMap((header, index) => /^(網址|地圖網址|google\s*maps(?:\s*網址)?|url|map\s*url)$/i.test(header.trim()) ? [source.cells[index]] : []))].filter(Boolean);
    const ids = [...new Set(urls.map(coordinateFeature).filter(Boolean))];
    return { featureId: ids.length === 1 ? ids[0] : '', ambiguous: ids.length !== 1 };
  };
  const evidenceByStore = new Map(stores.map(store => [store.id, evidence(store)]));
  const counts = new Map(); for (const value of evidenceByStore.values()) if (value.featureId) counts.set(value.featureId, (counts.get(value.featureId) || 0) + 1);
  const changes = [], exceptions = [], used = new Set();
  for (const store of stores) {
    const proof = evidenceByStore.get(store.id), item = lookup.get(proof.featureId); let reason = '';
    if (store.conflict || store.csvIdentityPending || store.deleted || store.mergedInto) reason = '版本衝突或身分待確認';
    else if (proof.ambiguous) reason = '缺少唯一 Google 地點識別或來源識別不一致';
    else if (!item) continue;
    else if (counts.get(proof.featureId) > 1) reason = '相同 Google 地點識別對應多筆門市，需先核對身分';
    else if (store.name.trim() !== item.googleName || !item.sourceNames.some(name => name.trim() === store.name.trim())) reason = 'Google 名稱與目前門市名稱不同，需重新核對身分';
    else if (store.address?.trim() && store.address.trim() !== item.address) reason = '現有地址與公開資料不同，不自動覆蓋';
    else if (store.city?.trim() && store.city.trim().replace(/^台/, '臺') !== item.city) reason = '現有縣市與地址拆分結果不同，不自動覆蓋';
    else if (store.district?.trim() && store.district.trim() !== item.district) reason = '現有行政區與地址拆分結果不同，不自動覆蓋';
    const additions = reason ? {} : Object.fromEntries([['address', item.address], ['city', item.city], ['district', item.district]].filter(([field]) => !store[field]?.trim()));
    if (!reason && !Object.keys(additions).length) reason = '地址、縣市與行政區已有一致資料，不需修改';
    if (reason) exceptions.push({ id: store.id, name: store.name, featureId: proof.featureId, reason });
    else {
      used.add(item.featureId);
      changes.push({ id: store.id, name: store.name, parents: store.heads.map(head => head.id).sort(), before: { address: store.address || '', city: store.city || '', district: store.district || '' }, additions, source: { provider: 'Google Maps 公開資料', featureId: item.featureId, sourceUrl: item.resolvedUrl, sourceAddress: item.sourceAddress, address: item.address, city: item.city, district: item.district, checkedAt: item.checkedAt } });
    }
  }
  for (const item of items) if (!used.has(item.featureId) && !exceptions.some(entry => entry.featureId === item.featureId)) exceptions.push({ id: '', name: item.googleName, featureId: item.featureId, reason: '目前資料庫找不到可安全對應的門市' });
  for (const item of input.unresolved || []) {
    const storesForFeature = stores.filter(store => evidenceByStore.get(store.id).featureId === item.featureId);
    if (storesForFeature.length) for (const store of storesForFeature) exceptions.push({ id: store.id, name: store.name, featureId: item.featureId, reason: '公開資料補查未完成：' + item.reason });
    else exceptions.push({ id: '', name: item.sourceNames[0], featureId: item.featureId, reason: '公開資料補查未完成：' + item.reason });
  }
  changes.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant') || a.id.localeCompare(b.id));
  exceptions.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant') || a.featureId.localeCompare(b.featureId));
  return { vaultId: bundle.vaultId, changes, exceptions };
}
export function applyStoreEnrichment(bundle, input, expected, device) {
  const current = planStoreEnrichment(bundle, input);
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('資料或補查結果已改變，請重新預覽；尚未套用。');
  if (!current.changes.length) throw new Error('沒有可安全補上的門市資料。');
  const next = structuredClone(bundle), stores = new Map(project(bundle).map(store => [store.id, store]));
  for (const change of current.changes) {
    const store = stores.get(change.id), prior = store.heads[0].data.enrichmentSources || [];
    const data = { ...store.heads[0].data, ...change.additions, enrichmentSources: [...prior.slice(-49), change.source] };
    next.ops.push(revision('store', store.id, data, change.parents, device));
  }
  return validateBundle(next);
}

// Private, reviewed analysis is an optional store field. It never changes visit
// text or creates attendance; older schema-2 clients preserve the unknown field.
const insightKeys = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const insightId = value => str(value, 100) && !!value.trim() && value === value.trim();
const insightText = (value, max) => str(value, max) && !!value.trim();
function insightInstant(value) {
  if (!taskTime(value)) return false;
  return new Date(value).toISOString() === value;
}
function insightDate(value) {
  return str(value, 10) && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00.000Z')) && new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) === value;
}
export function storeInsightsIdentityKey(store) {
  return JSON.stringify({ name: store.name, address: store.address ?? '', mapUrl: store.mapUrl ?? '', city: store.city ?? '', district: store.district ?? '', csvIdentityPending: store.csvIdentityPending === true, mergedInto: store.mergedInto ?? '', mergeDecision: store.mergeDecision ?? '' });
}
function validInsightIdentityKey(value) {
  if (!str(value, 12000)) return false;
  let data; try { data = JSON.parse(value); } catch { return false; }
  return insightKeys(data, ['name', 'address', 'mapUrl', 'city', 'district', 'csvIdentityPending', 'mergedInto', 'mergeDecision'])
    && insightText(data.name, 200) && ['address', 'mapUrl'].every(key => str(data[key], 2000)) && ['city', 'district'].every(key => str(data[key], 500))
    && typeof data.csvIdentityPending === 'boolean' && str(data.mergedInto, 100) && str(data.mergeDecision, 200) && storeInsightsIdentityKey(data) === value;
}
function validInsightEvidence(source) {
  return insightKeys(source, ['storeId', 'storeIdentityKey', 'visitId', 'revisionId', 'quote', 'role'])
    && ['storeId', 'visitId', 'revisionId'].every(key => insightId(source[key])) && validInsightIdentityKey(source.storeIdentityKey)
    && insightText(source.quote, 2000) && ['support', 'counter'].includes(source.role);
}
function validInsightEntry(entry) {
  return insightKeys(entry, ['id', 'kind', 'level', 'headline', 'question', 'caution', 'limitations', 'evidence'])
    && insightId(entry.id) && ['relationship', 'customer'].includes(entry.kind) && ['source', 'inference', 'counter'].includes(entry.level)
    && insightText(entry.headline, 500) && insightText(entry.question, 2000) && str(entry.caution, 2000)
    && Array.isArray(entry.limitations) && entry.limitations.length <= 20 && entry.limitations.every(value => insightText(value, 1000))
    && Array.isArray(entry.evidence) && entry.evidence.length > 0 && entry.evidence.length <= 40 && entry.evidence.every(validInsightEvidence)
    && new Set(entry.evidence.map(source => JSON.stringify([source.storeId, source.visitId, source.revisionId, source.quote]))).size === entry.evidence.length;
}
function validStoreInsights(value) {
  return insightKeys(value, ['format', 'batchId', 'generatedAt', 'sourceAsOf', 'entries']) && value.format === 'pharmacy-store-insights-1'
    && insightId(value.batchId) && insightInstant(value.generatedAt) && insightDate(value.sourceAsOf)
    && Array.isArray(value.entries) && value.entries.length <= 20 && value.entries.every(validInsightEntry)
    && new Set(value.entries.map(entry => entry.id)).size === value.entries.length && enc.encode(JSON.stringify(value)).length <= 256 * 1024;
}
// Kit's review is separate from the evidence classification. It is an explicit
// append-only decision about one exact card, not an identity adjudication or a
// statement that similarly named people/other stores have been confirmed.
function canonicalInsightEntry(entry) {
  if (!plain(entry) || !Array.isArray(entry.evidence)) return null;
  return { id: entry.id, kind: entry.kind, level: entry.level, headline: entry.headline, question: entry.question,
    caution: entry.caution, limitations: entry.limitations,
    evidence: entry.evidence.map(source => ({ storeId: source?.storeId, storeIdentityKey: source?.storeIdentityKey,
      visitId: source?.visitId, revisionId: source?.revisionId, quote: source?.quote, role: source?.role })) };
}
function insightEntryKey(entry) {
  const exact = canonicalInsightEntry(entry);
  return validInsightEntry(exact) ? JSON.stringify(exact) : '';
}
function canonicalInsightReview(event) {
  return { id: event.id, status: event.status, reviewedBy: event.reviewedBy, reviewedAt: event.reviewedAt,
    sourceAsOf: event.sourceAsOf, entry: canonicalInsightEntry(event.entry), ...(event.carriedFrom ? { carriedFrom: event.carriedFrom } : {}) };
}
function validInsightReview(event) {
  return insightKeys(event, ['id', 'status', 'reviewedBy', 'reviewedAt', 'sourceAsOf', 'entry', ...(event?.carriedFrom ? ['carriedFrom'] : [])])
    && (!event.carriedFrom || insightKeys(event.carriedFrom, ['storeId', 'sourceRevision', 'eventId', 'mergeId']) && Object.values(event.carriedFrom).every(insightId))
    && insightId(event.id) && ['confirmed', 'pending', 'rejected'].includes(event.status)
    && event.reviewedBy === 'Kit' && insightInstant(event.reviewedAt) && insightDate(event.sourceAsOf) && validInsightEntry(event.entry);
}
function validInsightReviews(events) {
  return Array.isArray(events) && events.length <= 1000 && events.every(validInsightReview)
    && new Set(events.map(event => event.id)).size === events.length && enc.encode(JSON.stringify(events)).length <= 2 * 1024 * 1024;
}
export function storeInsightReviewHistory(store) {
  const current = validInsightReviews(store?.preVisitInsightReviews) ? store.preVisitInsightReviews : [], activeIds = new Set(current.map(event => event.id)), history = new Map();
  for (const data of [...(store?.versions || []).map(version => version.data), store]) {
    if (!validInsightReviews(data?.preVisitInsightReviews)) continue;
    for (const event of data.preVisitInsightReviews) if (!history.has(event.id)) history.set(event.id, { ...structuredClone(event), historical: !activeIds.has(event.id) });
  }
  return [...history.values()].sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt) || b.id.localeCompare(a.id));
}
export function insightReviewForEntry(store, entry) {
  const key = insightEntryKey(entry), history = key ? storeInsightReviewHistory(store).filter(event => insightEntryKey(event.entry) === key) : [];
  // Reading an old card, upgrading the App, or seeing a source-level card never
  // manufactures a Kit decision. A conflict never picks one branch's approval.
  const current = key && !store?.conflict && validInsightReviews(store?.preVisitInsightReviews)
    ? [...store.preVisitInsightReviews].reverse().find(event => insightEntryKey(event.entry) === key) : null;
  return current ? { status: current.status, reviewedAt: current.reviewedAt, reviewedBy: current.reviewedBy, ...(current.carriedFrom ? { carriedFrom: structuredClone(current.carriedFrom) } : {}), history } : { status: 'pending', history };
}
// Explicit private definitions bind exact existing cards to ONE verified claim.
// No person-name, card-ID, quote similarity, or graph traversal creates a group.
function canonicalInsightRelation(value) {
  return { format: value.format, id: value.id, claim: value.claim, members: value.members.map(member => ({
    storeId: member.storeId, storeIdentityKey: member.storeIdentityKey, entry: canonicalInsightEntry(member.entry)
  })).sort((a, b) => a.storeId.localeCompare(b.storeId)) };
}
function validInsightRelation(value) {
  return insightKeys(value, ['format', 'id', 'claim', 'members']) && value.format === 'pharmacy-insight-relation-1'
    && insightId(value.id) && insightText(value.claim, 1000) && Array.isArray(value.members) && value.members.length >= 2 && value.members.length <= 20
    && value.members.every(member => insightKeys(member, ['storeId', 'storeIdentityKey', 'entry']) && insightId(member.storeId)
      && validInsightIdentityKey(member.storeIdentityKey) && validInsightEntry(member.entry) && member.entry.kind === 'relationship'
      && member.entry.evidence.some(source => source.storeId === member.storeId && source.role === 'support'))
    && new Set(value.members.map(member => member.storeId)).size === value.members.length;
}
function insightRelationKey(value) { return validInsightRelation(value) ? JSON.stringify(canonicalInsightRelation(value)) : ''; }
function validInsightRelations(values) {
  return Array.isArray(values) && values.length <= 20 && values.every(validInsightRelation)
    && new Set(values.map(value => value.id)).size === values.length && enc.encode(JSON.stringify(values)).length <= 2 * 1024 * 1024;
}
function currentInsightEvent(store, entry) {
  const key = insightEntryKey(entry);
  return key && !store?.conflict && validInsightReviews(store?.preVisitInsightReviews)
    ? [...store.preVisitInsightReviews].reverse().find(event => insightEntryKey(event.entry) === key) : null;
}
function resolveInsightRelation(context, storeId, entry) {
  const store = context.index.get('store:' + storeId), key = insightEntryKey(entry);
  const mappings = (store?.preVisitInsightRelations || []).filter(value => value.members.some(member => member.storeId === storeId && insightEntryKey(member.entry) === key));
  if (!mappings.length || entry.kind !== 'relationship') return null;
  const invalid = message => ({ members: [], notice: message });
  if (mappings.length !== 1) return invalid('這張人物關係有多份對應，需核對；未沿用其他門市的確認。');
  const relation = mappings[0], fingerprint = insightRelationKey(relation), members = [];
  for (const member of relation.members) {
    const peer = context.index.get('store:' + member.storeId);
    if (!safeInsightStore(peer)) return invalid('相關門市有衝突、身分待確認或已停用，需核對；未沿用其他門市的確認。');
    const exact = insightEntryKey(member.entry), card = peer.preVisitInsights?.entries.find(item => insightEntryKey(item) === exact);
    const maps = (peer.preVisitInsightRelations || []).filter(value => value.members.some(item => item.storeId === peer.id && insightEntryKey(item.entry) === exact));
    if (!card || maps.length !== 1 || insightRelationKey(maps[0]) !== fingerprint
      || (peer.storeMergeStaleEntries || []).some(item => item.id === card.id && item.key === exact)) return invalid('關係對應不完整或卡片內容已改變，需核對；未沿用其他門市的確認。');
    if (!context.identities.get(peer.id)?.has(member.storeIdentityKey)
      || card.evidence.some(source => !resolveInsightEvidenceForDisplay(source, context).historicalAvailable)) return invalid('關係對應的原始身分或引用版本無法核實；未沿用其他門市的確認。');
    members.push({ store: peer, entry: card, event: currentInsightEvent(peer, card) });
  }
  return { definition: relation, members, notice: '' };
}
function sharedInsightReview(context, storeId, entry) {
  const store = context.index.get('store:' + storeId), local = insightReviewForEntry(store, entry);
  const relation = resolveInsightRelation(context, storeId, entry);
  if (!relation) return local;
  if (relation.notice) return { ...local, sharedConflict: relation.notice };
  const info = { id: relation.definition.id, claim: relation.definition.claim,
    members: relation.members.map(member => ({ storeId: member.store.id, storeName: member.store.name, entryId: member.entry.id })) };
  const relationSourceReasons = [...new Set(relation.members.flatMap(member => member.entry.evidence.flatMap(source =>
    resolveInsightEvidenceForDisplay(source, context).sourceReasons.map(reason => member.store.name + ' 的關係來源：' + reason))))];
  const sharedContext = { relation: info, relationSourceReasons };
  const confirmed = relation.members.filter(member => member.event?.status === 'confirmed');
  const opposed = relation.members.filter(member => member.event && member.event.status !== 'confirmed');
  const conflict = confirmed.length && opposed.length ? '相關門市的人工判定不一致；各店原決定保留，尚未審核的門市不自動沿用，請核對。' : '';
  // A local explicit pending/rejected is a decision, not an empty default.
  if (currentInsightEvent(store, entry) || !confirmed.length || conflict) return { ...local, ...sharedContext, ...(conflict ? { sharedConflict: conflict } : {}) };
  // Deterministic provenance only; never use timestamps to resolve disagreement.
  const donor = confirmed.sort((a, b) => a.store.id.localeCompare(b.store.id))[0];
  return { ...local, status: 'confirmed', reviewedAt: donor.event.reviewedAt, reviewedBy: donor.event.reviewedBy,
    ...sharedContext, sharedFrom: { storeId: donor.store.id, storeName: donor.store.name, eventId: donor.event.id, reviewedAt: donor.event.reviewedAt } };
}
export function insightSharedReviewForEntry(bundle, storeId, entry) {
  return sharedInsightReview(insightEvidenceContext(bundle), storeId, entry);
}
export function planStoreInsightRelations(bundle, input) {
  validateBundle(bundle);
  if (!insightKeys(input, ['format', 'vaultId', 'generatedAt', 'relations', 'expectedHeads']) || input.format !== 'pharmacy-insight-relations-import-1'
    || input.vaultId !== bundle.vaultId || !insightInstant(input.generatedAt) || !Array.isArray(input.relations) || !input.relations.length || input.relations.length > 200
    || !input.relations.every(validInsightRelation) || new Set(input.relations.map(value => value.id)).size !== input.relations.length
    || !Array.isArray(input.expectedHeads) || input.expectedHeads.length > 500 || input.expectedHeads.some(item => !insightKeys(item, ['storeId', 'headId']) || !insightId(item.storeId) || !insightId(item.headId))
    || new Set(input.expectedHeads.map(item => item.storeId)).size !== input.expectedHeads.length || enc.encode(JSON.stringify(input)).length > 2 * 1024 * 1024) throw new Error('人物關係對應格式、資料庫或大小不符；尚未寫入。');
  const context = insightEvidenceContext(bundle), declared = new Map(), changes = new Map(), used = new Set();
  for (const op of bundle.ops) for (const relation of op.data.preVisitInsightRelations || []) declared.set(relation.id, insightRelationKey(relation));
  const heads = new Map(input.expectedHeads.map(item => [item.storeId, item.headId]));
  for (const relation of input.relations) {
    const fingerprint = insightRelationKey(relation);
    if (declared.has(relation.id) && declared.get(relation.id) !== fingerprint) throw new Error('既有人物關係識別不能改成另一份內容；請核對新關係。');
    for (const member of relation.members) {
      const store = context.index.get('store:' + member.storeId), exact = insightEntryKey(member.entry);
      if (!safeInsightStore(store) || heads.get(member.storeId) !== store.heads[0].id || storeInsightsIdentityKey(store) !== member.storeIdentityKey
        || !store.preVisitInsights?.entries.some(entry => insightEntryKey(entry) === exact)) throw new Error('門市、關係卡或預覽版本已改變；尚未寫入。');
      // New definitions require inspectable originals and still-present quotes.
      // Source revisions may be newer without rewriting the approved old card.
      for (const source of member.entry.evidence) {
        const visit = context.index.get('visit:' + source.visitId), sourceStore = context.index.get('store:' + source.storeId);
        if (!resolveInsightEvidenceForDisplay(source, context).historicalAvailable || !safeInsightStore(sourceStore) || !safeInsightVisit(visit, context.index)
          || visit.store !== source.storeId || !visit.text.includes(source.quote)) throw new Error('關係對應的引用原文或現行來源無法核實；尚未寫入。');
      }
      const memberKey = JSON.stringify([member.storeId, exact]);
      if (used.has(memberKey)) throw new Error('同一張卡不能同時加入不同人物關係；尚未寫入。');
      used.add(memberKey);
      if (!changes.has(store.id)) changes.set(store.id, { storeId: store.id, storeName: store.name, expectedHead: store.heads[0].id,
        before: structuredClone(store.preVisitInsightRelations || []), after: structuredClone(store.preVisitInsightRelations || []) });
      const item = changes.get(store.id);
      if (item.after.some(value => value.id !== relation.id && value.members.some(peer => peer.storeId === store.id && insightEntryKey(peer.entry) === exact))) throw new Error('這張卡已有另一份人物關係對應，須先核對；尚未寫入。');
      if (!item.after.some(value => value.id === relation.id)) item.after.push(canonicalInsightRelation(relation));
      if (!validInsightRelations(item.after)) throw new Error('人物關係對應已達大小或數量上限；尚未寫入。');
    }
  }
  if (heads.size !== changes.size) throw new Error('人物關係預覽的門市範圍不一致；尚未寫入。');
  const ready = [...changes.values()].filter(item => JSON.stringify(item.before) !== JSON.stringify(item.after)).sort((a, b) => a.storeId.localeCompare(b.storeId));
  return { vaultId: bundle.vaultId, relations: input.relations.map(value => ({ ...canonicalInsightRelation(value), members: value.members.map(member => ({ ...structuredClone(member), storeName: context.index.get('store:' + member.storeId).name })) })), ready, excluded: [],
    baseHeads: [...context.index.values()].map(record => [record.type, record.id, record.heads.map(head => head.id)]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) };
}
export function applyStoreInsightRelations(bundle, input, plan, device) {
  const current = planStoreInsightRelations(bundle, input);
  if (!plain(plan) || JSON.stringify(current) !== JSON.stringify(plan)) throw new Error('人物關係對應預覽後資料已改變；請重新核對。');
  if (!current.ready.length) return bundle;
  if (!insightId(device)) throw new Error('裝置識別不完整；尚未寫入。');
  const index = insightRecordIndex(bundle), next = structuredClone(bundle);
  for (const item of current.ready) next.ops.push(revision('store', item.storeId, { ...index.get('store:' + item.storeId).heads[0].data,
    preVisitInsightRelations: structuredClone(item.after) }, [item.expectedHead], device));
  next.schema = Math.max(2, next.schema);
  if (enc.encode(JSON.stringify(next)).length > MAX_BYTES) throw new Error('資料已達容量上限；尚未寫入。');
  return validateBundle(next);
}
export function planInsightReview(bundle, storeId, entryId, status, expectedHead) {
  validateBundle(bundle);
  if (![storeId, entryId, expectedHead].every(insightId) || !['confirmed', 'pending', 'rejected'].includes(status)) throw new Error('分析審核選項或識別不完整；尚未寫入任何資料。');
  const index = insightRecordIndex(bundle), store = index.get('store:' + storeId);
  if (!safeInsightStore(store) || store.heads[0].id !== expectedHead) throw new Error('門市版本已改變或需要先核對衝突／身分；尚未寫入任何資料。');
  const profile = store.preVisitInsights, entry = profile?.entries.find(item => item.id === entryId);
  if (!entry || !resolveInsightEntry(entry, storeId, index)) throw new Error('這張分析的原文來源已變更或不再有效；請重新核對，尚未寫入任何資料。');
  const localBeforeStatus = insightReviewForEntry(store, entry).status, effective = insightSharedReviewForEntry(bundle, storeId, entry), beforeStatus = effective.status;
  if (effective.relationSourceReasons?.length) throw new Error('共同關係的原文來源已變更或不再有效；請重新核對，尚未寫入任何資料。');
  // Bind every declared member's current source heads, even when an incomplete
  // group cannot currently share a review. A source-only edit must invalidate
  // the preview without requiring any peer store metadata to change.
  const entryKey = insightEntryKey(entry), relationVisitIds = new Set((store.preVisitInsightRelations || [])
    .filter(relation => relation.members.some(member => member.storeId === storeId && insightEntryKey(member.entry) === entryKey))
    .flatMap(relation => relation.members.flatMap(member => member.entry.evidence.map(source => source.visitId))));
  const relationEvidenceBasis = [...relationVisitIds].sort().map(visitId => [visitId,
    (index.get('visit:' + visitId)?.heads || []).map(head => head.id).sort()]);
  const relatedStores = [], relatedExcluded = [];
  const peerDisagreement = status === 'confirmed' && (effective.relation?.members || []).some(member => {
    if (member.storeId === storeId) return false;
    const peer = index.get('store:' + member.storeId), card = peer.preVisitInsights.entries.find(item => item.id === member.entryId), event = currentInsightEvent(peer, card);
    return event && event.status !== 'confirmed';
  });
  const relationBasis = (effective.relation?.members || []).map(member => {
    const peer = index.get('store:' + member.storeId), card = peer.preVisitInsights.entries.find(item => item.id === member.entryId), event = currentInsightEvent(peer, card);
    if (peer.id !== storeId) (event && event.status !== 'confirmed' || peerDisagreement && !event ? relatedExcluded : relatedStores).push({ storeId: peer.id, storeName: peer.name, status: event?.status || 'pending',
      ...(peerDisagreement && !event ? { reason: '其他門市已有不同判定，暫不共用' } : {}) });
    return [peer.id, peer.heads[0].id];
  });
  return { vaultId: bundle.vaultId, storeId, storeName: store.name, entryId, status, beforeStatus, expectedHead,
    sourceAsOf: profile.sourceAsOf, entry: structuredClone(entry), localBeforeStatus, relatedStores, relatedExcluded, relationBasis, relationEvidenceBasis,
    relationClaim: effective.relation?.claim || '', changed: beforeStatus !== status };
}
export function applyInsightReview(bundle, plan, device) {
  if (!plain(plan)) throw new Error('分析審核預覽不完整；尚未寫入任何資料。');
  const current = planInsightReview(bundle, plan.storeId, plan.entryId, plan.status, plan.expectedHead);
  if (JSON.stringify(current) !== JSON.stringify(plan)) throw new Error('分析審核預覽後資料已改變；請重新核對，尚未寫入任何資料。');
  if (!current.changed) return bundle;
  if (!insightId(device)) throw new Error('裝置識別不完整；尚未寫入任何資料。');
  const store = insightRecordIndex(bundle).get('store:' + current.storeId), reviewedAt = new Date().toISOString();
  const event = { id: uuid(), status: current.status, reviewedBy: 'Kit', reviewedAt, sourceAsOf: current.sourceAsOf, entry: structuredClone(current.entry) };
  const events = [...(store.preVisitInsightReviews || []), event];
  if (!validInsightReviews(events)) throw new Error('分析審核歷史已達上限，既有歷史完整保留；本次尚未寫入。');
  const next = structuredClone(bundle), op = revision('store', store.id, { ...store.heads[0].data, preVisitInsightReviews: events }, [current.expectedHead], device);
  op.at = reviewedAt; next.schema = Math.max(2, next.schema); next.ops.push(op);
  if (enc.encode(JSON.stringify(next)).length > MAX_BYTES) throw new Error('資料已達此版容量上限，既有歷史完整保留；本次尚未寫入。');
  return validateBundle(next);
}
export function validateStoreInsightsImport(input) {
  if (!insightKeys(input, ['format', 'vaultId', 'generatedAt', 'sourceAsOf', 'stores']) || input.format !== 'pharmacy-store-insights-import-1'
    || !insightId(input.vaultId) || !insightInstant(input.generatedAt) || !insightDate(input.sourceAsOf)
    || !Array.isArray(input.stores) || !input.stores.length || input.stores.length > 500
    || !input.stores.every(item => insightKeys(item, ['storeId', 'expectedStoreHead', 'insights']) && insightId(item.storeId) && insightId(item.expectedStoreHead)
      && validStoreInsights(item.insights) && item.insights.generatedAt === input.generatedAt && item.insights.sourceAsOf === input.sourceAsOf)
    || new Set(input.stores.map(item => item.storeId)).size !== input.stores.length
    || enc.encode(JSON.stringify(input)).length > 2 * 1024 * 1024) throw new Error('單店分析資料格式、來源欄位或大小不符；尚未寫入任何資料。');
  return input;
}
function insightRecordIndex(bundle) { return new Map(project(bundle).map(record => [record.type + ':' + record.id, record])); }
function safeInsightStore(store) { return !!store && !store.deleted && !store.conflict && !store.csvIdentityPending && !store.mergedInto && !store.sourceMissing && !store.googleUpdatePending && store.heads.length === 1; }
function safeInsightVisit(visit, index) { return !!visit && !visit.deleted && !visit.conflict && !visit.sourceMissing && !visit.googleUpdatePending && visit.heads.length === 1 && safeInsightStore(index.get('store:' + visit.store)); }
function resolveInsightEntry(entry, storeId, index) {
  if ((index.get('store:' + storeId)?.storeMergeStaleEntries || []).some(item => item.id === entry.id && item.key === insightEntryKey(entry))) return null;
  if (!entry.evidence.some(source => source.storeId === storeId)) return null;
  const evidence = [];
  for (const source of entry.evidence) {
    const store = index.get('store:' + source.storeId), visit = index.get('visit:' + source.visitId);
    if (!safeInsightStore(store) || storeInsightsIdentityKey(store) !== source.storeIdentityKey
      || !safeInsightVisit(visit, index) || visit.heads[0].id !== source.revisionId
      || visit.store !== source.storeId || !visit.text.includes(source.quote)) return null;
    evidence.push({ ...source, storeName: store.name, rawText: visit.text, sourceLabel: visit.source || '現行拜訪原文' });
  }
  return { ...structuredClone(entry), evidence };
}
export function storeInsightsForStore(bundle, storeId) {
  return resolveStoreInsights(insightRecordIndex(bundle), storeId);
}
function resolveStoreInsights(index, storeId) {
  const store = index.get('store:' + storeId), saved = store?.preVisitInsights;
  if (!saved) return { entries: [], staleCount: 0 };
  if (!validStoreInsights(saved)) return { entries: [], staleCount: Array.isArray(saved.entries) ? saved.entries.length : 0 };
  if (!safeInsightStore(store)) return { entries: [], staleCount: saved.entries.length };
  const entries = saved.entries.filter(entry => !(store.storeMergeStaleEntries || []).some(item => item.id === entry.id && item.key === insightEntryKey(entry))).map(entry => resolveInsightEntry(entry, storeId, index)).filter(Boolean);
  return { entries, staleCount: saved.entries.length - entries.length };
}
// Display is deliberately separate from import/review validation. A later source
// revision does not revoke Kit's exact current decision, and a historical review
// never becomes a current decision merely because its card was once confirmed.
function insightEvidenceContext(bundle, index = insightRecordIndex(bundle)) {
  const revisions = new Map(), identities = new Map();
  for (const op of bundle.ops) {
    revisions.set(op.id, op);
    if (op.type === 'store' && !op.deleted) {
      if (!identities.has(op.entity)) identities.set(op.entity, new Set());
      identities.get(op.entity).add(storeInsightsIdentityKey(op.data));
    }
  }
  return { index, revisions, identities };
}
function resolveInsightEvidenceForDisplay(source, context) {
  const { index, revisions, identities } = context, original = revisions.get(source.revisionId);
  const store = index.get('store:' + source.storeId), visit = index.get('visit:' + source.visitId);
  const historicalAvailable = !!original && original.type === 'visit' && original.entity === source.visitId
    && !original.deleted && original.data.store === source.storeId && typeof original.data.text === 'string'
    && original.data.text.includes(source.quote) && identities.get(source.storeId)?.has(source.storeIdentityKey) === true;
  const sourceReasons = [];
  if (!historicalAvailable) sourceReasons.push('無法核實當時引用的完整原文版本。');
  if (!store) sourceReasons.push('引用的門市目前不存在。');
  else {
    if (store.deleted) sourceReasons.push('引用的門市已移至回收桶。');
    if (store.conflict) sourceReasons.push('引用的門市有版本衝突，尚未選定版本。');
    if (store.mergedInto) sourceReasons.push('引用的門市已合併，身分需要核對。');
    if (store.csvIdentityPending) sourceReasons.push('引用的門市身分待確認。');
    if (store.sourceMissing || store.googleUpdatePending) sourceReasons.push('引用的門市來源待核對。');
    if (storeInsightsIdentityKey(store) !== source.storeIdentityKey) sourceReasons.push('引用的門市名稱、地址或身分資料已變更。');
  }
  if (!visit) sourceReasons.push('引用的拜訪紀錄目前不存在。');
  else {
    if (visit.deleted) sourceReasons.push('引用的拜訪紀錄已移至回收桶。');
    if (visit.conflict) sourceReasons.push('引用的拜訪紀錄有版本衝突，尚未選定版本。');
    if (visit.sourceMissing || visit.googleUpdatePending) sourceReasons.push('引用的拜訪原始來源待核對。');
    if (visit.store !== source.storeId) sourceReasons.push('引用的拜訪紀錄所屬門市已變更。');
    if (!visit.conflict && visit.heads[0]?.id !== source.revisionId) sourceReasons.push(historicalAvailable && visit.text === original.data.text
      ? '拜訪紀錄已有新版本（原文字未變）。' : '拜訪紀錄已有新版本，文字需重新核對。');
  }
  const sourceCurrent = historicalAvailable && safeInsightStore(store) && storeInsightsIdentityKey(store) === source.storeIdentityKey
    && safeInsightVisit(visit, index) && visit.heads[0].id === source.revisionId && visit.store === source.storeId && visit.text.includes(source.quote);
  return { ...structuredClone(source), storeName: JSON.parse(source.storeIdentityKey).name, historicalAvailable, sourceCurrent,
    sourceNotice: sourceReasons.join(' '), sourceReasons,
    ...(historicalAvailable ? { rawText: original.data.text, sourceLabel: original.data.source || '當時引用的拜訪原文', revisionAt: original.at } : {}) };
}
export function storeInsightEvidenceForEntry(bundle, entry) {
  const exact = canonicalInsightEntry(entry);
  if (!validInsightEntry(exact)) return [];
  const context = insightEvidenceContext(bundle);
  return exact.evidence.map(source => resolveInsightEvidenceForDisplay(source, context));
}
export function storeInsightDisplayForStore(bundle, storeId) {
  const index = insightRecordIndex(bundle), store = index.get('store:' + storeId), saved = store?.preVisitInsights;
  const empty = { entries: [], staleCount: Array.isArray(saved?.entries) ? saved.entries.length : 0, confirmedStaleCount: 0 };
  if (!saved || !validStoreInsights(saved) || !store || store.deleted || store.mergedInto || store.conflict || store.heads.length !== 1) return empty;
  const context = insightEvidenceContext(bundle, index), entries = [];
  let staleCount = 0, confirmedStaleCount = 0;
  for (const entry of saved.entries) {
    const strict = safeInsightStore(store) ? resolveInsightEntry(entry, storeId, index) : null;
    const review = sharedInsightReview(context, storeId, entry), confirmed = review.status === 'confirmed';
    if (!strict && !confirmed) { staleCount++; continue; }
    const evidence = entry.evidence.map(source => resolveInsightEvidenceForDisplay(source, context));
    const sourceReasons = [...new Set([...evidence.flatMap(source => source.sourceReasons), ...(review.relationSourceReasons || [])])];
    if (!strict && !sourceReasons.length) sourceReasons.push('本店分析來源或整併身分需要重新核對。');
    const sourceCurrent = !!strict && !(review.relationSourceReasons?.length);
    if (!sourceCurrent && confirmed) confirmedStaleCount++;
    entries.push({ ...structuredClone(entry), evidence, review, sourceCurrent, sourceReasons,
      sourceNotice: sourceCurrent ? '' : confirmed ? '來源已更新，需核對；Kit 已確認的紀錄仍保留。' : '共同關係的來源已更新，需重新核對。' });
  }
  return { entries, staleCount, confirmedStaleCount };
}
// Read-only, deliberately narrow change detection. These rules only compare
// explicit named-subject statements in formal visit text; they are not a general
// language model or a claim that the real-world relationship has been verified.
// Unsupported wording, ambiguity, uncertain identities and clock/date ambiguity
// are omitted. No elapsed-time expiry, source-version-only alert, or write occurs.
const insightScanName = "(?:[\\p{Script=Han}]{2,4}?|[A-Za-z][A-Za-z'-]{1,29}?)";
const insightScanLead = '^\\s*(?:(?:經確認|本次確認|確認|更正)[，,:：]?\\s*)?';
const insightScanEmployment = new RegExp(insightScanLead + '(' + insightScanName + ')(目前|現在|現已|已經|已|正式|曾經|曾|當時|仍然|仍)?(從[^，,。]{1,40}?(?:調到|調至|轉到)[^，,。]{1,40}|(?:在|於|任職於)[^，,。]{1,40}?(?:工作|任職|服務)|(?:是|擔任)[^，,。]{0,30}?(?:店長|藥師|負責人|採購|店員|主管|助理|經理)|離職(?:了)?|退休(?:了)?|離開本店(?:了)?|(?:調到|調至|轉到|轉任|改任|轉職至|轉調至)[^，,。]{1,40}|不再擔任[^，,。]{1,30})(?=[，,。!！;；]|$)', 'u');
const insightScanRelation = new RegExp(insightScanLead + '(' + insightScanName + ')(?:與|和|跟)(' + insightScanName + ')(目前|現在|曾經|曾|當時|已經|已|原本)?(是同一人|為同一人|是同一位|不是同一人|並非同一人|是不同人|不是朋友|並非朋友|已不再是朋友|不再是朋友|已不再聯絡|不再聯絡|已結束合作|結束合作|已離婚|離婚|是朋友|為朋友|是同事|為同事|是夫妻|為夫妻|共事)(?=[，,。!！;；]|$)', 'u');
const insightScanUncertain = /[?？]|是否|是不是|不知|不確定|待確認|待查|聽說|據說|可能|也許|好像|疑似|如果|假如|假設|若|計畫|打算|預計|準備|將會|將於|即將|想要|考慮|明年|明天|下週|下周|下月|尚未|還未|並未|沒有|未曾|否認|不是說|沒說|不會|誤傳|謠言|不實|假的|不是真的|不代表|不能證明|未證實|未確認|待核實|不可信|無法確認|不一定|不可能|似乎|搞錯|記錯|口誤|誤記|誤會|假消息|舉例/;
const insightScanPast = /曾經|以前|過去|當年|去年|前年|多年前|上次已|之前已|早已|早就|舊聞|回顧|歷史|補記|補登/;
const insightScanText = value => String(value).normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();
function insightScanClauses(text) {
  return String(text || '').match(/[^。！？!?\n；;]+[。！？!?；;]?/gu) || [];
}
function insightScanFacts(text, incoming = false) {
  // Reject the entire incoming note when surrounding sentences disclaim the
  // event. Splitting off '已離職' must not discard a later '這是誤傳／舊紀錄'.
  // This intentionally misses mixed/complex notes rather than guessing scope.
  if (incoming && (insightScanUncertain.test(text) || insightScanPast.test(text)
    || /這是(?:當時|之前|舊|早期)|(?:假設|範例|演練|情境)[^\n]{0,80}[:：]/.test(text))) return [];
  const facts = [];
  for (const raw of insightScanClauses(text)) {
    const quote = raw.trim(), clause = quote.normalize('NFKC').replace(/[\t ]+/g, '');
    if (!clause || clause.length > 600 || insightScanUncertain.test(clause) || incoming && insightScanPast.test(clause)) continue;
    const relation = insightScanRelation.exec(clause), employment = insightScanEmployment.exec(clause);
    if (relation) {
      const [, first, second, when = '', action] = relation;
      if (first === second || incoming && /曾|當時|原本/.test(when)) continue;
      const subjects = [first, second].sort(), historical = /曾|當時|原本/.test(when),
        identity = /同一|不同人/.test(action), correction = /不是|並非|不同人/.test(action),
        changed = correction || /不再|結束|離婚/.test(action),
        state = identity ? correction ? 'different-people' : 'same-person' : /不再聯絡|結束合作/.test(action) ? 'contact-ended'
          : /離婚/.test(action) ? 'divorced' : /不再是朋友|不是朋友|並非朋友/.test(action) ? 'not-friends'
            : /朋友/.test(action) ? 'friends' : /夫妻/.test(action) ? 'married' : 'colleagues';
      // A plain negative can concern the present or the past. Only a recorded
      // correction has enough scope to compare a non-change statement.
      if (incoming && (!changed || correction && !/經確認|本次確認|更正/.test(clause))) continue;
      facts.push({ subjects, domain: identity ? 'identity' : 'relationship', state, historical, correction, quote,
        signature: JSON.stringify([subjects, identity ? 'identity' : 'relationship', state]) });
    } else if (employment) {
      const [, subject, when = '', action] = employment;
      if (incoming && /曾|當時/.test(when)) continue;
      const historical = /曾|當時/.test(when) || /^從/.test(action) && !/已|現在|目前/.test(when),
        moving = /調到|調至|轉到|轉任|改任|轉職至|轉調至/.test(action),
        target = moving ? action.replace(/^.*?(?:調到|調至|轉到|轉任|改任|轉職至|轉調至)/, '').replace(/(?:工作|任職|服務|上班)$/, '') : '',
        roleMatch = /(?:店長|藥師|負責人|採購|店員|主管|助理|經理)$/.exec(moving ? target : /^(?:是|擔任)/.test(action) ? action : ''),
        role = roleMatch?.[0] || '',
        place = moving ? (role ? target.slice(0, -role.length).replace(/(?:擔任|任)$/, '') : target)
          : /^(?:在|於|任職於)/.test(action) ? action.replace(/^(?:任職於|在|於)/, '').replace(/(?:工作|任職|服務)$/, '')
            : role ? action.replace(/^(?:是|擔任)/, '').slice(0, -role.length) : '',
        state = /^離職|^離開本店/.test(action) ? 'left' : /^退休/.test(action) ? 'retired'
          : /^不再擔任/.test(action) ? 'role-ended:' + insightScanText(action.replace(/^不再擔任/, ''))
            : moving ? 'moved' : 'working';
      if (incoming && (state === 'working' || historical || !(when || /了$|^(?:調|轉|改)/.test(action)))) continue;
      facts.push({ subjects: [subject], domain: 'employment', state, place: insightScanText(place), role, historical, correction: false, quote,
        signature: JSON.stringify([[subject], 'employment', state, insightScanText(place), role]) });
    }
  }
  return facts;
}
function insightScanHeadlineSupports(headline, original) {
  const matches = claim => claim.domain === original.domain && JSON.stringify(claim.subjects) === JSON.stringify(original.subjects);
  if (insightScanFacts(headline).some(matches)) return true;
  // Analysis headlines often wrap a literal named statement in a short source
  // attribution. Recognize only these explicit wrappers, not arbitrary mentions
  // of the name near a job keyword (e.g. a friendship claim quoting a job note).
  if (insightScanUncertain.test(headline)) return false;
  const subject = original.subjects.length === 1 ? original.subjects[0] : '';
  const transfer = subject && new RegExp('^' + subject + '(?:目前|現在|當時|曾經|曾|已經|已)?(?:由|從)[^，,。；;]{1,40}?(?:調來|(?:調到|調至|轉到|轉任)[^，,。；;的]{1,40})(?=[，,。；;]|$)', 'u');
  for (const raw of insightScanClauses(headline)) {
    const clause = raw.normalize('NFKC').replace(/[\t ]+/g, ''),
      attributed = clause.replace(/^(?:(?:本店|本次|舊|原|拜訪)?(?:紀錄|記錄|筆記)(?:記載|提到|寫到|寫|顯示)?)[：:]?/, '');
    if (attributed === clause) continue;
    if (insightScanFacts(attributed).some(matches)) return true;
    if (original.domain === 'employment' && transfer && transfer.test(attributed)) return true;
  }
  return false;
}
function insightScanPeople(visitData, subject, index) {
  const people = (visitData.people || []).map(id => index.get('person:' + id)).filter(person => person
    && (person.name === subject || person.versions.some(op => op.data.name === subject)));
  return { ids: people.map(person => person.id), unsafe: people.some(person => person.name !== subject || person.confirmed !== true
    || person.deleted || person.conflict || person.sameAs || person.heads.length !== 1) };
}
function insightScanSameSubjects(original, source, candidate, context) {
  if (original.domain !== candidate.fact.domain || JSON.stringify(original.subjects) !== JSON.stringify(candidate.fact.subjects)) return false;
  const oldVisit = context.revisions.get(source.revisionId)?.data;
  if (!oldVisit) return false;
  for (const subject of original.subjects) {
    const oldPeople = insightScanPeople(oldVisit, subject, context.index), newPeople = insightScanPeople(candidate.visit, subject, context.index),
      oldIds = oldPeople.ids, newIds = newPeople.ids;
    if (oldPeople.unsafe || newPeople.unsafe) return false;
    // Same names across stores are never identities. An explicit, safe confirmed
    // person ID on both source and new note is the only cross-store path.
    if (source.storeId !== candidate.visit.store && (oldIds.length !== 1 || newIds.length !== 1 || oldIds[0] !== newIds[0])) return false;
    if (oldIds.length > 1 || newIds.length > 1 || oldIds.length && newIds.length && oldIds[0] !== newIds[0]) return false;
  }
  return true;
}
function insightScanComparison(original, incoming) {
  if (original.signature === incoming.signature) return null;
  if (incoming.domain === 'identity') {
    if (original.state !== 'same-person' || incoming.state !== 'different-people') return null;
    return { kind: 'possible-contradiction', reason: '新筆記明確更正同一人判斷，可能與原線索矛盾；原確認及歷史仍保留。' };
  }
  if (incoming.domain === 'relationship') {
    const comparable = incoming.state === 'not-friends' && original.state === 'friends'
      || incoming.state === 'divorced' && original.state === 'married'
      || incoming.state === 'contact-ended' && ['friends', 'colleagues'].includes(original.state);
    if (!comparable) return null;
    return { kind: incoming.correction && !original.historical ? 'possible-contradiction' : 'important-change',
      reason: original.historical ? '新筆記記載同一主體的關係現況變化；這不否定原線索記載的歷史。'
        : incoming.correction ? '新筆記明確更正原關係說法，可能與原線索矛盾；尚未取代原確認。'
          : '新筆記明確記載同一主體的關係變化，可能影響後續互動；原確認仍保留。' };
  }
  // Another departure is not new information simply because its wording or
  // record ID changed. Employment changes cannot contradict a past transfer.
  if (['left', 'retired'].includes(original.state) && ['left', 'retired'].includes(incoming.state)) return null;
  if (incoming.state === 'moved' && ['working', 'moved'].includes(original.state)
    && (incoming.role && incoming.role === original.role && (!incoming.place || !original.place || incoming.place === original.place)
      || !incoming.role && incoming.place && incoming.place === original.place)) return null;
  return { kind: 'important-change', reason: original.historical
    ? '新筆記記載同一主體的任職現況變化；這不否定原線索記載的歷史。'
    : '新筆記明確記載同一主體的離職、調任或職務變化，可能影響後續互動；原確認仍保留。' };
}
export async function scanInsightChanges(bundle) {
  validateBundle(bundle);
  const context = insightEvidenceContext(bundle), bySubject = new Map(), factsByRevision = new Map(), stores = [];
  const revisionFacts = op => {
    if (!factsByRevision.has(op.id)) factsByRevision.set(op.id, insightScanFacts(op.data.text));
    return factsByRevision.get(op.id);
  };
  for (const visit of context.index.values()) {
    if (visit.type !== 'visit' || !safeInsightVisit(visit, context.index)) continue;
    const head = visit.heads[0];
    if (!insightInstant(head.at)) continue;
    for (const fact of insightScanFacts(visit.text, true)) {
      const key = JSON.stringify([fact.subjects, fact.domain]), list = bySubject.get(key) || [];
      list.push({ fact, visit, head }); bySubject.set(key, list);
    }
  }
  for (const store of context.index.values()) {
    if (store.type !== 'store' || !safeInsightStore(store) || !validStoreInsights(store.preVisitInsights)) continue;
    const changes = [];
    for (const entry of store.preVisitInsights.entries) {
      const review = sharedInsightReview(context, store.id, entry), local = currentInsightEvent(store, entry);
      if (review.status !== 'confirmed' || review.sharedConflict || !insightInstant(review.reviewedAt)) continue;
      const event = local || context.index.get('store:' + review.sharedFrom?.storeId)?.preVisitInsightReviews?.find(item => item.id === review.sharedFrom.eventId);
      if (!event || event.status !== 'confirmed' || (store.storeMergeStaleEntries || []).some(item => item.id === entry.id && item.key === insightEntryKey(entry))) continue;
      const resolved = entry.evidence.map(source => resolveInsightEvidenceForDisplay(source, context));
      // Source safety is not reclassified as a semantic contradiction. Keep the
      // strict sourceCurrent write gate independent from these display hints.
      if (resolved.some(source => !source.historicalAvailable || !safeInsightStore(context.index.get('store:' + source.storeId))
        || storeInsightsIdentityKey(context.index.get('store:' + source.storeId)) !== source.storeIdentityKey
        || !safeInsightVisit(context.index.get('visit:' + source.visitId), context.index)
        || context.index.get('visit:' + source.visitId).store !== source.storeId)) continue;
      const seen = new Set();
      for (const source of entry.evidence.filter(item => item.role === 'support')) for (const original of insightScanFacts(source.quote)) {
        // A quoted incidental person is insufficient: the card's actual claim
        // must name every compared subject. Questions/limitations are not claims.
        if (!original.subjects.every(subject => entry.headline.includes(subject))
          || !insightScanHeadlineSupports(entry.headline, original)) continue;
        const candidates = bySubject.get(JSON.stringify([original.subjects, original.domain])) || [];
        for (const candidate of candidates) {
          const { fact, visit, head } = candidate;
          if (head.at <= review.reviewedAt || !insightScanSameSubjects(original, source, candidate, context)) continue;
          // A newly imported old diary entry is not a newly occurring event.
          if (visit.date && visit.date < attendanceTaipeiDate(review.reviewedAt)
            && !(visit.id === source.visitId && /目前|現在|本次確認|經確認|更正/.test(fact.quote))) continue;
          if (entry.evidence.some(old => insightScanText(old.quote).includes(insightScanText(fact.quote)))) continue;
          if (visit.versions.some(op => insightInstant(op.at) && op.at <= review.reviewedAt
            && revisionFacts(op).some(old => old.signature === fact.signature))) continue;
          const comparison = insightScanComparison(original, fact);
          if (!comparison) continue;
          const semantic = JSON.stringify([visit.store, visit.id, fact.signature, comparison.kind]);
          if (seen.has(semantic)) continue;
          seen.add(semantic);
          const id = await hashBytes(enc.encode(JSON.stringify(['insight-change-1', bundle.vaultId, store.id,
            canonicalInsightEntry(entry), canonicalInsightReview(event), semantic, comparison.reason])));
          changes.push({ id, entryId: entry.id, ...comparison,
            originalEvidence: entry.evidence.map(old => ({ storeId: old.storeId, visitId: old.visitId, revisionId: old.revisionId, quote: old.quote })),
            newEvidence: { storeId: visit.store, visitId: visit.id, revisionId: head.id, quote: fact.quote } });
        }
      }
    }
    if (changes.length) stores.push({ storeId: store.id, changes: changes.sort((a, b) => a.id.localeCompare(b.id)) });
  }
  return { stores: stores.sort((a, b) => a.storeId.localeCompare(b.storeId)) };
}

// Explicitly downloaded private analysis source: current heads only, with a
// fixed field allowlist. Never include CSV, snapshots, blobs or full history.
export function buildStoreInsightsSource(bundle, at = new Date().toISOString()) {
  validateBundle(bundle);
  if (!insightInstant(at)) throw new Error('分析來源匯出時間不正確。');
  const index = insightRecordIndex(bundle), stores = [], visits = [];
  for (const record of index.values()) {
    if (record.type === 'store') {
      const current = resolveStoreInsights(index, record.id), validIds = new Set(current.entries.map(entry => entry.id));
      const availableInsights = current.entries.length ? { ...record.preVisitInsights, entries: record.preVisitInsights.entries.filter(entry => validIds.has(entry.id)) } : null;
      stores.push({ storeId: record.id, name: record.name, eligible: safeInsightStore(record), deleted: record.deleted, conflict: record.conflict,
        csvIdentityPending: record.csvIdentityPending === true, mergedInto: record.mergedInto ?? '', sourceMissing: record.sourceMissing === true, googleUpdatePending: record.googleUpdatePending === true,
        heads: record.heads.map(head => ({ id: head.id, deleted: head.deleted, data: JSON.parse(storeInsightsIdentityKey(head.data)) })),
        availableInsights: structuredClone(availableInsights), staleInsightCount: current.staleCount });
    } else if (record.type === 'visit') {
      visits.push({ visitId: record.id, eligible: safeInsightVisit(record, index), deleted: record.deleted, conflict: record.conflict,
        heads: record.heads.map(head => ({ id: head.id, deleted: head.deleted, data: { store: head.data.store, text: head.data.text, source: head.data.source, sourceMissing: head.data.sourceMissing === true, googleUpdatePending: head.data.googleUpdatePending === true } })) });
    }
  }
  return { format: 'pharmacy-store-insights-source-1', vaultId: bundle.vaultId, generatedAt: at, sourceAsOf: attendanceTaipeiDate(at), stores, visits,
    coverage: { stores: stores.length, visits: visits.length, eligibleStores: stores.filter(store => store.eligible).length, eligibleVisits: visits.filter(visit => visit.eligible).length,
      unlinkedVisits: visits.filter(visit => visit.heads.some(head => !index.has('store:' + head.data.store))).length } };
}
export function planStoreInsights(bundle, input) {
  validateBundle(bundle); validateStoreInsightsImport(input);
  if (bundle.vaultId !== input.vaultId) throw new Error('分析資料屬於另一個資料庫；尚未寫入任何資料。');
  const index = insightRecordIndex(bundle), ready = [], excluded = [], unchanged = [];
  for (const item of input.stores) {
    const store = index.get('store:' + item.storeId), reject = reason => excluded.push({ storeId: item.storeId, reason });
    if (!safeInsightStore(store)) { reject('門市不存在，或已刪除、衝突、身分待確認／已整併。'); continue; }
    if (!item.insights.entries.every(entry => resolveInsightEntry(entry, item.storeId, index))) { reject('至少一筆來源已更新、無法核實，或缺少本店直接證據；整間分析不套用。'); continue; }
    const before = store.heads[0].data.preVisitInsights ?? null;
    if (JSON.stringify(before) === JSON.stringify(item.insights)) { unchanged.push({ storeId: store.id, storeName: store.name }); continue; }
    if (store.heads[0].id !== item.expectedStoreHead) { reject('門市已產生新版本，請依最新資料重新核對。'); continue; }
    ready.push({ storeId: store.id, storeName: store.name, before: structuredClone(before), after: structuredClone(item.insights), expectedHead: store.heads[0].id });
  }
  return { ready, excluded, unchanged };
}
export function applyStoreInsights(bundle, input, expected, device) {
  const current = planStoreInsights(bundle, input);
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('分析預覽後資料已改變；請重新核對，尚未寫入任何資料。');
  if (!current.ready.length) return bundle;
  if (!insightId(device)) throw new Error('裝置識別不完整；尚未寫入任何資料。');
  const next = structuredClone(bundle), index = insightRecordIndex(bundle); next.schema = Math.max(2, next.schema);
  for (const item of current.ready) {
    const store = index.get('store:' + item.storeId);
    next.ops.push(revision('store', store.id, { ...store.heads[0].data, preVisitInsights: item.after }, [item.expectedHead], device));
  }
  return validateBundle(next);
}

// Explicit two-ID store merge. Plans are inert, reproducible descriptions; only
// the caller can persist the returned append-only bundle after final approval.
function mergeCanonical(value) {
  if (Array.isArray(value)) return value.map(mergeCanonical);
  if (plain(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, mergeCanonical(value[key])]));
  return value;
}
const mergeJSON = value => JSON.stringify(mergeCanonical(value));
const mergeEqual = (a, b) => mergeJSON(a) === mergeJSON(b);
const mergeEmpty = value => value === undefined || value === null || value === '' || Array.isArray(value) && !value.length;
function validStoreMergeHistory(items) {
  return Array.isArray(items) && items.length <= 100 && items.every(item => insightKeys(item, ['id', 'keeperId', 'donorId', 'keeperHead', 'donorHead', 'keeperName', 'donorName', 'name', 'visitMoves', 'identityChanges'])
    && ['id', 'keeperId', 'donorId', 'keeperHead', 'donorHead'].every(key => insightId(item[key])) && item.keeperId !== item.donorId
    && ['keeperName', 'donorName', 'name'].every(key => insightText(item[key], 200))
    && Array.isArray(item.visitMoves) && item.visitMoves.length <= 5000 && item.visitMoves.every(move => insightKeys(move, ['id', 'fromRevision', 'toRevision']) && Object.values(move).every(insightId))
    && new Set(item.visitMoves.map(move => move.id)).size === item.visitMoves.length
    && Array.isArray(item.identityChanges) && item.identityChanges.length === 2 && item.identityChanges.every(change => insightKeys(change, ['id', 'before', 'after']) && insightId(change.id) && validInsightIdentityKey(change.before) && validInsightIdentityKey(change.after)))
    && new Set(items.map(item => item.id)).size === items.length;
}
function mergedInsightEntry(entry, record) {
  const next = structuredClone(entry);
  for (const evidence of next.evidence) {
    const identity = record.identityChanges.find(change => change.id === evidence.storeId && change.before === evidence.storeIdentityKey);
    if (identity) {
      evidence.storeIdentityKey = identity.after;
      if (evidence.storeId === record.donorId) evidence.storeId = record.keeperId;
    }
    const move = record.visitMoves.find(item => item.id === evidence.visitId && item.fromRevision === evidence.revisionId);
    if (move) evidence.revisionId = move.toRevision;
  }
  return next;
}
function validateStoreMergeProvenance(bundle, seen) {
  const records = new Map();
  for (const op of bundle.ops) for (const record of op.data.storeMergeHistory || []) {
    if (op.type !== 'store' || ![record.keeperId, record.donorId].includes(op.entity)) throw new Error('門市整併歷史歸屬不符。');
    if (records.has(record.id) && !mergeEqual(records.get(record.id), record)) throw new Error('門市整併歷史內容不一致。');
    records.set(record.id, record);
  }
  for (const record of records.values()) {
    const keeper = seen.get(record.keeperHead), donor = seen.get(record.donorHead), merged = seen.get(record.id);
    if (!keeper || !donor || !merged || keeper.type !== 'store' || donor.type !== 'store' || keeper.entity !== record.keeperId || donor.entity !== record.donorId
      || keeper.deleted || donor.deleted || merged.type !== 'store' || merged.entity !== record.keeperId || merged.deleted || !merged.parents.includes(record.keeperHead)
      || merged.data.name !== record.name || keeper.data.name !== record.keeperName || donor.data.name !== record.donorName
      || !merged.data.storeMergeHistory?.some(item => mergeEqual(item, record))) throw new Error('門市整併歷史缺少原始版本或保存結果。');
    const after = storeInsightsIdentityKey(merged.data);
    for (const original of [keeper, donor]) if (!record.identityChanges.some(change => change.id === original.entity && change.before === storeInsightsIdentityKey(original.data) && change.after === after)) throw new Error('門市整併身分來源不符。');
    if (!bundle.ops.some(op => op.type === 'store' && op.entity === record.donorId && op.deleted && op.parents.includes(record.donorHead) && op.data.mergedInto === record.keeperId && op.data.mergeDecision === record.id && op.data.storeMergeHistory?.some(item => mergeEqual(item, record)))) throw new Error('門市整併缺少封存版本。');
    for (const move of record.visitMoves) {
      const before = seen.get(move.fromRevision), moved = seen.get(move.toRevision);
      if (!before || !moved || before.type !== 'visit' || moved.type !== 'visit' || before.entity !== move.id || moved.entity !== move.id || before.deleted || moved.deleted
        || before.data.store !== record.donorId || moved.data.store !== record.keeperId || !moved.parents.includes(before.id) || Object.hasOwn(moved, 'visitAttendance')
        || !mergeEqual({ ...before.data, store: record.keeperId }, moved.data)) throw new Error('門市整併拜訪搬移來源不符。');
    }
  }
  for (const op of bundle.ops) for (const event of op.data.preVisitInsightReviews || []) {
    if (!event.carriedFrom) continue;
    const ref = event.carriedFrom, record = records.get(ref.mergeId), source = seen.get(ref.sourceRevision), previous = source?.data.preVisitInsightReviews?.find(item => item.id === ref.eventId);
    if (!record || !source || source.type !== 'store' || source.entity !== ref.storeId || !previous || previous.id === event.id
      || (ref.storeId === record.donorId ? op.entity !== record.keeperId : op.entity !== ref.storeId)
      || ['status', 'reviewedBy', 'reviewedAt', 'sourceAsOf'].some(key => previous[key] !== event[key])
      || !mergeEqual(mergedInsightEntry(previous.entry, record), event.entry)) throw new Error('沿用審核缺少完全相符的原始審核與同店整併證據。');
  }
}
async function storeMergeFingerprint(bundle) {
  return hashBytes(enc.encode(mergeJSON({ ...bundle, ops: [...bundle.ops].sort((a, b) => a.id.localeCompare(b.id)) })));
}
function mergeUniqueArrays(left, right, field) {
  const values = [...(left || []), ...(right || [])], seen = new Set(), out = [];
  for (const value of values) { const key = mergeJSON(value); if (!seen.has(key)) { seen.add(key); out.push(structuredClone(value)); } }
  if (field === 'nextRememberTasks') {
    const ids = new Set();
    for (const task of out) { if (ids.has(task.id)) throw new Error('兩間門市有相同任務 ID 但內容或完成狀態不同，請先核對。'); ids.add(task.id); }
  }
  return out;
}
/** Pure readonly preview, with no new timestamps, random IDs or persisted state. */
export async function planStoreMerge(bundle, request) {
  bundle = structuredClone(bundle); request = structuredClone(request);
  validateBundle(bundle);
  if (!plain(request) || Object.keys(request).sort().join(',') !== 'donorId,keeperId,name' || !insightId(request.keeperId) || !insightId(request.donorId) || request.keeperId === request.donorId || !insightText(request.name, 200) || request.name !== request.name.trim()) throw new Error('請指定兩筆不同門市 ID 與正式名稱。');
  const rawSize = enc.encode(JSON.stringify(bundle)).length;
  if (rawSize > MAX_BYTES) throw new Error('資料庫超過安全整併預覽大小上限。');
  const records = project(bundle).sort((a, b) => (a.type + ':' + a.id).localeCompare(b.type + ':' + b.id)), index = new Map(records.map(item => [item.type + ':' + item.id, item]));
  if (records.some(item => item.conflict)) throw new Error('資料庫有同步衝突，請先核對後再預覽門市整併。');
  const keeper = index.get('store:' + request.keeperId), donor = index.get('store:' + request.donorId);
  if (bundle.ops.some(op => (op.data.preVisitInsightRelations || []).some(relation => [request.keeperId, request.donorId].includes(op.entity)
    || relation.members.some(member => [request.keeperId, request.donorId].includes(member.storeId))))) throw new Error('門市保有人物關係對應或被其他店引用，須另行核對所有關係與審核歸屬；本次不自動整併。');
  if ([keeper, donor].some(store => store?.monthlyVisits?.length || store?.versions?.some(op => op.data.monthlyVisits?.length))) throw new Error('門市保有每月拜訪名單歷史，須另行核對各月份的歸屬；本次不自動搬移或整併。');
  if ([keeper, donor].some(store => store?.datePlans?.length || store?.datePlanOrder?.length || store?.versions?.some(op => op.data.datePlans?.length || op.data.datePlanOrder?.length))) throw new Error('門市保有行程與準備紀錄，須另行核對日期、備品與已帶上狀態的歸屬；本次不自動搬移或整併。');
  for (const store of [keeper, donor]) if (!safeInsightStore(store) || store.storeMergeHistory?.length) throw new Error('門市已刪除、待確認、已有整併歷史或來源未核對；本次不合併。');
  const selected = new Set([keeper.id, donor.id]);
  if (records.some(item => item.type === 'store' && (item.qualityDistinct || []).some(review => selected.has(item.id) || selected.has(review.store)))) throw new Error('相關門市保存了不同門市裁定，須先人工核對；不能用整併覆蓋。');
  const baseFingerprint = await storeMergeFingerprint(bundle);
  const mergeKey = await hashBytes(enc.encode(mergeJSON([baseFingerprint, request])));
  const newId = async (type, id) => 'sm-' + (await hashBytes(enc.encode(mergeKey + ':' + type + ':' + id))).slice(0, 60);
  const keeperRevision = await newId('store', keeper.id), donorRevision = await newId('store', donor.id);
  const data = structuredClone(keeper.heads[0].data);
  const specialized = new Set(['name', 'mapUrl', 'csvSources', 'csvAliases', 'lists', 'csvDecisionGroups', 'csvIdentityRules', 'enrichmentSources', 'nextRememberTasks', 'nextRememberImports', 'preVisitInsights', 'preVisitInsightReviews', 'storeMergeHistory', 'storeMergeStaleEntries']);
  for (const [field, value] of Object.entries(donor.heads[0].data)) {
    if (specialized.has(field) || mergeEmpty(value)) continue;
    if (mergeEmpty(data[field])) data[field] = structuredClone(value);
    else if (!mergeEqual(data[field], value)) throw new Error('兩間門市「' + field + '」內容不同，先核對才能整併；不會自動覆蓋或拼接。');
  }
  data.name = request.name;
  // The chosen primary map URL remains exact; alternate URLs remain in immutable
  // source/identity history. They are not silently substituted to bypass identity checks.
  for (const field of ['csvSources', 'lists', 'csvDecisionGroups', 'csvIdentityRules', 'enrichmentSources', 'nextRememberTasks', 'nextRememberImports']) {
    if (keeper[field] !== undefined || donor[field] !== undefined) data[field] = mergeUniqueArrays(keeper[field], donor[field], field);
  }
  data.csvAliases = mergeUniqueArrays([...(keeper.csvAliases || []), keeper.name], [...(donor.csvAliases || []), donor.name], 'csvAliases');
  const movedVisits = records.filter(item => item.type === 'visit' && !item.deleted && item.store === donor.id).sort((a, b) => a.id.localeCompare(b.id));
  const visitMoves = [];
  for (const visit of movedVisits) visitMoves.push({ id: visit.id, fromRevision: visit.heads[0].id, toRevision: await newId('visit', visit.id) });
  const record = { id: keeperRevision, keeperId: keeper.id, donorId: donor.id, keeperHead: keeper.heads[0].id, donorHead: donor.heads[0].id,
    keeperName: keeper.name, donorName: donor.name, name: request.name, visitMoves,
    identityChanges: [keeper, donor].map(store => ({ id: store.id, before: storeInsightsIdentityKey(store), after: storeInsightsIdentityKey(data) })) };
  data.storeMergeHistory = [record];
  const changes = [], outputData = new Map([[keeper.id, data]]), staleByStore = new Map();
  const cardSources = new Map(), externalIds = new Set();
  // Inventory all currently stored cards, including rejected cards. Only cards
  // resolving exactly before the merge can be rebound; old stale cards stay stale.
  for (const store of records.filter(item => item.type === 'store' && !item.deleted)) {
    const targetId = store.id === donor.id ? keeper.id : store.id;
    const target = outputData.get(targetId) || structuredClone(store.heads[0].data);
    const sourceProfile = store.preVisitInsights;
    if (!sourceProfile) continue;
    const applicable = selected.has(store.id) || sourceProfile.entries.some(entry => entry.evidence.some(source => selected.has(source.storeId)));
    if (!applicable) continue;
    if (!selected.has(store.id) && !safeInsightStore(store)) throw new Error('其他門市的相關分析目前待確認或來源失效，須先核對後再整併。');
    outputData.set(targetId, target);
    if (!selected.has(store.id)) externalIds.add(store.id);
    const entries = cardSources.get(targetId) || [];
    for (const entry of sourceProfile.entries) {
      const priorBlocked = (store.storeMergeStaleEntries || []).some(item => item.id === entry.id && item.key === insightEntryKey(entry));
      const wasValid = !priorBlocked && !!resolveInsightEntry(entry, store.id, index);
      const after = wasValid ? mergedInsightEntry(entry, record) : structuredClone(entry);
      if (entries.some(item => item.after.id === after.id)) throw new Error('兩間門市有相同分析卡 ID，先核對各自分析與審核，不能自動合併。');
      entries.push({ owner: store, before: entry, after, wasValid, profile: sourceProfile });
      if (!wasValid) { const list = staleByStore.get(targetId) || []; list.push({ id: after.id, key: insightEntryKey(after) }); staleByStore.set(targetId, list); }
    }
    cardSources.set(targetId, entries);
  }
  let carriedReviews = 0, reboundCards = 0, staleCards = 0;
  for (const [storeId, cards] of cardSources) {
    const target = outputData.get(storeId), first = cards[0];
    if (new Set(cards.map(card => card.owner.id)).size > 1 && cards.some(card => !mergeEqual([card.profile.batchId, card.profile.generatedAt, card.profile.sourceAsOf], [first.profile.batchId, first.profile.generatedAt, first.profile.sourceAsOf]))) throw new Error('兩間門市的分析來自不同批次或資料日期，須先核對逐卡來源；本次保留全部原分析、不合併。');
    const existingProfile = target.preVisitInsights?.entries.length ? target.preVisitInsights : first?.profile || target.preVisitInsights;
    if (existingProfile) target.preVisitInsights = { ...structuredClone(existingProfile), entries: cards.map(card => card.after) };
    if (staleByStore.has(storeId)) target.storeMergeStaleEntries = staleByStore.get(storeId);
    // Existing event objects are never changed or transplanted under another owner.
    // A continuity event has a new ID and explicit provenance, while its original
    // Kit status and timestamp remain exact. The original event remains in history.
    const reviews = [...(target.preVisitInsightReviews || [])];
    for (const card of cards) {
      if (!card.wasValid) { staleCards++; continue; }
      if (!mergeEqual(card.before, card.after) || card.owner.id !== storeId) reboundCards++;
      const previous = [...(card.owner.preVisitInsightReviews || [])].reverse().find(event => insightEntryKey(event.entry) === insightEntryKey(card.before));
      if (!previous || mergeEqual(card.before, card.after) && card.owner.id === storeId) continue;
      const event = { ...structuredClone(previous), id: await newId('review', card.owner.id + ':' + previous.id), entry: card.after,
        carriedFrom: { storeId: card.owner.id, sourceRevision: card.owner.heads[0].id, eventId: previous.id, mergeId: record.id } };
      reviews.push(event); carriedReviews++;
    }
    if (reviews.length) target.preVisitInsightReviews = reviews;
  }
  const donorData = { ...structuredClone(donor.heads[0].data), mergedInto: keeper.id, mergeDecision: record.id, storeMergeHistory: [record] };
  outputData.set(donor.id, donorData);
  for (const [id, after] of [...outputData].sort(([a], [b]) => a.localeCompare(b))) {
    const original = index.get('store:' + id);
    if (!validData('store', after)) throw new Error('整併後門市、提醒或分析資料超過格式／容量上限，原資料未改動。');
    if (mergeEqual(original.heads[0].data, after) && id !== donor.id) continue;
    changes.push({ type: 'store', id, beforeHead: original.heads[0].id, before: structuredClone(original.heads[0].data), after, deleted: id === donor.id,
      newRevisionId: id === keeper.id ? keeperRevision : id === donor.id ? donorRevision : await newId('store', id) });
  }
  for (const visit of movedVisits) changes.push({ type: 'visit', id: visit.id, beforeHead: visit.heads[0].id, before: structuredClone(visit.heads[0].data), after: { ...structuredClone(visit.heads[0].data), store: keeper.id }, deleted: false, newRevisionId: visitMoves.find(move => move.id === visit.id).toRevision });
  const plan = { format: 'pharmacy-store-merge-plan-1', vaultId: bundle.vaultId, baseFingerprint, keeperId: keeper.id, donorId: donor.id, name: request.name,
    keeper: { id: keeper.id, name: keeper.name, head: keeper.heads[0].id }, donor: { id: donor.id, name: donor.name, head: donor.heads[0].id },
    summary: { movedVisits: movedVisits.length, keeperVisits: records.filter(item => item.type === 'visit' && !item.deleted && item.store === keeper.id).length,
      deletedVisitsPreserved: records.filter(item => item.type === 'visit' && item.deleted && selected.has(item.store)).length,
      tasks: data.nextRememberTasks?.length || 0, completedTasks: data.nextRememberTasks?.filter(task => task.completedAt).length || 0,
      donorHistoricalCompletedTasks: reminderTaskHistory(donor).length, insightCards: data.preVisitInsights?.entries.length || 0, reboundCards, staleCards, carriedReviews,
      externalStores: [...externalIds].sort(), attendanceKeeper: bundle.ops.filter(op => op.visitAttendance?.store === keeper.id).length,
      attendanceDonor: bundle.ops.filter(op => op.visitAttendance?.store === donor.id).length, sourceSnapshots: records.filter(item => item.type === 'source').length,
      sourceRecords: data.csvSources?.length || 0, addedRevisions: changes.length }, changes,
    warnings: ['原始門市與拜訪歷史、CSV、Source Snapshot、附件全部保留；次門市封存於回收桶，不提供一鍵撤銷合併。',
      '實際拜訪確認仍保留原門市 ID，不搬移、不複製，也不新增今天的拜訪。',
      '來源已失效的分析維持失效；次門市歷史分析、原審核與歷史完成任務可由來源歷史查看。'] };
  if (enc.encode(JSON.stringify(plan)).length > 8 * 1024 * 1024) throw new Error('整併預覽超過 8 MB 上限，請先檢查來源資料；尚未寫入。');
  // Validate the exact planned graph, without using revision() or generating time.
  const check = structuredClone(bundle);
  for (const change of changes) check.ops.push({ id: change.newRevisionId, type: change.type, entity: change.id, data: structuredClone(change.after), parents: [change.beforeHead], device: 'merge-preview', deleted: change.deleted, at: '2000-01-01T00:00:00.000Z' });
  check.schema = Math.max(2, check.schema); validateBundle(check);
  if (enc.encode(JSON.stringify(check)).length > MAX_BYTES) throw new Error('整併後超過資料庫容量上限，原資料未改動。');
  return plan;
}
export async function applyStoreMerge(bundle, plan, device) {
  const original = bundle; bundle = structuredClone(bundle); plan = structuredClone(plan);
  if (!plain(plan) || plan.format !== 'pharmacy-store-merge-plan-1' || !insightId(device)) throw new Error('門市整併預覽或裝置識別不完整；尚未寫入。');
  const verified = await planStoreMerge(bundle, { keeperId: plan.keeperId, donorId: plan.donorId, name: plan.name });
  if (!mergeEqual(verified, plan) || !mergeEqual(original, bundle)) throw new Error('資料或整併預覽已改變，請重新核對；尚未寫入。');
  const next = structuredClone(bundle), at = new Date().toISOString();
  next.schema = Math.max(2, next.schema);
  for (const change of verified.changes) next.ops.push({ id: change.newRevisionId, type: change.type, entity: change.id, data: structuredClone(change.after), parents: [change.beforeHead], device, deleted: change.deleted, at });
  validateBundle(next);
  if (enc.encode(JSON.stringify(next)).length > MAX_BYTES) throw new Error('整併後資料超過容量上限，尚未寫入。');
  return { bundle: next, summary: structuredClone(verified.summary) };
}

// Source-backed organization assignments. These are never inferred visit links.
export async function planStoreSupervision(bundle, packet) {
  validateBundle(bundle);
  const p = structuredClone(packet), source = p?.sourceDocument;
  if (p?.format !== 'pharmacy-store-supervision-1' || !supervisionText(p.organization, 200) || !supervisionDate(p.effectiveDate) || !source || !validSupervisionDocument({blob:source.blob,name:source.name,mime:source.mime}) || typeof source.base64 !== 'string' || source.base64.length > 4200000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(source.base64) || !Array.isArray(p.people) || p.people.length > 100 || !Array.isArray(p.assignments) || p.assignments.length > 1500) throw new Error('小區督導資料包格式不符。');
  const bytes = unb64(source.base64);
  if (!bytes.length || await hashBytes(bytes) !== source.blob) throw new Error('來源圖 SHA256 不符。');
  const people = new Map();
  for (const person of p.people) {
    if (!supervisionText(person.key, 200) || !supervisionText(person.name, 200) || people.has(person.key)) throw new Error('督導身分識別重複或不完整。');
    people.set(person.key, person);
  }
  const records = project(bundle), stores = records.filter(r => r.type === 'store'), persons = records.filter(r => r.type === 'person');
  const rows = p.assignments.map((a, index) => {
    if (!people.has(a.personKey) || !supervisionText(a.storeName, 200) || !supervisionText(a.areaCode, 100) || !supervisionText(a.areaName, 200) || !str(a.storeCode, 100) || !supervisionText(a.sourceLabel, 500) || a.storeId !== undefined && !supervisionText(a.storeId,100)) throw new Error('門市對照欄位不完整。');
    const person = people.get(a.personKey), matches = stores.filter(s => a.storeId ? s.id === a.storeId : s.name === a.storeName);
    const row = {...a, rowKey:String(index), supervisorName:person.name, storeId:matches.length === 1 ? matches[0].id : '', status:'review', reason:'門市不存在或有同名多筆'};
    if (matches.length !== 1) return row;
    const s = matches[0];
    if (s.name !== a.storeName || s.deleted || s.conflict || s.csvIdentityPending || s.mergedInto) return {...row,reason:'門市狀態或身分需要核對'};
    if (!a.storeId && stores.some(other => other.id !== s.id && other.versions.some(v => v.data.name === a.storeName))) return {...row,reason:'歷史同名門市需要核對'};
    const known = persons.filter(r => r.versions.some(v => v.data.supervisorKey === person.key));
    if (known.length > 1 || known.some(r => r.deleted || r.conflict || r.sameAs || r.supervisorKey !== person.key || r.name !== person.name)) return {...row,reason:'既有督導身分、姓名或狀態需要核對'};
    if (!known.length && persons.some(r => r.versions.some(v => v.data.name === person.name))) return {...row,reason:'已有同名人物，不能自動合併或另建'};
    const after = {organization:p.organization,areaCode:a.areaCode,areaName:a.areaName,personId:known[0]?.id || '',storeCode:a.storeCode,sourceLabel:a.sourceLabel,sourceDocument:{blob:source.blob,name:source.name,mime:source.mime},effectiveDate:p.effectiveDate};
    const before = s.supervision || null, comparison = before ? {...before} : null; if (comparison) delete comparison.recordedAt;
    return {...row,status:known.length && JSON.stringify(comparison) === JSON.stringify(after) ? 'unchanged' : 'ready',reason:'',personId:known[0]?.id || '',before,after,change:before ? 'update':'add'};
  });
  for (const row of rows) if (row.storeId && rows.filter(r => r.storeId === row.storeId).length > 1) {row.status='review'; row.reason='來源多列對應同一門市';}
  const fingerprint = await hashBytes(enc.encode(JSON.stringify([bundle,p])));
  return {fingerprint, rows, summary:{ready:rows.filter(r=>r.status==='ready').length,unchanged:rows.filter(r=>r.status==='unchanged').length,review:rows.filter(r=>r.status==='review').length}};
}
export async function applyStoreSupervision(bundle, packet, plan, selectedStoreIds, device) {
  const current = await planStoreSupervision(bundle,packet);
  if (JSON.stringify(current) !== JSON.stringify(plan) || !Array.isArray(selectedStoreIds) || new Set(selectedStoreIds).size !== selectedStoreIds.length || !supervisionText(device,100)) throw new Error('資料或預覽已改變，請重新核對；尚未寫入。');
  const selected = selectedStoreIds.map(id=>current.rows.find(r=>r.storeId===id && r.status==='ready'));
  if (selected.some(r=>!r)) throw new Error('選取項目不在可套用清單內。');
  const next=structuredClone(bundle), people=new Map(), records=project(bundle);
  if (!selected.length) return {bundle:next,summary:{stores:0,people:0}};
  const source=packet.sourceDocument;
  if (next.blobs[source.blob] && next.blobs[source.blob] !== source.base64) throw new Error('來源圖識別衝突。');
  next.blobs[source.blob]=source.base64;
  for (const row of selected) {
    let personId=row.personId || people.get(row.personKey);
    if (!personId) {personId=uuid();people.set(row.personKey,personId);next.ops.push(revision('person',personId,{name:row.supervisorName,role:packet.organization+'小區督導',desc:'',confirmed:true,sameAs:'',supervisorKey:row.personKey},[],device));}
    const store=records.find(r=>r.type==='store' && r.id===row.storeId);
    next.ops.push(revision('store',store.id,{...store.heads[0].data,supervision:{...row.after,personId,recordedAt:new Date().toISOString()}},store.heads.map(h=>h.id),device));
  }
  validateBundle(next);
  if (enc.encode(JSON.stringify(next)).length>MAX_BYTES) throw new Error('資料超過容量上限；尚未寫入。');
  return {bundle:next,summary:{stores:selected.length,people:people.size}};
}
export function supervisedStores(records, personId) {
  const person=records.find(r=>r.type==='person' && r.id===personId);
  if (!person || person.deleted || person.conflict || person.sameAs) return [];
  return records.filter(r=>r.type==='store' && !r.deleted && !r.conflict && !r.csvIdentityPending && !r.mergedInto && r.supervision?.personId===personId);
}


// Local, conservative cross-store discovery. Candidates are evidence, never inferred friendship.
const SUPERVISOR_REVIEW_STATUSES = ['confirmed', 'rejected', 'pending'];
function validSupervisorEntry(e) {
  return plain(e) && str(e.id, 300) && !!e.id && str(e.basis, 12000) && !!e.basis
    && str(e.title, 1000) && str(e.value, 2000) && Array.isArray(e.evidence) && e.evidence.length === 2
    && e.evidence.every(s => plain(s) && ['person','visit'].includes(s.type) && str(s.id,100) && !!s.id && str(s.revisionId,100) && !!s.revisionId && str(s.storeId,100) && str(s.label,500) && str(s.text,2000) && !!s.text);
}
function validSupervisorReview(e) {
  return plain(e) && str(e.id,100) && !!e.id && SUPERVISOR_REVIEW_STATUSES.includes(e.status) && attendanceInstant(e.at) && validSupervisorEntry(e.entry);
}
function validateSupervisorReviews(bundle, ops) {
  const events = new Map();
  for (const op of bundle.ops) for (const event of op.data.relationshipReviews || []) {
    const fingerprint = JSON.stringify([op.entity,event]);
    if (events.has(event.id) && events.get(event.id) !== fingerprint) throw new Error('關係審視歷史識別重複且內容不同。');
    events.set(event.id,fingerprint);
    for (const source of event.entry.evidence) {
      const original = ops.get(source.revisionId);
      const text = source.type === 'person' ? [original?.data.desc, original?.data.relationshipNotes].filter(Boolean).join('\n') : original?.data.text;
      if (!original || original.deleted || original.type !== source.type || original.entity !== source.id || (source.type === 'visit' && original.data.store !== source.storeId) || typeof text !== 'string' || !text.includes(source.text)) throw new Error('關係審視缺少當時引用的原文版本。');
    }
  }
}
function relationshipSafe(r) { return r && !r.deleted && !r.conflict && r.heads?.length === 1 && !r.sameAs && !r.csvIdentityPending && !r.mergedInto && !r.sourceMissing && !r.googleUpdatePending; }
function relationshipSentences(text) {
  return String(text || '').split(/[\n。！!；;]/u).map(s=>s.trim()).filter(s=>s && s.length<=2000 && !/不認識|不是|並非|未確認|待確認|待核實|是否|疑似|可能|同名|聽說|[？?]/u.test(s));
}
export function supervisorRelationships(bundle, personId) {
  const records = project(bundle), person = records.find(r=>r.type==='person' && r.id===personId);
  if (!relationshipSafe(person) || !person.supervisorKey) return [];
  const stores = new Map(records.filter(r=>r.type==='store' && relationshipSafe(r)).map(r=>[r.id,r]));
  const people = records.filter(r=>r.type==='person' && relationshipSafe(r) && r.confirmed && r.name.length>=2);
  const unique = people.filter(p=>records.filter(r=>r.type==='person' && !r.deleted && r.name===p.name).length===1);
  const topics=records.filter(r=>r.type==='topic' && relationshipSafe(r) && !r.csvTag && !r.ruleKey && r.name.length>=2 && records.filter(t=>t.type==='topic' && !t.deleted && t.name===r.name).length===1);
  const targets = [...unique.filter(p=>p.id!==personId),...topics].sort((a,b)=>(a.type+':'+a.id).localeCompare(b.type+':'+b.id)), sources = [];
  for (const visit of records.filter(r=>r.type==='visit' && relationshipSafe(r) && stores.has(r.store))) {
    const sentences=relationshipSentences(visit.text);
    for (const text of sentences) {
      const mentions = [...unique,...topics].filter(p=>text.includes(p.name) || (p.type==='person'?visit.people:visit.topics).includes(p.id) && !visit.text.includes(p.name) && text===sentences[0]).map(p=>p.type+':'+p.id);
      sources.push({type:'visit',id:visit.id,revisionId:visit.heads[0].id,storeId:visit.store,label:stores.get(visit.store).name,text,mentions,anchor:mentions.includes('person:'+personId)});
    }
  }
  const ownText = [person.desc,person.relationshipNotes].filter(Boolean).join('\n');
  // Reviews also create person revisions; use the original revision of unchanged note text.
  const ownMatches = bundle.ops.filter(o=>o.type==='person' && o.entity===personId && !o.deleted && [o.data.desc,o.data.relationshipNotes].filter(Boolean).join('\n')===ownText);
  const ownIds = new Set(ownMatches.map(o=>o.id));
  const ownRevision = ownMatches.filter(o=>!o.parents.some(id=>ownIds.has(id))).sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id))[0];
  for (const text of relationshipSentences(ownText)) sources.push({type:'person',id:personId,revisionId:ownRevision.id,storeId:'',label:person.name+' · 個人筆記',text,mentions:targets.filter(p=>text.includes(p.name)).map(p=>p.type+':'+p.id),anchor:true});
  sources.sort((a,b)=>(a.type+':'+a.id+':'+a.text).localeCompare(b.type+':'+b.id+':'+b.text));
  const entries = [];
  for (const target of targets) {
    const anchors = sources.filter(s=>s.anchor && s.mentions.includes(target.type+':'+target.id));
    const others = sources.filter(s=>s.type==='visit' && s.mentions.includes(target.type+':'+target.id));
    let pair;
    for (const a of anchors) { const b=others.find(b=>b.id!==a.id && b.storeId!==a.storeId); if(b){pair=[a,b];break;} }
    if (!pair) continue;
    const evidence = pair.map(({mentions,anchor,...s})=>s);
    const id = 'supervisor-'+target.type+':'+personId+':'+target.id;
    // Ignore revision-only changes and review writes; only changed cited content reopens a decision.
    const basis = JSON.stringify(evidence.map(s=>[s.type,s.id,s.storeId,s.text]));
    entries.push({id,basis,title:person.name+'的筆記與其他門市，出現共同'+(target.type==='person'?'人物':'主題')+'「'+target.name+'」',value:'可從兩邊記錄的共同話題切入拜訪；先核對人物身分與原句，不能僅憑共同提及就認定友情、同事或介紹關係。',evidence});
    if (entries.length>=30) break;
  }
  return entries;
}
export function supervisorReviewHistory(bundle, personId) {
  const events = new Map();
  for (const op of bundle.ops) if (op.type==='person' && op.entity===personId) for(const e of op.data.relationshipReviews||[]) events.set(e.id,e);
  const current=project(bundle).find(r=>r.type==='person' && r.id===personId);
  const ordered=!current?.conflict ? current?.heads[0]?.data.relationshipReviews||[] : [];
  const currentIds=new Set(ordered.map(e=>e.id));
  return [...events.values()].filter(e=>!currentIds.has(e.id)).sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id)).concat(ordered);
}
export function reviewSupervisorRelationship(bundle, personId, entry, status, device) {
  validateBundle(bundle);
  const person=project(bundle).find(r=>r.type==='person' && r.id===personId);
  const current=supervisorRelationships(bundle,personId).find(e=>e.id===entry?.id);
  if(!relationshipSafe(person) || !SUPERVISOR_REVIEW_STATUSES.includes(status) || !current || JSON.stringify(current)!==JSON.stringify(entry)) throw new Error('來源或人物已有變更，請重新核對後再審視。');
  const history=supervisorReviewHistory(bundle,personId);
  if(history.filter(e=>e.entry.id===entry.id && e.entry.basis===entry.basis).at(-1)?.status===status) return bundle;
  const next=structuredClone(bundle);
  next.ops.push(revision('person',personId,{...person.heads[0].data,relationshipReviews:[...history,{id:uuid(),status,at:new Date().toISOString(),entry}]},[person.heads[0].id],device));
  validateBundle(next); return next;
}

// External monthly analysis is an immutable source, never a visit or a store edit.
const analysisMonth = value => typeof value === 'string' && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith('0000');
export function analysisChannel(value) {
  const name = String(value || '').normalize('NFKC').replace(/\s/g, '');
  if (/^(大樹|大樹藥局|大樹連鎖藥局)$/.test(name)) return '大樹';
  if (/^(佑全|佑全藥局|佑全保健藥妝)$/.test(name)) return '佑全';
  return '';
}
export function analysisStoreChannel(store) {
  // Existing stores include Health Life under the You Chuan group. Recognize
  // that store identity without rewriting its channel, name or source data.
  // The external file channel remains the existing strict 大樹／佑全 contract.
  const field = analysisChannel(store.channel) || (/^健康人生(?:藥局)?$/.test(String(store.channel || '').normalize('NFKC').replace(/\s/g, '')) ? '佑全' : '');
  const name = String(store.name || '').normalize('NFKC').trim().replace(/^(?:[A-Za-z]?\d+)[\s.-]*/, '');
  const prefix = /^(大樹|佑全)/.exec(name)?.[1] || (/^健康人生藥局(?=[\s\-－]|$)/.test(name) ? '佑全' : '');
  return field && prefix && field !== prefix ? '' : field || prefix;
}
export function analysisName(value) {
  return String(value || '').normalize('NFKC').trim().replace(/^[A-Za-z]?\d+[\s.\-－]*/, '')
    .replace(/^(?:大樹連鎖藥局|大樹藥局|大樹|佑全保健藥妝|佑全藥局|佑全|健康人生藥局)[\s\-－]*/, '')
    .replace(/\s/g, '').replace(/藥局$/, '').replace(/店$/, '');
}
// v2 is a separate, closed input contract; v1 originals retain their exact path.
export const YQ_CORE_CHECKS = Object.freeze([
  {id:'core.shelf_haud',label:'架上 HAUD 盒數',type:'number',unit:'盒',min:0,max:999},
  {id:'core.stock_status',label:'HAUD 庫存狀態',type:'single',options:['正常','偏低','斷貨','未確認']},
  {id:'core.push_sku',label:'店員現在主推哪一支',type:'single',options:['HAUD','HAMD','Complete','其他','沒特別推','未詢問'],otherTextOption:'其他'},
  {id:'core.main_action',label:'本店主軸動作',type:'single',options:['做了','忘了','店員不配合','不適用']}
].map(check=>Object.freeze({...check,...(check.options?{options:Object.freeze(check.options)}:{})})));
const analysisCode = code => typeof code==='string' && /^[A-Z]?\d{3,4}$/.test(code);
function analysisInputError(path, message) { throw new Error(`${path}：${message}；尚未匯入，原檔不變。`); }
function analysisKeys(value, required, optional, path) {
  if(!plain(value)) analysisInputError(path,'必須是物件');
  for(const key of Object.keys(value)) if(!required.includes(key) && !optional.includes(key)) analysisInputError(`${path}.${key}`,'不支援的欄位');
  for(const key of required) if(!Object.hasOwn(value,key)) analysisInputError(`${path}.${key}`,'缺少必填欄位');
}
function analysisInputText(value, max, path, nonempty=false) {
  if(!str(value,max) || nonempty && !value.trim()) analysisInputError(path,`必須是${nonempty?'非空白':''}字串，上限 ${max} 字元`);
}
export function parseMonthlyAnalysisDocument(raw) {
  if (!(raw instanceof Uint8Array) || raw.length > 2097152) throw new Error('JSON 原檔上限 2 MB。');
  let root;
  try { root=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw).replace(/^\uFEFF/,'')); }
  catch { analysisInputError('$','不是有效 UTF-8 JSON'); }
  if(plain(root) && root.format==='dashu.visit/2') return parseDashuAnalysis(root,raw);
  if(plain(root) && root.format==='yq-alert-2') {
    analysisKeys(root,['format','salesMonth','visitMonth','channel','coreChecks','stores'],[],'$');
    for(const key of ['salesMonth','visitMonth']) if(!analysisMonth(root[key])) analysisInputError(`$.${key}`,'需要 YYYY-MM');
    if(analysisChannel(root.channel)!=='佑全') analysisInputError('$.channel','v2 僅支援佑全');
    if(!Array.isArray(root.coreChecks) || root.coreChecks.length!==4) analysisInputError('$.coreChecks','必須提供固定四題');
    root.coreChecks.forEach((check,i)=>{
      const expected=YQ_CORE_CHECKS[i],path=`$.coreChecks[${i}]`;
      analysisKeys(check,Object.keys(expected),[],path);
      for(const key of Object.keys(expected)) if(JSON.stringify(check[key])!==JSON.stringify(expected[key])) analysisInputError(`${path}.${key}`,'必須符合契約固定核心題');
    });
    if(!Array.isArray(root.stores) || root.stores.length<1 || root.stores.length>500) analysisInputError('$.stores','需要 1–500 列');
    const codes=new Set(),questionIds=new Set();
    root.stores.forEach((row,i)=>{
      const path=`$.stores[${i}]`;
      analysisKeys(row,['name','storeCode','channel','reason','checkpoints','checks','previousResult'],[],path);
      analysisInputText(row.name,500,`${path}.name`,true);
      if(!analysisCode(row.storeCode) || codes.has(row.storeCode)) analysisInputError(`${path}.storeCode`,'店碼格式錯誤或同檔重複');
      codes.add(row.storeCode);
      if(analysisChannel(row.channel)!=='佑全') analysisInputError(`${path}.channel`,'須與頂層佑全通路一致');
      analysisInputText(row.reason,50000,`${path}.reason`);
      if(row.previousResult!==null) analysisInputText(row.previousResult,600,`${path}.previousResult`);
      if(!Array.isArray(row.checkpoints) || row.checkpoints.length>100) analysisInputError(`${path}.checkpoints`,'上限 100 項');
      row.checkpoints.forEach((text,n)=>analysisInputText(text,20000,`${path}.checkpoints[${n}]`));
      if(!Array.isArray(row.checks) || row.checks.length>20) analysisInputError(`${path}.checks`,'上限 20 題');
      row.checks.forEach((check,n)=>{
        const p=`${path}.checks[${n}]`,typeKeys={yesno:[],single:['options'],number:['unit','min','max'],text:['maxLength']},optional=Object.hasOwn(typeKeys,check?.type)?typeKeys[check.type]:null;
        if(!optional) analysisInputError(`${p}.type`,'不支援的題型');
        const required=['id','label','type',...(check.type==='single'?['options']:check.type==='number'?['unit']:[])];
        analysisKeys(check,required,optional,p);
        if(typeof check.id!=='string' || !new RegExp(`^c\\.${root.visitMonth}\\.${row.storeCode}\\.[1-9][0-9]*$`).test(check.id) || check.id.length>100 || questionIds.has(check.id)) analysisInputError(`${p}.id`,'需要本期、本店的唯一正整數題號');
        questionIds.add(check.id);analysisInputText(check.label,300,`${p}.label`,true);
        if(check.type==='single') {
          if(!Array.isArray(check.options) || check.options.length<2 || check.options.length>8 || new Set(check.options).size!==check.options.length) analysisInputError(`${p}.options`,'需要 2–8 個不同選項');
          check.options.forEach((option,j)=>analysisInputText(option,300,`${p}.options[${j}]`,true));
        }
        if(check.type==='number') {
          analysisInputText(check.unit,100,`${p}.unit`,true);
          for(const key of ['min','max']) if(Object.hasOwn(check,key) && (typeof check[key]!=='number' || !Number.isFinite(check[key]))) analysisInputError(`${p}.${key}`,'必須是有限數字');
          if(check.min!==undefined && check.max!==undefined && check.min>check.max) analysisInputError(`${p}.min`,'不得大於 max');
        }
        if(check.type==='text' && Object.hasOwn(check,'maxLength') && (!Number.isInteger(check.maxLength) || check.maxLength<1 || check.maxLength>2000)) analysisInputError(`${p}.maxLength`,'需要 1–2000 的整數');
      });
    });
    return root;
  }
  if(plain(root) && Object.hasOwn(root,'format')) analysisInputError('$.format','不支援的格式');
  if(plain(root) && ['salesMonth','visitMonth','channel','coreChecks'].some(key=>Object.hasOwn(root,key))) analysisInputError('$.format','缺少 v2 格式識別');
  // Keep the legacy four-column format, its limits, and row text unchanged.
  if (!plain(root) || Object.keys(root).join() !== 'stores' || !Array.isArray(root.stores) || !root.stores.length || root.stores.length > 500) throw new Error('需要 stores 陣列；額外欄位或不支援格式請先核對，原檔不變。');
  for (const row of root.stores) if (!plain(row) || Object.keys(row).sort().join() !== 'channel,checkpoints,name,reason' || !str(row.name, 500) || !row.name.trim() || !analysisChannel(row.channel) || !str(row.reason, 50000) || !Array.isArray(row.checkpoints) || row.checkpoints.length > 100 || !row.checkpoints.every(text => str(text, 20000))) throw new Error('門市分析欄位不完整或通路不支援，尚未匯入。');
  const channels = new Set(root.stores.map(row => analysisChannel(row.channel)));
  if (channels.size !== 1) throw new Error('每個檔案須為單一通路，請先核對來源。');
  return {...root,format:'yq-alert-1'};
}
export function parseMonthlyAnalysis(raw) { return parseMonthlyAnalysisDocument(raw).stores; }
export function monthlyAnalysisCandidates(row, stores) {
  const channel = analysisChannel(row.channel), key = analysisName(row.name);
  return stores.filter(store => store.type === 'store' && !store.deleted && !store.conflict && !store.mergedInto && !store.csvIdentityPending && analysisStoreChannel(store) === channel)
    .map(store => ({ store, exact: !!key && analysisName(store.name) === key }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.store.name.localeCompare(b.store.name, 'zh-Hant'));
}
// Human-confirmed codes are independent source events, never store edits.
function validAnalysisStoreCode(value) {
  return plain(value) && Object.keys(value).sort().join() === 'address,channel,code,confirmedAt,format,name,replaces,status,storeHead,storeId'
    && value.format==='pharmacy-analysis-store-code-1' && value.channel==='佑全' && analysisCode(value.code)
    && ['confirmed','revoked'].includes(value.status) && attendanceInstant(value.confirmedAt)
    && ['storeId','storeHead'].every(key=>str(value[key],100) && !!value[key])
    && str(value.name,200) && !!value.name && str(value.address,2000)
    && ids(value.replaces) && new Set(value.replaces).size===value.replaces.length;
}
function validateAnalysisStoreCodes(bundle,sources,revisions) {
  const events=new Map([...sources].filter(([,op])=>op.data.analysisStoreCode));
  const degrees=new Map(),children=new Map(),queue=[];
  for(const [id,op] of events) {
    const value=op.data.analysisStoreCode,head=revisions.get(value.storeHead);
    if(!head || head.type!=='store' || head.entity!==value.storeId || head.deleted || head.data.csvIdentityPending || head.data.mergedInto || head.data.name!==value.name || (head.data.address||'')!==value.address || analysisStoreChannel(head.data)!==value.channel) throw new Error('店碼裁定缺少確認時的門市身分。');
    if(op.at!==value.confirmedAt || JSON.stringify(JSON.parse(dec.decode(unb64(bundle.blobs[op.data.blob]))))!==JSON.stringify(value)) throw new Error('店碼裁定原件與保存內容不符。');
    degrees.set(id,value.replaces.length);if(!value.replaces.length)queue.push(id);
    for(const parent of value.replaces) {
      const prior=events.get(parent)?.data.analysisStoreCode;
      if(!prior || parent===id || prior.channel!==value.channel || prior.code!==value.code)throw new Error('店碼裁定不可接替其他通路或店碼。');
      if(!children.has(parent))children.set(parent,[]);children.get(parent).push(id);
    }
  }
  for(let i=0;i<queue.length;i++)for(const id of children.get(queue[i])||[]){degrees.set(id,degrees.get(id)-1);if(!degrees.get(id))queue.push(id);}
  if(queue.length!==events.size)throw new Error('店碼裁定歷史不可循環。');
}
export function analysisStoreCodeState(bundle,channel,code) {
  const history=bundle.ops.filter(op=>op.type==='source' && op.data.analysisStoreCode?.channel===channel && op.data.analysisStoreCode.code===code);
  const replaced=new Set(history.flatMap(op=>op.data.analysisStoreCode.replaces)),heads=history.filter(op=>!replaced.has(op.entity));
  const current=heads.length===1?heads[0]:null,value=current?.data.analysisStoreCode;
  const store=value?project(bundle).find(op=>op.type==='store' && op.id===value.storeId):null;
  const usable=!!value && value.status==='confirmed' && !monthlyAnalysisIdentityChanged(store,{name:value.name,address:value.address},channel);
  return {history,heads,current,conflict:heads.length>1,usable,storeId:usable?value.storeId:''};
}
export function analysisStoreCodeChoices(bundle) {
  const keys=new Map();for(const op of bundle.ops)if(op.data.analysisStoreCode){const {channel,code}=op.data.analysisStoreCode;keys.set(channel+':'+code,{channel,code});}
  return [...keys.values()].sort((a,b)=>a.code.localeCompare(b.code)).map(key=>({...key,...analysisStoreCodeState(bundle,key.channel,key.code)}));
}
async function appendAnalysisStoreCode(bundle,channel,code,store,device,status='confirmed') {
  const state=analysisStoreCodeState(bundle,channel,code),previous=state.current?.data.analysisStoreCode;
  if(status==='confirmed' && state.usable && state.storeId===store.id)return bundle;
  if(status==='revoked' && (!previous || previous.status!=='confirmed'))throw new Error('店碼對照有分歧或已撤銷，請重新核對。');
  const identity=status==='revoked'?previous:{storeId:store.id,storeHead:store.heads[0].id,name:store.name,address:store.address||''};
  const value={format:'pharmacy-analysis-store-code-1',channel,code,status,storeId:identity.storeId,storeHead:identity.storeHead,name:identity.name,address:identity.address,confirmedAt:new Date().toISOString(),replaces:state.heads.map(op=>op.entity).sort()};
  if(!validAnalysisStoreCode(value))throw new Error('店碼對照尚未核對完整。');
  const raw=enc.encode(JSON.stringify(value)),blob=await hashBytes(raw),next=structuredClone(bundle);next.blobs[blob]=b64(raw);
  const op=revision('source',uuid(),{file:'分析店碼人工裁定.json',list:'分析店碼人工裁定',blob,batch:uuid(),rows:1,headers:[],encoding:'UTF-8',delimiter:'',analysisStoreCode:value},[],device);op.at=value.confirmedAt;next.ops.push(op);
  return next;
}
export async function revokeAnalysisStoreCode(bundle,channel,code,expectedHead,device) {
  validateBundle(bundle);const state=analysisStoreCodeState(bundle,channel,code);
  if(!state.current || state.current.entity!==expectedHead)throw new Error('店碼對照已變更，請重新核對。');
  return validateBundle(await appendAnalysisStoreCode(bundle,channel,code,null,device,'revoked'));
}
function validMonthlyAnalysis(value) {
  return plain(value) && Object.keys(value).sort().join() === 'assignments,channel,salesMonth,supersedes,visitMonth'
    && Array.isArray(value.supersedes) && value.supersedes.length <= 1000 && value.supersedes.every(id => str(id,100) && !!id) && new Set(value.supersedes).size === value.supersedes.length
    && analysisMonth(value.salesMonth) && analysisMonth(value.visitMonth) && analysisChannel(value.channel) === value.channel
    && Array.isArray(value.assignments) && value.assignments.length > 0 && value.assignments.length <= 500
    && value.assignments.every(item => plain(item) && Object.keys(item).sort().join() === 'address,head,name,storeId'
      && ['storeId','head'].every(k => str(item[k], 100)) && str(item.name, 200) && str(item.address, 2000)
      && (item.storeId ? !!item.head && !!item.name : !item.head && !item.name && !item.address));
}
export function monthlyAnalysisSources(bundle) {
  return bundle.ops.filter(op => op.type === 'source' && op.data.monthlyAnalysis).map(op => {
    const document=parseMonthlyAnalysisDocument(unb64(bundle.blobs[op.data.blob]));
    return {...op.data.monthlyAnalysis,id:op.entity,at:op.at,batch:op.data.batch,file:op.data.file,blob:op.data.blob,rows:document.stores,format:document.format,...(document.format==='dashu.visit/2'?{fileId:document.file_id,period:document.period}:{}),...(document.format==='yq-alert-2'?{coreChecks:document.coreChecks}:{})};
  });
}
function monthlyAnalysisIdentityChanged(store, match, channel) {
  return !store || store.deleted || store.conflict || store.csvIdentityPending || store.mergedInto || store.name !== match.name || (store.address || '') !== match.address || analysisStoreChannel(store) !== channel;
}
export function monthlyAlertSalesMonths(bundle, month = monthlyVisitMonth()) {
  const sources = monthlyAnalysisSources(bundle), replaced = new Set(sources.flatMap(source => source.supersedes));
  const tips = sources.filter(source => source.visitMonth === month && !replaced.has(source.id));
  const stores = new Map(project(bundle).filter(store => store.type === 'store').map(store => [store.id, store]));
  const salesMonths = new Map();
  for (const source of tips) {
    if (tips.some(other => other !== source && other.channel === source.channel)) continue;
    for (const match of source.assignments) {
      if (match.storeId && !monthlyAnalysisIdentityChanged(stores.get(match.storeId), match, source.channel)) {
        salesMonths.set(match.storeId, source.salesMonth);
      }
    }
  }
  return salesMonths;
}
export function monthlyAlertStoreIds(bundle, month = monthlyVisitMonth()) {
  return new Set(monthlyAlertSalesMonths(bundle, month).keys());
}
// Read-only planning view of independently imported analyses. Membership never
// enters the recurring roster and only explicit attendance marks a visit done.
export function monthlyAlertVisitOverview(bundle, month = monthlyVisitMonth(), now = Date.now()) {
  month = monthlyVisitMonth(month);
  const today = attendanceTaipeiDate(now), all = monthlyAnalysisSources(bundle);
  const replaced = new Set(all.flatMap(source => source.supersedes));
  const sources = all.filter(source => source.visitMonth === month && !replaced.has(source.id));
  const records = project(bundle), stores = new Map(records.filter(row => row.type === 'store').map(row => [row.id, row]));
  const rows = new Map(), issues = [], unassigned = [];
  for (const channel of new Set(sources.map(source => source.channel))) {
    const tips = sources.filter(source => source.channel === channel);
    if (tips.length !== 1) { issues.push({ channel, name: channel, reason: '同通路分析來源有分歧，保留各版，待核對後才列入拜訪清單' }); continue; }
    const source = tips[0];
    source.assignments.forEach((match, rowIndex) => {
      const original = source.rows[rowIndex], store = stores.get(match.storeId);
      if (!match.storeId) { unassigned.push({ channel, name: original.name, sourceId: source.id, rowIndex }); return; }
      let reason = monthlyAnalysisIdentityChanged(store, match, channel) ? '原門市對應已變更或不可用，須重新核對；不依名稱猜配' : '';
      if (!reason && source.format === 'yq-alert-2' && analysisStoreCodeState(bundle, channel, original.storeCode).storeId !== match.storeId) reason = '人工店碼對照已撤銷或變更，須重新核對';
      if (reason) { issues.push({ channel, name: match.name || original.name, sourceId: source.id, rowIndex, reason }); return; }
      if (rows.has(store.id)) return;
      const dates = visitAttendanceForStore(bundle, store.id, now).history.map(item => item.date).filter(date => date.slice(0, 7) === month && date <= today);
      rows.set(store.id, { storeId: store.id, name: store.name, city: store.city || '', district: store.district || '', channel,
        available: true, unavailableReason: '', dates, completed: dates.length > 0, salesMonth: source.salesMonth, sourceId: source.id });
    });
  }
  const list = [...rows.values()].sort((a, b) => a.city.localeCompare(b.city, 'zh-Hant') || a.district.localeCompare(b.district, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant') || a.storeId.localeCompare(b.storeId));
  const completed = list.filter(row => row.completed), pending = list.filter(row => !row.completed);
  return { month, today, sources: sources.map(source => ({ id: source.id, channel: source.channel, salesMonth: source.salesMonth })),
    stores: list, pending, completed, total: list.length, completedCount: completed.length, issues, unassigned,
    missingRegionCount: list.filter(row => !row.city || !row.district).length };
}
export function monthlyAnalysisForStore(bundle, storeId, month = monthlyVisitMonth()) {
  const all = monthlyAnalysisSources(bundle), currentStore = project(bundle).find(s => s.type === 'store' && s.id === storeId);
  const replaced = new Set(all.flatMap(source => source.supersedes));
  return all.flatMap(source => source.assignments.flatMap((match, index) => {
    if (match.storeId !== storeId) return [];
    const tips = all.filter(s => s.visitMonth === source.visitMonth && s.channel === source.channel && !replaced.has(s.id));
    const tied = tips.length !== 1;
    const changed = monthlyAnalysisIdentityChanged(currentStore, match, source.channel);
    return [{ ...source, row: source.rows[index], current: source.visitMonth === month && tips[0]?.id === source.id && !tied && !changed, needsReview: !!changed || tied }];
  })).sort((a, b) => b.visitMonth.localeCompare(a.visitMonth) || b.at.localeCompare(a.at));
}
export async function prepareMonthlyAnalysis(bundle, files, salesMonth, visitMonth) {
  validateBundle(bundle);
  if (!analysisMonth(salesMonth) || !analysisMonth(visitMonth)) throw new Error('請分別選擇銷量期別與建議拜訪月份。');
  if (!files.length || files.length > 2) throw new Error('每批請選 1–2 個通路 JSON。');
  const stores = project(bundle), sources = monthlyAnalysisSources(bundle), result = [], channels = new Set();
  for (const file of files) {
    const document=parseMonthlyAnalysisDocument(file.raw), rows=document.stores, channel=analysisChannel(rows[0].channel), hash=await hashBytes(file.raw);
    if(document.format==='yq-alert-2' && (document.salesMonth!==salesMonth || document.visitMonth!==visitMonth)) throw new Error('JSON 銷量／拜訪月份與畫面不一致，請重新核對。');
    if(document.format==='dashu.visit/2') {
      if(document.period!==salesMonth) throw new Error('大樹 period 與銷量期別不一致，請核對。');
      assertDashuFileCompatible(sources,document,visitMonth);
    }
    if (channels.has(channel)) throw new Error('同一批同通路只能有一份檔案。'); channels.add(channel);
    if (sources.some(s => s.blob === hash && s.salesMonth === salesMonth && s.visitMonth === visitMonth)) throw new Error('此期原檔已匯入，不重複新增；若需修正配對請另行核對。');
    result.push({ name: file.name, raw: file.raw, rows, channel, hash, format:document.format, replacing: sources.some(s => s.visitMonth === visitMonth && s.channel === channel), candidates: rows.map(row => monthlyAnalysisCandidates(row, stores)) });
  }
  return { basis: JSON.stringify(bundle), salesMonth, visitMonth, files: result };
}
export async function applyMonthlyAnalysis(bundle, plan, selections, device, replaceAcknowledged = false) {
  if (!plan || JSON.stringify(bundle) !== plan.basis) throw new Error('資料已改變，請重新預覽與核對；尚未寫入。');
  if (plan.files.some(file => file.replacing) && !replaceAcknowledged) throw new Error('同月份已有分析，請確認以新批次顯示；舊批次完整保留。');
  if (!Array.isArray(selections) || selections.length !== plan.files.length) throw new Error('門市核對尚未完成。');
  // Reparse originals and recompute hashes instead of trusting the displayed plan.
  const fresh = await prepareMonthlyAnalysis(bundle, plan.files.map(f => ({ name: f.name, raw: f.raw })), plan.salesMonth, plan.visitMonth);
  let next = structuredClone(bundle); const batch = uuid(), used = new Set();
  for (let f = 0; f < fresh.files.length; f++) {
    const file = fresh.files[f], choices = selections[f];
    if (file.hash !== plan.files[f].hash) throw new Error('原檔已改變，請重新讀取核對。');
    if (!Array.isArray(choices) || choices.length !== file.rows.length) throw new Error('每一列都須確認門市或明確選擇不套用。');
    const assignments = choices.map((id, index) => {
      if (id === 'skip') return { storeId:'', head:'', name:'', address:'' };
      const candidate = file.candidates[index].find(c => c.store.id === id)?.store;
      if (!candidate || used.has(id)) throw new Error('門市未核對、通路不符或同店重複；尚未寫入。');
      used.add(id); return { storeId:id, head:candidate.heads[0].id, name:candidate.name, address:candidate.address || '' };
    });
    if(file.format==='dashu.visit/2') assertDashuAssignments(monthlyAnalysisSources(bundle),parseMonthlyAnalysisDocument(file.raw),assignments);
    if(file.format==='yq-alert-2') for(let r=0;r<choices.length;r++) if(choices[r]!=='skip') next=await appendAnalysisStoreCode(next,file.channel,file.rows[r].storeCode,file.candidates[r].find(c=>c.store.id===choices[r]).store,device);
    next.blobs[file.hash] = b64(file.raw);
    const source = revision('source', uuid(), { file:file.name, list:'每月分析 JSON', blob:file.hash, batch, rows:file.rows.length, headers:[], encoding:'UTF-8', delimiter:'', monthlyAnalysis:{ salesMonth:plan.salesMonth, visitMonth:plan.visitMonth, channel:file.channel, supersedes:monthlyAnalysisSources(bundle).filter(s => s.channel === file.channel && s.visitMonth === plan.visitMonth).map(s => s.id), assignments } }, [], device);
    const earlier = monthlyAnalysisSources(bundle).filter(s => s.channel === file.channel && s.visitMonth === plan.visitMonth).map(s => Date.parse(s.at)).filter(Number.isFinite);
    source.at = new Date(Math.max(Date.now(), ...earlier.map(at => at + 1))).toISOString();
    next.ops.push(source);
  }
  validateBundle(next); return next;
}

// Monthly field feedback is a separate immutable source. Never edits visits,
// tasks, attendance, identities, or the external analysis original.
function validMonthlyFeedback(value) {
  return plain(value) && Object.keys(value).sort().join() === 'analysisId,answers,createdAt,format,notes,replaces,rowIndex,storeHead,storeId,visitDate'
    && value.format === 'pharmacy-monthly-feedback-1'
    && ['analysisId','storeId','storeHead'].every(k => str(value[k],100) && !!value[k])
    && Number.isSafeInteger(value.rowIndex) && value.rowIndex >= 0 && value.rowIndex < 500
    && supervisionDate(value.visitDate) && attendanceInstant(value.createdAt)
    && ids(value.replaces) && new Set(value.replaces).size === value.replaces.length
    && str(value.notes) && Array.isArray(value.answers) && value.answers.length <= 100
    && value.answers.every((answer,index) => plain(answer) && Object.keys(answer).sort().join() === 'index,question,text'
      && answer.index === index && str(answer.question,20000) && str(answer.text))
    && (!!value.notes.trim() || value.answers.some(answer => answer.text.trim()));
}
function feedbackTarget(sources, value) {
  const op = sources.get(value.analysisId), analysis = op?.data.monthlyAnalysis;
  if (!analysis) throw new Error('現場回報缺少原分析來源。');
  const match = analysis.assignments[value.rowIndex];
  if (!match?.storeId || match.storeId !== value.storeId) throw new Error('現場回報門市與分析列不符。');
  return {op,analysis,match};
}
function validateMonthlyFeedbackSources(bundle, sources, revisions) {
  const events = new Map([...sources].filter(([,op]) => op.data.monthlyFeedback));
  const degrees = new Map(), children = new Map(), queue = [];
  for (const [id,op] of events) {
    const value=op.data.monthlyFeedback, {op:analysis,match}=feedbackTarget(sources,value);
    const document=parseMonthlyAnalysisDocument(unb64(bundle.blobs[analysis.data.blob]));
    if(document.format==='dashu.visit/2')throw new Error('大樹第二代不可使用舊文字回報。');
    const rows=document.stores;
    const row=rows[value.rowIndex], head=revisions.get(value.storeHead);
    if (!row || value.answers.length!==row.checkpoints.length || value.answers.some((answer,i)=>answer.question!==row.checkpoints[i])) throw new Error('現場回報題目與原分析版本不符。');
    if (!head || head.type!=='store' || head.entity!==value.storeId || head.deleted || head.data.csvIdentityPending || head.data.mergedInto || head.data.name!==match.name || (head.data.address || '')!==match.address || analysisStoreChannel(head.data)!==analysis.data.monthlyAnalysis.channel) throw new Error('現場回報缺少核對時門市版本。');
    if (op.at!==value.createdAt || JSON.stringify(JSON.parse(dec.decode(unb64(bundle.blobs[op.data.blob]))))!==JSON.stringify(value)) throw new Error('現場回報原件與保存內容不符。');
    degrees.set(id,value.replaces.length); if(!value.replaces.length)queue.push(id);
    for(const priorId of value.replaces) {
      const prior=events.get(priorId)?.data.monthlyFeedback;
      if(!prior || priorId===id || prior.analysisId!==value.analysisId || prior.rowIndex!==value.rowIndex || prior.storeId!==value.storeId) throw new Error('回報修訂不可接替其他期別、門市或題目版本。');
      if(!children.has(priorId))children.set(priorId,[]);children.get(priorId).push(id);
    }
  }
  for(let i=0;i<queue.length;i++)for(const id of children.get(queue[i]) || []){degrees.set(id,degrees.get(id)-1);if(!degrees.get(id))queue.push(id);}
  if(queue.length!==events.size)throw new Error('現場回報修訂歷史不可循環。');
}
export function monthlyFeedbackState(bundle, analysisId, rowIndex) {
  const history=bundle.ops.filter(op=>op.type==='source' && op.data.monthlyFeedback?.analysisId===analysisId && op.data.monthlyFeedback.rowIndex===rowIndex);
  const superseded=new Set(history.flatMap(op=>op.data.monthlyFeedback.replaces)),heads=history.filter(op=>!superseded.has(op.entity));
  return {history,heads,current:heads.length===1?heads[0]:null,conflict:heads.length>1};
}
export function prepareMonthlyFeedback(bundle, analysisId, rowIndex, month=monthlyVisitMonth()) {
  validateBundle(bundle);
  const sources=new Map(bundle.ops.filter(op=>op.type==='source').map(op=>[op.entity,op]));
  const {analysis,match}=feedbackTarget(sources,{analysisId,rowIndex,storeId:sources.get(analysisId)?.data.monthlyAnalysis?.assignments[rowIndex]?.storeId});
  const item=monthlyAnalysisForStore(bundle,match.storeId,month).find(item=>item.id===analysisId);
  if(item?.format==='dashu.visit/2')throw new Error('大樹第二代請使用專用題型回報，不使用舊文字表單。');
  if(item?.format==='yq-alert-2')throw new Error('v2 題型回報尚未啟用；第一階段僅提供匯入與唯讀預覽，不使用舊文字表單填答。');
  if(!item?.current || item.needsReview)throw new Error('分析已過期、修訂或門市身分有變；先重新核對，既有回報保留。');
  const store=project(bundle).find(op=>op.type==='store' && op.id===match.storeId),state=monthlyFeedbackState(bundle,analysisId,rowIndex);
  return {basis:JSON.stringify(bundle),analysisId,rowIndex,storeId:store.id,storeHead:store.heads[0].id,storeName:store.name,salesMonth:analysis.salesMonth,visitMonth:analysis.visitMonth,questions:[...item.row.checkpoints],state};
}
export async function applyMonthlyFeedback(bundle, plan, input, device, month=monthlyVisitMonth()) {
  if(!plan || plan.basis!==JSON.stringify(bundle))throw new Error('回報期間資料已變更，請重新核對；輸入保留。');
  const fresh=prepareMonthlyFeedback(bundle,plan.analysisId,plan.rowIndex,month);
  if(JSON.stringify(fresh)!==JSON.stringify(plan))throw new Error('回報來源已變更。');
  if(!plain(input) || Object.keys(input).sort().join()!=='answers,notes,visitDate' || !Array.isArray(input.answers) || input.answers.length!==fresh.questions.length)throw new Error('請逐題保留回答位置。');
  const value={format:'pharmacy-monthly-feedback-1',analysisId:fresh.analysisId,rowIndex:fresh.rowIndex,storeId:fresh.storeId,storeHead:fresh.storeHead,visitDate:input.visitDate,answers:fresh.questions.map((question,index)=>({index,question,text:input.answers[index]})),notes:input.notes,replaces:fresh.state.heads.map(op=>op.entity).sort(),createdAt:new Date().toISOString()};
  if(!validMonthlyFeedback(value))throw new Error('請至少填寫一題結果或備註；日期可留空，不能用未回答當作零。');
  const previous=fresh.state.current?.data.monthlyFeedback;
  if(previous && JSON.stringify([previous.visitDate,previous.answers,previous.notes])===JSON.stringify([value.visitDate,value.answers,value.notes]))return bundle;
  const raw=enc.encode(JSON.stringify(value)),blob=await hashBytes(raw),next=structuredClone(bundle);
  next.blobs[blob]=b64(raw);
  const op=revision('source',uuid(),{file:'每月現場回報.json',list:'每月分析現場回報',blob,batch:uuid(),rows:1,headers:[],encoding:'UTF-8',delimiter:'',monthlyFeedback:value},[],device);
  op.at=value.createdAt;next.ops.push(op);return validateBundle(next);
}
// The caller must obtain a fresh, unchecked-by-default human confirmation.
// External JSON import and ordinary feedback saves never call this implicitly.
export async function applyMonthlyFeedbackWithAttendance(bundle, plan, input, device, attendance, now = new Date().toISOString()) {
  if (!attendanceInstant(now)) throw new Error('拜訪確認時間不正確。');
  if (attendance !== undefined && (!plain(attendance) || Object.keys(attendance).sort().join(',') !== 'at,date,store' ||
      attendance.store !== plan?.storeId || !attendanceInstant(attendance.at) || attendance.at > now ||
      attendance.date !== attendanceTaipeiDate(attendance.at) || attendance.date !== attendanceTaipeiDate(now) || input.visitDate !== attendance.date)) throw new Error('拜訪日期或門市有變，請重新確認；尚未寫入。');
  const feedback = await applyMonthlyFeedback(bundle, plan, input, device, monthlyVisitMonth(now));
  if (attendance === undefined) return feedback;
  const value = { format: manualAttendanceFormat, ...attendance }, raw = enc.encode(JSON.stringify(value)), blob = await hashBytes(raw);
  const next = structuredClone(feedback);
  next.blobs[blob] = b64(raw);
  const op = revision('source', uuid(), { file: '人工拜訪確認.json', list: '人工拜訪確認', blob, batch: uuid(), rows: 1, headers: [], encoding: 'UTF-8', delimiter: '', manualVisitAttendance: value }, [], device);
  op.at = attendance.at; next.ops.push(op);
  return validateBundle(next);
}
// Typed v2 reports: one stable reportId per visit; immutable source events per edit.
export function typedFeedbackState(bundle,analysisId,rowIndex,reportId=null) {
  const history=bundle.ops.filter(op=>op.type==='source' && op.data.monthlyTypedFeedback?.analysisId===analysisId && op.data.monthlyTypedFeedback.rowIndex===rowIndex && (!reportId || op.data.monthlyTypedFeedback.reportId===reportId));
  const replaced=new Set(history.flatMap(op=>op.data.monthlyTypedFeedback.replaces)),heads=history.filter(op=>!replaced.has(op.entity));
  const groups=new Map();for(const op of heads){const id=op.data.monthlyTypedFeedback.reportId;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(op);}
  return {history,heads,reports:[...groups].map(([id,versions])=>({reportId:id,heads:versions,current:versions.length===1?versions[0]:null,conflict:versions.length>1})),conflict:[...groups.values()].some(items=>items.length>1)};
}
function validTypedAnswers(questions,answers) {
  return Array.isArray(answers) && answers.length===questions.length && answers.every((answer,i)=>{
    const q=questions[i];
    if(!plain(answer) || Object.keys(answer).sort().join()!=='definition,otherText,value' || JSON.stringify(answer.definition)!==JSON.stringify(q))return false;
    if(answer.otherText!==null && !(q.id==='core.push_sku' && answer.value==='其他' && str(answer.otherText,100)))return false;
    const v=answer.value;if(v===null)return answer.otherText===null;
    if(q.type==='number')return typeof v==='number' && Number.isFinite(v) && (q.id!=='core.shelf_haud' || Number.isInteger(v)) && (q.min===undefined || v>=q.min) && (q.max===undefined || v<=q.max);
    if(q.type==='yesno')return ['是','否','未確認'].includes(v);
    if(q.type==='single')return q.options.includes(v);
    return q.type==='text' && str(v,q.maxLength||2000) && !!v.trim();
  });
}
function validMonthlyTypedFeedback(value) {
  return plain(value) && Object.keys(value).sort().join()==='analysisId,answers,attendance,createdAt,format,note,replaces,reportId,rowIndex,salesMonth,storeCode,storeHead,storeId,visitMonth'
    && value.format==='pharmacy-yq-feedback-1' && ['analysisId','reportId','storeId','storeHead'].every(key=>str(value[key],100) && !!value[key])
    && Number.isSafeInteger(value.rowIndex) && value.rowIndex>=0 && value.rowIndex<500 && analysisCode(value.storeCode)
    && analysisMonth(value.salesMonth) && analysisMonth(value.visitMonth) && attendanceInstant(value.createdAt)
    && ids(value.replaces) && new Set(value.replaces).size===value.replaces.length
    && Array.isArray(value.answers) && value.answers.length>=4 && value.answers.length<=24
    && (value.note===null || plain(value.note) && Object.keys(value.note).sort().join()==='id,revisionId' && ['id','revisionId'].every(key=>str(value.note[key],100) && !!value.note[key]))
    && (value.attendance===null || plain(value.attendance) && Object.keys(value.attendance).sort().join()==='at,date,store' && value.attendance.store===value.storeId && attendanceInstant(value.attendance.at) && value.attendance.date===attendanceTaipeiDate(value.attendance.at));
}
function validateMonthlyTypedFeedbackSources(bundle,sources,revisions) {
  const events=new Map([...sources].filter(([,op])=>op.data.monthlyTypedFeedback)),degrees=new Map(),children=new Map(),queue=[],identities=new Map();
  for(const [id,op] of events){
    const value=op.data.monthlyTypedFeedback,{op:analysis,match}=feedbackTarget(sources,value),doc=parseMonthlyAnalysisDocument(unb64(bundle.blobs[analysis.data.blob]));
    const row=doc.stores[value.rowIndex],head=revisions.get(value.storeHead),identity=JSON.stringify([value.analysisId,value.rowIndex,value.storeId,value.storeCode]);
    if(doc.format!=='yq-alert-2' || value.salesMonth!==doc.salesMonth || value.visitMonth!==doc.visitMonth || value.storeCode!==row.storeCode || !validTypedAnswers([...doc.coreChecks,...row.checks],value.answers))throw new Error('v2 回報題目、答案或期別與精確來源不符。');
    if(identities.has(value.reportId) && identities.get(value.reportId)!==identity)throw new Error('回報識別不可跨來源或門市重用。');identities.set(value.reportId,identity);
    if(!head || head.type!=='store' || head.entity!==value.storeId || head.deleted || head.data.csvIdentityPending || head.data.mergedInto || head.data.name!==match.name || (head.data.address||'')!==match.address || analysisStoreChannel(head.data)!=='佑全')throw new Error('v2 回報缺少確認時門市身分。');
    if(value.note){const note=revisions.get(value.note.revisionId);if(!note || note.entity!==value.note.id || note.type!=='visit' || note.deleted || note.data.store!==value.storeId)throw new Error('回報連結的人工筆記版本不符。');}
    if(value.attendance && !bundle.ops.some(event=>{const a=visitAttendanceEvidence(event);return a && a.store===value.storeId && a.date===value.attendance.date && a.at===value.attendance.at;}))throw new Error('回報缺少明確人工拜訪確認。');
    if(op.at!==value.createdAt || JSON.stringify(JSON.parse(dec.decode(unb64(bundle.blobs[op.data.blob]))))!==JSON.stringify(value))throw new Error('v2 回報原件與保存內容不符。');
    degrees.set(id,value.replaces.length);if(!value.replaces.length)queue.push(id);
    for(const parent of value.replaces){const prior=events.get(parent)?.data.monthlyTypedFeedback;if(!prior || parent===id || prior.reportId!==value.reportId || prior.analysisId!==value.analysisId || prior.rowIndex!==value.rowIndex || prior.storeId!==value.storeId)throw new Error('回報修訂不可接替另一個訪次、門市或來源。');if(!children.has(parent))children.set(parent,[]);children.get(parent).push(id);}
  }
  for(let i=0;i<queue.length;i++)for(const id of children.get(queue[i])||[]){degrees.set(id,degrees.get(id)-1);if(!degrees.get(id))queue.push(id);}
  if(queue.length!==events.size)throw new Error('v2 回報修訂歷史不可循環。');
}
export function prepareTypedFeedback(bundle,analysisId,rowIndex,reportId,month=monthlyVisitMonth(),resolutionHead=null) {
  validateBundle(bundle);if(!str(reportId,100) || !reportId)throw new Error('缺少本次回報識別。');
  const sources=new Map(bundle.ops.filter(op=>op.type==='source').map(op=>[op.entity,op]));
  const {analysis,match}=feedbackTarget(sources,{analysisId,rowIndex,storeId:sources.get(analysisId)?.data.monthlyAnalysis?.assignments[rowIndex]?.storeId});
  const item=monthlyAnalysisForStore(bundle,match.storeId,month).find(item=>item.id===analysisId);
  if(item?.format!=='yq-alert-2' || !item.current || item.needsReview)throw new Error('分析已變更、過期或身分待核對；保留原回報，先重新核對。');
  const state=typedFeedbackState(bundle,analysisId,rowIndex,reportId);
  if(state.conflict && !resolutionHead || resolutionHead && !state.heads.some(op=>op.entity===resolutionHead))throw new Error('這次回報有並行分歧或分歧版本已變，請先核對，不選擇時間較新的版本。');
  const store=project(bundle).find(op=>op.type==='store' && op.id===match.storeId);
  if(bundle.ops.some(op=>op.data.monthlyTypedFeedback?.reportId===reportId && (op.data.monthlyTypedFeedback.analysisId!==analysisId || op.data.monthlyTypedFeedback.rowIndex!==rowIndex)))throw new Error('回報識別已屬於其他來源。');
  return {basis:JSON.stringify(bundle),analysisId,rowIndex,reportId,storeId:store.id,storeHead:store.heads[0].id,storeName:store.name,salesMonth:item.salesMonth,visitMonth:item.visitMonth,storeCode:item.row.storeCode,questions:[...item.coreChecks,...item.row.checks],previousResult:item.row.previousResult,resolutionHead,selected:resolutionHead?state.heads.find(op=>op.entity===resolutionHead):state.reports[0]?.current||null,state};
}
export function typedFeedbackAnswers(plan,values) {
  if(!Array.isArray(values) || values.length!==plan.questions.length || !values.every(answer=>plain(answer) && Object.hasOwn(answer,'value') && Object.keys(answer).every(key=>['value','otherText'].includes(key))))throw new Error('請保留每題位置；未答為 null。');
  const answers=plan.questions.map((definition,i)=>({definition:structuredClone(definition),value:values[i]?.value,otherText:values[i]?.otherText??null}));
  if(!validTypedAnswers(plan.questions,answers))throw new Error('答案型別、範圍或選項不符；請核對，不會猜填數字。');return answers;
}
export async function applyTypedVisit(bundle,plan,input,device,attendance,now=new Date().toISOString(),attachmentBlobs={}) {
  if(!plan || plan.basis!==JSON.stringify(bundle))throw new Error('資料已變更，草稿保留，請重新核對。');
  const fresh=prepareTypedFeedback(bundle,plan.analysisId,plan.rowIndex,plan.reportId,monthlyVisitMonth(now),plan.resolutionHead);
  if(JSON.stringify(fresh)!==JSON.stringify(plan) || !plain(input) || Object.keys(input).sort().join()!=='answers,note,noteId,noteParents')throw new Error('來源、訪次或輸入有變，請重新核對。');
  const answers=typedFeedbackAnswers(fresh,input.answers),previous=fresh.selected?.data.monthlyTypedFeedback;
  if(attendance!==undefined && (!plain(attendance) || Object.keys(attendance).sort().join()!=='at,date,store' || attendance.store!==fresh.storeId || !attendanceInstant(now) || !attendanceInstant(attendance.at) || attendance.at>now || attendance.date!==attendanceTaipeiDate(attendance.at) || attendance.date!==attendanceTaipeiDate(now)))throw new Error('今天拜訪確認已變或跨日，請重新勾選。');
  const hasAnswer=answers.some(answer=>answer.value!==null),hasNote=input.note!==null;
  if(!hasAnswer && !hasNote && !previous)throw new Error('請至少回答一題或自行填寫拜訪筆記。');
  let next=structuredClone(bundle),note=previous?.note||null,noteSaved=false;
  if(!plain(attachmentBlobs) || Object.keys(attachmentBlobs).length>20)throw new Error('附件資料不完整。');
  for(const [blob,encoded]of Object.entries(attachmentBlobs)){if(!input.note?.attachments.some(item=>item.blob===blob) || typeof encoded!=='string')throw new Error('附件必須連結本次人工筆記。');const bytes=unb64(encoded);if(bytes.length>3*1024*1024 || await hashBytes(bytes)!==blob || next.blobs[blob] && next.blobs[blob]!==encoded)throw new Error('附件雜湊或大小不符。');next.blobs[blob]=encoded;}
  if(hasNote){
    if(!validData('visit',input.note) || input.note.store!==fresh.storeId || !input.note.text.trim() || !str(input.noteId,100) || !input.noteId || !ids(input.noteParents))throw new Error('人工筆記不完整；不會建立空白原文。');
    const current=project(bundle).find(op=>op.type==='visit' && op.id===input.noteId);
    if(current && (current.deleted || current.conflict || current.store!==fresh.storeId) || JSON.stringify((current?.heads||[]).map(op=>op.id).sort())!==JSON.stringify([...input.noteParents].sort()))throw new Error('人工筆記版本已變，請先核對，不覆蓋。');
    if(!current || JSON.stringify(current.heads[0].data)!==JSON.stringify(input.note)){
      const op=revision('visit',input.noteId,structuredClone(input.note),input.noteParents,device,false,attendance);next.ops.push(op);note={id:op.entity,revisionId:op.id};noteSaved=true;
    }else note={id:current.id,revisionId:current.heads[0].id};
  }
  if(attendance && !noteSaved){
    const value={format:manualAttendanceFormat,...attendance},raw=enc.encode(JSON.stringify(value)),blob=await hashBytes(raw);next.blobs[blob]=b64(raw);const op=revision('source',uuid(),{file:'人工拜訪確認.json',list:'人工拜訪確認',blob,batch:uuid(),rows:1,headers:[],encoding:'UTF-8',delimiter:'',manualVisitAttendance:value},[],device);op.at=attendance.at;next.ops.push(op);
  }
  // Note-only saves do not invent an all-null report; edits may explicitly clear answers.
  if(hasAnswer || previous){
    const value={format:'pharmacy-yq-feedback-1',reportId:fresh.reportId,analysisId:fresh.analysisId,rowIndex:fresh.rowIndex,storeId:fresh.storeId,storeHead:fresh.storeHead,storeCode:fresh.storeCode,salesMonth:fresh.salesMonth,visitMonth:fresh.visitMonth,answers,note,attendance:attendance||previous?.attendance||null,replaces:fresh.state.heads.map(op=>op.entity).sort(),createdAt:now};
    if(!validMonthlyTypedFeedback(value))throw new Error('v2 回報資料不完整。');
    if(!previous || JSON.stringify([previous.answers,previous.note,previous.attendance])!==JSON.stringify([value.answers,value.note,value.attendance])){
      const raw=enc.encode(JSON.stringify(value)),blob=await hashBytes(raw);next.blobs[blob]=b64(raw);const op=revision('source',uuid(),{file:'佑全結構化現場回報.json',list:'佑全結構化現場回報',blob,batch:uuid(),rows:1,headers:[],encoding:'UTF-8',delimiter:'',monthlyTypedFeedback:value},[],device);op.at=now;next.ops.push(op);
    }
  }
  validateBundle(next);return next.ops.length===bundle.ops.length && Object.keys(next.blobs).length===Object.keys(bundle.blobs).length?bundle:next;
}
export function rememberedMonthlyAnalysisChoice(bundle,row) {
  if(Object.hasOwn(row,'storeCode')) return analysisStoreCodeState(bundle,analysisChannel(row.channel),row.storeCode).storeId;
  const stores=project(bundle),candidates=monthlyAnalysisCandidates(row,stores);
  const prior=monthlyAnalysisSources(bundle).filter(source=>source.channel===analysisChannel(row.channel));
  const choices=[];
  for(const source of prior)source.rows.forEach((old,index)=>{
    if(old.name!==row.name || analysisChannel(old.channel)!==analysisChannel(row.channel))return;
    const match=source.assignments[index],candidate=candidates.find(item=>item.store.id===match.storeId)?.store;
    if(candidate && candidate.name===match.name && (candidate.address || '')===match.address)choices.push(candidate.id);
  });
  const unique=[...new Set(choices)];return unique.length===1?unique[0]:'';
}
// Read-only yq-report-1 export. sourceId and cited historical sources were
// explicitly approved by Kit; no guessing or legacy-answer conversion.
export function exportTypedFeedback(bundle,channel,visitMonth,{appVersion,excludedNotes=[],at=new Date().toISOString()}={}) {
  validateBundle(bundle);
  if(analysisChannel(channel)!=='佑全' || !analysisMonth(visitMonth) || !attendanceInstant(at) || !/^\d+\.\d+\.\d+$/.test(appVersion||'') || !ids(excludedNotes))throw new Error('請核對佑全、拜訪月份與程式版本。');
  const sources=monthlyAnalysisSources(bundle).filter(s=>s.channel==='佑全' && s.visitMonth===visitMonth),replaced=new Set(sources.flatMap(s=>s.supersedes)),current=sources.filter(s=>!replaced.has(s.id));
  if(current.length!==1 || current[0].format!=='yq-alert-2')throw new Error('本期需有唯一有效的 v2 來源；v1 請使用既有格式，來源分歧請先核對。');
  const primary=current[0],sourceMap=new Map(sources.map(s=>[s.id,s])),records=project(bundle),stores=new Map(records.filter(r=>r.type==='store').map(r=>[r.id,r])),revisions=new Map(noteEvidenceOps(bundle).map(op=>[op.id,op]));
  const groups=new Map(),cited=new Set([primary.id]),excluded=new Set(excludedNotes);
  const addRow=(source,rowIndex)=>{
    const row=source.rows[rowIndex],match=source.assignments[rowIndex],existing=groups.get(row.storeCode);
    if(existing && existing.appStoreId!==match.storeId)throw new Error(`店碼 ${row.storeCode} 的本期與歷史門市對照不一致，請先核對，不合併輸出。`);
    if(existing)return existing;
    const entry={storeCode:row.storeCode,analysisName:row.name,appStoreId:match.storeId,appStoreName:match.name,mapping:match.storeId?'confirmed':'skipped',status:match.storeId?'not_visited':'unmapped',reports:[]};groups.set(row.storeCode,entry);return entry;
  };
  primary.rows.forEach((row,i)=>{
    const match=primary.assignments[i];
    if(match.storeId && monthlyAnalysisIdentityChanged(stores.get(match.storeId),match,'佑全'))throw new Error('門市身分有變，請先重新核對分析對應。');
    const entry=addRow(primary,i);
    if(match.storeId){
      const hasNote=records.some(record=>record.type==='visit' && !record.deleted && !record.conflict && record.store===match.storeId && record.date?.startsWith(visitMonth+'-'));
      const hasAttendance=noteAttendanceOps(bundle).some(op=>{const a=visitAttendanceEvidence(op);return a?.store===match.storeId && a.date.startsWith(visitMonth+'-');});
      if(hasNote || hasAttendance)entry.status='visited_no_report';
    }
  });
  for(const source of sources.filter(s=>s.format==='yq-alert-2'))source.rows.forEach((row,rowIndex)=>{
    const state=typedFeedbackState(bundle,source.id,rowIndex);
    if(state.conflict)throw new Error('回報仍有並行分歧，請逐版核對後再匯出；不依時間選勝者。');
    for(const report of state.reports){
      const op=report.current,value=op.data.monthlyTypedFeedback,match=source.assignments[rowIndex],entry=addRow(source,rowIndex);
      if(!match.storeId)throw new Error('回報缺少已確認門市對照。');
      cited.add(source.id);
      const noteOp=value.note?revisions.get(value.note.revisionId):null,noteCurrent=value.note?records.find(record=>record.type==='visit' && record.id===value.note.id):null;
      const includeNote=!!noteOp && !!noteCurrent && !noteCurrent.deleted && !noteCurrent.conflict && !excluded.has(value.reportId);
      const answers=Object.fromEntries(value.answers.map(answer=>[answer.definition.id,{value:structuredClone(answer.value),...(answer.definition.id.startsWith('c.')?{question:answer.definition.label}:{}),...(answer.definition.id==='core.push_sku' && answer.value==='其他' && answer.otherText!==null?{otherText:answer.otherText}:{})}]));
      entry.status='reported';entry.reports.push({reportId:value.reportId,revisionId:op.id,sourceId:value.analysisId,attendanceDate:value.attendance?.date??null,noteDate:noteOp?.data.date||null,savedAt:value.createdAt,answers,note:{included:includeNote,text:includeNote?noteOp.data.text:'',next:includeNote?noteOp.data.next:''}});
    }
  });
  for(const entry of groups.values())entry.reports.sort((a,b)=>a.savedAt.localeCompare(b.savedAt)||a.reportId.localeCompare(b.reportId));
  return {format:'yq-report-1',exportedAt:at,appVersion,channel:'佑全',visitMonth,analysisSources:[...cited].sort().map(id=>{const s=sourceMap.get(id);return {sourceId:s.id,salesMonth:s.salesMonth,file:s.file,blob:s.blob,format:s.format};}),stores:[...groups.values()]};
}
export function exportMonthlyFeedback(bundle,channel,visitMonth,{includeHistory=false,legacyOnly=false,at=new Date().toISOString()}={}) {
  validateBundle(bundle);
  channel=analysisChannel(channel);if(!channel || !analysisMonth(visitMonth) || !attendanceInstant(at))throw new Error('請選擇通路與建議拜訪月份。');
  const sources=monthlyAnalysisSources(bundle).filter(source=>source.channel===channel && source.visitMonth===visitMonth),replaced=new Set(sources.flatMap(source=>source.supersedes));
  const currentSources=sources.filter(source=>!replaced.has(source.id)),sourceConflict=currentSources.length>1;
  const selected=(includeHistory?sources:currentSources).filter(source=>!legacyOnly || source.format==='yq-alert-1');
  if(selected.some(source=>source.format!=='yq-alert-1'))throw new Error('匯出範圍含 v2 分析，請待新版結構化匯出完成；不以舊格式輸出或遺漏資料。');
  return {format:'pharmacy-monthly-feedback-export-1',generatedAt:at,channel,visitMonth,includeHistory,sourceConflict,stores:selected.flatMap(source=>source.assignments.flatMap((match,rowIndex)=>{
    if(!match.storeId)return [];
    const state=monthlyFeedbackState(bundle,source.id,rowIndex),display=monthlyAnalysisForStore(bundle,match.storeId,visitMonth).find(item=>item.id===source.id);
    const replies=includeHistory?state.history:state.heads;
    return [{storeId:match.storeId,storeName:match.name,address:match.address,analysis:{id:source.id,file:source.file,sha256:source.blob,salesMonth:source.salesMonth,visitMonth:source.visitMonth,rowIndex,name:source.rows[rowIndex].name,reason:source.rows[rowIndex].reason,checkpoints:[...source.rows[rowIndex].checkpoints],supersedes:[...source.supersedes]},historical:replaced.has(source.id),needsReview:sourceConflict || state.conflict || !!display?.needsReview,status:state.conflict?'conflicting-feedback':state.current?'reported':'not-reported',feedback:replies.map(op=>({id:op.entity,revisionId:op.id,superseded:!state.heads.some(head=>head.entity===op.entity),...structuredClone(op.data.monthlyFeedback)}))}];
  }))};
}
export function monthlyAnalysisChangeSummary(bundle, plan, selections) {
  return plan.files.map((file,index)=>{
    const ids=new Set((selections[index] || []).filter(id=>id && id!=='skip'));
    const sources=monthlyAnalysisSources(bundle).filter(source=>source.channel===file.channel && source.visitMonth<=plan.visitMonth);
    const latestMonth=sources.map(source=>source.visitMonth).sort().at(-1);
    const period=sources.filter(source=>source.visitMonth===latestMonth),replaced=new Set(period.flatMap(source=>source.supersedes));
    const tips=period.filter(source=>!replaced.has(source.id)),previous=new Set(tips.flatMap(source=>source.assignments.map(match=>match.storeId).filter(Boolean)));
    return {channel:file.channel,previousMonth:latestMonth || null,needsReview:tips.length>1,added:[...ids].filter(id=>!previous.has(id)).length,updated:[...ids].filter(id=>previous.has(id)).length,archived:[...previous].filter(id=>!ids.has(id)).length};
  });
}

// Great Tree has its own wire contract. Internal sources remain immutable and
// use the existing encrypted bundle; no visit/person/task is derived from them.
function parseDashuAnalysis(root, raw) {
  if(raw[0]===239 && raw[1]===187 && raw[2]===191) analysisInputError('$','大樹 UTF-8 不可含 BOM');
  analysisKeys(root,['format','channel','period','file_id','issued','stores'],[],'$');
  if(root.channel!=='大樹') analysisInputError('$.channel','必須為大樹');
  if(!analysisMonth(root.period)) analysisInputError('$.period','需要 YYYY-MM');
  analysisInputText(root.file_id,200,'$.file_id',true);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(root.issued||'') || !Number.isFinite(Date.parse(root.issued+'T00:00:00Z')) || new Date(root.issued+'T00:00:00Z').toISOString().slice(0,10)!==root.issued) analysisInputError('$.issued','需要有效日期');
  if(!Array.isArray(root.stores) || !root.stores.length || root.stores.length>500) analysisInputError('$.stores','需要 1–500 列');
  const names=new Set();
  root.stores.forEach((row,i)=>{
    const p=`$.stores[${i}]`;
    analysisKeys(row,['name','channel','reason','checkpoints','questions'],[],p);
    analysisInputText(row.name,500,p+'.name',true);
    if(names.has(row.name)) analysisInputError(p+'.name','同檔門市名稱不可重複');
    names.add(row.name);
    if(row.channel!=='大樹') analysisInputError(p+'.channel','須與大樹通路一致');
    analysisInputText(row.reason,50000,p+'.reason');
    if(!Array.isArray(row.checkpoints) || row.checkpoints.length>100) analysisInputError(p+'.checkpoints','上限100項');
    row.checkpoints.forEach((v,j)=>analysisInputText(v,20000,`${p}.checkpoints[${j}]`));
    if(!Array.isArray(row.questions) || row.questions.length<3 || row.questions.length>5) analysisInputError(p+'.questions','需要3–5題');
    const ids=new Set();
    row.questions.forEach((q,j)=>{
      const t=`${p}.questions[${j}]`;
      if(!['choice','number','text'].includes(q?.type)) analysisInputError(t+'.type','不支援的題型');
      analysisKeys(q,['id','type','text',...(q.type==='choice'?['options']:[])],q.type==='choice'?['text_on']:q.type==='number'?['unit']:[],t);
      if(!/^q[1-9][0-9]*$/.test(q.id||'') || q.id.length>30 || ids.has(q.id)) analysisInputError(t+'.id','需要店內唯一 q 題號');
      ids.add(q.id);analysisInputText(q.text,20000,t+'.text',true);
      if(q.type==='choice') {
        if(!Array.isArray(q.options) || q.options.length<2 || q.options.length>8 || new Set(q.options).size!==q.options.length || q.options.at(-1)!=='未確認') analysisInputError(t+'.options','需要2–8個不同選項，最後固定未確認');
        q.options.forEach((v,k)=>analysisInputText(v,300,`${t}.options[${k}]`,true));
        if(q.text_on!==undefined && (!Array.isArray(q.text_on) || new Set(q.text_on).size!==q.text_on.length || q.text_on.some(v=>!q.options.includes(v)))) analysisInputError(t+'.text_on','必須是選項中的不重複字串');
      }
      if(q.unit!==undefined) analysisInputText(q.unit,100,t+'.unit');
    });
  });
  return root;
}
function dashuDefinition(rows) {
  return JSON.stringify(rows.map(r=>[r.name,r.questions.map(q=>[q.id,q.type,q.text,q.options??null,q.text_on??null,q.unit??null])]).sort((a,b)=>a[0].localeCompare(b[0])));
}
function assertDashuFileCompatible(sources, doc, visitMonth) {
  for(const prior of sources.filter(s=>s.format==='dashu.visit/2' && s.fileId===doc.file_id)) {
    if(prior.period!==doc.period || prior.visitMonth!==visitMonth || dashuDefinition(prior.rows)!==dashuDefinition(doc.stores)) throw new Error('同一 file_id 的月份、名單或題目定義已改變，請先核對並由分析端提供新的 file_id；不搬用舊答案。');
  }
}
function assertDashuAssignments(sources,doc,assignments) {
  for(const prior of sources.filter(s=>s.format==='dashu.visit/2' && s.fileId===doc.file_id)) {
    doc.stores.forEach((row,i)=>{
      const index=prior.rows.findIndex(r=>r.name===row.name),old=prior.assignments[index],next=assignments[i];
      if(!old || old.storeId!==next.storeId || old.name!==next.name || old.address!==next.address) throw new Error('同一 file_id 的門市對應已改變，請先核對；不把舊回報轉掛另一門市。');
    });
  }
}
export function dashuFeedbackAnswers(questions, answers) {
  if(!plain(answers) || Object.keys(answers).some(id=>!questions.some(q=>q.id===id))) throw new Error('回報含不屬於此來源的題號。');
  const result={};
  for(const q of questions) {
    const a=answers[q.id]??{value:null};
    if(!plain(a) || !Object.hasOwn(a,'value') || Object.keys(a).some(k=>!['value','text'].includes(k))) throw new Error(`${q.id} 答案格式不符。`);
    const v=a.value;
    if(v===null) { if(a.text!==undefined)throw new Error(`${q.id} 未答不能附補充文字。`);result[q.id]={value:null};continue; }
    if(q.type==='choice' && !q.options.includes(v) || q.type==='number' && v!=='未確認' && !(Number.isSafeInteger(v) && v>=0) || q.type==='text' && !(typeof v==='string' && v.trim() && [...v].length<=200)) throw new Error(`${q.id} 答案不符合題型；數字需非負安全整數或未確認，文字限1–200字。`);
    const needsText=q.type==='choice' && q.text_on?.includes(v);
    if(needsText && !(typeof a.text==='string' && a.text.trim() && [...a.text].length<=200)) throw new Error(`${q.id} 此選項必須填1–200字補充。`);
    if(!needsText && a.text!==undefined)throw new Error(`${q.id} 此答案不可附帶其他文字。`);
    result[q.id]=needsText?{value:v,text:a.text}:{value:v};
  }
  return result;
}
function validDashuFeedback(v) {
  return plain(v) && Object.keys(v).sort().join() === 'analysisId,answers,createdAt,fileId,format,name,note,period,rowIndex,storeHead,storeId'
    && v.format==='pharmacy-dashu-feedback-1' && ['analysisId','storeId','storeHead'].every(k=>str(v[k],100)&&v[k])
    && str(v.fileId,200) && !!v.fileId && str(v.name,500) && !!v.name && analysisMonth(v.period)
    && Number.isSafeInteger(v.rowIndex) && v.rowIndex>=0 && v.rowIndex<500 && attendanceInstant(v.createdAt) && str(v.note,20000) && plain(v.answers);
}
function validateDashuFeedbackSources(bundle,sources,revisions) {
  for(const op of sources.values()) {
    const v=op.data.dashuFeedback;if(!v)continue;
    const {op:analysis,match}=feedbackTarget(sources,v),doc=parseMonthlyAnalysisDocument(unb64(bundle.blobs[analysis.data.blob])),row=doc.stores[v.rowIndex],head=revisions.get(v.storeHead);
    if(doc.format!=='dashu.visit/2' || doc.file_id!==v.fileId || doc.period!==v.period || row.name!==v.name) throw new Error('大樹回報與原分析識別不符。');
    if(!head || head.type!=='store' || head.entity!==v.storeId || head.deleted || head.data.csvIdentityPending || head.data.mergedInto || head.data.name!==match.name || (head.data.address||'')!==match.address || analysisStoreChannel(head.data)!=='大樹')throw new Error('大樹回報缺少核對時門市版本。');
    dashuFeedbackAnswers(row.questions,v.answers);
    if(op.at!==v.createdAt || dec.decode(unb64(bundle.blobs[op.data.blob]))!==JSON.stringify(v)) throw new Error('大樹回報原件與保存內容不符。');
  }
}
export function dashuFeedbackState(bundle,analysisId,rowIndex) {
  const all=monthlyAnalysisSources(bundle),source=all.find(s=>s.id===analysisId),row=source?.rows[rowIndex];
  if(source?.format!=='dashu.visit/2' || !row) throw new Error('找不到大樹第二代分析列。');
  const history=bundle.ops.filter(o=>o.type==='source' && o.data.dashuFeedback?.fileId===source.fileId && o.data.dashuFeedback.name===row.name)
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)||a.entity.localeCompare(b.entity));
  let conflict=false;
  try {
    const doc={file_id:source.fileId,period:source.period,stores:source.rows};
    assertDashuFileCompatible(all,doc,source.visitMonth);assertDashuAssignments(all,doc,source.assignments);
    const related=all.filter(s=>s.format==='dashu.visit/2' && s.fileId===source.fileId),replaced=new Set(related.flatMap(s=>s.supersedes));
    conflict=related.filter(s=>!replaced.has(s.id)).length!==1;
  } catch { conflict=true; }
  return {history,heads:history,current:history.at(-1)||null,conflict};
}
export function prepareDashuFeedback(bundle,analysisId,rowIndex,month=monthlyVisitMonth()) {
  validateBundle(bundle);
  return dashuFeedbackForm(bundle,analysisId,rowIndex,month);
}
// The unlocked device already validated this bundle. Opening is read-only.
// applyDashuFeedback still checks the exact basis and rebuilds the fully validated plan.
export function dashuFeedbackForm(bundle,analysisId,rowIndex,month=monthlyVisitMonth()) {
  const all=monthlyAnalysisSources(bundle),source=all.find(s=>s.id===analysisId),match=source?.assignments[rowIndex];
  if(source?.format!=='dashu.visit/2' || !match?.storeId)throw new Error('請先確認大樹第二代門市對應。');
  const item=monthlyAnalysisForStore(bundle,match.storeId,month).find(s=>s.id===analysisId);
  if(!item?.current || item.needsReview)throw new Error('分析過期、來源分歧或門市身分有變，請重新核對；原回報保留。');
  const doc={file_id:source.fileId,period:source.period,stores:source.rows};
  assertDashuFileCompatible(all,doc,source.visitMonth);assertDashuAssignments(all,doc,source.assignments);
  const store=project(bundle).find(r=>r.type==='store' && r.id===match.storeId);
  // Blob values are immutable base64 strings. Capture them by value without
  // serializing every attachment into another large string on the UI thread.
  const basis=JSON.stringify({...bundle,blobs:Object.keys(bundle.blobs)});
  return {basis,blobValues:Object.values(bundle.blobs),format:'dashu.visit/2',analysisId,rowIndex,storeId:match.storeId,storeHead:store.heads[0].id,storeName:match.name,fileId:source.fileId,name:source.rows[rowIndex].name,salesMonth:source.period,visitMonth:source.visitMonth,questions:structuredClone(source.rows[rowIndex].questions),state:dashuFeedbackState(bundle,analysisId,rowIndex)};
}
export async function applyDashuFeedback(bundle,plan,input,device,attendance,now=new Date().toISOString()) {
  const values=Object.values(bundle.blobs);
  if(!plan || plan.basis!==JSON.stringify({...bundle,blobs:Object.keys(bundle.blobs)}) ||
     !Array.isArray(plan.blobValues) || plan.blobValues.length!==values.length ||
     values.some((value,index)=>value!==plan.blobValues[index]))throw new Error('回報期間資料已變更，請重新核對；輸入保留。');
  const fresh=prepareDashuFeedback(bundle,plan.analysisId,plan.rowIndex,monthlyVisitMonth(now));
  const {blobValues:oldBlobs,...opened}=plan, {blobValues:newBlobs,...verified}=fresh;
  if(JSON.stringify(verified)!==JSON.stringify(opened))throw new Error('大樹回報來源已變更。');
  if(!plain(input) || Object.keys(input).sort().join()!=='answers,note' || !str(input.note,20000) || !attendanceInstant(now))throw new Error('大樹回報欄位不符。');
  const value={format:'pharmacy-dashu-feedback-1',analysisId:fresh.analysisId,rowIndex:fresh.rowIndex,storeId:fresh.storeId,storeHead:fresh.storeHead,fileId:fresh.fileId,name:fresh.name,period:fresh.salesMonth,answers:dashuFeedbackAnswers(fresh.questions,input.answers),note:input.note,createdAt:now};
  if(attendance!==undefined && (!plain(attendance) || Object.keys(attendance).sort().join()!=='at,date,store' || attendance.store!==fresh.storeId || !attendanceInstant(attendance.at) || Date.parse(attendance.at)>Date.parse(now) || attendance.date!==attendanceTaipeiDate(attendance.at) || attendance.date!==attendanceTaipeiDate(now)))throw new Error('拜訪日期或門市有變，請重新確認。');
  const next=structuredClone(bundle);
  const append=async(data,key,file,at)=>{const raw=enc.encode(JSON.stringify(data)),blob=await hashBytes(raw);next.blobs[blob]=b64(raw);const op=revision('source',uuid(),{file,list:file.replace(/\.json$/,''),blob,batch:uuid(),rows:1,headers:[],encoding:'UTF-8',delimiter:'',[key]:data},[],device);op.at=at;next.ops.push(op);};
  await append(value,'dashuFeedback','大樹現場回報.json',now);
  if(attendance!==undefined)await append({format:manualAttendanceFormat,...attendance},'manualVisitAttendance','人工拜訪確認.json',attendance.at);
  return validateBundle(next);
}
export function exportDashuFeedback(bundle,analysisId,{appVersion,at=new Date().toISOString()}={}) {
  validateBundle(bundle);
  if(!/^\d+\.\d+\.\d+$/.test(appVersion||'') || !attendanceInstant(at))throw new Error('請核對版本與匯出時間。');
  const all=monthlyAnalysisSources(bundle),source=all.find(s=>s.id===analysisId);
  if(source?.format!=='dashu.visit/2')throw new Error('請選擇一份大樹第二代原分析檔。');
  const related=all.filter(s=>s.format==='dashu.visit/2' && s.fileId===source.fileId),replaced=new Set(related.flatMap(s=>s.supersedes));
  if(related.filter(s=>!replaced.has(s.id)).length!==1)throw new Error('同一 file_id 的來源有並行分歧，請先核對。');
  const doc={file_id:source.fileId,period:source.period,stores:source.rows};
  assertDashuFileCompatible(all,doc,source.visitMonth);assertDashuAssignments(all,doc,source.assignments);
  const stores=new Map(project(bundle).filter(r=>r.type==='store').map(r=>[r.id,r]));
  return {format:'dashu.visit-report/2',channel:'大樹',period:source.period,source_file_id:source.fileId,exported_at:new Date(at).toISOString(),app_version:appVersion,stores:source.rows.map((row,i)=>{
    const match=source.assignments[i];
    if(match.storeId && monthlyAnalysisIdentityChanged(stores.get(match.storeId),match,'大樹'))throw new Error('門市身分已變，請先核對；停止匯出。');
    const state=dashuFeedbackState(bundle,source.id,i);
    return {name:row.name,visits:state.history.map(op=>{const v=op.data.dashuFeedback;if(v.storeId!==match.storeId)throw new Error('回報門市與原名單對應不一致。');return {saved_at:new Date(v.createdAt).toISOString(),answers:dashuFeedbackAnswers(row.questions,v.answers),...(v.note?{note:v.note}:{})};})};
  })};
}
export function dashuExportFilename(result) {
  return `大樹_拜訪回報_${result.period.replace('-','')}_${attendanceTaipeiDate(result.exported_at).replaceAll('-','')}.json`;
}

// A manual identity only links reading members. It never edits a note, an
// interpretation, a relationship decision, or the input to a scheduled reading.
function validateReadingIdentities(sources,bundle){
  for(const op of sources.values()){
    const e=op.data.readingIdentities;
    if(!e)continue;
    if(!supervisionKeys(e,['format','at','decisions'])||e.format!=='reading-identities-1'||e.at!==op.at||
       !Array.isArray(e.decisions)||!e.decisions.length||e.decisions.length>500||
       JSON.stringify(e)!==dec.decode(unb64(bundle.blobs[op.data.blob]||'')))throw Error('人物裁定原件不一致。');
    const seen=new Set(),labels=new Map();
    for(const d of e.decisions){
      if(!supervisionKeys(d,['code','storeId','label','refs'])||!supervisionText(d.code,40)||seen.has(d.code)||
        !supervisionText(d.label,100)||!supervisionText(d.storeId,100)||!Array.isArray(d.refs)||d.refs.length<2||d.refs.length>100)throw Error('人物裁定格式錯誤。');
      seen.add(d.code);
      const unique=new Set();
      for(const ref of d.refs){
        const doc=sources.get(ref?.[0])?.data.peopleReading;
        if(!Array.isArray(ref)||ref.length!==2||!Number.isInteger(ref[1])||!doc||doc.storeId!==d.storeId||!doc.result.people[ref[1]])throw Error('人物裁定來源錯誤。');
        const k=JSON.stringify(ref);
        if(unique.has(k)||labels.has(k)&&labels.get(k)!==d.label)throw Error('人物裁定重複或不一致。');
        unique.add(k);labels.set(k,d.label);
      }
    }
  }
}
export async function appendReadingIdentities(bundle,decisions,device){
  const event={format:'reading-identities-1',at:new Date().toISOString(),decisions:structuredClone(decisions)};
  const bytes=enc.encode(JSON.stringify(event)),blob=await hashBytes(bytes),next=structuredClone(bundle);
  next.blobs[blob]=b64(bytes);
  const op=revision('source',uuid(),{file:'人物顯示裁定.json',list:'人物顯示裁定',blob,batch:uuid(),rows:decisions.length,headers:[],encoding:'UTF-8',delimiter:'',readingIdentities:event},[],device);
  op.at=event.at;
  next.ops.push(op);
  if(enc.encode(JSON.stringify(next)).length>MAX_BYTES)throw Error('已達容量上限。');
  return validateBundle(next);
}
export function readingIdentities(bundle,storeId){
  const groups=new Map(),sources=new Map();
  for(const o of bundle.ops)if(o.type==='source'&&o.data.peopleReading?.storeId===storeId)sources.set(o.entity,o.data.peopleReading.result.people);
  for(const o of bundle.ops)for(const d of o.data?.readingIdentities?.decisions||[]){
    if(d.storeId!==storeId)continue;
    const key=JSON.stringify([o.entity,d.label]);
    if(!groups.has(key))groups.set(key,{label:d.label,codes:[],refs:new Map(),at:o.at});
    const g=groups.get(key);
    g.codes.push(d.code);
    for(const [id,index] of d.refs)g.refs.set(JSON.stringify([id,index]),sources.get(id)[index]);
  }
  return [...groups.values()];
}
export function readingIdentityMatch(groups,readingId,index,person){
  // A different AI interpretation may reuse a label only with continuity
  // of evidence, never just a name or a role.
  const hits=groups.filter(g=>g.refs.has(JSON.stringify([readingId,index]))||
    [...g.refs.values()].some(p=>p.name===person.name&&p.kind===person.kind&&
      p.items.some(i=>i.evidence.some(e=>person.items.some(j=>j.evidence.some(f=>
        e.visitId===f.visitId&&e.revisionId===f.revisionId&&e.quote===f.quote))))));
  return hits.length===1?hits[0]:null;
}

// A store's annual note is independent of visits, store edits and people-reading inputs.
// Each save adds an immutable source. Concurrent tips require explicit reconciliation.
function validMDPF(d) {
  const n = d.mdpf2027;
  return plain(n) && Object.keys(n).sort().join(',') === 'previous,store,text' &&
    str(n.store,100) && !!n.store && str(n.text) && !!n.text.trim() &&
    ids(n.previous) && new Set(n.previous).size === n.previous.length &&
    Object.keys(d).sort().join(',') === 'batch,blob,delimiter,encoding,file,headers,list,mdpf2027,rows' &&
    d.file === 'MDPF-2027.json' && d.list === '2027 MDPF' && d.rows === 1 &&
    d.encoding === 'UTF-8' && d.delimiter === '' && d.headers?.length === 0;
}
export function mdpfState(bundle, store) {
  const entries = bundle.ops.filter(op => op.type === 'source' && op.data.mdpf2027?.store === store)
    .map(op => ({id:op.id, at:op.at, ...op.data.mdpf2027}))
    .sort((a,b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  const replaced = new Set(entries.flatMap(e => e.previous));
  const heads = entries.filter(e => !replaced.has(e.id));
  return {heads, history:entries.filter(e => replaced.has(e.id)), basis:heads.map(e=>e.id).sort()};
}
export async function appendMDPF(bundle, store, basis, text, device) {
  const target = project(bundle).find(r => r.type === 'store' && r.id === store);
  if (!target || target.deleted || target.conflict || target.csvIdentityPending) throw Error('門市狀態有變動，請先核對。');
  const {heads, basis:previous} = mdpfState(bundle, store);
  if (JSON.stringify(previous) !== JSON.stringify(basis)) throw Error('MDPF 已有新版本，請重新核對。');
  if (!str(text) || !text.trim()) throw Error('請輸入 1 至 20,000 字的內文。');
  if (heads.length === 1 && heads[0].text === text) return bundle;
  const mdpf2027 = {store, previous, text};
  const raw = enc.encode(JSON.stringify(mdpf2027)), blob = await hashBytes(raw);
  const op = revision('source',uuid(),{file:'MDPF-2027.json',list:'2027 MDPF',blob,batch:uuid(),
    rows:1,headers:[],encoding:'UTF-8',delimiter:'',mdpf2027},[],device);
  return validateBundle({...bundle,ops:[...bundle.ops,op],blobs:{...bundle.blobs,[blob]:b64(raw)}});
}
