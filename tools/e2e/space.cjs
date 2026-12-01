/**
 * End-to-end test for Phase 6 (space exploration) on the built game.
 *
 * Drives the real game in headless Chromium (window.__genesis = GameApp) and checks: the Space programme
 * panel (stage ladder from sim.spaceProgress); the mission planner shows exactly sim.missionPlan for a Mars
 * lander; launching it through the real button; time passes until arrival and the outcome / knowledge change;
 * an orbiter raises a body's knowledge; an infeasible mission lists its reasons with a disabled Launch button;
 * a lunar outpost (Lunar Base) grows over time and counts toward the population honestly; a pre-Phase-6 save
 * (state version 4) loads; future start: an interstellar probe to Alpha Centauri takes decades; no console errors.
 *
 *   npm run build && node tools/e2e/space.cjs      (E2E_URL=… to use a running server)
 *
 * Screenshots: test-output/space/ (deviceScaleFactor 1). Exit code 0 = all checks passed.
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'space');
const PORT = Number(process.env.E2E_PORT || 4323);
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

async function tab(page, id) {
  await page.locator(`.gx-panel.is-space .gx-tabs [data-tab="${id}"]`).click();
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

const MARS = 'sol:mars';
const MOON = 'sol:earth:moon';
const JUPITER = 'sol:jupiter';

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

    /* ---- modern start: the Space programme panel ---- */
    await newGame(page, 'modern');
    await settle(page);
    check('the rail has a "Space programme" section', (await page.locator('.gx-rail__btn[aria-label="Space programme"]').count()) === 1);
    await rail(page, 'Space programme');
    const lad = await page.evaluate(() => {
      const app = window.__genesis, s = app.state;
      const p = app.sim.spaceProgress(s, s.player.civId);
      const dom = [...document.querySelectorAll('.gx-sladder__step')].map((li) => li.getAttribute('data-reached'));
      return {
        dom, sim: p.stages.map((x) => (x.reached ? '1' : '0')), stage: p.stage, current: document.querySelector('.gx-sladder__step.is-current')?.getAttribute('data-stage') ?? null,
        next: document.querySelector('.gx-sladder__step.is-next')?.getAttribute('data-stage') ?? null, simNext: p.next?.def.stage ?? null,
        needs: document.querySelectorAll('.gx-sladder__step.is-next .gx-sladder__needs .gx-techlink').length,
        launched: s.space.missions.length,
      };
    });
    check('the progression ladder shows the 10 stages exactly as sim.spaceProgress (current and next marked, with what the next needs)',
      lad.dom.length === 10 && lad.dom.join() === lad.sim.join() && lad.current === String(lad.stage) && lad.next === String(lad.simNext) && lad.needs > 0, JSON.stringify(lad));
    check('nothing launches by itself at the start', lad.launched === 0);
    await shot(page, '01-programme.png');
    await scrollTo(page, '.gx-infra');
    await shot(page, '02-infrastructure.png');

    /* ---- planner: a Mars lander shows exactly sim.missionPlan ---- */
    await tab(page, 'plan');
    const ui1 = await planInUi(page, 'probe-lander', `sol|${MARS}`);
    const sim1 = await page.evaluate((mars) => {
      const app = window.__genesis, s = app.state;
      const p = app.sim.missionPlan(s, s.player.civId, 'probe-lander', { systemId: 'sol', bodyId: mars });
      return { cost: p.cost.treasury, chance: p.successChance, build: p.buildYears, launch: p.launchWindow.launchAge, travel: p.travelYears, arrive: p.arriveAge, feasible: p.feasible, expected: p.expected.text };
    }, MARS);
    const same = ['cost', 'chance', 'build', 'launch', 'travel', 'arrive'].every((k) => ui1.facts[k] && ui1.facts[k].value === sim1[k]);
    check('the planner shows exactly sim.missionPlan for a Mars lander (cost, chance, preparation, window, travel, arrival, outcomes)',
      same && ui1.target === `sol|${MARS}` && ui1.feasible === '1' && sim1.feasible && ui1.expected.join('|') === sim1.expected.join('|') && ui1.launchDisabled === false,
      JSON.stringify({ ui: ui1.facts, sim: sim1 }));
    check('the Mars transfer takes months (Hohmann) and the cost reads as money', sim1.travel > 0.5 && sim1.travel < 1 && /^¤[\d.]+[BT]$/.test(ui1.facts.cost.text) && /\d+%/.test(ui1.facts.chance.text), `${sim1.travel} y · ${ui1.facts.cost.text} · ${ui1.facts.chance.text}`);
    await shot(page, '03-planner-mars.png');

    /* ---- launch through the real button ---- */
    const before = await page.evaluate(() => { const s = window.__genesis.state; return { treasury: s.civs[s.player.civId].treasury, n: s.space.missions.length }; });
    await page.locator('.gx-plan__launch').click();
    await ui(page, 900);
    const after = await page.evaluate(() => {
      const s = window.__genesis.state, m = s.space.missions[s.space.missions.length - 1];
      return { treasury: s.civs[s.player.civId].treasury, n: s.space.missions.length, m: m && { id: m.id, type: m.type, status: m.status, cost: m.costPaid, target: m.target.bodyId },
        tab: document.querySelector('.gx-panel.is-space .gx-tabs [aria-selected="true"]')?.getAttribute('data-tab'), card: m ? !!document.querySelector(`.gx-mission[data-mission="${m.id}"]`) : false };
    });
    const landerId = after.m?.id;
    check('Launch starts a real mission: cost paid from the treasury, listed under active missions',
      after.n === before.n + 1 && after.m.type === 'probe-lander' && after.m.status === 'planned' && after.m.target === MARS && Math.abs(after.m.cost - sim1.cost) < 1 && Math.abs(before.treasury - after.treasury - sim1.cost) < sim1.cost * 1e-6 && after.tab === 'missions' && after.card,
      JSON.stringify({ before, after }));
    await shot(page, '04-mission-planned.png');

    /* ---- time passes: launch (a major "first" event with links), arrival, outcome ---- */
    await advanceUntil(page, `s.age >= s.space.missions.find((m) => m.id === ${landerId}).launchAge - 0.15`, 10, 0.05);
    await page.evaluate(() => { const app = window.__genesis; app.updateSettings({ pauseOnMajorEvent: true }); app.setSpeed(4); });
    await page.waitForFunction((id) => window.__genesis.majorEvents.value.some((e) => e.kind === 'space' && e.ref?.missionId === id) || window.__genesis.state.space.missions.find((m) => m.id === id).status === 'failed', landerId, { timeout: 120_000, polling: 250 });
    // Other major events of these years (technologies, eras) may be queued first: review them away.
    await page.evaluate((id) => {
      const app = window.__genesis;
      app.setSpeed(0);
      for (let q = app.majorEvents.value; q.length && !(q[0].kind === 'space' && q[0].ref?.missionId === id); q = app.majorEvents.value) app.dismissMajorEvent(q[0].id);
      app.setSpeed(0);
    }, landerId);
    await ui(page, 1200);
    const ev = await page.evaluate(() => ({ title: document.querySelector('#gx-major-title')?.textContent ?? '', mission: !!document.querySelector('.gx-major__mission'), world: document.querySelector('.gx-major__world')?.getAttribute('data-body') ?? null }));
    check('the first launch of a lander is a major event with links to the mission and the world', /First lander launched/.test(ev.title) && ev.mission && ev.world === MARS, JSON.stringify(ev));
    await shot(page, '05-first-launch-event.png');
    if (ev.mission) {
      await page.locator('.gx-major__mission').click();
      await ui(page, 800);
    }
    await dismissAll(page);
    const went = await page.evaluate(() => ({ open: document.querySelector('.gx-panel')?.classList.contains('is-space'), sel: window.__genesis.selectedMission.value }));
    check('"Mission" opens the Space programme on that mission', went.open && went.sel === landerId, JSON.stringify(went));

    const arr = await advanceUntil(page, `['arrived', 'completed', 'failed'].includes(s.space.missions.find((m) => m.id === ${landerId}).status)`, 6, 0.05);
    await ui(page, 800);
    const out = await page.evaluate(([id, mars]) => {
      const app = window.__genesis, s = app.state, m = s.space.missions.find((x) => x.id === id);
      const card = document.querySelector(`.gx-mission[data-mission="${id}"]`);
      return { status: m.status, outcome: m.outcome?.text ?? [], failure: m.failure, prospected: s.space.prospected[mars] !== undefined, arrivedAge: m.arriveAge, age: s.age,
        ui: [...(card?.querySelectorAll('.gx-outcome li') ?? [])].map((li) => li.textContent.trim()), uiFail: !!card?.querySelector('[data-failure]'),
        logged: s.log.filter((e) => e.kind === 'space' && e.ref?.missionId === id).map((e) => e.title) };
    }, [landerId, MARS]);
    if (out.status === 'failed') {
      check('a failed mission explains why (phase and cause) in its card', out.failure && out.failure.cause && out.uiFail, JSON.stringify(out));
    } else {
      check('the lander arrives at Mars about 9 months after launch: resources assayed, outcome shown in its card',
        arr.ok && out.prospected && out.outcome.length > 0 && out.ui.join('|') === out.outcome.join('|') && out.logged.some((t) => /arrived at Mars/.test(t)), JSON.stringify(out));
    }
    await shot(page, '06-mission-arrived.png');

    /* ---- an orbiter raises the stored knowledge of Jupiter (surveyed → explored) ---- */
    const k0 = await page.evaluate((j) => window.__genesis.sim.knowledgeLevel(window.__genesis.state, j), JUPITER);
    await tab(page, 'plan');
    const ui2 = await planInUi(page, 'probe-orbiter', `sol|${JUPITER}`);
    await page.locator('.gx-plan__launch').click();
    await ui(page, 600);
    const orbId = await page.evaluate(() => { const s = window.__genesis.state; const m = s.space.missions[s.space.missions.length - 1]; m.successChance = 1; return m.id; });
    const orb = await advanceUntil(page, `['arrived', 'completed', 'failed'].includes(s.space.missions.find((m) => m.id === ${orbId}).status)`, 12, 0.1);
    const k1 = await page.evaluate(([j, id]) => { const app = window.__genesis, s = app.state; return { k: app.sim.knowledgeLevel(s, j), outcome: s.space.missions.find((m) => m.id === id).outcome }; }, [JUPITER, orbId]);
    check('an orbiter (dice decided for the test) raises Jupiter from surveyed to explored, recorded in its outcome',
      ui2.feasible === '1' && orb.ok && k0 === 2 && k1.k === 3 && k1.outcome?.knowledge.some((x) => x.bodyId === JUPITER && x.from === 2 && x.to === 3), JSON.stringify({ k0, k1, travel: ui2.facts.travel }));

    /* ---- an infeasible mission lists its reasons; Launch stays disabled ---- */
    await tab(page, 'plan');
    const bad = await planInUi(page, 'survey-ship', `sol|${MARS}`);
    const badSim = await page.evaluate((mars) => { const app = window.__genesis, s = app.state; return app.sim.missionPlan(s, s.player.civId, 'survey-ship', { systemId: 'sol', bodyId: mars }).reasons; }, MARS);
    check('an infeasible mission (survey ship without fusion drive) shows every reason and a disabled Launch button',
      bad.feasible === '0' && bad.launchDisabled === true && bad.reasons.length === badSim.length && badSim.length > 0 && bad.reasons.join('|') === badSim.join('|'), JSON.stringify({ ui: bad.reasons, sim: badSim }));
    await shot(page, '07-infeasible.png');

    /* ---- satellites: deployed by a mission, drawn on the home world ---- */
    const sat = await page.evaluate(() => {
      const app = window.__genesis, s = app.state;
      const r = app.dispatch({ type: 'mission.launch', civId: s.player.civId, mission: 'satellite', target: { systemId: 'sol', bodyId: 'sol:earth' }, payload: 'comms-constellation' });
      const m = s.space.missions[s.space.missions.length - 1];
      m.successChance = 1;
      return { ok: r.ok, id: m.id };
    });
    await advanceUntil(page, `s.space.missions.find((m) => m.id === ${sat.id}).status === 'completed'`, 4, 0.1);
    await ui(page, 600);
    const satv = await page.evaluate(() => { const app = window.__genesis, s = app.state; return { units: app.sim.infrastructureViews(s, s.player.civId).find((v) => v.def.id === 'comms-constellation').units, drawn: app.visualOf('sol:earth').satellites ?? 0 }; });
    check('a satellite launch deploys a constellation that the renderer draws around Earth', sat.ok && satv.units === 1 && satv.drawn === 1, JSON.stringify(satv));

    /* ---- Planet panel: space section with "Plan mission here" ---- */
    await page.evaluate((mars) => window.__genesis.focusBody(mars), MARS);
    await rail(page, 'Planet');
    await scrollTo(page, '.gx-spacesec');
    const pp = await page.evaluate((mars) => ({ here: document.querySelector('.gx-plan-here')?.getAttribute('data-plan'), missions: document.querySelectorAll('.gx-spacesec .gx-mission').length }), MARS);
    check('the Planet panel of Mars has "Plan mission here" and lists the missions sent there', pp.here === MARS && pp.missions >= 1, JSON.stringify(pp));
    await shot(page, '08-planet-space-section.png');
    await page.locator('.gx-plan-here').click();
    await ui(page, 700);
    const ph = await page.evaluate(() => ({ target: document.querySelector('.gx-planner')?.getAttribute('data-target'), open: document.querySelector('.gx-panel')?.classList.contains('is-space') }));
    check('"Plan mission here" opens the planner on Mars', ph.open && ph.target === `sol|${MARS}`, JSON.stringify(ph));

    /* ---- exploration interface ---- */
    await tab(page, 'explore');
    const ex = await page.evaluate(() => {
      const app = window.__genesis, s = app.state, v = app.sim.explorationView(s);
      return { sys: document.querySelectorAll('.gx-xsys li').length, simSys: v.systems.length, sugg: document.querySelectorAll('.gx-suggest li').length, simSugg: v.suggestions.length,
        disc: document.querySelectorAll('[aria-label="Discovered worlds"] li').length, simDisc: v.discovered.length, anoms: document.querySelectorAll('.gx-anoms .gx-anom').length, simAnoms: v.anomalies.length };
    });
    check('the exploration tab lists the known systems, advisor suggestions, anomalies and discovered worlds from sim.explorationView',
      ex.sys === ex.simSys && ex.sugg === ex.simSugg && ex.anoms === ex.simAnoms && ex.disc === Math.min(30, ex.simDisc) && ex.simSys > 1, JSON.stringify(ex));
    await shot(page, '09-exploration.png');
    if (ex.anoms > 0) {
      await page.locator('.gx-anom__head').first().click();
      await ui(page, 500);
      await scrollTo(page, '.gx-anoms');
      await shot(page, '10-anomaly.png');
    }
    // An anomaly at another star: "Plan investigation" opens the planner on THAT place (never a silent swap to a Sol target).
    const far = await page.evaluate(() => { const app = window.__genesis, s = app.state; const a = app.sim.anomalyViews(s).find((x) => x.systemId !== 'sol' && x.investigate); return a && { id: a.id, key: `${a.systemId}|${a.bodyId ?? ''}`, types: a.investigate.missionTypes }; });
    if (far) {
      const head = page.locator(`.gx-anom[data-anomaly="${far.id}"] .gx-anom__head`);
      if (!(await page.locator(`.gx-anom[data-anomaly="${far.id}"].is-open`).count())) await head.click();
      await ui(page, 400);
      await page.locator(`[data-investigate="${far.id}"]`).click();
      await ui(page, 800);
      const pl = await page.evaluate(() => ({ target: document.querySelector('.gx-planner')?.getAttribute('data-target'), type: document.querySelector('.gx-planner')?.getAttribute('data-type'),
        feasible: document.querySelector('.gx-plan [data-feasible]')?.getAttribute('data-feasible'), reasons: [...document.querySelectorAll('.gx-reasons li')].map((x) => x.textContent) }));
      check('"Plan investigation" on an anomaly at another star plans for that place with an interstellar type (probe or, Phase 7, survey ship) (and says why it cannot launch yet)',
        pl.target === far.key && far.types.includes('interstellar-probe') && far.types.every((t) => t === 'interstellar-probe' || t === 'survey-ship') && far.types.includes(pl.type) && pl.feasible === '0' && pl.reasons.length > 0, JSON.stringify({ far, pl }));
      await tab(page, 'explore');
    }

    /* ---- Lunar Base: the outpost is founded, grows, counts toward the population ---- */
    await page.evaluate(() => { const app = window.__genesis, s = app.state, c = s.civs[s.player.civId]; app.dispatch({ type: 'research.queue', civId: c.id, queue: ['reusable-rockets', 'agi', 'lunar-base'].filter((t) => !c.research.completed.includes(t)) }); });
    const lb = await advanceUntil(page, `s.space.settlements.some((x) => x.bodyId === '${MOON}' && x.status === 'active')`, 120, 0.5);
    const pop0 = await page.evaluate((moon) => { const app = window.__genesis, s = app.state; const v = app.sim.settlementViews(s).find((x) => x.bodyId === moon); return v && { id: v.id, pop: v.population, name: v.name, origin: v.originText }; }, MOON);
    await advanceUntil(page, 'false', 12, 0.5);
    const pop1 = await page.evaluate((moon) => {
      const app = window.__genesis, s = app.state, v = app.sim.settlementViews(s).find((x) => x.bodyId === moon), sp = app.sim.populationSplit(s, s.player.civId);
      return { pop: v.population, split: sp, home: s.civs[s.player.civId].population, lights: app.visualOf(moon).colonyLights ?? 0, domes: app.visualOf(moon).colonyDomes ?? 0 };
    }, MOON);
    check('researching Lunar Base founds an outpost on the Moon', lb.ok && pop0 && /Lunar Base/.test(pop0.name), JSON.stringify({ lb, pop0 }));
    check('the outpost population grows over time and counts honestly (home + off-world = total)',
      pop0 && pop1.pop > pop0.pop && pop1.split.offWorld === pop1.pop && pop1.split.home === pop1.home && Math.abs(pop1.split.total - pop1.home - pop1.pop) < 1, JSON.stringify({ pop0, pop1 }));
    check('the Moon outpost is drawn (colony lights and sealed domes)', pop1.lights > 0 && pop1.domes > 0, JSON.stringify(pop1));
    await page.evaluate((moon) => { window.__genesis.focusBody(moon); }, MOON);
    await rail(page, 'Planet');
    await scrollTo(page, '.gx-settle');
    const st = await page.evaluate(() => ({ card: document.querySelector('.gx-settle')?.getAttribute('data-population'), supply: document.querySelectorAll('.gx-settle__supply button').length }));
    await page.locator('.gx-settle__supply [data-supply="high"]').click();
    await ui(page, 500);
    const sup = await page.evaluate((id) => window.__genesis.state.space.settlements.find((x) => x.id === id).supply, pop0?.id);
    check('the Planet panel shows the settlement and its supply priority is a real command', Number(st.card) === Math.round(pop1.pop) && st.supply === 3 && sup === 'high', JSON.stringify({ st, sup }));
    await shot(page, '11-moon-settlement-panel.png');
    await page.evaluate(() => { document.querySelector('.gx-panel .gx-btn[aria-label="Close panel"]')?.click(); });
    await settle(page);
    await shot(page, '12-moon-outpost-3d.png');

    /* ---- a save from before Phase 6 (state version 4) loads ---- */
    const old = await page.evaluate(() => {
      const app = window.__genesis;
      const env = JSON.parse(app.saves.exportText(app.state, { speed: 0, playtimeSec: 1, camera: null }, 'v4'));
      const st = JSON.parse(env.state);
      const current = st.version; // the save format of this build (an export of the running game)
      st.version = 4;
      delete st.space;
      for (const id in st.civs) if (st.civs[id].ext) delete st.civs[id].ext.space;
      st.log = st.log.filter((e) => e.kind !== 'space');
      env.state = JSON.stringify(st);
      const ok = app.importSave(JSON.stringify(env));
      const s = app.state;
      return { ok, version: s.version, current, space: !!s.space, outposts: s.space.settlements.filter((x) => x.status === 'active').map((x) => x.name), notice: app.notice.value?.text ?? '' };
    });
    check('a version-4 save (before Phase 6) loads: space state built, the Lunar Base outpost restored from its technology',
      old.ok && old.version === old.current && old.space && old.outposts.includes('Lunar Base') && !/Could not/.test(old.notice), JSON.stringify(old));

    /* ---- future start: an interstellar probe to Alpha Centauri takes decades ---- */
    await newGame(page, 'future');
    await settle(page);
    await page.evaluate(() => { const app = window.__genesis, s = app.state, c = s.civs[s.player.civId]; app.dispatch({ type: 'research.queue', civId: c.id, queue: ['antimatter', 'interstellar-probes'].filter((t) => !c.research.completed.includes(t)) }); });
    const ip = await advanceUntil(page, `s.civs[s.player.civId].research.completed.includes('interstellar-probes')`, 2000, 2);
    await dismissAll(page);
    await page.evaluate(() => { const app = window.__genesis; app.dispatch({ type: 'research.select', civId: app.state.player.civId, techId: null }); });
    await rail(page, 'Space programme');
    await tab(page, 'plan');
    const ui3 = await planInUi(page, 'interstellar-probe', 'alpha-centauri-a|');
    const sim3 = await page.evaluate(() => { const app = window.__genesis, s = app.state; const p = app.sim.missionPlan(s, s.player.civId, 'interstellar-probe', { systemId: 'alpha-centauri-a', bodyId: null }); return { travel: p.travelYears, feasible: p.feasible, reasons: p.reasons }; });
    check('future start: once Interstellar Probes is researched, a probe to Alpha Centauri is feasible and takes decades',
      ip.ok && ui3.feasible === '1' && ui3.facts.travel.value === sim3.travel && sim3.travel >= 10 && sim3.travel < 100 && /years/.test(ui3.facts.travel.text), JSON.stringify({ years: ip.years, ui: ui3.facts.travel, sim3 }));
    await shot(page, '13-interstellar-plan.png');
    await page.locator('.gx-plan__launch').click();
    await ui(page, 800);
    const pr = await page.evaluate(() => { const s = window.__genesis.state; const m = s.space.missions[s.space.missions.length - 1]; return { type: m.type, eta: m.arriveAge - s.age, sys: m.target.systemId }; });
    check('the interstellar probe is under way with an ETA of decades', pr.type === 'interstellar-probe' && pr.sys === 'alpha-centauri-a' && pr.eta > 10 && pr.eta < 120, JSON.stringify(pr));
    await shot(page, '14-interstellar-mission.png');
    await advanceUntil(page, 's.space.missions[s.space.missions.length - 1].status === "in-transit"', 12, 0.1);
    await page.evaluate(() => { document.querySelector('.gx-panel .gx-btn[aria-label="Close panel"]')?.click(); window.__genesis.zoomToLevel('system'); });
    await settle(page);
    const craft = await page.evaluate(() => window.__genesis.sim.spaceVisual(window.__genesis.state, 'sol').crafts.map((c) => `${c.kind}:${c.status}`));
    check('the renderer receives the craft in flight (sim.spaceVisual)', craft.some((c) => c.startsWith('interstellar')), JSON.stringify(craft));
    await shot(page, '15-system-traffic.png');

    check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  } catch (err) {
    check('space run completed without exceptions', false, String(err && err.stack || err));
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
