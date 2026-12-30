// Full-App acceptance with fictional records and an intercepted virtual origin.
// No running App service, real customer data, installed browser profile, or network.
// Reuse installed Playwright via PLAYWRIGHT_PACKAGE_JSON or PLAYWRIGHT_MODULE.
// QA_BROWSER_ENGINE, QA_BROWSER_EXECUTABLE and QA_OUTPUT_DIR are optional.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = process.cwd();
const publicDir = path.join(root, 'public');
const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_JSON ? path.resolve(process.env.PLAYWRIGHT_PACKAGE_JSON) : import.meta.url);
let playwright;
try { playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright'); }
catch { throw new Error('Provide an already installed Playwright module via PLAYWRIGHT_MODULE or PLAYWRIGHT_PACKAGE_JSON. This script installs nothing.'); }
const engine = process.env.QA_BROWSER_ENGINE || 'chromium';
assert.ok(['chromium', 'webkit', 'firefox'].includes(engine), 'Unsupported browser engine');
const browser = await playwright[engine].launch({ headless: true, ...(process.env.QA_BROWSER_EXECUTABLE ? { executablePath: process.env.QA_BROWSER_EXECUTABLE } : {}) });
const outputDir = process.env.QA_OUTPUT_DIR ? path.resolve(process.env.QA_OUTPUT_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'mdpf-qa-'));
fs.mkdirSync(outputDir, { recursive: true });
const origin = 'http://localhost:18451';

async function isolated(width) {
  const context = await browser.newContext({ viewport: { width, height: width === 393 ? 852 : 900 }, serviceWorkers: 'block', timezoneId: 'Asia/Taipei' });
  const page = await context.newPage(), errors = [], external = [], apiRequests = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
    if (url.pathname === '/qa-seed') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Fictional zero-visit store discovery QA</title>' });
    if (url.pathname.startsWith('/api/')) {
      apiRequests.push({ path: url.pathname, method: route.request().method() });
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Isolated fictional QA: no App service connected"}' });
    }
    const file = path.resolve(publicDir, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.abort();
    const contentType = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }[path.extname(file)] || 'application/octet-stream';
    return route.fulfill({ contentType, body: fs.readFileSync(file) });
  });
  await page.goto(origin + '/qa-seed');
  const c=await import('../../public/core.js'),r=await import('../../public/relations.js'),{makeAliasFixture}=await import('./people-alias-fixture.mjs');
  const f=await makeAliasFixture(c,r);
  const fixture=f.bundle;
  const initialBundle = await page.evaluate(async bundle => {
    const c = await import('/core.js'), db = await import('/db.js'), meta = c.newMeta();
    const key=await c.derive('fictional-stores-only',meta);
    bundle.vaultId=meta.vaultId;
    c.validateBundle(bundle);
    await db.writeLocal(await c.seal({ schema: 1, device: 'qa-device', deviceName: 'Fictional Store Discovery QA', token: null, bundle, dirty: false, serverVersion: 0, lastSync: null, lastHealthAudit: new Date().toISOString() }, key, meta, 'device'), 0, key);
    return bundle;
  },fixture);
  await page.goto(origin + '/');
  await page.locator('#workspace').waitFor({ state: 'visible' });
  await page.locator('#visits-view').waitFor({ state: 'visible' });
  return { context, page, width, errors, external, apiRequests, initialBundle };
}

try {
 for(const width of [393,320,1280]){
  const {page,errors,external,context,initialBundle}=await isolated(width);
  const click = selector => page.locator(selector).click();
  const open = id => click('#customer-list [data-visit-brief="'+id+'"]');
  const action = key => click('#mdpf [data-mdpf="'+key+'"]');
  const close = () => click('#review [data-close="review"]');
  const snapshot = () => page.evaluate(async()=>{
    const c=await import('/core.js'),db=await import('/db.js'),slot=await db.readLocal();
    return c.unseal(slot.envelope,slot.unlockKey,'device');
  });
  page.on('dialog',d=>d.accept());
  try {
   await click('.rail [data-view="stores"]');await open('s');
   await action('edit');
   const field=page.locator('#mdpf-input'), text='測試連續輸入中文\n<測試> & 回饋';
   await field.dispatchEvent('compositionstart');
   for(const char of text) {
     await page.keyboard.insertText(char);
     assert.ok(await field.evaluate(e=>e===document.activeElement));
   }
   await field.dispatchEvent('compositionend');
   await page.locator('#mdpf-state').filter({hasText:'加密'}).waitFor();
   assert.equal(await field.inputValue(),text);
   const draft=await snapshot();
   assert.deepEqual(draft.bundle,initialBundle);assert.equal(draft.mdpfDrafts[0].text,text);
   await page.reload();await click('.rail [data-view="stores"]');await open('s');
   await action('edit');assert.equal(await field.inputValue(),text);
   await action('review');await action('back');await action('review');await action('save');
   const card=page.locator('#mdpf .mdpf-text');
   await card.waitFor();assert.equal(await card.textContent(),text);
   await action('toggle');assert.ok(await card.isHidden());await close();await open('t');
   assert.equal(await card.count(),0);await action('edit');await field.fill('不儲存');await action('cancel');
   await page.locator('#mdpf-form').waitFor({state:'hidden'});await close();await open('s');
   await card.click();await field.fill('修改後');await action('review');
   assert.equal(await page.locator('#mdpf-preview pre').first().textContent(),text);
   await action('save');await card.waitFor();await click('#mdpf details summary');
   assert.equal(await page.locator('#mdpf details pre').textContent(),text);
   assert.ok(await page.locator('#review-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
   const saved=await snapshot();
   assert.equal(saved.bundle.ops.length,initialBundle.ops.length+2);
   assert.equal(saved.pendingSync.entities.length,2);assert.equal(saved.mdpfDrafts.length,0);
   await page.reload();await click('.rail [data-view="stores"]');await open('s');
   await card.waitFor();assert.equal(await card.textContent(),'修改後');
   await card.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(outputDir,width+'.png')});
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(width,'passed');
  }catch(err){console.log(errors,await page.locator('#mdpf').allInnerTexts());throw err}
  finally {await context.close()}
 }
}finally{await browser.close()}
