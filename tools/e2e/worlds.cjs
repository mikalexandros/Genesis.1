/**
 * End-to-end test for Phase 4 (planetary diversity) on the built game.
 *
 * Drives the real game in headless Chromium (window.__genesis = GameApp) and checks: the Stars &
 * worlds panel lists the nearby systems, switching the 3D view to other systems and focusing
 * worlds of different classes, the Planet panel's suitability numbers equal the sim view,
 * researching an adaptation technology raises suitability, knowledge gating in early scenarios,
 * returning home with the Earth map modes intact, and no console errors.
 *
 *   npm run build && node tools/e2e/worlds.cjs      (E2E_URL=… to use a running server)
 *
 * Screenshots: test-output/worlds/. Exit code 0 = all checks passed.
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { decodePng, regionStats } = require('./png.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'worlds');
const PORT = Number(process.env.E2E_PORT || 4321);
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
  const buf = await page.screenshot({ path: path.join(OUT, name) });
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

/** Let the UI pick up a change (it re-reads state at ≈8 Hz; software WebGL frames are slow). */
async function ui(page, ms = 900) {
  await page.waitForTimeout(ms);
}

/** Open a rail panel (a click on the open one would close it). */
async function rail(page, label) {
  const btn = page.locator(`.gx-rail__btn[aria-label="${label}"]`);
  if ((await btn.getAttribute('aria-pressed')) === 'true') return;
  await btn.click();
  await ui(page);
}

async function newGame(page, scenarioId) {
  await page.evaluate((id) => { const app = window.__genesis; if (app.state) app.quitToMenu(); app.newGame({ scenarioId: id }); app.setSpeed(0); }, scenarioId);
  await ui(page);
}

/** Displayed suitability of the Planet panel vs the sim view of the same body. */
async function suitabilityMatches(page, bodyId) {
  return page.evaluate((id) => {
    const app = window.__genesis;
    const v = app.sim.suitabilityView(app.state, id);
    const el = document.querySelector('.gx-suit__score');
    const shown = el ? el.getAttribute('data-score') : null;
    const text = el ? el.querySelector('strong').textContent : null;
    const factors = [...document.querySelectorAll('.gx-suit__factor')].map((f) => ({ id: f.getAttribute('data-factor'), pen: Number(f.querySelector('.gx-suit__fpen').getAttribute('data-penalty')) }));
    const factorOk = v.score === null || (factors.length === v.factors.length && v.factors.every((f, i) => factors[i].id === f.id && Math.abs(factors[i].pen - f.penalty) < 1e-9));
    // Score and penalties are each rounded to 0.1 by the sim, so their sum may differ by a few tenths.
    const sumOk = v.score === null || Math.abs(Math.max(0, Math.min(100, 100 - v.factors.reduce((s, f) => s + f.penalty, 0))) - v.score) <= 0.05 * (v.factors.length + 1);
    const ok = v.score === null ? shown === '' && text === '?' : Number(shown) === v.score && text === String(Math.round(v.score));
    return { ok: ok && factorOk && sumOk, score: v.score, grade: v.grade, shown, text, factorOk, sumOk, title: document.querySelector('.gx-panel.is-planet h2')?.textContent };
  }, bodyId);
}

/** Pixel statistics inside the focused body's disc (from its label anchor): mean luminance, shares of clipped and black pixels. */
async function discStats(page, img, bodyId) {
  const lab = await page.evaluate((id) => window.__genesis.renderer.getLabels().find((l) => l.id === id), bodyId);
  const cx = lab ? lab.x : img.width / 2, cy = lab ? lab.y : img.height / 2;
  const r = (lab ? Math.min(lab.screenRadius, img.height * 0.45) : 150) * 0.92;
  let n = 0, sum = 0, clip = 0, black = 0;
  for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(img.height, cy + r); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(img.width, cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      const o = (y * img.width + x) * 4, R = img.data[o], G = img.data[o + 1], B = img.data[o + 2];
      const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      n++; sum += l;
      if (R >= 245 && G >= 245 && B >= 245) clip++;
      if (l < 4) black++;
    }
  }
  return { mean: n ? sum / n : 0, clip: n ? clip / n : 0, black: n ? black / n : 1, radius: Math.round(r) };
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

    /* ---- knowledge gating: prehistory knows only the stars ---- */
    await newGame(page, 'prehistoric');
    await rail(page, 'Stars & worlds');
    const pre = await page.evaluate(() => {
      const app = window.__genesis;
      const views = app.sim.systemViews(app.state);
      const rows = [...document.querySelectorAll('.gx-systems [data-system]')];
      return {
        rows: rows.length, views: views.length,
        othersKnown: views.filter((v) => !v.isHome).reduce((s, v) => s + v.bodies.length, 0),
        texts: rows.slice(1).map((r) => r.querySelector('.gx-system__know').textContent),
        noTelescopes: !!document.querySelector('.gx-panel.is-systems .gx-note'),
      };
    });
    check('prehistory: every nearby star is listed', pre.rows === pre.views && pre.views > 10, `${pre.rows} rows, ${pre.views} systems`);
    check('prehistory: no planet of another star is known', pre.othersKnown === 0 && pre.texts.every((t) => t.startsWith('Star only')) && pre.noTelescopes, pre.texts.slice(0, 3).join(' | '));
    await shot(page, '01-prehistoric-systems.png');

    /* ---- modern: planets detected, nothing else ---- */
    await newGame(page, 'modern');
    await settle(page);
    await rail(page, 'Stars & worlds');
    const list = await page.evaluate(() => {
      const app = window.__genesis;
      const views = app.sim.systemViews(app.state);
      const ids = [...document.querySelectorAll('.gx-systems [data-system]')].map((r) => r.getAttribute('data-system'));
      const dist = views.map((v) => v.distanceLy);
      return { ids, viewIds: views.map((v) => v.id), sorted: dist.slice(1).every((d, i) => d >= dist[i]), home: views[0].isHome };
    });
    check('Stars & worlds lists the sim systems, home first then nearest first', list.home && list.sorted && JSON.stringify(list.ids) === JSON.stringify(list.viewIds), `${list.ids.length} systems: ${list.ids.slice(0, 4).join(', ')}…`);
    await shot(page, '02-modern-systems.png');

    // JWST-class spectroscopy (2021) is part of the modern start: the nearest systems are surveyed.
    const near = await page.evaluate(() => {
      const app = window.__genesis;
      return { survey: app.sim.observation(app.state).surveyLy, prox: app.sim.systemView(app.state, 'proxima-centauri').bodies.map((b) => b.knowledge), mars: app.sim.knowledgeLevel(app.state, 'sol:mars') };
    });
    check('modern: space spectroscopy surveys Proxima Centauri; Mars is mapped', near.survey > 4.3 && near.prox.length > 0 && near.prox.every((k) => k === 2) && near.mars === 3, JSON.stringify(near));
    await page.locator('.gx-systems [data-system="wolf-359"] button').click();
    await ui(page);
    await settle(page);
    const prox = await page.evaluate(() => {
      const app = window.__genesis;
      const v = app.sim.systemView(app.state, 'wolf-359');
      return { viewed: app.viewedSystem.value, bodies: v.bodies.map((b) => ({ id: b.id, k: b.knowledge, cls: b.class })), rows: document.querySelectorAll('.gx-sysbodies [data-body]').length };
    });
    check('modern: switching to Wolf 359 shows its detected planets', prox.viewed === 'wolf-359' && prox.bodies.length > 0 && prox.rows === prox.bodies.length, `${prox.rows} rows`);
    check('modern: Wolf 359 planets (beyond spectroscopy reach) are only detected (class unknown)', prox.bodies.every((b) => b.k === 1 && b.cls === null), JSON.stringify(prox.bodies.slice(0, 2)));
    await page.locator(`.gx-sysbodies [data-body="${prox.bodies[0].id}"] button`).click();
    await ui(page, 1500);
    await settle(page);
    const gate = await page.evaluate(() => ({
      planet: !!document.querySelector('.gx-panel.is-planet'),
      knowledge: document.querySelector('.gx-panel.is-planet [data-knowledge]')?.getAttribute('data-knowledge'),
      unknownFacts: document.querySelectorAll('.gx-panel.is-planet .gx-fact.is-unknown').length,
      unknownSections: [...document.querySelectorAll('.gx-panel.is-planet [data-unknown]')].map((e) => e.getAttribute('data-unknown')),
      revealLinks: document.querySelectorAll('.gx-panel.is-planet .gx-next .gx-techlink').length,
      procedural: [...document.querySelectorAll('.gx-panel.is-planet .gx-tag')].some((t) => t.textContent === 'Procedural world'),
    }));
    const gateSuit = await suitabilityMatches(page, prox.bodies[0].id);
    check('modern: a detected world shows unknown values, never invented ones', gate.planet && gate.knowledge === '1' && gate.unknownFacts >= 10 && gate.unknownSections.includes('Atmosphere') && gate.unknownSections.includes('Resources'), JSON.stringify(gate));
    check('modern: the panel names the technology that reveals more and labels the world procedural', gate.revealLinks > 0 && gate.procedural);
    check('modern: suitability of a detected world is unknown', gateSuit.ok && gateSuit.score === null, JSON.stringify(gateSuit));
    await shot(page, '03-modern-wolf-359-detected.png');

    /* ---- adaptation research raises suitability (modern, Mars) ---- */
    await page.evaluate(() => window.__genesis.viewHome());
    await ui(page);
    await page.evaluate(() => window.__genesis.focusBody('sol:mars'));
    await rail(page, 'Planet');
    await settle(page);
    const before = await suitabilityMatches(page, 'sol:mars');
    check('Mars: displayed suitability equals the sim view', before.ok && before.score !== null, JSON.stringify(before));
    await shot(page, '04-mars-suitability.png');
    // The cheapest of the listed improvements, queued through the panel's own button.
    const pick = await page.evaluate(() => {
      const app = window.__genesis;
      const s = app.state;
      const civ = app.sim.playerCiv(s);
      const tv = app.sim.techViews(s, civ.id);
      const imps = app.sim.suitabilityView(s, 'sol:mars').improvements.slice(0, 6);
      const cost = (id) => tv.find((t) => t.def.id === id).def.cost;
      imps.sort((a, b) => cost(a.techId) - cost(b.techId));
      return imps[0] ? { id: imps[0].techId, gain: imps[0].gain, status: tv.find((t) => t.def.id === imps[0].techId).status } : null;
    });
    check('Mars lists adaptation research that would help', !!pick, JSON.stringify(pick));
    if (pick) {
      const btn = page.locator(`.gx-suit__imp[data-tech="${pick.id}"] button.gx-btn`);
      await btn.click();
      await ui(page);
      const queued = await page.evaluate((id) => {
        const app = window.__genesis;
        const civ = app.sim.playerCiv(app.state);
        return civ.research.queue.includes(id) || civ.research.activeId === id;
      }, pick.id);
      check('the improvement button queues the technology with the research commands', queued, pick.id);
      // Let simulated time pass (the real sim, in yearly steps) until it is discovered.
      const years = await page.evaluate((id) => {
        const app = window.__genesis;
        const s = app.state;
        const civ = app.sim.playerCiv(s);
        let y = 0;
        while (y < 400 && app.sim.techViews(s, civ.id).find((t) => t.def.id === id).status !== 'completed') {
          app.sim.advance(s, 1);
          y++;
        }
        app.tick.value++;
        return y;
      }, pick.id);
      await ui(page, 1500);
      const after = await suitabilityMatches(page, 'sol:mars');
      const mit = await page.evaluate((id) => {
        const app = window.__genesis;
        const v = app.sim.suitabilityView(app.state, 'sol:mars');
        return v.factors.some((f) => f.mitigatedBy.some((m) => m.techId === id && m.researched));
      }, pick.id);
      check(`researching ${pick.id} raises Mars suitability`, after.ok && after.score > before.score && mit, `${before.score} → ${after.score} after ${years} simulated years; panel ${JSON.stringify(after)}; researched-mitigation ${mit}`);
      await page.evaluate(() => document.querySelectorAll('.gx-suit__factor details').forEach((d, i) => { if (i < 3) d.open = true; }));
      await ui(page, 400);
      await shot(page, '05-mars-adapted.png');
    }

    /* ---- adaptation techs in the Technology panel ---- */
    const linkTech = await page.locator('.gx-panel.is-planet .gx-techlink[data-tech]').first().getAttribute('data-tech');
    await page.locator('.gx-panel.is-planet .gx-techlink[data-tech]').first().click();
    await ui(page, 1500);
    const techPanel = await page.evaluate((id) => {
      const nodes = [...document.querySelectorAll('.gx-tech.gx-node')].length;
      const detail = document.querySelector('.gx-panel.is-technology [data-detail]')?.getAttribute('data-detail');
      const app = window.__genesis;
      const adapt = app.sim.techs.filter((t) => t.effects.some((e) => String(e.stat).startsWith('adapt')));
      const names = new Set([...document.querySelectorAll('.gx-tech.gx-node .gx-node__main')].map((b) => b.getAttribute('aria-label').split(' — ')[0]));
      return { nodes, detail, adapt: adapt.length, missing: adapt.filter((t) => !names.has(t.name)).map((t) => t.id) };
    }, linkTech);
    check('a technology link opens that technology in the Technology panel', techPanel.detail === linkTech, `${linkTech} → ${techPanel.detail}`);
    check('every adaptation technology is in the technology tree', techPanel.adapt >= 11 && techPanel.missing.length === 0, `${techPanel.adapt} adaptation techs, missing: ${techPanel.missing.join(',') || 'none'}`);
    await shot(page, '06-tech-adaptation.png');

    /* ---- far future: other systems in full ---- */
    await newGame(page, 'future');
    await settle(page);
    await rail(page, 'Stars & worlds');
    const targets = await page.evaluate(() => {
      const app = window.__genesis;
      const views = app.sim.systemViews(app.state).filter((v) => !v.isHome && v.bodies.length > 0);
      const explored = views.filter((v) => v.knowledge.level === 3);
      const surveyed = views.filter((v) => v.knowledge.level === 2);
      const pickBodies = (v, avoid) => {
        const out = [];
        for (const b of v.bodies) if (b.class && !avoid.includes(b.class) && !out.some((o) => o.cls === b.class) && b.kind === 'planet') out.push({ id: b.id, cls: b.class, k: b.knowledge });
        return out;
      };
      const a = explored.find((v) => v.bodies.some((b) => b.class === 'terran' || b.class === 'ocean' || b.class === 'forest')) ?? explored[0];
      const b = surveyed.find((v) => v.bodies.some((x) => x.class === 'volcanic' || x.class === 'lava')) ?? surveyed[0];
      const ba = pickBodies(a, []).slice(0, 3);
      const bb = pickBodies(b, ba.map((x) => x.cls)).slice(0, 2);
      return [{ id: a.id, name: a.name, bodies: ba }, { id: b.id, name: b.name, bodies: bb }];
    });
    const classes = new Set();
    let idx = 7;
    for (const sys of targets) {
      await rail(page, 'Stars & worlds');
      await page.locator(`.gx-systems [data-system="${sys.id}"] button`).click();
      await ui(page);
      await settle(page);
      const sw = await page.evaluate(() => {
        const app = window.__genesis;
        return { viewed: app.viewedSystem.value, labels: app.renderer.getLabels().map((l) => l.id), view: app.renderer.getView() };
      });
      const img = await shot(page, `${String(idx++).padStart(2, '0')}-${sys.id}-system.png`);
      const st = regionStats(img, { x: VIEW.width * 0.45, y: VIEW.height * 0.15, width: VIEW.width * 0.5, height: VIEW.height * 0.7 });
      check(`switch to ${sys.name}: the 3D view shows that system`, sw.viewed === sys.id && sw.labels.length > 0 && sw.labels.every((l) => l.startsWith(sys.id + ':')) && st.mean > 1, `${sw.labels.length} labels, level ${sw.view.level}, mean ${st.mean.toFixed(1)}`);
      for (const b of sys.bodies) {
        await rail(page, 'Stars & worlds');
        await page.locator(`.gx-sysbodies [data-body="${b.id}"] button`).click();
        await ui(page, 1500);
        await settle(page);
        const v = await page.evaluate(() => window.__genesis.renderer.getView());
        const m = await suitabilityMatches(page, b.id);
        const facts = await page.evaluate(() => ({
          unknown: document.querySelectorAll('.gx-panel.is-planet .gx-fact.is-unknown').length,
          unknownSections: [...document.querySelectorAll('.gx-panel.is-planet [data-unknown]')].map((e) => e.getAttribute('data-unknown')),
          zones: document.querySelectorAll('.gx-zones tbody tr').length,
          biomes: document.querySelectorAll('.gx-biomes [data-biome]').length,
          resources: document.querySelectorAll('.gx-res [data-resource]').length,
          hazards: document.querySelectorAll('.gx-hazards [data-hazard]').length,
        }));
        const img2 = await shot(page, `${String(idx++).padStart(2, '0')}-${sys.id}-${b.cls}.png`);
        const cs = regionStats(img2, { x: VIEW.width * 0.55, y: VIEW.height * 0.3, width: VIEW.width * 0.3, height: VIEW.height * 0.4 });
        classes.add(b.cls);
        check(`${b.id} (${b.cls}, knowledge ${b.k}): focused, drawn, suitability matches the sim`, v.focusId === b.id && cs.mean > 4 && m.ok, `focus ${v.focusId}, score ${m.score} ${m.grade} (panel ok ${m.ok}), centre mean ${cs.mean.toFixed(1)}, ${JSON.stringify(facts)}`);
        if (b.k === 3) check(`${b.id}: explored world shows climate zones, biomes and resources`, facts.zones > 0 && facts.biomes > 0 && facts.resources > 0, JSON.stringify(facts));
        if (b.k === 2) check(`${b.id}: surveyed world shows climate but keeps the surface unknown`, facts.zones > 0 && facts.biomes === 0 && facts.resources === 0 && facts.unknownSections.includes('Resources') && facts.unknownSections.includes('Surface, biomes and life'), JSON.stringify(facts));
      }
    }
    check('worlds of at least three different classes were visited', classes.size >= 3, [...classes].join(', '));

    /* ---- exposure: the dimmest and the hottest worlds keep a readable surface ---- */
    await page.evaluate(() => { document.querySelector('.gx-panel .gx-btn[aria-label="Close panel"]')?.click(); });
    for (const [id, kind] of [['sol:neptune', 'dim'], ['proxima-centauri:h', 'dim'], ['alpha-centauri-b:b', 'hot']]) {
      await page.evaluate((b) => window.__genesis.focusBody(b), id);
      await ui(page, 1500);
      await settle(page);
      const img = await shot(page, `${String(idx++).padStart(2, '0')}-exposure-${id.replace(/:/g, '_')}.png`);
      const d = await discStats(page, img, id);
      const ok = kind === 'dim' ? d.mean > 10 && d.black < 0.5 : d.clip < 0.15 && d.mean > 20;
      check(`exposure: ${id} (${kind}) is neither a black disc nor blown out`, ok, `disc mean ${d.mean.toFixed(1)}, clipped ${(d.clip * 100).toFixed(1)}%, black ${(d.black * 100).toFixed(1)}%`);
    }

    /* ---- clicking a planet in another system selects it ---- */
    const picked = await page.evaluate(() => {
      const app = window.__genesis;
      const l = app.renderer.getLabels().find((x) => x.visible && x.kind !== 'star' && x.id !== app.renderer.getView().focusId);
      return l ? { id: l.id, x: l.x, y: l.y } : null;
    });
    if (picked) {
      await page.evaluate(() => { document.querySelector('.gx-panel .gx-btn[aria-label="Close panel"]')?.click(); });
      await ui(page);
      await page.mouse.click(picked.x, picked.y);
      await ui(page, 1500);
      const sel = await page.evaluate(() => window.__genesis.selection.value);
      check('clicking a world of another system in the 3D view selects it', sel === picked.id, `${picked.id} → ${sel}`);
    }

    /* ---- back home: Earth and its map modes ---- */
    await page.locator('.gx-away button').click();
    await ui(page);
    await settle(page);
    const home = await page.evaluate(() => ({ viewed: window.__genesis.viewedSystem.value, view: window.__genesis.renderer.getView(), away: !!document.querySelector('.gx-away') }));
    check('"Back to Sol" returns to the home system focused on Earth', home.viewed === 'sol' && home.view.focusId === 'sol:earth' && !home.away, JSON.stringify(home.view));
    const mapBar = await page.locator('.gx-map__modes button[data-mode="political"]').count();
    if (mapBar) {
      await page.locator('.gx-map__modes button[data-mode="political"]').click();
      await ui(page, 1500);
    }
    const mode = await page.evaluate(() => ({ mode: window.__genesis.mapMode.value, cells: window.__genesis.mapView.value?.cells.length ?? 0 }));
    check('Earth map modes still work after visiting other systems', mapBar > 0 && mode.mode === 'political' && mode.cells > 0, JSON.stringify(mode));
    await settle(page);
    await shot(page, `${String(idx++).padStart(2, '0')}-home-political.png`);
    await page.evaluate(() => window.__genesis.setMapMode('none'));
    await page.evaluate(() => window.__genesis.focusBody('sol:earth'));
    await rail(page, 'Planet');
    await settle(page);
    const earth = await suitabilityMatches(page, 'sol:earth');
    check('Earth suits humans (score ≥ 85, Ideal) and the panel matches the sim', earth.ok && earth.score >= 85 && earth.grade === 'Ideal', JSON.stringify(earth));
    await shot(page, `${String(idx++).padStart(2, '0')}-earth-panel.png`);
    // The map bar is for Earth only.
    await page.evaluate(() => window.__genesis.focusBody('sol:mars'));
    await settle(page);
    check('the map bar is shown for Earth only', (await page.locator('.gx-map').count()) === 0);

    check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  } catch (err) {
    check('worlds run completed without exceptions', false, String(err && err.stack || err));
    await page.screenshot({ path: path.join(OUT, 'failure.png') }).catch(() => {});
  } finally {
    await browser.close();
    server.stop();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
