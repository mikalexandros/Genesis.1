/**
 * End-to-end acceptance test for the playable build.
 *
 * Drives the real game in headless Chromium through the GameApp handle (window.__genesis) and
 * checks the Phase 1 promises: the world renders, time advances, upgrades change statistics,
 * saving and loading round-trips, and the camera reaches every view level.
 *
 *   npm run build && npm run e2e            (serves dist/ itself)
 *   E2E_URL=http://127.0.0.1:5173 npm run e2e   (use an already running server)
 *
 * Screenshots land in test-output/e2e/. Exit code 0 = all checks passed.
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { decodePng, regionStats } = require('./png.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'e2e');
const PORT = Number(process.env.E2E_PORT || 4319);
const VIEW = { width: 1280, height: 720 };
const BAKE_TIMEOUT = 300_000;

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
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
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

async function shot(page, name) {
  const file = path.join(OUT, name);
  const buf = await page.screenshot({ path: file });
  return decodePng(buf);
}

/** Wait until the renderer has finished baking and a few frames were drawn. */
async function settle(page, timeout = BAKE_TIMEOUT) {
  await page.waitForFunction(() => {
    const app = window.__genesis;
    return !!app && !app.renderer.isBusy() && !app.renderer.getView().transitioning;
  }, null, { timeout, polling: 500 });
  await page.waitForTimeout(1500);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  try {
    await page.goto(server.url + '/?quality=low', { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => !!window.__genesis, null, { timeout: 60_000 });

    /* ---- main menu ---- */
    check('main menu is shown on start', await page.evaluate(() => window.__genesis.screen.value === 'menu'));
    const scenarios = await page.evaluate(() => window.__genesis.sim.scenarios.map((s) => ({ id: s.id, available: s.available })));
    check('all nine starting periods are listed', scenarios.length === 9, scenarios.map((s) => `${s.id}${s.available ? '' : '(locked)'}`).join(', '));
    const locked = scenarios.find((s) => !s.available);
    if (locked) {
      await page.evaluate((id) => window.__genesis.newGame({ scenarioId: id }), locked.id);
      check('a not-yet-playable starting period cannot be started', await page.evaluate(() => window.__genesis.screen.value === 'menu' && window.__genesis.state === null), locked.id);
    }
    await settle(page);
    const menuImg = await shot(page, '01-menu.png');
    const menuStats = regionStats(menuImg);
    check('menu backdrop renders (not a black frame)', menuStats.mean > 4 && menuStats.stddev > 6, `mean ${menuStats.mean.toFixed(1)}, stddev ${menuStats.stddev.toFixed(1)}`);
    check('menu has visible UI text', (await page.locator('#ui').innerText()).trim().length > 20);

    /* ---- new game: modern era ---- */
    await page.evaluate(() => window.__genesis.newGame({ scenarioId: 'modern' }));
    check('new game enters the game screen', await page.evaluate(() => window.__genesis.screen.value === 'game' && !!window.__genesis.state));
    await page.evaluate(() => window.__genesis.setSpeed(0));
    await settle(page);
    const earthImg = await shot(page, '02-earth.png');
    const centre = regionStats(earthImg, { x: VIEW.width * 0.35, y: VIEW.height * 0.3, width: VIEW.width * 0.3, height: VIEW.height * 0.4 });
    check('home planet is visible in the centre of the view', centre.mean > 18 && centre.stddev > 8, `mean ${centre.mean.toFixed(1)}, stddev ${centre.stddev.toFixed(1)}, avg rgb ${centre.avg.map((v) => v.toFixed(0)).join(',')}`);
    const view0 = await page.evaluate(() => window.__genesis.renderer.getView());
    check('camera focuses the home world at planet level', view0.focusId === 'sol:earth' && view0.level === 'planet', JSON.stringify(view0));

    const snap = () => page.evaluate(() => {
      const app = window.__genesis;
      const s = app.state;
      const civ = s.civs[s.player.civId];
      return {
        age: s.age, population: civ.population, treasury: civ.treasury, gdp: civ.derived.gdp,
        research: civ.derived.researchRate, era: civ.era, logLen: s.log.length,
        levels: Object.fromEntries(Object.entries(civ.upgrades).map(([k, v]) => [k, v.level])),
      };
    });

    /* ---- time ---- */
    const t0 = await snap();
    const clock0 = await page.evaluate(() => document.querySelector('#ui').innerText);
    check('year is displayed in the interface', /20\d\d/.test(clock0), 'looked for a 20xx year in the HUD text');
    await page.waitForTimeout(1200);
    const tPaused = await snap();
    check('paused: the clock does not move', tPaused.age === t0.age);
    await page.evaluate(() => window.__genesis.setSpeed(4));
    await page.waitForFunction((a) => window.__genesis.state.age > a + 2, t0.age, { timeout: 120_000, polling: 250 });
    const t1 = await snap();
    check('time advances when unpaused', t1.age > t0.age, `+${(t1.age - t0.age).toFixed(2)} years`);
    check('civilization statistics change over time', t1.population !== t0.population && t1.gdp !== t0.gdp, `population ${t0.population.toExponential(4)} → ${t1.population.toExponential(4)}`);
    await page.evaluate(() => window.__genesis.setSpeed(0));

    /* ---- upgrades ---- */
    const views = await page.evaluate(() => {
      const app = window.__genesis;
      return app.sim.upgradeViews(app.state, app.state.player.civId).map((v) => ({
        id: v.def.id, level: v.level, canStart: v.canStart, cost: v.nextCost, years: v.nextDurationYears,
        benefits: v.nextBenefits.length, locked: v.lockedReason,
      }));
    });
    check('the upgrade catalog is populated', views.length >= 20, `${views.length} upgrade lines`);
    check('every startable upgrade states a cost, a duration and at least one benefit', views.filter((v) => v.canStart).every((v) => v.cost > 0 && v.years > 0 && v.benefits > 0));
    check('every blocked upgrade explains why', views.filter((v) => !v.canStart && v.cost !== null).every((v) => typeof v.locked === 'string' && v.locked.length > 0));
    const startable = views.filter((v) => v.canStart).sort((a, b) => a.years - b.years)[0];
    let started = null;
    const before = await snap();
    if (startable) {
      const r = await page.evaluate((upgradeId) => {
        const app = window.__genesis;
        return app.dispatch({ type: 'upgrade.start', civId: app.state.player.civId, upgradeId });
      }, startable.id);
      if (r.ok) started = startable.id;
    }
    check('an upgrade can be started', !!started, started ? `started "${started}" (${startable.years.toFixed(1)} years)` : `none of ${views.length} upgrade lines could start`);
    if (started) {
      before.levels[started] = startable.level;
      const afterStart = await snap();
      check('starting an upgrade costs treasury', afterStart.treasury < before.treasury, `${before.treasury.toExponential(4)} → ${afterStart.treasury.toExponential(4)}`);
      const dup = await page.evaluate((upgradeId) => {
        const app = window.__genesis;
        return app.dispatch({ type: 'upgrade.start', civId: app.state.player.civId, upgradeId });
      }, started);
      check('an upgrade already in development cannot be started twice', dup.ok === false && typeof dup.error === 'string' && dup.error.length > 0, dup.error || '');
      await page.evaluate(() => window.__genesis.setSpeed(4));
      await page.waitForFunction(([id, lvl]) => {
        const s = window.__genesis.state;
        return s.civs[s.player.civId].upgrades[id].level > lvl;
      }, [started, before.levels[started]], { timeout: 240_000, polling: 250 });
      await page.evaluate(() => window.__genesis.setSpeed(0));
      const done = await snap();
      check('the upgrade completes and its level increases', done.levels[started] === startable.level + 1);
      check('completion is recorded in the event log', done.logLen > before.logLen, `${before.logLen} → ${done.logLen} events`);
    }
    await shot(page, '03-after-upgrade.png');

    /* ---- save / load ---- */
    const beforeSave = await snap();
    const meta = await page.evaluate(() => window.__genesis.saveGame('e2e-slot', 'E2E checkpoint'));
    check('game saves to a slot', !!meta && meta.slot === 'e2e-slot');
    const exported = await page.evaluate(() => window.__genesis.exportSave());
    check('save can be exported as file text', !!exported && exported.text.length > 100 && /\.json$/.test(exported.filename));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__genesis, null, { timeout: 60_000 });
    check('after a reload the save is listed', await page.evaluate(() => window.__genesis.saveList.value.some((m) => m.slot === 'e2e-slot')));
    check('load restores the game', await page.evaluate(() => window.__genesis.loadGame('e2e-slot')));
    const afterLoad = await snap();
    check('loaded state equals the saved state', afterLoad.age === beforeSave.age && afterLoad.treasury === beforeSave.treasury && afterLoad.population === beforeSave.population && JSON.stringify(afterLoad.levels) === JSON.stringify(beforeSave.levels), `age ${beforeSave.age} vs ${afterLoad.age}`);
    check('importing the exported file works', await page.evaluate((text) => window.__genesis.importSave(text), exported.text));
    await page.evaluate(() => window.__genesis.setSpeed(3));
    await page.waitForFunction((a) => window.__genesis.state.age > a, afterLoad.age, { timeout: 60_000, polling: 250 });
    check('a loaded game keeps running', true);
    await page.evaluate(() => window.__genesis.setSpeed(0));
    await settle(page);

    /* ---- camera / view levels ---- */
    await page.evaluate(() => window.__genesis.zoomToLevel('system'));
    await page.waitForFunction(() => { const v = window.__genesis.renderer.getView(); return v.level === 'system' && !v.transitioning; }, null, { timeout: 120_000, polling: 250 });
    await page.waitForTimeout(1500);
    const sysImg = await shot(page, '04-system.png');
    check('system view renders', regionStats(sysImg).stddev > 3, `stddev ${regionStats(sysImg).stddev.toFixed(1)}`);
    const labels = await page.evaluate(() => window.__genesis.renderer.getLabels().filter((l) => l.visible).map((l) => l.id));
    check('system view exposes labels for several bodies', labels.length >= 4, labels.join(', '));

    await page.evaluate(() => window.__genesis.focusBody('sol:mars'));
    await page.waitForFunction(() => { const v = window.__genesis.renderer.getView(); return v.focusId === 'sol:mars' && !v.transitioning; }, null, { timeout: 120_000, polling: 250 });
    await settle(page);
    const marsImg = await shot(page, '05-mars.png');
    const mars = regionStats(marsImg, { x: VIEW.width * 0.35, y: VIEW.height * 0.3, width: VIEW.width * 0.3, height: VIEW.height * 0.4 });
    check('another planet can be visited', mars.mean > 8, `centre mean ${mars.mean.toFixed(1)}, avg rgb ${mars.avg.map((v) => v.toFixed(0)).join(',')}`);
    check('selection follows the focused body', await page.evaluate(() => window.__genesis.selection.value === 'sol:mars'));

    await page.evaluate(() => window.__genesis.focusBody('sol:earth'));
    await page.waitForFunction(() => { const v = window.__genesis.renderer.getView(); return v.focusId === 'sol:earth' && !v.transitioning; }, null, { timeout: 120_000, polling: 250 });
    await settle(page);

    /* ---- mouse interaction ---- */
    const cam0 = await page.evaluate(() => window.__genesis.renderer.getCameraState());
    await page.mouse.move(VIEW.width / 2, VIEW.height / 2);
    await page.mouse.down();
    await page.mouse.move(VIEW.width / 2 + 160, VIEW.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(600);
    const cam1 = await page.evaluate(() => window.__genesis.renderer.getCameraState());
    check('dragging rotates the camera', Math.abs(cam1.yaw - cam0.yaw) > 0.02 || Math.abs(cam1.pitch - cam0.pitch) > 0.02, `yaw ${cam0.yaw.toFixed(3)} → ${cam1.yaw.toFixed(3)}`);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(1200);
    const cam2 = await page.evaluate(() => window.__genesis.renderer.getCameraState());
    check('the mouse wheel zooms', Math.abs(cam2.distanceKm - cam1.distanceKm) > cam1.distanceKm * 0.02, `${cam1.distanceKm.toFixed(0)} km → ${cam2.distanceKm.toFixed(0)} km`);
    await shot(page, '06-final.png');

    /* ---- back to menu ---- */
    await page.evaluate(() => window.__genesis.quitToMenu());
    check('quit returns to the main menu', await page.evaluate(() => window.__genesis.screen.value === 'menu' && window.__genesis.state === null));
    check('an autosave exists after quitting', await page.evaluate(() => window.__genesis.saveList.value.some((m) => m.slot === 'autosave')));
    await page.evaluate(() => { window.__genesis.deleteSave('e2e-slot'); });
  } catch (err) {
    check('test run completed without an exception', false, String(err && err.stack ? err.stack.split('\n').slice(0, 4).join(' | ') : err));
    try { await page.screenshot({ path: path.join(OUT, 'zz-failure.png') }); } catch { /* ignore */ }
  } finally {
    check('no page errors or console errors', errors.length === 0, errors.slice(0, 6).join(' || '));
    await browser.close();
    server.stop();
  }

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 1));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${path.relative(ROOT, OUT)}/`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(2); });
