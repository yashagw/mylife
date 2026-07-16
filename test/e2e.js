// End-to-end suite for mylife. Run with:  npm test
//
// Drives your installed Chrome (headless) via playwright-core against a
// throwaway copy of the app in a temp dir — your real data/ is never touched.
// Needs ffmpeg once to generate the tiny photo/video fixtures (cached in
// test/fixtures/).
const { chromium } = require('playwright-core');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 4600;
const URL = 'http://localhost:' + PORT;

const APP = fs.mkdtempSync(path.join(os.tmpdir(), 'mylife-e2e-'));
const results = [];
let page, browser, server;

function ensureFixtures() {
  fs.mkdirSync(FIX, { recursive: true });
  const need = ['pic1.jpg', 'pic2.jpg', 'vid1.mp4'].some(f => !fs.existsSync(path.join(FIX, f)));
  if (!need) return;
  const gen = (args) => execSync(`ffmpeg -y ${args} -loglevel error`, { cwd: FIX });
  gen(`-f lavfi -i "gradients=s=400x300:c0=0xf9c6d3:c1=0xa8d8ea" -frames:v 1 -q:v 5 pic1.jpg`);
  gen(`-f lavfi -i "gradients=s=400x300:c0=0xb5e48c:c1=0x76c893" -frames:v 1 -q:v 5 pic2.jpg`);
  gen(`-f lavfi -i "gradients=s=320x240:c0=0xfec89a:c1=0xaa96da:speed=0.05:duration=2" -pix_fmt yuv420p -movflags +faststart vid1.mp4`);
}

function ok(name, cond, detail) {
  results.push({ name, pass: !!cond });
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : '   ← ' + (detail || '')));
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
const me = () => JSON.parse(fs.readFileSync(path.join(APP, 'data/me.json'), 'utf8'));
const profDb = (id) => JSON.parse(fs.readFileSync(path.join(APP, 'data/profiles', id, 'db.json'), 'utf8'));
const profMedia = (id) => { try { return fs.readdirSync(path.join(APP, 'data/profiles', id, 'media')); } catch (e) { return []; } };

(async () => {
  ensureFixtures();
  fs.copyFileSync(path.join(ROOT, 'server.js'), path.join(APP, 'server.js'));
  fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(APP, 'index.html'));
  console.log('app copy: ' + APP);

  server = spawn('node', ['server.js'], { cwd: APP, env: { ...process.env, PORT: String(PORT) } });
  await sleep(800);

  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());

  // ---------- 0. fresh layout ----------
  console.log('\n— storage layout');
  ok('me.json created on first boot', fs.existsSync(path.join(APP, 'data/me.json')));
  ok('main profile folder created', fs.existsSync(path.join(APP, 'data/profiles/main/db.json')));

  // ---------- 1. first-run setup ----------
  console.log('— first-run setup');
  await page.goto(URL);
  await page.waitForSelector('#setup-overlay.open', { timeout: 5000 });
  ok('setup modal shown on first run', await page.isVisible('#setup-overlay.open'));
  ok('setup hero strip visible', await page.isVisible('#setup-hero'));
  await page.fill('#name-input', 'Testy');
  await page.fill('#birth-input', '2001-09-07');
  await page.click('#setup-form button[type=submit]');
  await sleep(400);
  ok('grid renders after setup', (await page.locator('.decade').count()) === 3,
    'decades=' + await page.locator('.decade').count());
  ok('title uses name', (await page.textContent('#page-title')).includes("Testy's"));
  ok('born pill present', (await page.textContent('.pill')).includes('Born'));
  ok('me.json saved birthDate', me().birthDate === '2001-09-07');

  // ---------- 2. layout ----------
  console.log('— layout');
  const overflowDesk = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok('no horizontal overflow (desktop)', overflowDesk <= 0, overflowDesk + 'px overflow');
  const edges = await page.evaluate(() => {
    const h = document.querySelector('header').getBoundingClientRect().left;
    const d = document.querySelector('.decade').getBoundingClientRect().left;
    return { h, d };
  });
  ok('header aligned with grid', Math.abs(edges.h - edges.d) < 2, JSON.stringify(edges));
  const rowEnds = await page.evaluate(() => {
    const rows = new Map();
    document.querySelectorAll('.decade:first-of-type .weeks > *').forEach(el => {
      const r = el.getBoundingClientRect();
      const key = Math.round(r.top);
      rows.set(key, Math.max(rows.get(key) || 0, r.right));
    });
    return [...rows.values()];
  });
  const flush = rowEnds.slice(0, -1); // last row may be short
  const spread = Math.max(...flush) - Math.min(...flush);
  ok('rows end flush right (±2px)', spread <= 2, 'spread=' + spread + 'px');

  // ---------- 3. tooltip ----------
  console.log('— tooltip');
  await page.hover('.wk >> nth=50');
  await sleep(250);
  const tip = await page.textContent('#tip');
  ok('tooltip shows date range + week/age', await page.isVisible('#tip.show') && /week [\d,]+ · age \d+/.test(tip), tip);
  await page.mouse.move(5, 5);

  // ---------- 4. add memory (with media) ----------
  console.log('— add memory');
  await page.click('.wk >> nth=200');
  await sleep(300);
  ok('week modal opens on cell click', await page.isVisible('#week-overlay.open'));
  ok('day strip has 7 days starting Monday',
    await page.locator('.day-chip').count() === 7 &&
    (await page.textContent('.day-chip >> nth=0')).startsWith('Mon'));
  await page.click('.day-chip >> nth=2');
  await sleep(150);
  ok('day chip opens add form', await page.isVisible('#add-form'));
  ok('day chip sets the date', !!(await page.inputValue('#date-input')));
  await page.fill('#title-input', 'Beach trip');
  await page.click('.emoji-quick button >> nth=2');
  ok('quick emoji sets input + selected ring',
    (await page.inputValue('#emoji-input')) === '✈️' &&
    await page.isVisible('.emoji-quick button.selected'));
  await page.fill('#note-input', 'A perfect little escape.');
  await page.setInputFiles('#file-input', [path.join(FIX, 'pic1.jpg'), path.join(FIX, 'vid1.mp4')]);
  await sleep(300);
  ok('drop-zone previews appear', await page.locator('#new-media-previews .thumb').count() === 2);
  await page.click('#save-btn');
  await sleep(900);
  const mem = profDb('main').memories.find(m => m.title === 'Beach trip');
  ok('memory saved to main profile db', !!mem);
  ok('media stored under profiles/main/media (2 files)', profMedia('main').length === 2, profMedia('main').join(','));
  ok('media paths carry profile id', mem && mem.media.every(md => md.file.startsWith('media/main/')),
    JSON.stringify(mem && mem.media.map(m => m.file)));
  ok('media types detected', mem && mem.media.length === 2 &&
    mem.media.some(m => m.type === 'image') && mem.media.some(m => m.type === 'video'));
  ok('memory card visible in modal', await page.isVisible('.mem-card'));
  ok('media thumbnails actually render', await page.evaluate(() => {
    const img = document.querySelector('.mem-media img');
    return img && img.complete && img.naturalWidth > 0;
  }));
  ok('pill appears on grid with 📷', (await page.locator('.pill', { hasText: 'Beach trip' }).count()) === 1 &&
    await page.locator('.pill .cam').count() > 0);
  ok('stats count updated', (await page.textContent('#stats')).includes('1 memory'));

  // ---------- 5. lightbox ----------
  console.log('— lightbox');
  await page.click('.mem-media .thumb >> nth=0');
  await sleep(300);
  ok('lightbox opens', await page.isVisible('#lightbox.open'));
  ok('caption shows title + date', (await page.textContent('.lb-caption')).includes('Beach trip'));
  ok('counter + nav arrows for multi-media', await page.isVisible('.lb-count') && await page.isVisible('.lb-next'));
  const before = await page.textContent('.lb-count');
  await page.keyboard.press('ArrowRight');
  await sleep(200);
  ok('arrow key navigates', before !== (await page.textContent('.lb-count')));
  await page.keyboard.press('Escape');
  await sleep(300);
  ok('escape closes lightbox only (week modal stays)', !(await page.isVisible('#lightbox.open')) &&
    await page.isVisible('#week-overlay.open'));

  // ---------- 6. edit memory ----------
  console.log('— edit memory');
  await page.hover('.mem-card');
  await page.click('.mem-edit');
  await sleep(200);
  ok('edit prefills form', (await page.inputValue('#title-input')) === 'Beach trip' &&
    (await page.locator('#form-media .thumb').count()) === 2);
  ok('button says update', (await page.textContent('#save-btn')).includes('update'));
  await page.fill('#title-input', 'Beach trip 2.0');
  await page.click('#form-media .thumb .rm >> nth=0');
  await sleep(150);
  await page.click('#save-btn');
  await sleep(600);
  const mem2 = profDb('main').memories.find(m => m.title === 'Beach trip 2.0');
  ok('edit updates in place (same id, one media left)', mem2 && mem2.id === mem.id && mem2.media.length === 1);
  ok('removed media file deleted from disk', profMedia('main').length === 1, profMedia('main').join(','));

  // ---------- 7. profiles ----------
  console.log('— profiles');
  await page.keyboard.press('Escape');
  await sleep(200);
  await page.click('.pchip.add');
  await sleep(250);
  ok('profile modal opens', await page.isVisible('#profile-overlay.open'));
  await page.click('.emoji-grid button >> nth=4');
  ok('emoji preview updates', (await page.textContent('#profile-emoji-preview')) === '💼');
  await page.fill('#profile-name-input', 'Work');
  await page.click('#profile-form button[type=submit]');
  await sleep(400);
  ok('new profile chip active', (await page.textContent('.pchip.active')).includes('Work'));
  const workId = me().profiles.find(p => p.name === 'Work').id;
  ok('profile folder created for new id', fs.existsSync(path.join(APP, 'data/profiles', workId, 'db.json')), workId);
  ok('grid empty under new profile', (await page.textContent('#stats')).includes('0 memories'));
  ok('old pill hidden in new profile', (await page.locator('.pill', { hasText: 'Beach trip' }).count()) === 0);
  // duplicate display name must be allowed (folders are id-named)
  await page.click('.pchip.add');
  await sleep(200);
  await page.fill('#profile-name-input', 'Work');
  await page.click('#profile-form button[type=submit]');
  await sleep(400);
  const works = me().profiles.filter(p => p.name === 'Work');
  ok('duplicate profile name allowed with distinct ids/folders',
    works.length === 2 && works[0].id !== works[1].id &&
    works.every(p => fs.existsSync(path.join(APP, 'data/profiles', p.id))),
    JSON.stringify(works.map(w => w.id)));
  await page.click('#settings-btn');
  await sleep(250);
  await page.click(`.prof-row:has-text("Work") >> nth=1 >> .acts button.danger`);
  await sleep(500);
  ok('duplicate deleted', me().profiles.filter(p => p.name === 'Work').length === 1);
  await page.mouse.click(30, 700);
  await sleep(200);
  await page.click('.pchip:has-text("Work")');
  await sleep(300);
  await page.click('.wk >> nth=300');
  await sleep(250);
  await page.click('#add-toggle');
  await page.fill('#title-input', 'First day at work');
  await page.setInputFiles('#file-input', [path.join(FIX, 'pic2.jpg')]);
  await sleep(200);
  await page.click('#save-btn');
  await sleep(700);
  await page.keyboard.press('Escape');
  const workMem = profDb(workId).memories.find(m => m.title === 'First day at work');
  ok('memory saved into Work profile folder', !!workMem);
  ok('its media in Work media dir', profMedia(workId).length === 1 &&
    workMem.media[0].file.startsWith('media/' + workId + '/'));
  await page.click('.pchip >> nth=0');
  await sleep(300);
  ok('switch back to Main shows only its memories',
    (await page.locator('.pill', { hasText: 'Beach trip 2.0' }).count()) === 1 &&
    (await page.locator('.pill', { hasText: 'First day at work' }).count()) === 0);

  // ---------- 8. settings: display toggles ----------
  console.log('— settings');
  await page.click('#settings-btn');
  await sleep(250);
  ok('settings opens with profile rows', (await page.locator('.prof-row').count()) === 2);
  await page.click('#yr-marks');
  await sleep(300);
  ok('year marks toggle draws .yr cells', (await page.locator('.wk.yr').count()) > 15,
    'yr cells=' + await page.locator('.wk.yr').count());
  ok('yearMarks persisted in me.json', me().yearMarks === true);
  await page.mouse.click(30, 700);
  await sleep(250);
  ok('outside click closes settings', !(await page.isVisible('#setup-overlay.open')));

  // ---------- 9. stacked pill mode ----------
  await page.evaluate(async () => {
    const d = await (await fetch('/api/db')).json();
    const m = d.memories.find(x => x.title === 'Beach trip 2.0');
    d.memories.push({ id: 'dup1', profile: 'main', date: m.date, title: 'Same week thing', emoji: '🌟', note: '', media: [] });
    await fetch('/api/db', { method: 'PUT', body: JSON.stringify(d) });
  });
  await page.reload();
  await sleep(400);
  await page.click('#settings-btn');
  await page.selectOption('#pill-mode', 'stacked');
  await sleep(300);
  await page.mouse.click(30, 700);
  await sleep(200);
  ok('stacked mode shows +1 badge', (await page.textContent('.pill-count')) === '+1');
  await page.click('#settings-btn');
  await page.selectOption('#pill-mode', 'side');
  await sleep(200);
  await page.mouse.click(30, 700);
  await sleep(200);

  // ---------- 10. delete memory ----------
  console.log('— delete memory');
  await page.click('.pill:has-text("Same week thing")');
  await sleep(300);
  await page.hover('.mem-card:has-text("Same week thing")');
  await page.click('.mem-card:has-text("Same week thing") .mem-del');
  await sleep(500);
  ok('delete removes memory from profile db', !profDb('main').memories.find(m => m.id === 'dup1'));
  await page.keyboard.press('Escape');
  await sleep(200);

  // ---------- 11. archive profile ----------
  console.log('— archive & delete profile');
  await page.click('#settings-btn');
  await sleep(200);
  await page.click('.prof-row:has-text("Main") .acts button:not(.danger)');
  await sleep(600);
  const archRoot = path.join(APP, 'data/profiles/main/archive');
  const archDirs = fs.readdirSync(archRoot);
  ok('archive folder inside profile dir', archDirs.length === 1, archDirs.join(','));
  const archDb = JSON.parse(fs.readFileSync(path.join(archRoot, archDirs[0], 'db.json'), 'utf8'));
  ok('archive is self-describing (owner + profile meta + stamp)',
    archDb.owner && archDb.owner.birthDate === '2001-09-07' &&
    archDb.profile && archDb.profile.id === 'main' && !!archDb.archivedAt);
  ok('archived db holds the memories', archDb.memories.length === 1, 'n=' + archDb.memories.length);
  ok('archived media moved', fs.readdirSync(path.join(archRoot, archDirs[0], 'media')).length === 1);
  ok('live main db now empty', profDb('main').memories.length === 0);
  ok('live main media dir empty', profMedia('main').length === 0);
  ok('Work profile untouched', profDb(workId).memories.length === 1);

  // ---------- 12. delete profile = archive + unregister ----------
  await page.click('.prof-row:has-text("Work") .acts button.danger');
  await sleep(600);
  ok('profile unregistered', me().profiles.length === 1);
  const workArch = fs.readdirSync(path.join(APP, 'data/profiles', workId, 'archive'));
  ok('deleted profile was archived first (folder + media kept)', workArch.length === 1 &&
    fs.readdirSync(path.join(APP, 'data/profiles', workId, 'archive', workArch[0], 'media')).length === 1);
  ok('no memories merged into Main', profDb('main').memories.length === 0);
  ok('chip bar no longer shows Work', !(await page.textContent('#profile-bar')).includes('Work'));
  await page.mouse.click(30, 700);
  await sleep(200);

  // ---------- 13. deep link (fresh load, hash-only goto is same-document) ----------
  await page.goto('about:blank');
  await page.goto(URL + '/#w200');
  await sleep(600);
  ok('deep link opens week modal', await page.isVisible('#week-overlay.open'));
  const sub = await page.textContent('#week-sub');
  ok('deep link targets week 200', sub.includes('week 200'), sub);
  await page.keyboard.press('Escape');

  // ---------- 14. mobile ----------
  console.log('— mobile');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('about:blank');
  await page.goto(URL);
  await sleep(600);
  const overflowMob = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok('no horizontal overflow (390px)', overflowMob <= 0, overflowMob + 'px overflow');
  await page.click('.wk >> nth=100');
  await sleep(300);
  ok('week modal usable on mobile', await page.isVisible('#week-overlay.open'));
  const inputPx = await page.evaluate(() => {
    document.getElementById('add-toggle').click();
    return getComputedStyle(document.getElementById('title-input')).fontSize;
  });
  ok('inputs 16px on mobile (no iOS zoom)', inputPx === '16px', inputPx);

  // ---------- 15. console errors ----------
  ok('zero uncaught JS errors across all flows', errors.length === 0, errors.join(' | '));

  await browser.close();
  server.kill();
  const fails = results.filter(r => !r.pass);
  console.log(`\n==== ${results.length - fails.length}/${results.length} passed ====`);
  process.exit(fails.length ? 1 : 0);
})().catch(async (e) => {
  console.error('SUITE CRASHED:', e.message);
  try { await page.screenshot({ path: path.join(__dirname, 'crash.png') }); } catch {}
  try { await browser.close(); } catch {}
  try { server && server.kill(); } catch {}
  process.exit(2);
});
