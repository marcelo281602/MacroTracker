// End-to-end check in real Chrome: sign-in gate, onboarding maths, logging, saved meals,
// fasting, analytics, offline reload, offline first-time sign-in, dark mode.
// Usage: node e2e.mjs   (needs `node serve.mjs` running on :3000)
import puppeteer from 'puppeteer-core';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:3000/';
const OUT = join(process.cwd(), 'temporary screenshots');
mkdirSync(OUT, { recursive: true });
let n = readdirSync(OUT).map((f) => Number((f.match(/^screenshot-(\d+)/) || [])[1] || 0)).reduce((a, b) => Math.max(a, b), 0);
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const scratch = 'D:/Claude Code/_scratch';
mkdirSync(scratch, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  userDataDir: mkdtempSync(join(scratch, 'e2e-profile-')),
  headless: true,
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }]);

const shot = async (label, opts = {}) => { n += 1; const f = join(OUT, `screenshot-${n}-${label}.png`); await wait(250); await page.screenshot({ path: f, ...opts }); return f; };
// Scroll the target to the middle first, so the floating dock or a toast at the bottom never covers it.
const click = async (sel) => { await page.waitForSelector(sel, { visible: true, timeout: 5000 }); await page.$eval(sel, (el) => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })); await page.click(sel); await wait(120); };
const text = () => page.evaluate(() => document.body.innerText);
const type = async (sel, v) => { await page.waitForSelector(sel, { visible: true }); await page.click(sel, { clickCount: 3 }); await page.type(sel, String(v)); };

// 0. Real config: the Google button renders on the sign-in screen
{
  const g = await browser.newPage();
  await g.setViewport({ width: 390, height: 844 });
  await g.goto(BASE, { waitUntil: 'networkidle0' });
  await g.waitForSelector('#gbtn:not([disabled])', { timeout: 10000 }).catch(() => {});
  check('Client ID set: custom Google button ready', !!(await g.$('#gbtn.flow-btn:not([disabled])')));
  check('No Google iframe (no white box)', !(await g.$('#gbtn iframe')));
  check('Client ID set: developer preview hidden', !(await g.$('[data-act="dev-signin"]')));
  await g.close();
}
// The rest of the suite runs as if no client ID were set, to use the localhost developer preview.
await page.evaluateOnNewDocument(() => {
  let cfg;
  Object.defineProperty(window, 'APP_CONFIG', { configurable: true, get: () => cfg, set: (v) => { cfg = { ...v, googleClientId: '' }; } });
});

// 1. Sign-in gate
await page.goto(BASE, { waitUntil: 'networkidle0' });
check('First launch shows sign-in screen', (await text()).includes('Track calories and macros, the easy way.'));
check('No client ID: setup notice shown', (await text()).includes("Google sign-in isn't set up yet"));
check('Localhost: developer preview button shown', !!(await page.$('[data-act="dev-signin"]')));
await shot('signin');

// 2. Onboarding
await click('[data-act="dev-signin"]');
check('Onboarding welcome after sign-in', (await text()).includes("Let's set your daily targets"));
await shot('onboarding-welcome');
await click('[data-act="ob-go"][data-to="goal"]');
await click('[data-field="goal"][data-val="lose"]');
check('Pace picker shown for Lose weight', !!(await page.$('[data-act="ob-pace"][data-val="1"]')));
await click('[data-act="ob-pace"][data-val="1"]');
check('Chosen pace shown on the goal', (await text()).includes('1 kg a week'));
await shot('onboarding-goal-pace');
await click('[data-act="ob-next"]');
await click('[data-field="sex"][data-val="female"]');
await type('[data-ob="age"]', 28);
await click('[data-act="ob-next"]');
await type('[data-ob="cm"]', 160);
await type('[data-ob="kg"]', 68);
await click('[data-act="ob-next"]');
await click('[data-field="activity"][data-val="light"]');
await click('[data-act="ob-next"]');
const fast = await text();
check('1 kg/week pace is held at the 1,200 kcal minimum', fast.includes('1,200') && fast.includes('minimum'));
for (let i = 0; i < 4; i++) await click('[data-act="ob-back"]');
await click('[data-act="ob-pace"][data-val="0.5"]');
for (let i = 0; i < 4; i++) await click('[data-act="ob-next"]');
// Expected (Mifflin–St Jeor): BMR 1379, TDEE 1896, 0.5 kg/wk = -550 → 1346 → 1350 kcal, protein 109 g, fat 41 g, carbs 136 g
const res = await text();
check('Targets computed correctly (1,350 kcal / 109 g P / 136 g C / 41 g F)', res.includes('1,350') && res.includes('109') && res.includes('136') && res.includes('41'), res.match(/\d[\d,]* kcal a day/)?.[0] || '');
await shot('onboarding-result');
await click('[data-act="ob-finish"]');
check('Today screen after onboarding', (await text()).includes('Nothing logged today'));
check('Today shows greeting and daily quote', !!(await page.$('.greet')) && /^Good (morning|afternoon|evening)/.test(await page.$eval('.greet', (e) => e.textContent)) && (await page.$eval('.quote', (e) => e.textContent)).length > 10);
await shot('today-empty');

// 3. Logging: search + quick log, detail with servings, quick add
await click('.actions [data-act="log"]');
await type('#log-q', 'rice');
await page.waitForSelector('[data-act="quick-log"][data-id="rice"]');
await page.click('[data-act="quick-log"][data-id="rice"]');
await wait(200);
const scoreNow = Number(await page.$eval('.gauge-num .num', (el) => el.textContent));
// rice only, 205 kcal: 40*205/1350 + 30*4.3/109 + 15*44.5/136 + 15*0.4/41 = 6.1 + 1.2 + 4.9 + 0.1 = 12
check('Score reflects real progress (one cup of rice = 12, not 60+)', scoreNow === 12, `score ${scoreNow}`);
check('Quick log shows toast with Undo', (await page.$eval('#toast', (t) => t.classList.contains('show') && t.innerText.includes('Undo'))));
await type('#log-q', 'adobo');
await page.click('[data-act="food-detail"][data-id="chicken-adobo"]');
await wait(150);
check('Grams is the default unit (adobo has a typical weight)', !!(await page.$('[data-unit-panel="g"]:not([hidden]) #grams')));
await click('[data-act="seg"][data-name="logUnit"][data-val="srv"]');
await click('[data-act="step"][data-d="1"]'); // 1 → 1.25
await click('[data-act="step"][data-d="1"]'); // → 1.5
const srv = await page.$eval('#srv', (o) => o.textContent);
check('Serving stepper goes 1 → 1.25 → 1.5', srv === '1.5', `got ${srv}`);
await shot('food-detail');
await click('[data-act="detail-add"]');
check('After adding, search is kept with a clear button', !!(await page.$('.search-clear:not([hidden])')));
await click('[data-act="log-clear"]');
await click('[data-act="log-tab"][data-tab="quick"]');
await type('[data-form="quick"] [name=kcal]', 150);
await type('[data-form="quick"] [name=name]', 'Banana cue');
await click('[data-form="quick"] [type=submit]');
await shot('log-sheet');
await click('.sheet-head [data-act="close-sheet"]');
await wait(500);
const st = await page.evaluate(() => JSON.parse(localStorage.getItem('macros:data:dev-preview')));
const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
const es = st.days[today].entries;
const kcal = es.reduce((a, e) => a + e.kcal * e.servings, 0);
check('3 entries stored on device', es.length === 3, `${es.length} entries`);
check('Calories add up (205 + 380×1.5 + 150 = 925)', Math.round(kcal) === 925, `${kcal}`);
check('Today card shows 925 kcal', (await text()).includes('925'));

// 4. Saved meal from a slot, then one-tap log
const slot = es[0].slot;
await click(`[data-act="save-meal"][data-slot="${slot}"]`);
await type('[data-form="savemeal"] [name=name]', 'Usual plate');
await click('[data-form="savemeal"] [type=submit]');
await wait(450);
await click('.actions [data-act="saved-meals"]');
check('Saved meal listed', (await text()).includes('Usual plate'));
await click('[data-act="log-saved"]');
await wait(200);
await click('.sheet-head [data-act="close-sheet"]');
await wait(450);
const st2 = await page.evaluate(() => JSON.parse(localStorage.getItem('macros:data:dev-preview')));
check('Saved meal logged in one tap (entries doubled for that slot)', st2.days[today].entries.filter((e) => e.slot === slot).length === es.filter((e) => e.slot === slot).length * 2);

// 5. Undo a removal
await page.click('.entry');
await wait(200);
await click('[data-act="entry-delete"]');
await wait(450);
const before = (await page.evaluate(() => JSON.parse(localStorage.getItem('macros:data:dev-preview')))).days[today].entries.length;
await click('[data-act="toast-undo"]');
const after = (await page.evaluate(() => JSON.parse(localStorage.getItem('macros:data:dev-preview')))).days[today].entries.length;
check('Remove then Undo restores the entry', after === before + 1, `${before} → ${after}`);

// 6. Seed 13 past days (TEST FIXTURE ONLY) so analytics have data, then screenshot Today and Trends
await page.evaluate(() => {
  const key = 'macros:data:dev-preview';
  const s = JSON.parse(localStorage.getItem(key));
  const menu = [
    ['breakfast', 'Pandesal', '1 piece (35 g)', 100, 3, 18, 1.5, 2], ['breakfast', 'Egg, boiled', '1 large', 78, 6.3, 0.6, 5.3, 2],
    ['lunch', 'White rice, cooked', '1 cup (158 g)', 205, 4.3, 44.5, 0.4, 1], ['lunch', 'Chicken adobo', '1 cup', 380, 32, 4, 26, 1],
    ['dinner', 'Tilapia, cooked', '100 g', 128, 26, 0, 2.7, 1.5], ['dinner', 'Brown rice, cooked', '1 cup (195 g)', 216, 5, 45, 1.8, 1],
    ['snack', 'Greek yogurt, plain nonfat', '170 g', 100, 17, 6, 0.7, 1],
  ];
  for (let i = 1; i <= 13; i++) {
    if (i === 6) continue; // one missed day
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const wobble = [1, 1.2, 0.9, 1.35, 1, 1.1, 0.95][i % 7];
    s.days[k] = { entries: menu.map(([slot, name, serving, kcal, p, c, f, sv], j) => ({ id: `seed${i}-${j}`, name, serving, kcal, p, c, f, servings: j === 2 ? sv * wobble : sv, slot, at: d.getTime() + j })) };
  }
  s.fasting.history = [14, 16, 15.5, 16.4, 13, 16.2].map((h, i) => { const end = Date.now() - (i + 1) * 864e5; return { start: end - h * 3600e3, end, plan: 16 }; });
  localStorage.setItem(key, JSON.stringify(s));
});
await page.reload({ waitUntil: 'networkidle0' });
await shot('today-mobile', { fullPage: true });
await click('[data-act="seg"][data-val="week"]');
await shot('today-week-mobile', { fullPage: true });
await page.goto(BASE + '#trends', { waitUntil: 'networkidle0' });
check('Trends shows logging streak', (await text()).includes('Logging streak'));
await page.mouse.move(250, 700);
await shot('trends-mobile', { fullPage: true });
check('Calories per day opens as a table', !!(await page.$('table.data')) && !(await page.$('#cal-chart')));
await click('[data-act="toggle-table"]');
check('Show chart switches to the bar chart', !!(await page.$('#cal-chart')));
await click('[data-act="toggle-table"]');
await click('[data-act="seg"][data-name="trendRange"][data-val="1"]');
check('Trends: Today preset shows one day', (await page.$eval('.date-btn', (el) => el.textContent)).includes('Today') && (await page.$$('section:has(#cal-h) table.data tbody tr')).length === 1);
await click('[data-act="trend-dates"]');
const twoAgo = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 2); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
await page.$eval('[data-form="trendrange"] [name=start]', (el, v) => { el.value = v; }, twoAgo);
await click('[data-form="trendrange"] [type=submit]');
await wait(400);
check('Trends: custom range (3 days) applied, presets deselected', (await page.$$('section:has(#cal-h) table.data tbody tr')).length === 3 && !!(await page.$('.seg[data-none]')));
await click('[data-act="trend-dates"]');
await click('[data-act="trend-range"][data-start]:last-of-type');
await wait(400);
check('Trends: "Since I started" preset works', !!(await page.$('section:has(#cal-h) table.data')));
await click('[data-act="seg"][data-name="trendRange"][data-val="7"]');

// 7. Fasting
await page.goto(BASE + '#fasting', { waitUntil: 'networkidle0' });
await click('[data-act="fast-plan"][data-plan="14"]');
await click('[data-act="fast-start"]');
await wait(2500);
const clock = await page.$eval('[data-fast-elapsed]', (e) => e.textContent);
check('Fasting timer runs', /^0:00:0[1-4]$/.test(clock), clock);
await shot('fasting-mobile', { fullPage: true });

// 8. Offline: reload with network off → app still works from cache and local data
await page.goto(BASE + '#today', { waitUntil: 'networkidle0' });
await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await wait(500);
await page.setOfflineMode(true);
await page.reload({ waitUntil: 'domcontentloaded' });
await wait(800);
const offTxt = await text();
check('Offline reload: app opens with data', offTxt.includes('Today') && offTxt.includes('Offline'));
await shot('today-offline');
await click('.actions [data-act="log"]');
await type('#log-q', 'egg');
await page.click('[data-act="quick-log"][data-id="egg-boiled"]');
await wait(300);
await click('.sheet-head [data-act="close-sheet"]');
const offCount = (await page.evaluate(() => JSON.parse(localStorage.getItem('macros:data:dev-preview')))).days[today].entries.length;
check('Logging works offline', offCount === after + 1, `${offCount} entries`);

// 9. Sign out while offline → first-time sign-in needs internet
await page.goto(BASE + '#settings', { waitUntil: 'domcontentloaded' });
await wait(400);
await click('[data-act="signout"]');
await click('[data-act="signout-confirm"]');
await wait(300);
check('Signed out offline: sign-in screen offers guest mode or Google once online', (await text()).includes("You're offline. You can start as a guest right now") && !!(await page.$('[data-act="guest-signin"]')));
await shot('signin-offline');
await page.setOfflineMode(false);

// 10. Sign back in → data restored (same account)
await page.reload({ waitUntil: 'networkidle0' });
await click('[data-act="dev-signin"]');
check('Sign back in restores the log', (await text()).includes('Meals') && !(await text()).includes('Nothing logged today'));

// 10b. Log by weight: 50 g of white rice (205 kcal per 158 g) = 65 kcal
const lastEntry = async () => (await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem('macros:data:dev-preview')); const es = s.days[k].entries; return es[es.length - 1]; }, today));
await click('.actions [data-act="log"]');
await type('#log-q', 'white rice');
await click('[data-act="food-detail"][data-id="rice"]');
await click('[data-act="seg"][data-name="logUnit"][data-val="g"]');
await click('[data-act="seg"][data-name="logUnit"][data-val="srv"]');
check('Switching back to Servings hides the grams panel', !!(await page.$('[data-unit-panel="g"][hidden]')) && !!(await page.$('[data-unit-panel="srv"]:not([hidden])')) && (await page.$$('.sheet')).length === 1);
await click('[data-act="seg"][data-name="logUnit"][data-val="g"]');
await type('#grams', 50);
await wait(150);
check('Grams mode recalculates (50 g rice = 65 kcal)', (await page.$eval('#detail-macros', (e) => e.innerText)).includes('65'));
await shot('food-detail-grams');
await click('[data-act="detail-add"]');
let le = await lastEntry();
check('Weighed entry stored as "50 g" with 65 kcal', le.serving === '50 g' && Math.round(le.kcal * le.servings) === 65, `${le.serving} ${le.kcal}`);

// 10c. My foods: name "Rice" → fill from White rice → 50 g auto-computes the numbers
await click('[data-act="log-clear"]');
await click('#log-tabs [data-act="log-tab"][data-tab="mine"]');
await click('#log-list [data-act="log-tab"][data-tab="mine"][data-create="1"]');
await type('[data-form="newfood"] [name=name]', 'Rice');
await page.waitForSelector('[data-act="nf-use"][data-id="rice"]');
await click('[data-act="nf-use"][data-id="rice"]');
await type('[data-form="newfood"] [name=grams]', 50);
await wait(150);
const nfVals = await page.$$eval('[data-form="newfood"] [name=kcal],[data-form="newfood"] [name=p],[data-form="newfood"] [name=c],[data-form="newfood"] [name=f]', (els) => els.map((e) => e.value));
check('My food auto-computes from weight (65 kcal, 1.4 P, 14.1 C, 0.1 F)', nfVals.join('|') === '65|1.4|14.1|0.1', nfVals.join('|'));
await shot('myfood-autocompute');
await click('[data-form="newfood"] [type=submit]');
le = await lastEntry();
check('My food logged as "50 g"', le.name === 'Rice' && le.serving === '50 g' && Math.round(le.kcal) === 65, `${le.name} ${le.serving} ${le.kcal}`);

// 10d. Label values per 100 g are scaled to the weight
await click('#log-list [data-act="log-tab"][data-tab="mine"][data-create="1"]');
await type('[data-form="newfood"] [name=name]', 'Granola bar');
await click('[data-form="newfood"] [type=submit]');
check('My foods requires a weight', await page.$eval('[data-form="newfood"] [name=grams]', (el) => el.getAttribute('aria-invalid') === 'true'));
await type('[data-form="newfood"] [name=grams]', 40);
await type('[data-form="newfood"] [name=kcal]', 450);
await type('[data-form="newfood"] [name=p]', 10);
await page.click('[data-form="newfood"] [name=per100]');
await click('[data-form="newfood"] [type=submit]');
le = await lastEntry();
check('Per-100 g label scaled to 40 g (180 kcal, 4 g protein)', Math.round(le.kcal) === 180 && Math.round(le.p) === 4, `${le.kcal} ${le.p}`);
await click('.sheet-head [data-act="close-sheet"]');

// 10e. Food list covers local fish; Quick add auto-fills from name + grams
await wait(400);
await click('.actions [data-act="log"]');
await type('#log-q', 'galunggong');
await wait(200);
check('Search finds galunggong (Tagalog name)', (await text()).includes('Galunggong (round scad), fried'));
await click('[data-act="log-clear"]');
await click('#log-tabs [data-act="log-tab"][data-tab="quick"]');
await type('[data-form="quick"] [name=name]', 'bangus');
await page.waitForSelector('[data-act="nf-use"][data-id="x-bangus-milkfish-fried"]');
await click('[data-act="nf-use"][data-id="x-bangus-milkfish-fried"]');
await type('[data-form="quick"] [name=grams]', 50);
await wait(150);
const qv = await page.$$eval('[data-form="quick"] [name=kcal],[data-form="quick"] [name=p],[data-form="quick"] [name=c],[data-form="quick"] [name=f]', (els) => els.map((el) => el.value));
check('Quick add: 50 g fried bangus fills 115 kcal / 12 P / 0 C / 7.5 F', qv.join('|') === '115|12|0|7.5', qv.join('|'));
await shot('quickadd-autofill');
await click('[data-form="quick"] [type=submit]');
le = await lastEntry();
check('Quick add logged as 50 g bangus', le.serving === '50 g' && Math.round(le.kcal) === 115 && le.g === 50, `${le.name} ${le.serving} ${le.kcal}`);
// Favorites: add a food to Popular from its detail sheet
await click('#log-tabs [data-act="log-tab"][data-tab="popular"]');
await click('[data-act="food-detail"][data-id="x-galunggong-round-scad-fried"]');
await click('[data-act="fav-toggle"]');
check('Add to Popular toggles on', await page.$eval('[data-act="fav-toggle"]', (el) => el.getAttribute('aria-pressed') === 'true'));
await click('[data-act="log-back"]');
await click('#log-tabs [data-act="log-tab"][data-tab="popular"]');
check('Favorite shows under "Your favorites"', /your favorites/i.test(await page.$eval('#log-list', (el) => el.innerText)));
// Online packaged-food lookup (needs internet; reported, not required)
await click('#log-tabs [data-act="log-tab"][data-tab="recent"]');
await type('#log-q', 'nutella');
await page.waitForFunction(() => { const b = document.querySelector('#off-box'); return b && !/Searching/.test(b.textContent) && b.textContent.trim().length > 0; }, { timeout: 15000 }).catch(() => {});
const offBox = await page.$eval('#off-box', (el) => el.textContent.trim()).catch(() => '');
console.log(`INFO  Open Food Facts lookup: ${offBox.slice(0, 120) || '(no response)'}`);
await click('.sheet-head [data-act="close-sheet"]');

// ================= Quick wins (v11) =================
const getState = () => page.evaluate(() => JSON.parse(localStorage.getItem('macros:data:dev-preview')));
const setState = (fn) => page.evaluate((src) => { const k = 'macros:data:dev-preview'; const s = JSON.parse(localStorage.getItem(k)); (0, eval)(src)(s); localStorage.setItem(k, JSON.stringify(s)); }, fn.toString());
const dlDir = mkdtempSync(join(scratch, 'e2e-dl-'));
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir });
const waitFile = async (re) => { for (let i = 0; i < 50; i++) { const f = readdirSync(dlDir).find((x) => re.test(x) && !x.endsWith('.crdownload')); if (f) return join(dlDir, f); await wait(200); } return null; };

// 2. Backup reminder: 8 days without a backup -> banner -> one-tap download clears it
await setState((s) => { s.createdAt = Date.now() - 8 * 864e5; s.lastBackupAt = null; s.backupSnoozeUntil = 0; });
await page.goto(BASE + '#today', { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' });
check('Backup banner shows after 7+ days without a backup', (await text()).includes("You haven't made a backup yet"));
await shot('backup-banner');
await click('.banner [data-act="export"]');
const bkFile = await waitFile(/backup.*\.json$/);
const bk = bkFile ? JSON.parse(readFileSync(bkFile, 'utf8')) : null;
check('Backup file downloads as valid JSON with the log', !!(bk && bk.data && bk.data.days && Object.keys(bk.data.days).length > 5), bkFile || 'no file');
check('Banner gone and last backup remembered', !(await page.$('.banner [data-act="export"]')) && !!(await getState()).lastBackupAt);
// restore from file
await page.goto(BASE + '#settings', { waitUntil: 'networkidle0' });
const fileInput = await page.$('input[data-act-change="import"]');
await fileInput.uploadFile(bkFile);
await click('[data-act="import-confirm"]');
await wait(300);
check('Restore from backup file works', (await getState()).days && Object.keys((await getState()).days).length === Object.keys(bk.data.days).length);

// 4. Water tracker
await page.goto(BASE + '#today', { waitUntil: 'networkidle0' });
await click('[data-act="water-add"][data-ml="250"]');
await click('[data-act="water-add"][data-ml="250"]');
check('Water: +250 twice = 500 ml', (await getState()).water[today] === 500 && (await page.$eval('[data-water-val]', (el) => el.textContent)) === '500');
await click('[data-act="water-goal"]');
await click('[data-act="water-goal-set"][data-ml="2500"]');
check('Water goal changes to 2,500 ml', (await getState()).waterGoal === 2500 && (await text()).includes('of 2,500 ml'));
await shot('water-card', { fullPage: true });

// 3. Weight log + chart + table
await page.goto(BASE + '#trends', { waitUntil: 'networkidle0' });
await click('[data-act="weight-add"]');
await type('[data-form="weight"] [name=weight]', '70');
await click('[data-form="weight"] [type=submit]');
const yday = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
await click('[data-act="weight-add"]');
await page.$eval('[data-form="weight"] [name=date]', (el, v) => { el.value = v; }, yday);
await type('[data-form="weight"] [name=weight]', '71.2');
await click('[data-form="weight"] [type=submit]');
await wait(300);
check('Weight opens as a table', (await page.$$('table.data tbody tr')).length >= 2 && !(await page.$('#w-chart')));
await click('[data-act="toggle-wtable"]');
check('Weight: two entries draw a trend line', (await getState()).weights.length === 2 && (await page.$$('#w-chart .wdot')).length === 2);
await shot('weight-chart', { fullPage: true });
await click('[data-act="toggle-wtable"]');
check('Weight: table view lists entries', (await page.$$('table.data tbody tr')).length >= 2);
await click('[data-act="weight-edit"]');
await type('[data-form="weight"] [name=weight]', '69.5');
await click('[data-form="weight"] [type=submit]');
check('Weight: edit saves', (await getState()).weights.some((w) => w.kg === 69.5));
await click('[data-act="weight-edit"]');
await click('[data-act="seg"][data-name="weightUnit"][data-val="lb"]');
check('Weight: lb option converts (69.5 kg = 153.2 lb)', (await page.$eval('[data-form="weight"] [name=weight]', (el) => el.value)) === '153.2');
await click('[data-act="weight-delete"]');
await wait(300);
check('Weight: delete works', (await getState()).weights.length === 1);
await click('[data-act="toast-undo"]');
check('Weight: undo restores', (await getState()).weights.length === 2);
await click('[data-act="toggle-wtable"]');
await setState((s) => { s.weightUnit = 'kg'; });

// 5. CSV export
await page.goto(BASE + '#settings', { waitUntil: 'networkidle0' });
await click('[data-act="csv-export"]');
await click('[data-act="csv-preset"]:last-of-type');
await click('[data-form="csv"] [type=submit]');
const csvFile = await waitFile(/meals-.*\.csv$/);
const csv = csvFile ? readFileSync(csvFile, 'utf8') : '';
const stNow = await getState();
const totalEntries = Object.values(stNow.days).reduce((a, d) => a + (d.entries || []).length, 0);
check('CSV: UTF-8 BOM, header and CRLF', csv.startsWith('﻿"Date","Meal","Food","Serving","Quantity","kcal","Protein (g)","Carbs (g)","Fat (g)"\r\n'));
check('CSV: one row per logged food', csv.trim().split('\r\n').length - 1 === totalEntries, `${csv.trim().split('\r\n').length - 1} rows vs ${totalEntries} entries`);
check('CSV: commas and quotes are quoted ("White rice, cooked")', csv.includes('"White rice, cooked"'));
console.log('INFO  CSV sample: ' + csv.split('\r\n')[1]);

// 7 + 8. Reminders with notification permission granted
await browser.defaultBrowserContext().overridePermissions(BASE.replace(/\/$/, ''), ['notifications']);
await page.goto(BASE + '#settings', { waitUntil: 'networkidle0' });
await page.reload({ waitUntil: 'networkidle0' });
const titles = () => page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return (await r.getNotifications()).map((n) => n.title); });
const slotFree = await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem('macros:data:dev-preview')); const used = (s.days[k] ? s.days[k].entries : []).map((e) => e.slot); return ['breakfast', 'lunch', 'dinner'].find((x) => !used.includes(x)) || null; }, today);
const hhmmIn = (mins) => page.evaluate((m) => { const d = new Date(Date.now() + m * 60000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }, mins);
if (slotFree) {
  await page.click(`label.switch:has(input[data-rem="${slotFree}"])`);
  await wait(300);
  await page.$eval(`[data-rem-time="${slotFree}"]`, (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, await hhmmIn(1));
  await wait(300);
  await shot('reminders-settings', { fullPage: true });
  console.log(`INFO  waiting up to 2 min for the ${slotFree} reminder (set 1 minute ahead)…`);
  await page.waitForFunction(async () => { window.__macrosCheckReminders(); const r = await navigator.serviceWorker.ready; return (await r.getNotifications()).some((n) => /Time to log/.test(n.title)); }, { timeout: 130000, polling: 5000 }).catch(() => {});
  check(`Meal reminder fires as a notification at the set time (${slotFree})`, (await titles()).some((t) => /Time to log/.test(t)), (await titles()).join(' | '));
} else console.log('INFO  all three meals logged today; meal reminder firing tested via skip path only');
// skip if the meal is already logged
const usedSlot = stNow.days[today] && stNow.days[today].entries[0] && stNow.days[today].entries[0].slot;
if (usedSlot && usedSlot !== 'snack') {
  await page.evaluate((slot) => { const k = 'macros:data:dev-preview'; const s = JSON.parse(localStorage.getItem(k)); s.reminders[slot] = { on: true, time: '00:00' }; delete s.reminderLog[slot]; localStorage.setItem(k, JSON.stringify(s)); }, usedSlot);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.evaluate(() => window.__macrosCheckReminders());
  await wait(500);
  check(`Meal reminder skipped when ${usedSlot} is already logged`, !(await titles()).some((t) => t.toLowerCase().includes(usedSlot)));
}
// fasting: goal reached -> notification (plus existing toast); heads-up before window ends; start-fast reminder
await setState((s) => { s.reminders.fastGoal.on = true; s.reminders.fastWindow = { on: true, minutes: 30 }; s.fasting.active = { start: Date.now() - 12 * 3600e3 - 2000, plan: 12 }; s.fasting.notified = false; });
await page.goto(BASE + '#fasting', { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' });
await wait(2200);
check('Fasting goal: existing toast still shows', (await page.$eval('#toast', (el) => el.textContent)).includes('Fasting goal reached'));
check('Fasting goal: notification sent', (await titles()).some((t) => /Fasting goal reached/.test(t)));
await setState((s) => { const end = Date.now() - (24 - 12) * 3600e3 + 10 * 60e3; s.fasting.active = null; s.fasting.plan = 12; s.fasting.history.push({ start: end - 12 * 3600e3, end, plan: 12 }); delete s.reminderLog.fastWindow; });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => window.__macrosCheckReminders()); await wait(600);
check('Fasting: heads-up before eating window ends', (await titles()).some((t) => /Eating window closes/.test(t)));
await setState((s) => { s.reminders.fastStart = { on: true, time: '00:00' }; delete s.reminderLog.fastStart; });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => window.__macrosCheckReminders()); await wait(600);
check('Fasting: start-your-fast reminder', (await titles()).some((t) => /Time to start your fast/.test(t)));
console.log('INFO  notifications shown: ' + (await titles()).join(' | '));

// 1 + fallback. Guest mode in a fresh profile: no sign-in, offline, banner fallback without permission
{
  const ctx = await browser.createBrowserContext();
  const gp = await ctx.newPage();
  await gp.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  gp.on('pageerror', (err) => errors.push(String(err)));
  await gp.goto(BASE, { waitUntil: 'networkidle0' });
  await gp.click('[data-act="guest-signin"]'); await wait(300);
  await gp.click('[data-act="ob-go"][data-to="manual"]'); await wait(200);
  await gp.click('[data-form="manual"] [type=submit]'); await wait(400);
  const gAcc = await gp.evaluate(() => JSON.parse(localStorage.getItem('macros:account')));
  check('Guest mode: full app with no sign-in', gAcc.provider === 'guest' && (await gp.evaluate(() => document.body.innerText)).includes('Nothing logged today'));
  await gp.screenshot({ path: join(OUT, `screenshot-${++n}-guest-today.png`) });
  await gp.evaluate(() => navigator.serviceWorker.ready); await wait(500);
  await gp.setOfflineMode(true);
  await gp.reload({ waitUntil: 'domcontentloaded' }); await wait(800);
  check('Guest mode: works offline', (await gp.evaluate(() => document.body.innerText)).includes('Offline'));
  // reminder fallback: no notification permission -> in-app banner
  await gp.evaluate(() => { const acc = JSON.parse(localStorage.getItem('macros:account')); const k = `macros:data:${acc.sub}`; const s = JSON.parse(localStorage.getItem(k)); s.reminders.dinner = { on: true, time: '00:00' }; s.reminders.lunch = { on: false, time: '12:30' }; s.reminders.breakfast = { on: false, time: '08:00' }; localStorage.setItem(k, JSON.stringify(s)); });
  await gp.reload({ waitUntil: 'domcontentloaded' }); await wait(500);
  await gp.evaluate(() => window.__macrosCheckReminders()); await wait(500);
  check('Reminder falls back to an in-app banner without permission', /Time to log dinner/.test(await gp.evaluate(() => document.body.innerText)));
  await gp.screenshot({ path: join(OUT, `screenshot-${++n}-reminder-banner.png`) });
  // leave guest mode offline and come back to the same log
  await gp.goto(BASE + '#settings', { waitUntil: 'domcontentloaded' }); await wait(400);
  await gp.click('[data-act="signout"]'); await wait(300); await gp.click('[data-act="signout-confirm"]'); await wait(400);
  const offTxt2 = await gp.evaluate(() => document.body.innerText);
  check('Signed-out offline screen still offers guest mode', offTxt2.includes('Continue without an account'));
  await gp.click('[data-act="guest-signin"]'); await wait(400);
  check('Returning to guest mode keeps the same log', (await gp.evaluate(() => JSON.parse(localStorage.getItem('macros:account')).sub)) === gAcc.sub && !(await gp.evaluate(() => document.body.innerText)).includes("Let's set your daily targets"));
  await ctx.close();
}

// 11. Desktop layout + dark mode
await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
await page.goto(BASE + '#today', { waitUntil: 'networkidle0' });
await shot('today-desktop');
await click('[data-act="toggle-theme"]');
await shot('today-desktop-dark');
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.reload({ waitUntil: 'networkidle0' });
await shot('today-mobile-dark', { fullPage: true });
await click('[data-act="toggle-theme"]');

// Open Food Facts can answer 503 when its free search is busy; that is shown to the user, not an app error.
const appErrors = errors.filter((m) => !/status of (503|429)/.test(m));
check('No console or page errors', appErrors.length === 0, appErrors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
