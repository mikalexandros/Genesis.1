/**
 * End-to-end test for Phase 7 (galactic civilizations) on the built game.
 *
 * Drives the real game in headless Chromium (window.__genesis = GameApp): the galaxy map (star count = sim, hover /
 * pick, system panel = sim.galaxySystem); a drive tier makes procedural systems accessible and a crewed ship is
 * planned and launched to one; first contact by probe in normal play shows the major-event card; a greeting travels
 * at light speed and the reply comes after the round trip; a treaty signed after the reply takes effect; the Worlds
 * overview with jump-to; large-scale events; a version-5 save loads; quality presets switch and persist; no errors.
 *
 *   npm run build && node tools/e2e/galaxy.cjs      (E2E_URL=… to use a running server)
 *
 * Screenshots: test-output/galaxy/ (deviceScaleFactor 1). Exit code 0 = all checks passed.
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'galaxy');
const PORT = Number(process.env.E2E_PORT || 4327);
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
  await page.screenshot({ path: path.join(OUT, name) });
}

async function settle(page, timeout = BAKE_TIMEOUT) {
  await page.waitForFunction(() => {
    const app = window.__genesis;
    return !!app && !app.renderer.isBusy() && !app.renderer.getView().transitioning;
  }, null, { timeout, polling: 500 });
  await page.waitForTimeout(1500);
}

async function ui(page, ms = 900) {
  await page.waitForTimeout(ms);
}


async function rail(page, label) {
  const btn = page.locator(`.gx-rail__btn[aria-label="${label}"]`);
  if ((await btn.getAttribute('aria-pressed')) === 'true') return;
  await btn.click();
  await ui(page);
}

async function tab(page, panel, id) {
  await page.locator(`.gx-panel.is-${panel} .gx-tabs [data-tab="${id}"]`).click();
  await ui(page, 600);
}

async function newGame(page, scenarioId) {
  await page.evaluate((id) => {
    const app = window.__genesis;
    if (app.state) app.quitToMenu();
    app.newGame({ scenarioId: id });
    app.setSpeed(0);
  }, scenarioId);
  await ui(page);
}

/** Advance the real sim in `step`-year steps until `until` (an expression over app, s) holds or `max` years pass. */
async function advanceUntil(page, until, max, step = 0.25) {
  return page.evaluate(([cond, maxY, st]) => {
    const app = window.__genesis;
    const s = app.state;
    const f = new Function('app', 's', `return (${cond});`);
    let y = 0;
    while (y < maxY && !f(app, s)) { app.sim.advance(s, st); y += st; }
    app.tick.value++;
    return { years: y, ok: !!f(app, s) };
  }, [until, max, step]);
}

async function scrollTo(page, selector) {
  await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'start' }), selector);
  await ui(page, 500);
}

async function dismissAll(page) {
  await page.evaluate(() => { const app = window.__genesis; for (const e of [...app.majorEvents.value]) app.dismissMajorEvent(e.id); app.setSpeed(0); });
  await ui(page, 300);
}

/** Plan in the UI: choose type + target in the planner and read back what it shows. */
async function planInUi(page, type, targetKey) {
  await page.selectOption('#gx-plan-type', type);
  await ui(page, 500);
  if (targetKey) { await page.selectOption('#gx-plan-target', targetKey); await ui(page, 600); }
  return page.evaluate(() => {
    const facts = {};
    for (const el of document.querySelectorAll('.gx-plan [data-k]')) facts[el.getAttribute('data-k')] = { value: Number(el.getAttribute('data-value')), text: el.querySelector('dd')?.textContent ?? '' };
    return {
      target: document.querySelector('.gx-planner')?.getAttribute('data-target') ?? null,
      feasible: document.querySelector('.gx-plan [data-feasible]')?.getAttribute('data-feasible') ?? null,
      reasons: [...document.querySelectorAll('.gx-reasons li')].map((li) => li.textContent.trim()),
      expected: [...document.querySelectorAll('.gx-plan .gx-outcome li')].map((li) => li.textContent.trim()),
      launchDisabled: document.querySelector('.gx-plan__launch')?.disabled ?? null,
      facts,
    };
  });
}

const POXO = 'alien:61-cygni-b:d';
const POXO_SYS = '61-cygni-b';

/** Queue a technology and everything it needs, then let the real sim research it. */
async function research(page, techId, max = 3000) {
  await page.evaluate((id) => {
    const app = window.__genesis, s = app.state, c = s.civs[s.player.civId];
    const by = new Map(app.sim.techs.map((t, i) => [t.id, { t, i }]));
    const need = new Set();
    const walk = (x) => { if (need.has(x) || c.research.completed.includes(x)) return; need.add(x); for (const r of by.get(x).t.requires) walk(r); };
    walk(id);
    const queue = [...need].sort((a, b) => by.get(a).i - by.get(b).i);
    app.dispatch({ type: 'research.queue', civId: c.id, queue });
  }, techId);
  const r = await advanceUntil(page, `s.civs[s.player.civId].research.completed.includes(${JSON.stringify(techId)})`, max, 1);
  await dismissAll(page);
  return r;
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
    await settle(page);

    /* ---- future start: the galaxy map ---- */
    await newGame(page, 'future');
    await settle(page);
    const railOk = await page.evaluate(() => ['Galaxy', 'Worlds', 'Alien diplomacy'].every((l) => document.querySelectorAll(`.gx-rail__btn[aria-label="${l}"]`).length === 1));
    const railFits = await page.evaluate(() => { const r = document.querySelector('.gx-rail').getBoundingClientRect(); return r.bottom <= window.innerHeight; });
    check('the rail has Galaxy, Worlds and Alien diplomacy sections and still fits a 1280×720 screen', railOk && railFits);
    await rail(page, 'Galaxy');
    await page.waitForTimeout(2500);
    const g1 = await page.evaluate(() => {
      const app = window.__genesis, s = app.state;
      const info = app.sim.galaxyInfo(s), map = app.galaxyMap.value;
      const listed = [...document.querySelectorAll('.gx-gctx .gx-fact')].find((f) => f.querySelector('dt').textContent === 'Systems listed')?.querySelector('dd').textContent;
      return {
        mode: app.viewMode.value, count: map?.count, sysCount: info.systemCount, listed, simCount: app.sim.galaxyMap(s).count,
        labels: app.renderer.getGalaxyLabels().filter((l) => l.visible).length, domLabels: [...document.querySelectorAll('.gx-bodylabel.is-galaxy')].filter((n) => n.style.display !== 'none').length,
        quality: app.renderer.qualityInfo().level,
      };
    });
    check('the Galaxy section switches the 3D view to the galaxy map with every listed system (count = sim.galaxyInfo)',
      g1.mode === 'galaxy' && g1.count === g1.sysCount && g1.simCount === g1.sysCount && g1.sysCount > 3000 && g1.listed && Number(g1.listed.replace(/[^\d]/g, '')) === g1.sysCount, JSON.stringify(g1));
    check('the map labels notable systems (renderer anchors → DOM labels)', g1.labels > 0 && g1.domLabels > 0, JSON.stringify(g1));
    await shot(page, '01-galaxy-neighbourhood.png');

    /* ---- pick a star on the canvas, then from the list ---- */
    const lab = await page.evaluate(() => {
      const l = window.__genesis.renderer.getGalaxyLabels().find((x) => x.visible && x.x > 520 && x.x < 1180 && x.y > 120 && x.y < 560 && x.id !== 'sol');
      return l ? { id: l.id, x: l.x, y: l.y } : null;
    });
    if (lab) {
      await page.mouse.move(lab.x, lab.y);
      await ui(page, 700);
      const tip = await page.evaluate(() => document.querySelector('.gx-galtip')?.getAttribute('data-system') ?? null);
      await page.mouse.click(lab.x, lab.y);
      await ui(page, 900);
      const picked = await page.evaluate(() => ({ sel: window.__genesis.selectedGalaxySystem.value, tab: document.querySelector('.gx-panel.is-galaxy .gx-tabs [aria-selected="true"]')?.getAttribute('data-tab'), shown: document.querySelector('.gx-gdetail')?.getAttribute('data-system') }));
      check('hovering a star shows its tooltip; clicking it selects it and shows it in the panel', tip === lab.id && picked.sel === lab.id && picked.tab === 'system' && picked.shown === lab.id, JSON.stringify({ lab, tip, picked }));
    } else check('a labelled star is on screen to pick', false);
    await tab(page, 'galaxy', 'neighbourhood');
    await page.locator('.gx-gfilter [data-filter="all"]').click();
    await page.locator('.gx-gfilter input[type="search"]').fill('61 Cygni');
    await ui(page, 700);
    await page.locator(`.gx-gsys__row[data-system="${POXO_SYS}"]`).click();
    await ui(page, 1500);
    const sys1 = await page.evaluate((id) => {
      const app = window.__genesis, s = app.state, v = app.sim.galaxySystem(s, id);
      const el = document.querySelector('.gx-gdetail');
      const fact = (k) => [...el.querySelectorAll('.gx-fact')].find((f) => f.querySelector('dt').textContent === k)?.querySelector('dd').textContent;
      return { dom: { id: el.getAttribute('data-system'), know: el.getAttribute('data-knowledge'), acc: el.getAttribute('data-accessible'), dist: fact('Distance'), delay: fact('Light delay') },
        sim: { know: v.knowledge, acc: v.accessible, dist: v.descriptor.distanceLy, civs: v.alienCivIds }, civCards: el.querySelectorAll('.gx-gciv').length, sel: app.selectedGalaxySystem.value };
    }, POXO_SYS);
    check('the system panel shows exactly sim.galaxySystem (knowledge, accessibility, distance, light delay, its civilization)',
      sys1.dom.id === POXO_SYS && sys1.sel === POXO_SYS && Number(sys1.dom.know) === sys1.sim.know && (sys1.dom.acc === '1') === sys1.sim.acc && sys1.dom.dist.startsWith(String(Math.floor(sys1.sim.dist))) && /year/.test(sys1.dom.delay) && sys1.civCards === sys1.sim.civs.length, JSON.stringify(sys1));
    await shot(page, '02-galaxy-system.png');

    /* ---- interstellar drive: a procedural system becomes accessible; a survey ship is planned and launched there ---- */
    const r1 = await research(page, 'interstellar-colonization');
    const acc = await advanceUntil(page, `s.log.some((e) => e.kind === 'galaxy' && /accessible/.test(e.title))`, 6, 1);
    await dismissAll(page);
    const target = await page.evaluate(() => {
      const app = window.__genesis, s = app.state; app.refreshGalaxyMap(true);
      const m = app.galaxyMap.value;
      for (let i = 0; i < m.count; i++) if (m.ids[i].startsWith('gx-') && (m.flags[i] & 256)) return m.ids[i];
      return null;
    });
    check('researching interstellar colonization gives a drive tier; procedural systems become accessible (event)', r1.ok && acc.ok && !!target, JSON.stringify({ r1, acc, target }));
    if (target) {
      await page.evaluate((id) => { const app = window.__genesis; app.showInGalaxy(id); }, target);
      await rail(page, 'Galaxy');
      await tab(page, 'galaxy', 'system');
      const plannedType = await page.evaluate(() => document.querySelector('[data-plan-system]')?.getAttribute('data-plan-system') ?? null);
      await page.locator('[data-plan-system]').first().click();
      await ui(page, 1200);
      const pl = await page.evaluate((id) => {
        const app = window.__genesis, s = app.state, p = document.querySelector('.gx-planner');
        const type = p?.getAttribute('data-type');
        const plan = app.sim.missionPlan(s, s.player.civId, type, { systemId: id, bodyId: null });
        const v = app.sim.galaxySystem(s, id);
        const travel = document.querySelector('.gx-plan [data-k="travel"]')?.getAttribute('data-value');
        return { target: p?.getAttribute('data-target'), type, feasible: document.querySelector('.gx-plan [data-feasible]')?.getAttribute('data-feasible'), reasons: plan.reasons, travel: Number(travel), simTravel: plan.travelYears, viewTravel: v.travel?.years ?? null, viewDist: v.descriptor.distanceLy, mode: app.viewMode.value };
      }, target);
      check('"Plan" on an accessible procedural system opens the planner on it with a crewed interstellar type; travel = sim plan (decades, sub-light)',
        pl.target === `${target}|` && plannedType === pl.type && pl.feasible === '1' && pl.travel === pl.simTravel && pl.simTravel > pl.viewDist && pl.viewTravel !== null && Math.abs(pl.viewTravel - pl.simTravel) < 1, JSON.stringify(pl));
      await shot(page, '03-planner-interstellar.png');
      const n0 = await page.evaluate(() => window.__genesis.state.space.missions.length);
      await page.locator('.gx-plan__launch').click();
      await ui(page, 900);
      const mis = await page.evaluate(() => { const s = window.__genesis.state; const m = s.space.missions.at(-1); return { n: s.space.missions.length, type: m.type, sys: m.target.systemId, eta: m.arriveAge - s.age }; });
      check('Launch sends the ship to that star system (real mission, ETA in years)', mis.n === n0 + 1 && mis.sys === target && mis.eta > 1, JSON.stringify(mis));
      await advanceUntil(page, `s.space.missions.at(-1).status === 'in-transit'`, 12, 0.25);
      await dismissAll(page);
      const route = await page.evaluate(() => { const app = window.__genesis; app.refreshGalaxyMap(true); return app.galaxyMap.value.routes.map((r) => `${r.owner}:${r.toSystemId}`); });
      check('the galaxy map receives the route of the ship in flight', route.includes(`player:${target}`), JSON.stringify(route));
    }

    /* ---- first contact by probe, presented as a major event in normal play ---- */
    await research(page, 'interstellar-probes');
    const probe = await page.evaluate((sys) => {
      const app = window.__genesis, s = app.state;
      const body = 'alien:61-cygni-b:d'.split(':').slice(1).join(':');
      const r = app.dispatch({ type: 'mission.launch', civId: s.player.civId, mission: 'interstellar-probe', target: { systemId: sys, bodyId: body } });
      const m = s.space.missions.at(-1);
      if (r.ok) m.successChance = 1; // dice decided for the test (as in space.cjs)
      return { ok: r.ok, error: r.error, arrive: m.arriveAge, id: m.id };
    }, POXO_SYS);
    // Run the sim up to shortly before arrival, then let the real frame loop cross it at speed.
    await advanceUntil(page, `s.age >= ${probe.arrive} - 1.2`, 400, 1);
    await dismissAll(page);
    await page.evaluate(() => { const app = window.__genesis; app.updateSettings({ pauseOnMajorEvent: true }); app.setSpeed(4); });
    await page.waitForFunction(() => window.__genesis.majorEvents.value.some((e) => /First contact|contacts us/.test(e.title)) || window.__genesis.state.space.contacted['alien:61-cygni-b:d'], null, { timeout: 180_000, polling: 300 });
    await page.waitForFunction(() => window.__genesis.majorEvents.value.length === 0 || !!document.querySelector('.gx-major'), null, { timeout: 10_000 });
    await ui(page, 700);
    const fc = await page.evaluate(() => {
      const app = window.__genesis;
      const titles = app.majorEvents.value.map((e) => e.title);
      return { titles, modal: document.querySelector('.gx-major h2')?.textContent ?? null, speed: app.speed.value, contacted: !!app.state.space.contacted['alien:61-cygni-b:d'] };
    });
    check('first contact in normal play (frame loop at speed) pauses and shows the major-event card', fc.contacted && fc.titles.some((t) => /First contact/.test(t)) && /First contact|contacts us/.test(fc.modal ?? '') && fc.speed === 0, JSON.stringify(fc));
    await shot(page, '04-first-contact.png');
    await dismissAll(page);

    /* ---- diplomacy: greeting at light speed, reply after the round trip ---- */
    await advanceUntil(page, `!!s.galaxy.relations['${POXO}']`, 4, 0.5);
    await dismissAll(page);
    await page.evaluate((id) => window.__genesis.selectAlienCiv(id), POXO);
    await rail(page, 'Alien diplomacy');
    const d0 = await page.evaluate(() => {
      const el = document.querySelector('.gx-dip');
      const app = window.__genesis, v = app.sim.alienDiplomacyView(app.state, 'alien:61-cygni-b:d');
      return { civ: el?.getAttribute('data-civ'), standing: el?.getAttribute('data-standing'), simStanding: v.standing, actions: el.querySelectorAll('.gx-dact').length, simActions: v.actions.length,
        feasibleDom: [...el.querySelectorAll('.gx-dact')].map((a) => a.getAttribute('data-feasible')).join(''), feasibleSim: v.actions.map((a) => (a.feasible ? '1' : '0')).join(''), disabledOk: [...el.querySelectorAll('.gx-dact[data-feasible="0"] .gx-dact__send')].every((b) => b.disabled) };
    });
    check('the diplomacy panel lists exactly sim.alienDiplomacyView actions (feasibility, disabled when not)',
      d0.civ === POXO && d0.standing === 'open' && d0.simStanding === 'open' && d0.actions === d0.simActions && d0.feasibleDom === d0.feasibleSim && d0.disabledOk, JSON.stringify(d0));
    await shot(page, '05-diplomacy.png');
    await page.locator('.gx-dact[data-action="message"] .gx-dact__send').first().click();
    await ui(page, 900);
    const m1 = await page.evaluate(() => {
      const app = window.__genesis, s = app.state, v = app.sim.alienDiplomacyView(s, 'alien:61-cygni-b:d');
      const sent = s.galaxy.relations['alien:61-cygni-b:d'].messages.filter((m) => m.from === 'player').at(-1);
      const dom = document.querySelector(`.gx-dmsg[data-msg="${sent.id}"]`);
      return { d: v.distanceLy, sent: sent.sentAge, arrive: sent.arriveAge, age: s.age, replyEta: Number(dom?.getAttribute('data-reply-eta')), domArrive: Number(dom?.getAttribute('data-arrive')), status: dom?.getAttribute('data-status'), text: dom?.textContent ?? '' , id: sent.id };
    });
    check('a greeting travels at light speed (arrival = sent + distance) and its reply ETA is at least the round trip; shown with its ETA',
      Math.abs(m1.arrive - m1.sent - m1.d) < 1e-6 && m1.domArrive === m1.arrive && m1.status === 'in-transit' && m1.replyEta >= m1.sent + 2 * m1.d - 1e-6 && /In flight/.test(m1.text), JSON.stringify(m1));
    await shot(page, '06-message-in-flight.png');
    const rep = await advanceUntil(page, `s.galaxy.relations['${POXO}'].messages.some((m) => m.from === 'alien' && m.replyTo === ${m1.id} && m.status !== 'in-transit')`, 3 * m1.d + 20, 0.5);
    const rep2 = await page.evaluate((id) => { const s = window.__genesis.state; const r = s.galaxy.relations['alien:61-cygni-b:d'].messages.find((m) => m.replyTo === id); return r && { arrive: r.arriveAge, response: r.response }; }, m1.id);
    await dismissAll(page);
    check('their reply arrives no earlier than the round trip of light', rep.ok && rep2 && rep2.arrive >= m1.sent + 2 * m1.d - 1e-6, JSON.stringify({ rep, rep2, min: m1.sent + 2 * m1.d }));

    /* ---- a treaty: proposed, accepted after the round trip, its effect applied ---- */
    const steer = await page.evaluate(() => {
      const app = window.__genesis, s = app.state, rel = s.galaxy.relations['alien:61-cygni-b:d'];
      const a = app.sim.alienDiplomacyView(s, 'alien:61-cygni-b:d').actions.find((x) => x.kind === 'propose' && x.command.treaty === 'non-aggression');
      const before = a?.acceptChance ?? null;
      if (!a || a.acceptChance < 0.9) { rel.attitude = 0.9; rel.trust = 0.9; } // steered for the test (dice), as in the unit test
      app.tick.value++;
      return { before, steered: !a || a.acceptChance < 0.9 };
    });
    await ui(page, 600);
    await page.locator('.gx-dact[data-action="propose"][data-cmd*="non-aggression"] .gx-dact__send').click();
    await ui(page, 800);
    const prop = await page.evaluate(() => { const s = window.__genesis.state; const m = s.galaxy.relations['alien:61-cygni-b:d'].messages.filter((x) => x.from === 'player').at(-1); return { kind: m.kind, treaty: m.payload.treaty, arrive: m.arriveAge, sent: m.sentAge, ext: (s.civs[s.player.civId].ext.galaxy ?? []).length }; });
    const signed = await advanceUntil(page, `s.galaxy.relations['${POXO}'].treaties.some((t) => t.id === 'non-aggression')`, 3 * m1.d + 30, 0.5);
    await dismissAll(page);
    await rail(page, 'Alien diplomacy');
    const tr = await page.evaluate(() => {
      const app = window.__genesis, s = app.state, civ = s.civs[s.player.civId];
      const t = s.galaxy.relations['alien:61-cygni-b:d'].treaties.find((x) => x.id === 'non-aggression');
      const def = app.sim.treatyDefs.find((d) => d.id === 'non-aggression');
      return { signedAge: t?.signedAge, ext: JSON.stringify(civ.ext.galaxy ?? []), defEffects: JSON.stringify(def.effects), dom: !!document.querySelector('.gx-dtreaties [data-treaty="non-aggression"]'), domEffects: document.querySelectorAll('.gx-dtreaties [data-treaty="non-aggression"] .gx-effects li').length };
    });
    check('a proposed treaty takes effect only after their acceptance arrives (≥ round trip), its effects enter the modifiers and the panel shows it',
      prop.kind === 'proposal' && prop.ext === 0 && signed.ok && tr.signedAge >= prop.sent + 2 * m1.d - 1e-6 && tr.ext.includes(tr.defEffects.slice(1, -1)) && tr.dom && tr.domEffects > 0, JSON.stringify({ steer, prop, signed, tr }));
    await shot(page, '07-treaty.png');
    await scrollTo(page, '.gx-dmsgs');
    await shot(page, '08-messages.png');

    /* ---- worlds overview ---- */
    await rail(page, 'Worlds');
    const w = await page.evaluate(() => {
      const app = window.__genesis, s = app.state, v = app.sim.worldsView(s, s.player.civId);
      return { dom: [...document.querySelectorAll('.gx-world')].map((e) => e.getAttribute('data-body')), sim: v.worlds.map((x) => x.bodyId), delays: [...document.querySelectorAll('.gx-world')].map((e) => Number(e.getAttribute('data-delay'))), simDelays: v.worlds.map((x) => x.commsDelayYears) };
    });
    check('the Worlds panel lists every world of sim.worldsView (with its communication delay)', w.dom.length > 1 && w.dom.join() === w.sim.join() && w.delays.join() === w.simDelays.join(), JSON.stringify(w));
    await shot(page, '09-worlds.png');
    const jump = w.sim.find((b) => b !== 'sol:earth');
    if (jump) {
      await page.locator(`.gx-world[data-body="${jump}"] [data-jump]`).click();
      await ui(page, 900);
      const j = await page.evaluate(() => ({ sel: window.__genesis.selection.value, mode: window.__genesis.viewMode.value }));
      check('"Show world" jumps to that world in the 3D view', j.sel === jump && j.mode === 'system', JSON.stringify(j));
    }

    /* ---- large-scale events ---- */
    await page.evaluate(() => window.__genesis.setViewMode('galaxy'));
    await rail(page, 'Galaxy');
    await tab(page, 'galaxy', 'events');
    const ev = await page.evaluate(() => { const app = window.__genesis; return { dom: document.querySelectorAll('.gx-gev').length, sim: app.sim.galacticEventViews(app.state).length, defs: document.querySelectorAll('.gx-gdefs li').length, simDefs: app.sim.galacticEventDefs.length }; });
    check('the Events tab lists exactly the observed large-scale events and the catalogue of what can happen', ev.dom === ev.sim && ev.defs === ev.simDefs && ev.defs > 0, JSON.stringify(ev));
    await shot(page, '10-events.png');
    await page.evaluate(() => { const app = window.__genesis; app.selectGalaxySystem('sol'); app.renderer.focusGalaxy('sol', { instant: true, radiusLy: 160 }); });
    await page.locator('.gx-panel .gx-btn[aria-label="Close panel"]').click();
    await ui(page, 2500);
    await shot(page, '11-galaxy-wide.png');

    /* ---- a version-5 save (before Phase 7) loads ---- */
    const old = await page.evaluate(() => {
      const app = window.__genesis;
      const env = JSON.parse(app.saves.exportText(app.state, { speed: 0, playtimeSec: 1, camera: null }, 'v5'));
      const st = JSON.parse(env.state);
      const current = st.version; // the save format of this build (an export of the running game)
      st.version = 5;
      delete st.galaxy;
      for (const id in st.civs) if (st.civs[id].ext) delete st.civs[id].ext.galaxy;
      st.log = st.log.filter((e) => e.kind !== 'galaxy');
      env.state = JSON.stringify(st);
      const ok = app.importSave(JSON.stringify(env));
      const s = app.state;
      return { ok, version: s.version, current, galaxy: !!s.galaxy, mode: app.viewMode.value, notice: app.notice.value?.text ?? '', views: app.sim.alienDiplomacyViews(s).length };
    });
    check('a version-5 save (before Phase 7) loads: galaxy state built, view back to the star system', old.ok && old.version === old.current && old.galaxy && old.mode === 'system' && !/Could not/.test(old.notice), JSON.stringify(old));

    /* ---- graphics quality: presets switch the renderer and persist ---- */
    await rail(page, 'Game menu');
    await scrollTo(page, '.gx-settings');
    const q = [];
    for (const label of ['Medium', 'Auto', 'Low']) {
      await page.locator('.gx-setting [aria-label="Graphics quality"] button', { hasText: label }).click();
      await ui(page, 1500);
      q.push(await page.evaluate(() => { const app = window.__genesis; const i = app.renderer.qualityInfo(); let stored = null; try { stored = JSON.parse(localStorage.getItem('genesis.settings.v1')).quality; } catch {} return { pref: i.preference, level: i.level, bloom: i.postFx.bloom, glare: i.postFx.glare, reason: i.reason, stored, dom: document.querySelector('.gx-quality-info')?.getAttribute('data-level') }; }));
      if (label === 'Auto') await shot(page, '12-settings-quality.png');
    }
    check('quality presets switch the renderer (medium → auto → low), persist per viewer, and auto explains its choice',
      q[0].pref === 'medium' && q[0].level === 'medium' && q[0].stored === 'medium' && q[1].pref === 'auto' && q[1].stored === 'auto' && !!q[1].reason && q[1].dom === q[1].level && q[2].level === 'low' && q[2].glare === false && q[2].stored === 'low', JSON.stringify(q));

    check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  } catch (err) {
    check('galaxy run completed without exceptions', false, String(err && err.stack || err));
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
