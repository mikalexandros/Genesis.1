/**
 * End-to-end test for Empire mode (the simple game).
 *
 * Starts an Empire game through the menu, checks the slow clock, upgrades (money), research (XP),
 * hidden undiscovered planets, colonizing the Moon, the panels, and a save/load round trip.
 *
 *   npm run build && node tools/e2e/empire.cjs
 *
 * Screenshots land in test-output/empire/. Exit code 0 = all checks passed.
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'empire');
const PORT = Number(process.env.E2E_PORT || 4323);
const VIEW = { width: 1440, height: 900 };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? '' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

function ping(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function startServer() {
  if (process.env.E2E_URL) return { url: process.env.E2E_URL.replace(/\/$/, ''), stop: () => {} };
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run "npm run build" first.');
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const url = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 80; i++) {
    if (await ping(url + '/')) return { url, stop: () => child.kill() };
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error('preview server did not start:\n' + log);
}

async function settle(page) {
  await page.waitForFunction(() => {
    const app = window.__genesis;
    return !!app && !app.renderer.isBusy() && !app.renderer.getView().transitioning;
  }, null, { timeout: 300_000, polling: 500 });
  await page.waitForTimeout(1200);
}

const emp = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__genesis.state.empire)));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  try {
    await page.goto(server.url + '/?quality=low', { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => !!window.__genesis, null, { timeout: 60_000 });

    /* ---- start through the menu ---- */
    await page.getByRole('button', { name: 'New Game' }).click();
    check('menu offers Empire mode, selected by default', await page.locator('[data-mode="empire"][aria-pressed="true"]').count() === 1);
    await page.screenshot({ path: path.join(OUT, '01-menu-empire.png') });
    await page.locator('.gx-picker__start').click();
    await page.waitForFunction(() => window.__genesis.screen.value === 'game' && !!window.__genesis.state?.empire, null, { timeout: 60_000 });
    check('Empire game started', true);
    await page.evaluate(() => window.__genesis.setSpeed(0));
    await settle(page);
    await page.screenshot({ path: path.join(OUT, '02-start.png') });

    const rail = await page.locator('.gx-rail button').count();
    check('rail has only five sections', rail === 5, `${rail} buttons`);
    const hud = await page.locator('#ui').innerText();
    check('top bar shows money, XP, people, army', /money/i.test(hud) && /xp/i.test(hud) && /people/i.test(hud) && /army/i.test(hud));
    check('next-step card is shown', await page.locator('.gx-emp-goal').count() === 1);

    /* ---- hidden planets ---- */
    const vis = await page.evaluate(() => {
      const app = window.__genesis;
      const k = (id) => app.sim.empire.knowledge(app.state, id);
      return { jupiter: k('sol:jupiter'), mars: k('sol:mars'), moon: k('sol:earth:moon'), sun: k('sol:sun') };
    });
    check('only Earth and Moon known at the start', vis.jupiter === 0 && vis.mars === 0 && vis.moon === 3 && vis.sun === 3, JSON.stringify(vis));
    await page.evaluate(() => window.__genesis.zoomToLevel('system'));
    await settle(page);
    const labels = await page.evaluate(() => window.__genesis.renderer.getLabels().map((l) => l.id));
    check('system view draws no label for undiscovered Jupiter or Mars', !labels.includes('sol:jupiter') && !labels.includes('sol:mars'), labels.join(','));
    await page.screenshot({ path: path.join(OUT, '03-system.png') });
    await page.evaluate(() => window.__genesis.zoomToLevel('planet'));

    /* ---- time is slow ---- */
    const rate = await page.evaluate(() => { const a = window.__genesis; a.setSpeed(4); return a.yearsPerRealSecond() * 365.25; });
    check('fastest speed is about a week per second (not a year)', rate > 5 && rate < 10, `${rate.toFixed(2)} days/s`);
    const d0 = (await emp(page)).day;
    await page.waitForTimeout(3000);
    await page.evaluate(() => window.__genesis.setSpeed(0));
    const e1 = await emp(page);
    check('days pass while running', e1.day > d0 && e1.day - d0 < 40, `${e1.day - d0} days in ~3 s`);

    /* ---- upgrades with money ---- */
    await page.locator('[data-rail="emp-upgrades"]').click();
    await page.waitForTimeout(300);
    const money0 = (await emp(page)).money;
    await page.locator('[data-emp-building="factory"] .gx-btn.is-primary').click();
    await page.waitForTimeout(300);
    const e2 = await emp(page);
    check('buying a factory spends money and raises its level', e2.buildings.factory === 1 && e2.money < money0, `money ${Math.round(money0)} → ${Math.round(e2.money)}`);
    await page.screenshot({ path: path.join(OUT, '04-upgrades.png') });
    await page.getByRole('tab', { name: /Military/ }).click();
    await page.waitForTimeout(200);
    check('shipyard is locked behind research', await page.locator('[data-emp-building="shipyard"].is-locked').count() === 1);
    await page.screenshot({ path: path.join(OUT, '05-upgrades-military.png') });

    /* ---- research with XP ---- */
    await page.locator('[data-rail="emp-research"]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, '06-research.png') });
    const xp0 = (await emp(page)).xp;
    await page.locator('[data-emp-research="s-tel0"] .gx-btn.is-primary').click();
    await page.waitForTimeout(300);
    const e3 = await emp(page);
    check('starting research spends XP', e3.research.active?.id === 's-tel0' && e3.xp < xp0, `xp ${Math.round(xp0)} → ${Math.round(e3.xp)}`);
    check('rocket Mk III is locked behind Mk II', await page.locator('[data-emp-research="s-rkt3"].is-locked').count() === 1);

    /* ---- planets ---- */
    await page.locator('[data-rail="emp-planets"]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, '07-planets.png') });
    const listed = await page.locator('[data-emp-planet]').evaluateAll((els) => els.map((e) => e.getAttribute('data-emp-planet')));
    check('planets list shows only Earth and the Moon', listed.length === 2 && !listed.includes('sol:mars'), listed.join(','));
    await page.locator('[data-emp-planet="sol:earth:moon"]').click();
    await page.waitForTimeout(300);
    const moonText = await page.locator('.gx-panel').innerText();
    check('Moon shows its environment', /Temperature/.test(moonText) && /Habitability/.test(moonText) && /Space suits/i.test(moonText));
    await page.screenshot({ path: path.join(OUT, '08-moon-env.png') });
    await page.getByRole('button', { name: /Send colony ship/ }).click();
    await page.waitForTimeout(300);
    const e4 = await emp(page);
    check('colony ship to the Moon launched', e4.missions.some((m) => m.target === 'sol:earth:moon' && m.kind === 'colonize'));
    await page.screenshot({ path: path.join(OUT, '09-moon.png') });

    /* ---- run until the Moon is ours and a planet is discovered ---- */
    await page.evaluate(() => { window.__genesis.settings.value = { ...window.__genesis.settings.value, pauseOnMajorEvent: false }; window.__genesis.setSpeed(4); });
    await page.waitForFunction(() => {
      const e = window.__genesis.state.empire;
      return e.planets['sol:earth:moon'].owner === 'player' && !!e.planets['sol:mars'];
    }, null, { timeout: 120_000, polling: 250 });
    await page.evaluate(() => window.__genesis.setSpeed(0));
    const e5 = await emp(page);
    check('Moon colonized and Mars found by the telescope', e5.planets['sol:earth:moon'].owner === 'player' && !!e5.planets['sol:mars'], `day ${e5.day}`);
    await page.evaluate(() => { while (window.__genesis.majorEvents.value.length) window.__genesis.dismissMajorEvent(window.__genesis.majorEvents.value[0].id); });
    await page.locator('[data-rail="emp-planets"]').click();
    await page.waitForTimeout(400);
    if (!(await page.locator('.gx-panel').count())) { await page.locator('[data-rail="emp-planets"]').click(); await page.waitForTimeout(400); }
    const allBtn = page.getByRole('button', { name: /All planets/ });
    if (await allBtn.count()) { await allBtn.click(); await page.waitForTimeout(300); }
    await page.screenshot({ path: path.join(OUT, '10-planets-later.png') });
    await page.locator('[data-emp-planet="sol:mars"]').click();
    await page.waitForTimeout(300);
    const marsText = await page.locator('.gx-panel').innerText();
    check('Mars says which rocket and suits are needed', /Mk II/.test(marsText) && /Heated suits/.test(marsText), marsText.split('\n').filter((l) => /Mk II|Heated/.test(l)).join(' | '));
    await page.screenshot({ path: path.join(OUT, '10b-mars.png') });
    await page.getByRole('button', { name: /All planets/ }).click();

    /* ---- military ---- */
    await page.locator('[data-rail="emp-military"]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, '11-military.png') });
    check('military panel shows soldiers', /soldiers/i.test(await page.locator('.gx-panel').innerText()));

    /* ---- narrow screen: the rail becomes a bottom bar and does not cover the view ---- */
    await page.locator('.gx-panel .gx-btn.is-ghost.is-icon').last().click().catch(() => {});
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    const railBox = await page.locator('.gx-rail').boundingBox();
    check('narrow screen: rail is a short bottom bar', !!railBox && railBox.height < 90 && railBox.y > 700, JSON.stringify(railBox));
    await page.screenshot({ path: path.join(OUT, '12-phone.png') });
    await page.setViewportSize(VIEW);
    await page.waitForTimeout(400);

    /* ---- save / load ---- */
    const before = await emp(page);
    await page.evaluate(() => window.__genesis.saveGame('e2e-empire', 'E2E empire'));
    await page.evaluate(() => window.__genesis.setSpeed(4));
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__genesis.setSpeed(0));
    await page.evaluate(() => window.__genesis.loadGame('e2e-empire'));
    await page.waitForTimeout(800);
    const after = await emp(page);
    check('save and load restore the empire', after.day === before.day && Math.abs(after.money - before.money) < 1e-6 && after.buildings.factory === before.buildings.factory, `day ${before.day} → ${after.day}`);

    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  } catch (err) {
    check('run completed without exceptions', false, err.stack ?? String(err));
    await page.screenshot({ path: path.join(OUT, 'zz-failure.png') }).catch(() => {});
  } finally {
    await browser.close();
    server.stop();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
