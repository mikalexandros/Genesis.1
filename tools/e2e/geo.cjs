/**
 * End-to-end test of Phase 3 (Earth & geopolitics) on the built game.
 *
 * Drives the real game in headless Chromium: the world map on the globe (every map mode,
 * hover, click-to-select), the World / Nation / Wars panels, a real diplomatic action through
 * the interface, the cultures phase and the locked message of a prehistoric start.
 *
 *   npm run build && node tools/e2e/geo.cjs
 *
 * Screenshots land in test-output/geo/. Exit code 0 = all checks passed.
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { decodePng } = require('./png.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'geo');
const PORT = Number(process.env.E2E_PORT || 4321);
const VIEW = { width: 1280, height: 720 };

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
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
  const url = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 80; i++) {
    if (await ping(url + '/')) return { url, stop: () => child.kill() };
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error('preview server did not start');
}

/** Mean absolute difference per channel between two screenshots inside a rectangle. */
function diff(a, b, x0, y0, x1, y1) {
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    const i = (y * a.width + x) * 4;
    sum += Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    n += 3;
  }
  return sum / n;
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

  const shot = async (name) => decodePng(await page.screenshot({ path: path.join(OUT, name) }));
  const settle = async () => {
    await page.waitForFunction(() => {
      const app = window.__genesis;
      return !!app && !app.renderer.isBusy() && !app.renderer.getView().transitioning;
    }, null, { timeout: 300_000, polling: 500 });
    await page.waitForTimeout(1200);
  };
  /** A canvas position that belongs to a territory, well inside it (its neighbours on the scan grid agree). */
  const pixelOf = (territoryId) => page.evaluate((territoryId) => {
    const app = window.__genesis;
    const list = app.sim.territories(app.state);
    const at = (x, y) => { const i = app.renderer.territoryAt(x, y); return i >= 0 ? list[i].id : null; };
    for (let y = 90; y < 700; y += 6) for (let x = 90; x < 1200; x += 6) {
      if (at(x, y) === territoryId && at(x - 8, y) === territoryId && at(x + 8, y) === territoryId && at(x, y - 8) === territoryId && at(x, y + 8) === territoryId) return { x, y };
    }
    return null;
  }, territoryId);
  const overlaps = (a, b) => page.evaluate(([a, b]) => {
    const ra = document.querySelector(a)?.getBoundingClientRect();
    const rb = document.querySelector(b)?.getBoundingClientRect();
    if (!ra || !rb) return null;
    return !(ra.right <= rb.left || rb.right <= ra.left || ra.bottom <= rb.top || rb.bottom <= ra.top);
  }, [a, b]);

  try {
    await page.goto(server.url + '/', { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => !!window.__genesis, null, { timeout: 60_000 });

    /* ---- modern game: the map layer ---- */
    await page.evaluate(() => { const app = window.__genesis; app.newGame({ scenarioId: 'modern' }); app.setSpeed(0); });
    await settle();
    const map = await page.evaluate(() => window.__genesis.renderer.debug.map());
    check('the world map is baked for the home world', map.ready && map.bodyId === 'sol:earth', `${map.width}×${map.height}`);
    check('decoding and rasterising the map takes well under a second', map.bakeMs > 0 && map.bakeMs < 1000, `${map.bakeMs.toFixed(0)} ms`);
    check('the map-mode switcher is shown when the Earth is in view', await page.locator('.gx-map').count() === 1);
    check('no map mode is on at the start', await page.evaluate(() => window.__genesis.mapMode.value === 'none' && window.__genesis.mapView.value === null));

    // Look at Europe / Africa from the day side so borders and coasts can be compared.
    const base = await shot('01-earth-no-map.png');
    const modes = await page.evaluate(() => window.__genesis.sim.geoMapModes.slice());
    check('the simulation offers eight map modes', modes.length === 8, modes.join(', '));
    const seen = [];
    for (const m of modes) {
      await page.locator(`.gx-map__modes button[data-mode="${m}"]`).click();
      await page.waitForTimeout(700);
      const img = await shot(`02-mode-${m}.png`);
      const st = await page.evaluate(() => { const a = window.__genesis; return { mode: a.mapMode.value, view: a.mapView.value?.mode ?? null, cells: a.mapView.value?.cells.length ?? 0, legend: document.querySelector('.gx-map__legend')?.getAttribute('data-legend') ?? null, text: document.querySelector('.gx-map__legend')?.textContent ?? '' }; });
      const d = diff(base, img, 340, 80, 940, 660);
      seen.push(`${m} Δ${d.toFixed(1)}`);
      check(`map mode "${m}" colours the globe and shows its legend`, st.mode === m && st.view === m && st.cells > 150 && st.legend === m && st.text.length > 8 && d > 3, `${st.cells} cells, mean pixel change ${d.toFixed(1)}, legend "${st.text.slice(0, 60)}"`);
    }
    const t0 = await page.evaluate(() => { const a = window.__genesis; const t = performance.now(); for (let i = 0; i < 40; i++) a.setMapMode(i % 2 ? 'economic' : 'population'); return (performance.now() - t) / 40; });
    check('a map refresh is cheap', t0 < 5, `${t0.toFixed(2)} ms per mode change (sim query + overlay + upload request)`);

    /* ---- hover and click ---- */
    await page.locator('.gx-map__modes button[data-mode="political"]').click();
    await page.waitForTimeout(500);
    const visible = await page.evaluate(() => {
      const app = window.__genesis; const list = app.sim.territories(app.state); const count = {};
      for (let y = 90; y < 700; y += 10) for (let x = 90; x < 1200; x += 10) { const i = app.renderer.territoryAt(x, y); if (i >= 0) count[list[i].id] = (count[list[i].id] ?? 0) + 1; }
      return Object.entries(count).sort((a, b) => b[1] - a[1]).map((e) => e[0]);
    });
    const target = visible.includes('BRA') ? 'BRA' : visible[0];
    const p = await pixelOf(target);
    check('a territory can be located on screen', !!p, `${target} at ${p ? `${p.x},${p.y}` : '—'}; ${visible.length} territories in view`);
    check('nothing is picked off the globe', await page.evaluate(() => window.__genesis.renderer.territoryAt(150, 650) === -1));
    await page.mouse.move(p.x - 3, p.y - 3);
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(500);
    const hover = await page.evaluate(() => ({ id: window.__genesis.hoveredNation.value, tip: document.querySelector('.gx-maptip')?.textContent ?? null }));
    const targetName = await page.evaluate((id) => { const a = window.__genesis; const t = a.sim.territories(a.state).find((x) => x.id === id); return a.sim.nationView(a.state, t.nationId).name; }, target);
    check('hovering a country shows a tooltip with the nation and the mode text', hover.id === target && !!hover.tip && hover.tip.includes(targetName), JSON.stringify(hover));
    await shot('03-hover.png');

    // A drag must rotate the camera, not select.
    const cam0 = await page.evaluate(() => window.__genesis.renderer.getCameraState());
    await page.mouse.down();
    await page.mouse.move(p.x + 60, p.y + 10, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const afterDrag = await page.evaluate(() => ({ sel: window.__genesis.selectedNation.value, cam: window.__genesis.renderer.getCameraState() }));
    check('a drag rotates the camera and selects nothing', afterDrag.sel === null && Math.abs(afterDrag.cam.yaw - cam0.yaw) > 0.01, `yaw ${cam0.yaw.toFixed(3)} → ${afterDrag.cam.yaw.toFixed(3)}`);
    await page.waitForTimeout(1500);

    const p2 = await pixelOf(target);
    await page.mouse.click(p2.x, p2.y);
    await page.waitForTimeout(700);
    const sel = await page.evaluate(() => ({ sel: window.__genesis.selectedNation.value, body: window.__genesis.selection.value, panel: document.querySelector('.gx-panel')?.className ?? '', title: document.querySelector('.gx-panel h2')?.textContent ?? '' }));
    check('clicking a country selects its nation and opens the Nation panel', sel.sel === target && sel.panel.includes('is-nation') && sel.title === targetName, JSON.stringify(sel));
    check('body selection still works alongside', sel.body === 'sol:earth');
    await shot('04-nation-selected.png');
    check('the Nation panel does not cover the top bar or the map bar', (await overlaps('.gx-panel', '.gx-top')) === false && (await overlaps('.gx-panel', '.gx-map')) === false);

    /* ---- Nation panel content ---- */
    const nationText = await page.locator('.gx-panel').innerText();
    const sections = ['ECONOMY', 'SOCIETY', 'ARMED FORCES', 'RESOURCES', 'ENVIRONMENT', 'TERRITORY AND NEIGHBOURS', 'WHAT YOU CAN DO', 'RELATIONS', 'IN THE NEWS'];
    const missing = sections.filter((s) => !nationText.toUpperCase().includes(s));
    check('the Nation panel shows every part of the nation view', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${sections.length} sections`);
    const acts = await page.evaluate(() => { const a = window.__genesis; return a.sim.nationView(a.state, a.selectedNation.value).actions.map((x) => ({ id: x.id, available: x.available, reason: x.reason })); });
    const actDom = await page.evaluate(() => [...document.querySelectorAll('.gx-act')].map((li) => ({ id: li.getAttribute('data-action'), disabled: li.querySelector('button').disabled, reason: li.querySelector('.gx-act__reason')?.textContent ?? null, fx: li.querySelectorAll('.gx-act__fx li').length })));
    check('every action of the view is offered as a button, with its effects', actDom.length === acts.length && acts.every((a) => actDom.some((d) => d.id === a.id && d.disabled === !a.available)) && actDom.some((d) => d.fx > 0), `${actDom.length} actions`);
    check('unavailable actions are disabled and say why', acts.filter((a) => !a.available).every((a) => { const d = actDom.find((x) => x.id === a.id); return d && d.disabled && d.reason === a.reason; }), `${acts.filter((a) => !a.available).length} unavailable`);

    // Set as home nation through the interface.
    await page.locator('.gx-act[data-action="home"] button').click();
    await page.waitForTimeout(400);
    check('"adopt its point of view" sets the home nation (geo.home)', await page.evaluate((t) => window.__genesis.sim.geoStatus(window.__genesis.state).homeId === t, sel.sel));

    /* ---- a real diplomatic action through the relation detail ---- */
    const deal = await page.evaluate(() => {
      const a = window.__genesis; const s = a.state;
      for (const n of a.sim.nationViews(s).slice(0, 40)) {
        for (const r of a.sim.nationView(s, n.id).relations) {
          if (r.trade) continue;
          const v = a.sim.relationView(s, n.id, r.id);
          const act = v.actions.find((x) => x.command.type === 'geo.trade' && x.available);
          if (act) return { a: n.id, b: r.id, actionId: act.id, cost: act.cost, treasury: a.sim.playerCiv(s).treasury, trade: a.sim.geoStatus(s).agreements.trade };
        }
      }
      return null;
    });
    check('some pair of nations can be offered a trade agreement', !!deal, deal ? `${deal.a}–${deal.b} for ${deal.cost.toExponential(3)}` : '');
    await page.evaluate((id) => window.__genesis.selectNation(id), deal.a);
    await page.waitForTimeout(400);
    await page.locator(`.gx-rels__row[data-relation="${deal.b}"]`).click();
    await page.waitForTimeout(400);
    const relText = await page.locator('.gx-panel').innerText();
    check('a relation opens with opinion, tension, trade and war risk and their drivers', /Opinion/.test(relText) && /Tension/.test(relText) && /Chance of war per year/.test(relText) && /Estimated trade/.test(relText) && /WHAT MOVES OPINION/i.test(relText) && /WHAT MOVES TENSION/i.test(relText));
    await shot('05-relation.png');
    await page.locator(`.gx-act[data-action="${deal.actionId}"] button`).click();
    await page.waitForTimeout(500);
    const after = await page.evaluate((d) => { const a = window.__genesis; const s = a.state; return { trade: a.sim.relationView(s, d.a, d.b).trade, count: a.sim.geoStatus(s).agreements.trade, treasury: a.sim.playerCiv(s).treasury, notice: a.notice.value?.kind ?? null, offered: a.sim.relationView(s, d.a, d.b).actions.map((x) => x.id) }; }, deal);
    check('brokering a trade agreement through the panel changes the simulation', after.trade === true && after.count === deal.trade + 1 && after.treasury < deal.treasury, `agreements ${deal.trade} → ${after.count}, treasury −${(deal.treasury - after.treasury).toExponential(3)}`);
    check('the panel now offers to end that agreement instead', !after.offered.includes(deal.actionId) && await page.locator(`.gx-act[data-action="${deal.actionId}"]`).count() === 0, after.offered.join(', '));
    const refused = await page.evaluate((d) => window.__genesis.dispatch({ type: 'geo.trade', civId: window.__genesis.sim.playerCiv(window.__genesis.state).id, a: d.a, b: d.b }), deal);
    check('a refused command returns the reason', refused.ok === false && typeof refused.error === 'string' && refused.error.length > 5, refused.error);
    await page.locator('[data-relation-back]').click();

    /* ---- relations map for the selected nation ---- */
    await page.locator('.gx-map__modes button[data-mode="relations"]').click();
    await page.waitForTimeout(700);
    check('the relations map is drawn for the selected nation', await page.evaluate((id) => window.__genesis.mapView.value.selectedId === id, deal.a));
    await shot('06-relations-selected.png');

    /* ---- World panel ---- */
    await page.locator('.gx-rail__btn[aria-label="World & diplomacy"]').click();
    await page.waitForTimeout(600);
    const world = await page.evaluate(() => ({ rows: document.querySelectorAll('.gx-nations__row[data-nation]').length, nations: window.__genesis.sim.nationViews(window.__genesis.state).length, first: document.querySelector('.gx-nations__row[data-nation]')?.getAttribute('data-nation') }));
    check('the World panel lists every nation, largest economy first', world.rows === world.nations && world.rows > 150, `${world.rows} rows, first ${world.first}`);
    await page.locator('.gx-nations__row.is-head button[data-sort="population"]').click();
    await page.waitForTimeout(300);
    const byPop = await page.evaluate(() => { const a = window.__genesis; const top = [...a.sim.nationViews(a.state)].sort((x, y) => y.population - x.population)[0].id; return { top, first: document.querySelector('.gx-nations__row[data-nation]')?.getAttribute('data-nation') }; });
    check('the nation list can be sorted', byPop.first === byPop.top, `by population: ${byPop.first}`);
    const worldText = await page.locator('.gx-panel').innerText();
    check('the World panel shows the world aggregates', /Trade integration/.test(worldText) && /Mean tension/.test(worldText) && /Wars in progress/.test(worldText) && /WHAT THE WORLD DOES/i.test(worldText));
    await shot('07-world-panel.png');
    check('the World panel does not cover the top bar or the map bar', (await overlaps('.gx-panel', '.gx-top')) === false && (await overlaps('.gx-panel', '.gx-map')) === false);
    await page.locator('.gx-tabs button', { hasText: 'Blocs' }).click();
    await page.waitForTimeout(300);
    check('blocs are listed', await page.evaluate(() => document.querySelectorAll('.gx-bloc').length === window.__genesis.sim.blocViews(window.__genesis.state).length && document.querySelectorAll('.gx-bloc').length > 0));
    await page.locator('.gx-tabs button', { hasText: 'News' }).click();
    await page.waitForTimeout(300);
    check('the news feed shows the geopolitical news', await page.evaluate(() => document.querySelectorAll('.gx-news li').length === window.__genesis.sim.geoNews(window.__genesis.state).length));
    // Responsiveness: frames drawn while time runs, with the 176-row list open and with no panel.
    const pace = () => page.evaluate(async () => {
      const a = window.__genesis; a.setSpeed(3);
      let worst = 0; let last = performance.now(); const end = last + 5000; let frames = 0;
      await new Promise((done) => { const loop = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; frames++; if (now < end) requestAnimationFrame(loop); else done(); }; requestAnimationFrame(loop); });
      a.setSpeed(0);
      while (a.majorEvents.value.length) a.dismissMajorEvent(a.majorEvents.value[0].id);
      a.setSpeed(0);
      return { worst, frames };
    });
    await page.locator('.gx-tabs button', { hasText: 'Nations' }).click();
    const withList = await pace();
    await page.locator('.gx-rail__btn[aria-label="World & diplomacy"]').click();
    await page.waitForTimeout(300);
    const bare = await pace();
    check('the 176-nation list does not slow the frame loop while time runs', withList.frames >= bare.frames * 0.6 && withList.worst < bare.worst + 500, `${withList.frames} frames in 5 s with the list (longest ${withList.worst.toFixed(0)} ms) vs ${bare.frames} without (longest ${bare.worst.toFixed(0)} ms) — software WebGL`);
    await page.evaluate(() => { const a = window.__genesis; while (a.majorEvents.value.length) a.dismissMajorEvent(a.majorEvents.value[0].id); a.setSpeed(0); });

    /* ---- wars ---- */
    const war = await page.evaluate(() => {
      const a = window.__genesis; const s = a.state; let guard = 0;
      while (a.sim.warViews(s).filter((w) => w.active).length === 0 && guard++ < 4000) a.sim.advance(s, 0.25);
      a.dispatch({ type: 'geo.home', civId: a.sim.playerCiv(s).id, nationId: null });
      const w = a.sim.warViews(s).find((x) => x.active);
      return w ? { id: w.id, name: w.name, factors: w.factors.length, battles: w.battles.length, actions: w.actions.map((x) => ({ id: x.id, type: x.command.type, available: x.available })), years: guard * 0.25 } : null;
    });
    check('a war breaks out when the world is left to itself', !!war, war ? `${war.name} after ${war.years} years` : 'none in 1000 years');
    await page.locator('.gx-rail__btn[aria-label="Military & wars"]').click();
    await page.waitForTimeout(700);
    const warDom = await page.evaluate(() => ({ wars: document.querySelectorAll('.gx-war').length, open: document.querySelector('.gx-war.is-open')?.getAttribute('data-war') ?? null, factors: document.querySelectorAll('.gx-war.is-open .gx-factors li:not(.is-total)').length, sides: document.querySelectorAll('.gx-war.is-open .gx-war__side').length, acts: document.querySelectorAll('.gx-war.is-open .gx-act').length, all: window.__genesis.sim.warViews(window.__genesis.state).length }));
    check('the Wars panel lists every war and unfolds one with sides and weighted factors', !!war && warDom.wars === warDom.all && warDom.open !== null && warDom.factors === war.factors && warDom.sides === 2, JSON.stringify(warDom));
    await shot('08-wars-panel.png');
    const support = war && war.actions.find((x) => x.type === 'geo.support' && x.available);
    if (support) {
      const before = await page.evaluate((id) => { const w = window.__genesis.sim.warView(window.__genesis.state, id); return w.attacker.support + w.defender.support; }, war.id);
      await page.locator(`.gx-war[data-war="${war.id}"] .gx-act[data-action="${support.id}"] button`).click();
      await page.waitForTimeout(400);
      const now = await page.evaluate((id) => { const w = window.__genesis.sim.warView(window.__genesis.state, id); return w.attacker.support + w.defender.support; }, war.id);
      check('supporting a side of the war (geo.support) changes the war', now > before, `support ${before.toFixed(2)} → ${now.toFixed(2)}`);
    } else {
      check('supporting a side of the war (geo.support) is offered or explained', !!war && war.actions.some((x) => x.type === 'geo.support'), JSON.stringify(war && war.actions));
    }
    await page.locator('.gx-rail__btn[aria-label="Military & wars"]').click();
    await page.evaluate(() => { window.__genesis.selectNation(null); window.__genesis.setMapMode('military'); });
    await page.waitForTimeout(800);
    await shot('09-military-after-years.png');

    /* ---- a close look: borders against coastlines ---- */
    await page.evaluate(() => { const a = window.__genesis; a.setMapMode('political'); const c = a.renderer.getCameraState(); a.renderer.setCameraState({ ...c, distanceKm: 9500 }); });
    await page.waitForTimeout(2500);
    await shot('10-close-political.png');
    await page.evaluate(() => { window.__genesis.setMapMode('none'); });
    await page.waitForTimeout(800);
    await shot('11-close-no-map.png');
    await page.evaluate(() => { window.__genesis.zoomToLevel('system'); });
    await page.waitForFunction(() => !window.__genesis.renderer.getView().transitioning, null, { timeout: 60_000 });
    await page.waitForTimeout(600);
    check('the map-mode switcher hides when the Earth is not in view', await page.locator('.gx-map').count() === 0);

    /* ---- cultures phase ---- */
    await page.evaluate(() => { const a = window.__genesis; a.quitToMenu(); a.newGame({ scenarioId: 'civilization' }); a.setSpeed(0); a.setMapMode('political'); });
    await settle();
    const cultures = await page.evaluate(() => { const a = window.__genesis; const st = a.sim.geoStatus(a.state); const owners = new Set(a.mapView.value.cells.map((c) => c.territory.nationId).filter(Boolean)); return { phase: st.phase, owners: owners.size, nations: st.nationCount, bar: !!document.querySelector('.gx-map') }; });
    check('an early civilization shows its regional cultures on the same map', cultures.phase === 'cultures' && cultures.owners === cultures.nations && cultures.owners > 3 && cultures.bar, JSON.stringify(cultures));
    await shot('12-cultures-political.png');

    /* ---- prehistory: locked ---- */
    await page.evaluate(() => { const a = window.__genesis; a.quitToMenu(); a.newGame({ scenarioId: 'prehistoric' }); a.setSpeed(0); a.setMapMode('political'); });
    await settle();
    const locked = await page.evaluate(() => { const a = window.__genesis; const st = a.sim.geoStatus(a.state); return { phase: st.phase, tech: st.unlockTech?.name ?? null, bar: !!document.querySelector('.gx-map'), view: a.mapView.value }; });
    check('before the first states the map layer and its switcher are off', locked.phase === 'locked' && !locked.bar && locked.view === null, JSON.stringify(locked));
    await page.locator('.gx-rail__btn[aria-label="World & diplomacy"]').click();
    await page.waitForTimeout(500);
    const lockedText = await page.locator('.gx-panel').innerText();
    check('the World panel says why geopolitics is locked and what unlocks it', /without borders or rulers|no states/i.test(lockedText) && !!locked.tech && lockedText.includes(locked.tech), lockedText.replace(/\s+/g, ' ').slice(0, 200));
    await shot('13-locked.png');
    await page.locator('.gx-rail__btn[aria-label="Military & wars"]').click();
    await page.waitForTimeout(400);
    check('the Wars panel says the same', (await page.locator('.gx-panel').innerText()).includes(locked.tech));
    await page.evaluate(() => window.__genesis.quitToMenu());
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
