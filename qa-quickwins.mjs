// QA for the v11 quick wins: edge cases on phone + desktop, upgrade from v10, notification click.
// Usage: node serve.mjs (port 3000) then: node qa-quickwins.mjs [path-to-v10-build]
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import vm from 'node:vm';

const BASE = 'http://localhost:3000/';
const ORIGIN = 'http://localhost:3000';
const V10_DIR = process.argv[2] || 'D:/Claude Code/_scratch/qa-v10';
const scratch = 'D:/Claude Code/_scratch';
const OUT = join(process.cwd(), 'temporary screenshots');
mkdirSync(OUT, { recursive: true });
let shotN = readdirSync(OUT).map((f) => Number((f.match(/^screenshot-(\d+)/) || [])[1] || 0)).reduce((a, b) => Math.max(a, b), 0);
const results = [];
let section = '';
const check = (name, ok, detail = '') => { results.push({ section, name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${section}] ${name}${detail ? '  — ' + detail : ''}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 864e5;
const consoleErrors = [];

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', userDataDir: mkdtempSync(join(scratch, 'qa-profile-')), headless: true });

// Runs before every page script: fake clock (qa:clock offset ms), permission-request counter, notification counter.
const INIT = () => {
  try {
    const off = Number(localStorage.getItem('qa:clock') || 0);
    if (off) {
      const R = Date;
      class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }
      D.parse = R.parse; D.UTC = R.UTC; window.Date = D;
    }
  } catch {}
  try {
    const orig = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = (...a) => { localStorage.setItem('qa:permAsked', String(Number(localStorage.getItem('qa:permAsked') || 0) + 1)); return orig(...a); };
  } catch {}
  try {
    const o = ServiceWorkerRegistration.prototype.showNotification;
    ServiceWorkerRegistration.prototype.showNotification = function (title, opts) {
      const key = title.replace(/ at \d.*$/, '');
      const c = JSON.parse(localStorage.getItem('qa:notes') || '{}'); c[key] = (c[key] || 0) + 1; localStorage.setItem('qa:notes', JSON.stringify(c));
      return o.call(this, title, opts);
    };
  } catch {}
};
const GOOGLE_STUB = () => {
  window.google = { accounts: { id: { disableAutoSelect() {} }, oauth2: { initTokenClient: (cfg) => ({ requestAccessToken: () => setTimeout(() => {
    const m = localStorage.getItem('qa:google') || 'cancel';
    if (m === 'cancel') cfg.error_callback({ type: 'popup_closed' }); else cfg.callback({ access_token: 'qa-token' });
  }, 50) }) } } };
};

async function mkPage(ctx, { mobile = true, google = false, label = 'page' } = {}) {
  const pg = await ctx.newPage();
  await pg.setViewport(mobile ? { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { width: 1280, height: 900, deviceScaleFactor: 1 });
  await pg.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }]);
  await pg.evaluateOnNewDocument(INIT);
  if (google) await pg.evaluateOnNewDocument(GOOGLE_STUB);
  pg.on('pageerror', (e) => consoleErrors.push(`[${label}] pageerror ${e}`));
  pg.on('console', (m) => { if (m.type() === 'error' && !/status of (503|429)/.test(m.text())) consoleErrors.push(`[${label}] ${m.text()}`); });
  return pg;
}
const tclick = async (pg, sel) => { await pg.waitForSelector(sel, { visible: true, timeout: 6000 }); await pg.$eval(sel, (el) => el.scrollIntoView({ block: 'center', behavior: 'instant' })); await pg.click(sel); await wait(150); };
const ttype = async (pg, sel, v) => { await pg.waitForSelector(sel, { visible: true }); await pg.click(sel, { clickCount: 3 }); await pg.keyboard.press('Backspace'); await pg.type(sel, String(v)); };
const body = (pg) => pg.evaluate(() => document.body.innerText);
const shot = async (pg, label, opts = {}) => { shotN += 1; await wait(200); await pg.screenshot({ path: join(OUT, `screenshot-${shotN}-qa-${label}.png`), ...opts }); };
const kOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayKey = (offsetDays = 0) => kOf(new Date(Date.now() + offsetDays * DAY));
const ls = (pg, key) => pg.evaluate((k) => localStorage.getItem(k), key);
const getS = (pg, sub) => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), `macros:data:${sub}`);
const setS = (pg, sub, patch) => pg.evaluate((k, src) => { const s = JSON.parse(localStorage.getItem(k)); (0, eval)(`(${src})`)(s); localStorage.setItem(k, JSON.stringify(s)); }, `macros:data:${sub}`, patch.toString());
const setClock = (pg, ms) => pg.evaluate((v) => localStorage.setItem('qa:clock', String(v)), ms);
const notes = async (pg) => JSON.parse((await ls(pg, 'qa:notes')) || '{}');
const allMeals = (pg) => pg.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('macros:data:')).reduce((a, k) => a + Object.values(JSON.parse(localStorage.getItem(k)).days || {}).reduce((x, d) => x + (d.entries || []).length, 0), 0));

const entry = (name, kcal, slot, extra = {}) => ({ id: Math.random().toString(36).slice(2), name, serving: '1 serving', kcal, p: 10, c: 20, f: 5, servings: 1, slot, at: Date.now(), ...extra });
function seedData({ days = 10, createdDaysAgo = 1, slots = ['breakfast', 'lunch'] } = {}) {
  const d = { v: 1, onboarded: true, profile: { goal: 'lose', pace: 0.5, sex: 'female', age: 30, heightCm: 160, weightKg: 65, activity: 'light', units: 'metric' }, targets: { kcal: 1500, protein: 100, carbs: 160, fat: 45 }, days: {}, customFoods: [], savedMeals: [], fasting: { active: null, history: [], plan: 16, notified: false }, createdAt: Date.now() - createdDaysAgo * DAY };
  for (let i = 1; i <= days; i++) d.days[dayKey(-i)] = { entries: [entry('White rice, cooked', 205, 'lunch'), entry('Egg, boiled', 78, 'breakfast')] };
  d.days[dayKey(0)] = { entries: slots.map((s) => entry(s === 'breakfast' ? 'Pandesal' : 'Chicken adobo', 200, s)) };
  return d;
}
async function seed(pg, sub, data, acc = {}) {
  await pg.goto(BASE, { waitUntil: 'networkidle0' });
  await pg.evaluate((s, d, a) => { localStorage.setItem('macros:account', JSON.stringify({ sub: s, name: 'QA Tester', given: 'QA', email: 'qa@example.com', provider: 'google', ...a })); localStorage.setItem(`macros:data:${s}`, JSON.stringify(d)); }, sub, data, acc);
}
const go = async (pg, hash) => { await pg.goto(BASE + hash, { waitUntil: 'networkidle0' }); await pg.reload({ waitUntil: 'networkidle0' }); await wait(200); };

// =====================================================================
section = '1 Guest mode';
{
  const ctx = await browser.createBrowserContext();
  const pg = await mkPage(ctx, { label: 'guest' });
  await pg.goto(BASE, { waitUntil: 'networkidle0' });
  check('Fresh install shows "Continue without an account"', !!(await pg.$('[data-act="guest-signin"]')));
  await tclick(pg, '[data-act="guest-signin"]');
  await tclick(pg, '[data-act="ob-go"][data-to="manual"]');
  await tclick(pg, '[data-form="manual"] [type=submit]');
  const acc = JSON.parse(await ls(pg, 'macros:account'));
  check('Usable with no sign-in (guest account, Today screen)', acc.provider === 'guest' && (await body(pg)).includes('Nothing logged today'));
  await tclick(pg, '.actions [data-act="log"]');
  await ttype(pg, '#log-q', 'pandesal');
  await tclick(pg, '[data-act="quick-log"][data-id="pandesal"]');
  await tclick(pg, '.sheet-head [data-act="close-sheet"]'); await wait(300);
  await pg.reload({ waitUntil: 'networkidle0' });
  check('Reload keeps the guest log', (await body(pg)).includes('Pandesal'));
  await pg.evaluate(() => navigator.serviceWorker.ready); await wait(400);
  await pg.setOfflineMode(true);
  await pg.reload({ waitUntil: 'domcontentloaded' }); await wait(700);
  const offT = await body(pg);
  check('Works offline after first load', offT.includes('Offline') && offT.includes('Pandesal'));
  await tclick(pg, '.actions [data-act="log"]');
  await ttype(pg, '#log-q', 'egg');
  await tclick(pg, '[data-act="quick-log"][data-id="egg-boiled"]');
  await tclick(pg, '.sheet-head [data-act="close-sheet"]');
  check('Can log while offline', (await allMeals(pg)) === 2);
  // (c-offline) Connect Google while offline: nothing changes
  await pg.goto(BASE + '#settings', { waitUntil: 'domcontentloaded' }); await wait(400);
  await tclick(pg, '[data-act="link-google"]');
  check('(c) Connect Google offline: friendly message, still guest, log intact', (await pg.$eval('#toast', (e) => e.textContent)).includes('Connect to the internet') && JSON.parse(await ls(pg, 'macros:account')).provider === 'guest' && (await allMeals(pg)) === 2);
  await pg.setOfflineMode(false);
  // leave guest mode and come back
  await tclick(pg, '[data-act="signout"]'); await tclick(pg, '[data-act="signout-confirm"]'); await wait(300);
  await tclick(pg, '[data-act="guest-signin"]'); await wait(300);
  check('Leave guest mode and come back: same log', JSON.parse(await ls(pg, 'macros:account')).sub === acc.sub && (await body(pg)).includes('Pandesal'));
  await ctx.close();
}
{
  // Connect Google: (c) cancelled, (a) no Google log yet, (b) Google log already exists
  const ctx = await browser.createBrowserContext();
  const pg = await mkPage(ctx, { google: true, label: 'link' });
  let gUser = { sub: 'A1', name: 'Ana Cruz', given_name: 'Ana', email: 'ana@example.com' };
  await pg.setRequestInterception(true);
  pg.on('request', (r) => {
    if (r.url().startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) r.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Allow-Methods': 'GET' }, body: JSON.stringify(gUser) });
    else r.continue();
  });
  await pg.goto(BASE, { waitUntil: 'networkidle0' });
  await tclick(pg, '[data-act="guest-signin"]');
  await tclick(pg, '[data-act="ob-go"][data-to="manual"]');
  await tclick(pg, '[data-form="manual"] [type=submit]');
  const guestSub = JSON.parse(await ls(pg, 'macros:account')).sub;
  await pg.evaluate((k, e) => { const s = JSON.parse(localStorage.getItem(k)); s.days[e.d] = { entries: [e.a, e.b] }; localStorage.setItem(k, JSON.stringify(s)); }, `macros:data:${guestSub}`, { d: dayKey(0), a: entry('Guest bangus', 230, 'lunch'), b: entry('Guest rice', 205, 'lunch') });
  // (c) cancelled
  await go(pg, '#settings');
  await tclick(pg, '[data-act="link-google"]');
  check('Linking screen explains what will happen', (await body(pg)).includes('move your guest log into your Google account'));
  await pg.evaluate(() => localStorage.setItem('qa:google', 'cancel'));
  await pg.waitForSelector('#gbtn:not([disabled])');
  await tclick(pg, '#gbtn'); await wait(400);
  check('(c) Sign-in cancelled: clear message, guest log untouched', (await body(pg)).includes('Sign-in was cancelled') && (await allMeals(pg)) === 2);
  await tclick(pg, '[data-act="guest-signin"]'); await wait(300);
  check('(c) "Back to guest mode" returns to the same guest log', JSON.parse(await ls(pg, 'macros:account')).sub === guestSub && (await body(pg)).includes('Guest bangus'));
  // (a) no Google log on this device yet -> guest log moves
  await go(pg, '#settings');
  await tclick(pg, '[data-act="link-google"]');
  await pg.evaluate(() => localStorage.setItem('qa:google', 'ok'));
  await pg.waitForSelector('#gbtn:not([disabled])');
  await tclick(pg, '#gbtn'); await wait(800);
  const accA = JSON.parse(await ls(pg, 'macros:account'));
  const tA = await body(pg);
  check('(a) Guest log moved into the new Google account', accA.provider === 'google' && accA.sub === 'g_A1' && tA.includes('Guest bangus') && !(await ls(pg, `macros:data:${guestSub}`)));
  check('(a) Banner says the guest log moved', tA.includes('Your guest log moved to your Google account'));
  check('(a) No meals lost', (await allMeals(pg)) === 2);
  // (b) a Google log already exists here -> kept separately, explained
  await tclick(pg, '[data-act="banner-dismiss"]');
  await go(pg, '#settings');
  await tclick(pg, '[data-act="signout"]'); await tclick(pg, '[data-act="signout-confirm"]'); await wait(300);
  await tclick(pg, '[data-act="guest-signin"]');
  await tclick(pg, '[data-act="ob-go"][data-to="manual"]');
  await tclick(pg, '[data-form="manual"] [type=submit]');
  const guest2 = JSON.parse(await ls(pg, 'macros:account')).sub;
  await pg.evaluate((k, e) => { const s = JSON.parse(localStorage.getItem(k)); s.days[e.d] = { entries: [e.a] }; localStorage.setItem(k, JSON.stringify(s)); }, `macros:data:${guest2}`, { d: dayKey(0), a: entry('Second guest taho', 170, 'snack') });
  const before = await allMeals(pg);
  await go(pg, '#settings');
  await tclick(pg, '[data-act="link-google"]');
  await pg.waitForSelector('#gbtn:not([disabled])');
  await tclick(pg, '#gbtn'); await wait(800);
  const tB = await body(pg);
  check('(b) Signed in to the existing Google log', JSON.parse(await ls(pg, 'macros:account')).sub === 'g_A1' && tB.includes('Guest bangus'));
  check('(b) Banner clearly says the guest log was kept separately and how to see it', tB.includes('Your guest log was kept separately') && tB.includes('Continue without an account'));
  await shot(pg, 'link-case-b');
  check('(b) No meals lost (guest log still stored)', (await allMeals(pg)) === before && !!(await ls(pg, `macros:data:${guest2}`)));
  await go(pg, '#settings');
  await tclick(pg, '[data-act="signout"]'); await tclick(pg, '[data-act="signout-confirm"]'); await wait(300);
  await tclick(pg, '[data-act="guest-signin"]'); await wait(300);
  check('(b) Guest log reachable again via Continue without an account', (await body(pg)).includes('Second guest taho'));
  await ctx.close();
}

// =====================================================================
section = '2 Backup reminder';
const dl = mkdtempSync(join(scratch, 'qa-dl-'));
const waitFile = async (re, after = 0) => { for (let i = 0; i < 60; i++) { const f = readdirSync(dl).find((x) => re.test(x) && !x.endsWith('.crdownload') && statSync(join(dl, x)).mtimeMs >= after); if (f) return join(dl, f); await wait(200); } return null; };
const ctxMain = browser.defaultBrowserContext();
const pm = await mkPage(ctxMain, { label: 'main' });
const cdp = await pm.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
{
  await seed(pm, 'g_qa', seedData({ createdDaysAgo: 8 }));
  await go(pm, '#today');
  check('Banner shows after 7 days without a backup', (await body(pm)).includes("You haven't made a backup yet"));
  await tclick(pm, '[data-act="backup-later"]');
  const snooze = (await getS(pm, 'g_qa')).backupSnoozeUntil;
  check('Later hides it and snoozes 3 days', !(await body(pm)).includes("You haven't made a backup yet") && Math.abs(snooze - (Date.now() + 3 * DAY)) < 120000);
  await setClock(pm, 2 * DAY); await pm.reload({ waitUntil: 'networkidle0' });
  check('Still hidden 2 days later', !(await body(pm)).includes("You haven't made a backup yet"));
  await setClock(pm, 3 * DAY + 3600e3); await pm.reload({ waitUntil: 'networkidle0' });
  check('Back after the 3-day snooze', (await body(pm)).includes("You haven't made a backup yet"));
  await setClock(pm, 0); await setS(pm, 'g_qa', (st) => { st.backupSnoozeUntil = 0; }); await pm.reload({ waitUntil: 'networkidle0' });
  const t0 = Date.now();
  await tclick(pm, '.banner [data-act="export"]');
  const file = await waitFile(/backup.*\.json$/, t0 - 1000);
  let parsed = null; try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  check('Download makes a valid JSON backup', !!(parsed && parsed.data && parsed.data.targets && Object.keys(parsed.data.days).length === 11), file || 'no file');
  check('Banner gone after backup; last backup remembered', !(await body(pm)).includes("You haven't made a backup yet") && !!(await getS(pm, 'g_qa')).lastBackupAt);
  // restore from the downloaded file after deleting a day
  await setS(pm, 'g_qa', (s) => { delete s.days[Object.keys(s.days)[0]]; });
  await go(pm, '#settings');
  await (await pm.$('input[data-act-change="import"]')).uploadFile(file);
  await tclick(pm, '[data-act="import-confirm"]'); await wait(300);
  check('Restore from that file brings the deleted day back', Object.keys((await getS(pm, 'g_qa')).days).length === 11);
  // old-format backups: v10 wrapper without new keys, and a bare data object (older builds)
  const oldData = { v: 1, onboarded: true, profile: null, targets: { kcal: 1800, protein: 110, carbs: 200, fat: 60 }, days: { '2026-11-02': { entries: [entry('Old tapsilog', 700, 'breakfast'), entry('Old halo-halo', 360, 'snack')] } }, customFoods: [], savedMeals: [], fasting: { active: null, history: [], plan: 16 } };
  const oldWrapped = join(dl, 'old-v10-backup.json'); writeFileSync(oldWrapped, JSON.stringify({ app: 'Macros', version: 1, exportedAt: '2026-12-13T08:00:00Z', data: oldData }));
  const oldBare = join(dl, 'old-bilang-backup.json'); writeFileSync(oldBare, JSON.stringify(oldData));
  for (const [label, f] of [['v10 wrapper', oldWrapped], ['bare data, older build', oldBare]]) {
    await go(pm, '#settings');
    await (await pm.$('input[data-act-change="import"]')).uploadFile(f);
    await tclick(pm, '[data-act="import-confirm"]'); await wait(300);
    const s = await getS(pm, 'g_qa');
    check(`Old-format backup restores (${label}) with new fields defaulted`, s.days['2026-11-02'].entries.length === 2 && Array.isArray(s.weights) && s.water && s.reminders && s.reminders.breakfast && s.targets.kcal === 1800);
  }
  await go(pm, '#today');
  check('App renders normally after old-format restore', (await body(pm)).includes('Today'));
  // bad files change nothing
  const snap = await ls(pm, 'macros:data:g_qa');
  const bad1 = join(dl, 'bad.json'); writeFileSync(bad1, 'this is not json {');
  const bad2 = join(dl, 'wrong-shape.json'); writeFileSync(bad2, JSON.stringify({ hello: 'world' }));
  for (const f of [bad1, bad2]) {
    await go(pm, '#settings');
    await (await pm.$('input[data-act-change="import"]')).uploadFile(f); await wait(500);
    check(`Bad file (${f.endsWith('bad.json') ? 'not JSON' : 'wrong shape'}) shows a friendly error and changes nothing`, (await pm.$eval('#toast', (e) => e.textContent)).includes("isn't a valid backup") && (await ls(pm, 'macros:data:g_qa')) === snap && !(await pm.$('[data-act="import-confirm"]')));
  }
}

// =====================================================================
section = '3 Weight log';
{
  await seed(pm, 'g_qa', seedData());
  await go(pm, '#trends');
  check('Empty state text', (await body(pm)).includes('Log your weight once or twice a week'));
  await shot(pm, 'weight-empty');
  await tclick(pm, '[data-act="weight-add"]');
  await ttype(pm, '[data-form="weight"] [name=weight]', '70');
  await tclick(pm, '[data-form="weight"] [type=submit]'); await wait(300);
  check('Weight opens as a table by default', !!(await pm.$('table.data [data-act="weight-edit"]')) && !(await pm.$('#w-chart')));
  await tclick(pm, '[data-act="weight-edit"]');
  await tclick(pm, '[data-act="seg"][data-name="weightUnit"][data-val="lb"]');
  const lbVal = await pm.$eval('[data-form="weight"] [name=weight]', (e) => e.value);
  await tclick(pm, '[data-act="seg"][data-name="weightUnit"][data-val="kg"]');
  const kgVal = await pm.$eval('[data-form="weight"] [name=weight]', (e) => e.value);
  for (let i = 0; i < 4; i++) { await tclick(pm, '[data-act="seg"][data-name="weightUnit"][data-val="lb"]'); await tclick(pm, '[data-act="seg"][data-name="weightUnit"][data-val="kg"]'); }
  const kgAfter = await pm.$eval('[data-form="weight"] [name=weight]', (e) => e.value);
  check('kg -> lb -> kg shows 154.3 lb and back to 70 kg, even after 5 round trips', lbVal === '154.3' && kgVal === '70' && kgAfter === '70', `${lbVal} / ${kgVal} / ${kgAfter}`);
  await tclick(pm, '[data-act="seg"][data-name="weightUnit"][data-val="lb"]');
  await tclick(pm, '[data-form="weight"] [type=submit]'); await wait(300);
  check('Saving unchanged in lb keeps exactly 70 kg (no drift)', (await getS(pm, 'g_qa')).weights[0].kg === 70);
  await tclick(pm, '[data-act="weight-edit"]');
  await ttype(pm, '[data-form="weight"] [name=weight]', '150');
  await tclick(pm, '[data-form="weight"] [type=submit]'); await wait(300);
  const w150 = (await getS(pm, 'g_qa')).weights[0].kg;
  check('Typed 150 lb saves 68.04 kg and shows 150 lb', Math.abs(w150 - 68.04) < 0.006 && (await body(pm)).includes('150 lb'), String(w150));
  await setS(pm, 'g_qa', (s) => { s.weightUnit = 'kg'; });
  await go(pm, '#trends');
  await tclick(pm, '[data-act="weight-add"]');
  await ttype(pm, '[data-form="weight"] [name=weight]', '69');
  await tclick(pm, '[data-form="weight"] [type=submit]'); await wait(300);
  const ws = (await getS(pm, 'g_qa')).weights;
  check('One entry per day (same date updates)', ws.length === 1 && ws[0].kg === 69);
  await setS(pm, 'g_qa', new Function('s', `s.weights.push({ id: 'w3', date: '${dayKey(-3)}', kg: 69.5 }, { id: 'w20', date: '${dayKey(-20)}', kg: 71 }); s.weights.sort((a, b) => a.date.localeCompare(b.date));`));
  let hint = '';
  const counts = async () => { await wait(200); const rows = (await pm.$$('#wg-h ~ * table.data tbody tr, section:has(#wg-h) table.data tbody tr')).length; await tclick(pm, '[data-act="toggle-wtable"]'); const dots = (await pm.$$('#w-chart .wdot')).length; hint = await pm.$eval('section:has(#wg-h)', (el) => el.innerText); await tclick(pm, '[data-act="toggle-wtable"]'); return [dots, rows]; };
  await go(pm, '#trends');
  await tclick(pm, '[data-act="seg"][data-name="trendRange"][data-val="7"]');
  let [d7, r7] = await counts();
  await tclick(pm, '[data-act="seg"][data-name="trendRange"][data-val="30"]');
  let [d30, r30] = await counts();
  check('Chart follows the range (7 days: 2 points, 30 days: 3 points)', d7 === 2 && d30 === 3, `${d7}, ${d30}`);
  check('Table matches the chart in each range', r7 === d7 && r30 === d30, `rows ${r7}, ${r30}`);
  await tclick(pm, '[data-act="seg"][data-name="trendRange"][data-val="1"]');
  const [d1, r1] = await counts();
  check('Today range: 1 point, matching table row, hint to add another', d1 === 1 && r1 === 1 && hint.includes('Add another entry in this range'));
  await shot(pm, 'weight-single', { fullPage: true });
  await tclick(pm, '[data-act="trend-dates"]');
  await pm.$eval('[data-form="trendrange"] [name=start]', (el, v) => { el.value = v; }, dayKey(-60));
  await pm.$eval('[data-form="trendrange"] [name=end]', (el, v) => { el.value = v; }, dayKey(-50));
  await tclick(pm, '[data-form="trendrange"] [type=submit]'); await wait(300);
  check('Range with no entries shows a clear empty message', (await body(pm)).includes('No weight entries between'));
  await tclick(pm, '[data-act="seg"][data-name="trendRange"][data-val="30"]');
  await tclick(pm, '[data-act="weight-edit"]');
  await tclick(pm, '[data-act="weight-delete"]'); await wait(300);
  const afterDel = (await getS(pm, 'g_qa')).weights.length;
  await tclick(pm, '[data-act="toast-undo"]');
  check('Delete then Undo', afterDel === 2 && (await getS(pm, 'g_qa')).weights.length === 3);
  await shot(pm, 'weight-table', { fullPage: true });
}

// =====================================================================
section = '4 Water';
{
  const t = dayKey(0);
  await go(pm, '#today');
  await tclick(pm, '[data-act="water-add"][data-ml="250"]');
  await tclick(pm, '[data-act="water-add"][data-ml="500"]');
  const w1 = (await getS(pm, 'g_qa')).water[t];
  await tclick(pm, '[data-act="water-add"][data-ml="-250"]');
  check('+250, +500, -250 = 500 ml', w1 === 750 && (await getS(pm, 'g_qa')).water[t] === 500);
  await setS(pm, 'g_qa', new Function('s', `s.water['${t}'] = 100;`));
  await pm.reload({ waitUntil: 'networkidle0' });
  await tclick(pm, '[data-act="water-add"][data-ml="-250"]');
  const sz = await getS(pm, 'g_qa');
  check("Can't go below 0 (100 - 250 = 0), and -250 is then disabled", !sz.water[t] && (await pm.$eval('[data-act="water-add"][data-ml="-250"]', (b) => b.disabled)) && (await pm.$eval('[data-water-val]', (e) => e.textContent)) === '0');
  await tclick(pm, '[data-act="water-goal"]');
  await ttype(pm, '[data-form="watergoal"] [name=ml]', '100');
  await tclick(pm, '[data-form="watergoal"] [type=submit]');
  check('Invalid goal (100 ml) shows an error and is not saved', (await getS(pm, 'g_qa')).waterGoal === 2000 && (await pm.$eval('[data-form="watergoal"] .err', (e) => !e.hidden)));
  await ttype(pm, '[data-form="watergoal"] [name=ml]', '2750');
  await tclick(pm, '[data-form="watergoal"] [type=submit]'); await wait(300);
  check('Goal edited to 2,750 ml', (await getS(pm, 'g_qa')).waterGoal === 2750 && (await body(pm)).includes('of 2,750 ml'));
  await setS(pm, 'g_qa', new Function('s', `s.water['${t}'] = 3500;`));
  await pm.reload({ waitUntil: 'networkidle0' });
  const bar = await pm.$eval('.water [role=progressbar]', (e) => ({ now: e.getAttribute('aria-valuenow'), text: e.getAttribute('aria-valuetext'), ring: e.textContent.trim() }));
  check('Past 100%: shows 3,500, "Goal reached", ring full (127%), valid progress values', (await pm.$eval('[data-water-val]', (e) => e.textContent)) === '3,500' && (await body(pm)).includes('Goal reached') && bar.ring === '127%' && bar.now === '2750' && bar.text === '3,500 of 2,750 ml', JSON.stringify(bar));
  await shot(pm, 'water-over', { fullPage: false });
  await setClock(pm, DAY); await pm.reload({ waitUntil: 'networkidle0' });
  const nextDay = await pm.$eval('[data-water-val]', (e) => e.textContent);
  check('New day starts at 0 (yesterday kept)', nextDay === '0' && (await getS(pm, 'g_qa')).water[t] === 3500);
  await setClock(pm, 0);
  await setS(pm, 'g_qa', new Function('s', `s.water['${dayKey(-1)}'] = 1500; s.water['${dayKey(-2)}'] = 2000;`));
  await go(pm, '#trends');
  await tclick(pm, '[data-act="seg"][data-name="trendRange"][data-val="7"]');
  const wl = await pm.$eval('#mac-h', (h) => h.closest('section').innerText);
  check('Trends shows water daily average vs goal under Fat (3,500 + 1,500 + 2,000 = 2,333 avg of 2,750)', /Water\s*2,333 ml of 2,750 ml/.test(wl) && wl.includes('Logged on 3 of 7 days') && wl.includes('goal met on 1'), wl.split('\n').slice(-4).join(' | '));
}

// =====================================================================
section = '5 CSV export';
{
  await go(pm, '#today');
  for (const [name, kcal] of [['Piña colada, "fresh"', 245], ["Ñora's bibingka", 300], ['=SUM(A1)', 50]]) {
    await tclick(pm, '.actions [data-act="log"]');
    await tclick(pm, '#log-tabs [data-act="log-tab"][data-tab="quick"]');
    await ttype(pm, '[data-form="quick"] [name=name]', name);
    await ttype(pm, '[data-form="quick"] [name=kcal]', kcal);
    await tclick(pm, '[data-form="quick"] [type=submit]');
    await tclick(pm, '.sheet-head [data-act="close-sheet"]'); await wait(250);
  }
  await go(pm, '#settings');
  await tclick(pm, '[data-act="csv-export"]');
  await tclick(pm, '[data-act="csv-preset"][data-start="' + dayKey(-6) + '"]');
  check('Preset "Last 7 days" fills the dates', (await pm.$eval('[data-form="csv"] [name=start]', (e) => e.value)) === dayKey(-6));
  await pm.$eval('[data-form="csv"] [name=start]', (el, v) => { el.value = v; }, dayKey(0));
  const t1 = Date.now();
  await tclick(pm, '[data-form="csv"] [type=submit]');
  const csvF = await waitFile(/meals-.*\.csv$/, t1 - 1000);
  const raw = csvF ? readFileSync(csvF) : Buffer.alloc(0);
  const txt = raw.toString('utf8');
  const lines = txt.replace(/^\uFEFF/, '').trim().split('\r\n');
  check('UTF-8 with BOM, CRLF, 9 quoted columns', raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf && lines[0] === '"Date","Meal","Food","Serving","Quantity","kcal","Protein (g)","Carbs (g)","Fat (g)"' && lines.slice(1).every((l) => (l.match(/","/g) || []).length === 8));
  check('Custom range = today only: 2 seeded + 3 new rows', lines.length - 1 === 5, `${lines.length - 1} rows`);
  check('Comma + quotes escaped: "Piña colada, ""fresh"""', txt.includes('"Piña colada, ""fresh"""'));
  check('ñ / Ñ survive (UTF-8)', txt.includes('"Ñora\'s bibingka"'));
  check('Formula-looking text neutralised: "\'=SUM(A1)"', txt.includes('"\'=SUM(A1)"'));
  console.log('INFO  CSV rows:\n      ' + lines.slice(0, 6).join('\n      '));
  await tclick(pm, '[data-act="csv-export"]');
  await pm.$eval('[data-form="csv"] [name=start]', (el) => { el.value = '2020-01-01'; });
  await pm.$eval('[data-form="csv"] [name=end]', (el) => { el.value = '2020-01-31'; });
  const before = readdirSync(dl).length;
  await tclick(pm, '[data-form="csv"] [type=submit]'); await wait(500);
  check('Empty range: clear message, no file', (await pm.$eval('#csv-err', (e) => e.textContent)).includes('No meals logged') && readdirSync(dl).length === before);
  await pm.$eval('[data-form="csv"] [name=start]', (el) => { el.value = '2020-02-01'; });
  await tclick(pm, '[data-form="csv"] [type=submit]');
  check('Start after end: clear message', (await pm.$eval('#csv-err', (e) => e.textContent)).includes('before the end date'));
  await tclick(pm, '.sheet-head [data-act="close-sheet"]');
}

// =====================================================================
section = '6 Meal reminders';
{
  // permission undecided: not asked on load, asked once on turn-on, banner fallback, no duplicates
  const ctx = await browser.createBrowserContext();
  const pg = await mkPage(ctx, { label: 'rem-default' });
  await seed(pg, 'g_r1', seedData({ slots: ['lunch'] }));
  await go(pg, '#settings');
  check('Permission not asked on load', !(await ls(pg, 'qa:permAsked')));
  await tclick(pg, 'label.switch:has(input[data-rem="breakfast"])'); await wait(500);
  check('Permission asked when a reminder is turned on', (await ls(pg, 'qa:permAsked')) === '1');
  const stateAfterPrompt = await pg.evaluate(() => Notification.permission);
  const hhmm = await pg.evaluate(() => { const d = new Date(Date.now() + 60000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; });
  await pg.$eval('[data-rem-time="breakfast"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, hhmm);
  await wait(300);
  check('On/off and time saved per meal', (await getS(pg, 'g_r1')).reminders.breakfast.on === true && (await getS(pg, 'g_r1')).reminders.breakfast.time === hhmm);
  // the time field must not be redrawn while choosing (a redraw closes the phone's picker)
  await pg.evaluate(() => { document.querySelector('[data-rem-time="breakfast"]').dataset.qaMark = '1'; });
  await pg.$eval('[data-rem-time="breakfast"]', (el) => { el.value = '07:15'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(300);
  check('Changing a time does not redraw the field (picker stays open)', await pg.$eval('[data-rem-time="breakfast"]', (el) => el.dataset.qaMark === '1' && el === document.activeElement || el.dataset.qaMark === '1') && (await getS(pg, 'g_r1')).reminders.breakfast.time === '07:15');
  await pg.$eval('[data-rem-time="breakfast"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, hhmm);
  await wait(200);
  await setClock(pg, 2 * 60000);
  await go(pg, '#today');
  await pg.evaluate(() => window.__macrosCheckReminders()); await wait(400);
  check(`Without permission (${stateAfterPrompt}) the reminder shows as an in-app banner`, (await body(pg)).includes('Time to log breakfast'));
  await pg.reload({ waitUntil: 'networkidle0' });
  await pg.evaluate(() => window.__macrosCheckReminders()); await wait(400);
  const bannerCount = (await getS(pg, 'g_r1')).banners.filter((b) => /breakfast/.test(b.title)).length;
  check('No duplicate after reload', bannerCount === 1, `${bannerCount} banners`);
  await shot(pg, 'reminder-banner-phone');
  // blocked
  await setClock(pg, 0);
  const cdp2 = await pg.createCDPSession();
  await cdp2.send('Browser.setPermission', { permission: { name: 'notifications' }, setting: 'denied', origin: ORIGIN, browserContextId: ctx.id });
  await go(pg, '#settings');
  const asked = await ls(pg, 'qa:permAsked');
  await tclick(pg, 'label.switch:has(input[data-rem="dinner"])'); await wait(400);
  check('Blocked: settings explain the banner fallback, and no new prompt', (await body(pg)).includes('Notifications are blocked') && (await ls(pg, 'qa:permAsked')) === asked);
  await ctx.close();
}
{
  // granted: fires as a notification once, skipped when logged, off = no alert
  await ctxMain.overridePermissions(ORIGIN, ['notifications']);
  await seed(pm, 'g_r2', seedData({ slots: ['breakfast'] }));
  await pm.evaluate(() => { localStorage.removeItem('qa:notes'); localStorage.removeItem('qa:clock'); });
  await go(pm, '#settings');
  const hhmm = await pm.evaluate(() => { const d = new Date(Date.now() + 60000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; });
  for (const slot of ['breakfast', 'lunch']) {
    await tclick(pm, `label.switch:has(input[data-rem="${slot}"])`); await wait(300);
    await pm.$eval(`[data-rem-time="${slot}"]`, (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, hhmm); await wait(300);
  }
  await pm.$eval('[data-rem-time="dinner"]', (el, v) => { el.disabled = false; el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, hhmm); await wait(300);
  await setClock(pm, 2 * 60000);
  await go(pm, '#today');
  await pm.evaluate(() => window.__macrosCheckReminders()); await wait(600);
  let n = await notes(pm);
  check('Granted: lunch reminder fires as a notification', n['Time to log lunch'] === 1, JSON.stringify(n));
  check('Skipped: breakfast already logged', !n['Time to log breakfast']);
  check('Off: dinner (time set, switch off) does not fire', !n['Time to log dinner']);
  await pm.reload({ waitUntil: 'networkidle0' });
  await pm.evaluate(() => window.__macrosCheckReminders()); await wait(600);
  n = await notes(pm);
  check('No duplicate after reload', n['Time to log lunch'] === 1);
  await setClock(pm, 0);
}

// =====================================================================
section = '7 Fasting reminders';
{
  await seed(pm, 'g_f', seedData());
  await pm.evaluate(() => { localStorage.removeItem('qa:notes'); localStorage.removeItem('qa:clock'); });
  await setS(pm, 'g_f', (s) => { s.reminders = { fastGoal: { on: true }, fastWindow: { on: true, minutes: 30 }, fastStart: { on: true, time: '23:59' } }; s.fasting.plan = 12; });
  await go(pm, '#fasting');
  await tclick(pm, '[data-act="fast-start"]');
  await setS(pm, 'g_f', (s) => { s.fasting.active.start = Date.now() - 12 * 3600e3 + 4000; });
  await pm.reload({ waitUntil: 'networkidle0' });
  await wait(6500);
  check('Goal reached: existing toast still shows', (await pm.$eval('#toast', (e) => e.textContent)).includes('Fasting goal reached'));
  let n = await notes(pm);
  check('Goal reached: notification fires once', n['Fasting goal reached: 12 hours'] === 1, JSON.stringify(n));
  await pm.reload({ waitUntil: 'networkidle0' }); await wait(2500);
  n = await notes(pm);
  check('Goal reached: no repeat after reload', n['Fasting goal reached: 12 hours'] === 1);
  await tclick(pm, '[data-act="fast-end"]'); await wait(300);
  await setClock(pm, 11 * 3600e3 + 31 * 60000);
  await pm.reload({ waitUntil: 'networkidle0' });
  await pm.evaluate(() => window.__macrosCheckReminders()); await wait(500);
  await pm.reload({ waitUntil: 'networkidle0' });
  await pm.evaluate(() => window.__macrosCheckReminders()); await wait(500);
  n = await notes(pm);
  check('Heads-up 30 min before the eating window ends, once', n['Eating window closes'] === 1, JSON.stringify(n));
  await setClock(pm, 0);
  await setS(pm, 'g_f', (s) => { s.reminders.fastStart = { on: true, time: '00:00' }; delete s.reminderLog.fastStart; });
  await pm.reload({ waitUntil: 'networkidle0' });
  await pm.evaluate(() => window.__macrosCheckReminders()); await wait(400);
  await pm.reload({ waitUntil: 'networkidle0' });
  await pm.evaluate(() => window.__macrosCheckReminders()); await wait(400);
  n = await notes(pm);
  check('Start-next-fast reminder, once', n['Time to start your fast'] === 1, JSON.stringify(n));
}

// =====================================================================
section = '8 Service worker upgrade';
const CUR = (readFileSync('sw.js', 'utf8').match(/VERSION = '(macros-v\d+)'/) || [])[1];
{
  // Same origin (port 3010) serves the deployed v10 first, then this branch.
  let root = V10_DIR;
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
  const srv = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (path.endsWith('/')) path += 'index.html';
    const f = normalize(join(root, path));
    if (!f.startsWith(normalize(root)) || !existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(readFileSync(f));
  }).listen(3010);
  const U = 'http://localhost:3010/';
  const ctx = await browser.createBrowserContext();
  const pg = await mkPage(ctx, { label: 'upgrade' });
  await pg.goto(U, { waitUntil: 'networkidle0' });
  await pg.evaluate((d) => { localStorage.setItem('macros:account', JSON.stringify({ sub: 'g_up', name: 'Up Grade', provider: 'google', email: 'u@example.com' })); localStorage.setItem('macros:data:g_up', JSON.stringify(d)); }, seedData());
  await pg.reload({ waitUntil: 'networkidle0' });
  await pg.evaluate(() => navigator.serviceWorker.ready); await wait(500);
  const v10caches = await pg.evaluate(() => caches.keys());
  const v10ver = await pg.evaluate(() => fetch('./index.html').then((r) => r.text()).then((t) => (t.match(/APP_VERSION = '([^']+)'/) || [])[1]));
  check('Old user starts on v10 (cache macros-v10)', v10caches.includes('macros-v10') && v10ver === 'v10', `${v10caches} ${v10ver}`);
  root = process.cwd();
  await pg.reload({ waitUntil: 'networkidle0' });
  await pg.waitForFunction((v) => navigator.serviceWorker.controller && caches.keys().then((k) => k.includes(v)), { timeout: 15000 }, CUR).catch(() => {});
  await wait(2500);
  await pg.goto(U + '#settings', { waitUntil: 'networkidle0' }); await wait(500);
  const keys = await pg.evaluate(() => caches.keys());
  const shownVer = await pg.evaluate((v) => document.body.innerText.includes(v.replace('macros-', '')), CUR);
  check(`After one reload the app is ${CUR} and the old cache is deleted`, shownVer && keys.length === 1 && keys[0] === CUR, JSON.stringify(keys));
  const d = await pg.evaluate(() => JSON.parse(localStorage.getItem('macros:data:g_up')));
  check('Old log intact after the upgrade (all 11 days, same entries) and the v11 screens load it', Object.keys(d.days).length === 11 && Object.values(d.days).every((x) => x.entries.length >= 1) && (await body(pg)).includes('Reminders') && (await body(pg)).includes('Last backup'));
  await pg.setOfflineMode(true);
  await pg.reload({ waitUntil: 'domcontentloaded' }); await wait(700);
  check('Upgraded app works offline', (await body(pg)).includes('Settings') || (await body(pg)).includes('Today'));
  await ctx.close(); srv.close();
}
{
  // notificationclick handler, run in a sandbox with fake clients
  const code = readFileSync('sw.js', 'utf8');
  const handlers = {};
  let focused = null, opened = null, closed = false, clientList = [];
  const self = { addEventListener: (t, fn) => { handlers[t] = fn; }, registration: { scope: 'http://localhost:3000/' }, clients: { matchAll: async () => clientList, openWindow: async (u) => { opened = u; }, claim: async () => {} }, skipWaiting: () => {}, location: { origin: 'http://localhost:3000' } };
  vm.runInNewContext(code, { self, caches: {}, fetch: () => Promise.reject(new Error('no')), setTimeout, URL, Promise });
  const fire = async () => { let p; handlers.notificationclick({ notification: { close() { closed = true; }, data: { url: './#today' } }, waitUntil(x) { p = x; } }); await p; };
  clientList = [{ url: 'http://localhost:3000/#trends', focus: async () => { focused = 'existing'; } }];
  await fire();
  check('Tapping a notification focuses the open app window', closed && focused === 'existing' && !opened);
  clientList = []; focused = null; closed = false;
  await fire();
  check('Tapping a notification opens the app when it is closed', closed && opened === 'http://localhost:3000/#today');
}

// =====================================================================
section = 'Screens & console';
{
  await seed(pm, 'g_qa', seedData());
  await setS(pm, 'g_qa', new Function('s', `s.weights = [{ id: 'a', date: '${dayKey(-10)}', kg: 71 }, { id: 'b', date: '${dayKey(-4)}', kg: 70.2 }, { id: 'c', date: '${dayKey(0)}', kg: 69.6 }]; s.water = s.water || {}; s.water['${dayKey(0)}'] = 1250;`));
  for (const [mobile, label] of [[true, 'phone'], [false, 'desktop']]) {
    const pg = mobile ? pm : await mkPage(ctxMain, { mobile: false, label: 'desktop' });
    for (const hash of ['#today', '#fasting', '#trends', '#settings']) {
      await go(pg, hash);
      await shot(pg, `${label}-${hash.slice(1)}`, { fullPage: true });
    }
    await go(pg, '#today');
    for (const sel of ['.actions [data-act="log"]', '.actions [data-act="saved-meals"]', '[data-act="water-goal"]', '[data-act="score-tips"]', '[data-act="info"][data-topic="protein"]']) {
      await tclick(pg, sel); await wait(250); await tclick(pg, '.sheet-head [data-act="close-sheet"]'); await wait(250);
    }
    await go(pg, '#trends');
    for (const sel of ['[data-act="trend-dates"]', '[data-act="weight-add"]']) { await tclick(pg, sel); await wait(250); await tclick(pg, '.sheet-head [data-act="close-sheet"]'); await wait(250); }
    await go(pg, '#settings');
    await tclick(pg, '[data-act="csv-export"]'); await wait(250); await tclick(pg, '.sheet-head [data-act="close-sheet"]');
    await tclick(pg, '[data-act="toggle-theme"]'); await wait(300);
    await go(pg, '#today'); await shot(pg, `${label}-today-dark`, { fullPage: true });
    await tclick(pg, '[data-act="toggle-theme"]');
    if (!mobile) await pg.close();
  }
  check('No console errors on any screen, sheet or test page (phone + desktop)', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '));
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} QA checks passed`);
writeFileSync(join(scratch, 'qa-results.json'), JSON.stringify(results, null, 1));
process.exit(failed.length ? 1 : 0);
