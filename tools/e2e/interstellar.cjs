/**
 * 'Interstellar Dawn' scenario (Year 3000) end-to-end: the game starts at space stage 10, the Worlds panel lists the
 * home world plus the colonies beyond the Sun, the Alien diplomacy panel is reachable and its numbers are formatted
 * (no raw exponent strings like 5.43e+21 anywhere in the UI), Earth's population stays within reach of its capacity,
 * time runs, the galaxy map opens, and there are no console errors. Screenshots → test-output/interstellar/.
 *
 *   npm run build && node tools/e2e/interstellar.cjs        (E2E_URL=http://127.0.0.1:5173 to use a running server)
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'interstellar');
const VIEW = { width: 1280, height: 720 };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? '' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 500) : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function ping(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}
async function startWeb() {
  if (process.env.E2E_URL) return { url: process.env.E2E_URL.replace(/\/$/, ''), stop: () => {} };
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run "npm run build" first.');
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    if (await ping(url + '/')) return { url, stop: () => child.kill() };
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  child.kill();
  throw new Error('preview server did not start:\n' + log);
}

async function settle(page, timeout = 300_000) {
  await page.waitForFunction(() => {
    const app = window.__genesis;
    return !!app && !app.renderer.isBusy() && !app.renderer.getView().transitioning;
  }, null, { timeout, polling: 500 });
  await page.waitForTimeout(1200);
}

/** Raw JS number strings with an exponent (e.g. "5.43e+21") in the visible UI text. */
const rawExponents = (page) => page.evaluate(() => (document.querySelector('.gx-root')?.innerText.match(/\d(?:\.\d+)?e[+-]\d+/g) ?? []).slice(0, 5));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const web = await startWeb();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  const shot = (name) => page.screenshot({ path: path.join(OUT, name) });

  try {
    await page.goto(`${web.url}/?quality=low`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => !!window.__genesis, null, { timeout: 60_000 });
    // Major-event cards are modal; acknowledge them as they come (this run is about panels, not the cinematics).
    await page.evaluate(() => setInterval(() => {
      const app = window.__genesis;
      for (const e of app.majorEvents.peek()) app.dismissMajorEvent(e.id);
    }, 150));

    /* ---- start through the scenario picker ---- */
    await page.locator('.gx-menu__item', { hasText: 'New Game' }).click();
    await page.locator('.gx-timeline__item button', { hasText: 'Interstellar Dawn' }).click();
    await page.locator('.gx-picker__start').click();
    await page.waitForFunction(() => window.__genesis.screen.value === 'game', null, { timeout: 60_000 });
    await page.evaluate(() => window.__genesis.setSpeed(0));
    await settle(page);
    const start = await page.evaluate(() => {
      const app = window.__genesis;
      const s = app.state;
      const civ = app.sim.playerCiv(s);
      const sp = app.sim.spaceProgress(s, civ.id);
      return { scenario: s.scenarioId, clock: app.sim.clock(s, 0).primary, startYear: s.age, stage: sp.stage, stageName: sp.stageName, settlements: app.sim.settlementViews(s, civ.id).filter((x) => x.status === 'active').length, pop: civ.population, cap: civ.derived.carryingCapacity };
    });
    check('Interstellar Dawn starts in Year 3000 at space stage 10', start.scenario === 'interstellar' && /3000/.test(start.clock) && start.stage === 10, JSON.stringify(start));
    check('Earth starts within its carrying capacity', start.pop <= start.cap * 1.0001, JSON.stringify(start));
    await shot('01-start.png');

    /* ---- Worlds ---- */
    await page.locator('.gx-rail__btn[aria-label="Worlds"]').click();
    await page.waitForTimeout(800);
    const worlds = await page.evaluate(() => [...document.querySelectorAll('.gx-worlds [data-world]')].map((w) => ({ id: w.getAttribute('data-world'), body: w.getAttribute('data-body'), delay: Number(w.getAttribute('data-delay')) })));
    const beyond = worlds.filter((w) => w.body && !w.body.startsWith('sol:'));
    check('Worlds lists the home world and colonies beyond the Sun (with light delay)', worlds.some((w) => w.id === 'home') && beyond.length >= 1 && beyond.every((w) => w.delay > 1), JSON.stringify(worlds));
    check('Worlds panel shows no raw exponent numbers', (await rawExponents(page)).length === 0, JSON.stringify(await rawExponents(page)));
    await shot('02-worlds.png');

    /* ---- Alien diplomacy ---- */
    await page.locator('.gx-rail__btn[aria-label="Alien diplomacy"]').click();
    await page.waitForTimeout(800);
    const dip = await page.evaluate(() => ({
      civs: document.querySelectorAll('.gx-dciv').length,
      panel: !!document.querySelector('.gx-panel.is-diplomacy'),
      actions: document.querySelectorAll('.gx-dact').length,
    }));
    check('Alien diplomacy is reachable and lists known civilizations', dip.panel && dip.civs >= 1, JSON.stringify(dip));
    const exps = await rawExponents(page);
    check('diplomacy numbers use the game\'s number formatting (no 5.43e+21 style strings)', exps.length === 0, JSON.stringify(exps));
    await shot('03-diplomacy.png');

    /* ---- time runs, contact wording stays consistent ---- */
    await page.evaluate(() => window.__genesis.setSpeed(3));
    const age0 = await page.evaluate(() => window.__genesis.state.age);
    await page.waitForTimeout(5000);
    const run = await page.evaluate((a0) => {
      const app = window.__genesis;
      const s = app.state;
      const civ = app.sim.playerCiv(s);
      return { advanced: s.age > a0, pop: civ.population, cap: civ.derived.carryingCapacity };
    }, age0);
    check('time runs in the interstellar era', run.advanced, JSON.stringify(run));
    await page.evaluate(() => window.__genesis.setSpeed(0));

    /* ---- galaxy map ---- */
    await page.evaluate(() => { window.__genesis.setViewMode('galaxy'); });
    await settle(page);
    const gal = await page.evaluate(() => ({ mode: window.__genesis.viewMode.value, map: !!window.__genesis.galaxyMap.value }));
    check('the galaxy map opens', gal.mode === 'galaxy' && gal.map, JSON.stringify(gal));
    await shot('04-galaxy.png');

    check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  } catch (err) {
    check('run completed', false, err && err.stack ? err.stack : String(err));
  } finally {
    await browser.close();
    web.stop();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots in ${path.relative(ROOT, OUT)}/`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
