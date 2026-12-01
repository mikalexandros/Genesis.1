/**
 * End-to-end test for Phase 5 (alien life) on the built game.
 *
 * Drives the real game in headless Chromium (window.__genesis = GameApp), default seed, and checks:
 * the first biosignature arrives as a major event with a link to the world; technosignatures stay
 * hidden without the technology and appear once it is researched, light-delayed; the Planet panel's
 * Life section and the Life & species panel show exactly the sim views; the targeted search decodes
 * a civilization (portrait, characteristics, suitability for its profile); an alien civilization evolves
 * and the player sees the change only after the light-travel time; a ruined world (future start, seed
 * "h"); no life early in the universe; save/load keeps alien civilizations; no console errors.
 *
 *   npm run build && node tools/e2e/life.cjs      (E2E_URL=… to use a running server)
 *
 * Screenshots: test-output/life/ (deviceScaleFactor 1). Exit code 0 = all checks passed.
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'life');
const PORT = Number(process.env.E2E_PORT || 4322);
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

async function closePanel(page) {
  await page.evaluate(() => { document.querySelector('.gx-panel .gx-btn[aria-label="Close panel"]')?.click(); });
  await ui(page, 400);
}

async function newGame(page, scenarioId, seed) {
  await page.evaluate(([id, sd]) => {
    const app = window.__genesis;
    if (app.state) app.quitToMenu();
    app.newGame(sd ? { scenarioId: id, seed: sd } : { scenarioId: id });
    app.setSpeed(0);
  }, [scenarioId, seed ?? null]);
  await ui(page);
}

/** Advance the real sim in `step`-year steps until `until` (a function body over app, s) holds or `max` years pass. */
async function advanceUntil(page, until, max, step = 1) {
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

const AC = 'alpha-centauri-a:f';
const CYG = '61-cygni-b:d';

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

    /* ---- early universe: no life; Big Bang not playable; prehistoric start detects nothing ---- */
    const early = await page.evaluate(() => {
      const app = window.__genesis;
      const s = JSON.parse(JSON.stringify(app.sim.createGame({ scenarioId: 'modern' })));
      s.age = 5e8;
      const st = app.sim.lifeStats(s, { sampleSize: 60 });
      return { withLife: st.systemsWithLife, none: st.byStage.find((r) => r.stage === 'none').share, bigbang: app.sim.scenarios.find((x) => x.id === 'bigbang')?.available ?? null };
    });
    check('500 million years after the Big Bang no sampled system has life', early.withLife === 0 && early.none === 1, JSON.stringify(early));
    await page.evaluate(() => window.__genesis.newGame({ scenarioId: 'bigbang' }));
    await ui(page, 400);
    const bb = await page.evaluate(() => ({ state: !!window.__genesis.state, notice: window.__genesis.notice.value?.text ?? '' }));
    check('the Big Bang start is not playable (no game, an explanation instead)', early.bigbang === false && !bb.state && /not playable/.test(bb.notice), JSON.stringify(bb));
    await newGame(page, 'prehistoric');
    const pre = await advanceUntil(page, 'false', 60, 2);
    const preView = await page.evaluate(([ac, cyg]) => {
      const app = window.__genesis, s = app.state;
      return { finds: app.sim.discoveries(s).length, civs: app.sim.alienCivViews(s).length, ac: app.sim.lifeView(s, ac).stage, mega: app.sim.observedVisual(s, cyg).megastructure ?? null, truth: Object.keys(s.life.civs).length };
    }, [AC, CYG]);
    check('prehistoric start: alien civilizations exist in the model but nothing is detectable', preView.finds === 0 && preView.civs === 0 && preView.ac === null && preView.mega === null, JSON.stringify({ ...preView, years: pre.years }));

    /* ---- modern start, default seed: the first biosignature arrives as a major event ---- */
    await newGame(page, 'modern');
    await settle(page);
    check('the rail has a "Life & species" section', (await page.locator('.gx-rail__btn[aria-label="Life & species"]').count()) === 1);
    await page.evaluate(() => window.__genesis.setSpeed(1));
    await page.waitForFunction(() => window.__genesis.majorEvents.value.some((e) => e.kind === 'discovery'), null, { timeout: 180_000, polling: 250 });
    await page.evaluate(() => window.__genesis.setSpeed(0));
    await ui(page, 1200);
    const modal = await page.evaluate(() => ({
      title: document.querySelector('#gx-major-title')?.textContent ?? '',
      world: document.querySelector('.gx-major__world')?.getAttribute('data-body') ?? null,
      events: window.__genesis.majorEvents.value.filter((e) => e.kind === 'discovery').map((e) => e.title),
      logged: window.__genesis.state.log.filter((e) => e.kind === 'discovery').length,
    }));
    check('"Biosignature detected on Alpha Centauri A f" is a major event with a link to the world',
      /Biosignature detected on Alpha Centauri A f/.test(modal.title) && modal.world === AC, JSON.stringify(modal));
    await shot(page, '01-discovery-event.png');
    await page.locator('.gx-major__world').click();
    await ui(page, 800);
    await page.evaluate(() => { const app = window.__genesis; for (const e of [...app.majorEvents.value]) app.dismissMajorEvent(e.id); app.setSpeed(0); });
    const went = await page.evaluate(() => ({ viewed: window.__genesis.viewedSystem.value, sel: window.__genesis.selection.value }));
    check('"Show world" switches the 3D view to the world', went.viewed === 'alpha-centauri-a' && went.sel === AC, JSON.stringify(went));
    const once = await page.evaluate(() => {
      const app = window.__genesis, s = app.state;
      app.sim.advance(s, 4);
      return { finds: s.life.discoveries.length, logged: s.log.filter((e) => e.kind === 'discovery').length };
    });
    check('each discovery is recorded and announced once', once.finds === once.logged && once.finds === 2, JSON.stringify(once));

    /* ---- honest gating at the modern start ---- */
    const gate = await page.evaluate(([ac, cyg]) => {
      const app = window.__genesis, s = app.state;
      const finds = app.sim.discoveries(s);
      return {
        cats: [...new Set(finds.map((d) => d.category))], bodies: [...new Set(finds.map((d) => d.bodyId))],
        civs: app.sim.alienCivViews(s).length, species: app.sim.speciesViews(s).length,
        truth: Object.values(s.life.civs).map((c) => `${c.id}:${c.stage}`),
        cyg: app.sim.lifeView(s, cyg).stage, cygMega: app.sim.observedVisual(s, cyg).megastructure ?? null,
        acLights: app.sim.observedVisual(s, ac).cityLights, acStage: app.sim.lifeView(s, ac).stage,
      };
    }, [AC, CYG]);
    check('modern start: only Alpha Centauri A f biosignatures are known; both civilizations stay hidden without the technology',
      gate.cats.join() === 'biosignature' && gate.bodies.join() === AC && gate.civs === 0 && gate.species === 0 && gate.cyg === null && gate.cygMega === null && !gate.acLights && gate.acStage === 'land'
      && gate.truth.includes(`alien:${CYG}:spacefaring`) && gate.truth.includes(`alien:${AC}:industrial`), JSON.stringify(gate));

    /* ---- Planet panel: Life section equals the sim view ---- */
    await settle(page);
    await rail(page, 'Planet');
    await scrollTo(page, '.gx-life');
    const sec = await page.evaluate((ac) => {
      const app = window.__genesis, lv = app.sim.lifeView(app.state, ac);
      const el = document.querySelector('.gx-life');
      return {
        ok: !!el,
        stage: el?.querySelector('[data-life-stage]')?.getAttribute('data-life-stage'), view: lv.stage,
        observed: Number(el?.querySelector('.gx-life__epoch')?.getAttribute('data-observed-age')), viewObserved: lv.observedAge,
        current: el?.querySelector('.gx-ladder__step.is-current')?.getAttribute('data-index'), index: lv.stageIndex,
        next: el?.querySelectorAll('[data-unknown="life-next"]').length, viewNext: lv.next.length,
        techs: [...(el?.querySelectorAll('[data-unknown="life-next"] .gx-techlink') ?? [])].map((t) => t.getAttribute('data-tech')),
        finds: el?.querySelectorAll('.gx-life__finds li').length, viewFinds: app.sim.discoveries(app.state).filter((d) => d.bodyId === ac).length,
      };
    }, AC);
    check('Planet panel Life section shows the observed stage, epoch, detections and what would reveal more (= sim.lifeView)',
      sec.ok && sec.stage === sec.view && Math.abs(sec.observed - sec.viewObserved) < 1e-3 && sec.current === String(sec.index) && sec.next === sec.viewNext && sec.techs.includes('radio-arrays') && sec.finds === sec.viewFinds, JSON.stringify(sec));
    await shot(page, '02-planet-life-section.png');

    /* ---- research the detection technologies: technosignatures, light-delayed ---- */
    await page.evaluate(() => {
      const app = window.__genesis, civ = app.sim.playerCiv(app.state);
      app.dispatch({ type: 'research.queue', civId: civ.id, queue: ['radio-arrays', 'waste-heat-surveys', 'technosignature-spectroscopy'] });
    });
    const tech = await advanceUntil(page, `app.sim.discoveries(s).some((d) => d.bodyId === '${CYG}' && d.kind === 'megastructure')`, 60);
    const techno = await page.evaluate(([ac, cyg]) => {
      const app = window.__genesis, s = app.state;
      const finds = app.sim.discoveries(s);
      const delayOk = finds.every((d) => Math.abs(d.detectedAt - d.distanceLy - d.emittedAge) < 1e-3);
      const civs = app.sim.alienCivViews(s);
      const v = Object.fromEntries(civs.map((c) => [c.homeBodyId, { stage: c.stage, cmp: c.comparedToPlayer, epochOk: Math.abs(s.age - c.distanceLy - c.observedAge) < 1e-3, pop: c.population }]));
      const trail = s.life.civs[`alien:${ac}`].trail;
      const sample = [...trail].reverse().find((t) => t.age <= app.sim.alienCivView(s, `alien:${ac}`).observedAge + 1e-9);
      return { kinds: finds.map((d) => `${d.bodyId.split(':')[0]}:${d.kind}`), delayOk, v, acSample: sample?.stage, mega: app.sim.observedVisual(s, cyg).megastructure ?? null };
    }, [AC, CYG]);
    check('radio arrays reveal both civilizations; waste-heat surveys the Dyson swarm (within 60 years of research)',
      tech.ok && techno.kinds.some((k) => k === '61-cygni-b:beacon') && techno.kinds.some((k) => k === 'alpha-centauri-a:radio-leakage') && techno.mega === 'dyson-swarm', `${tech.years} y; ${techno.kinds.join(', ')}; mega ${techno.mega}`);
    check('every detection is of light that left the world distanceLy years earlier', techno.delayOk);
    check('civilizations are seen as they were distanceLy years ago (observedAge = age − d, stage = that epoch\'s)',
      techno.v[CYG]?.epochOk && techno.v[AC]?.epochOk && techno.v[AC].stage === techno.acSample, JSON.stringify(techno.v) + ' sample ' + techno.acSample);
    check('61 Cygni B d is older and more advanced than humanity; Alpha Centauri A f is industrial', techno.v[CYG]?.stage === 'spacefaring' && techno.v[CYG].cmp > 0 && techno.v[AC]?.stage === 'industrial', JSON.stringify(techno.v));
    check('undecoded civilizations show unknown population', techno.v[CYG]?.pop === null && techno.v[AC]?.pop === null);

    /* ---- Life & species panel ---- */
    await closePanel(page);
    await rail(page, 'Life & species');
    const disc = await page.evaluate(() => {
      const app = window.__genesis;
      return { shown: [...document.querySelectorAll('.gx-find')].map((e) => Number(e.getAttribute('data-discovery'))), view: app.sim.discoveries(app.state).map((d) => d.id) };
    });
    check('Discoveries list = sim.discoveries (newest first)', disc.shown.length > 0 && JSON.stringify(disc.shown) === JSON.stringify(disc.view), JSON.stringify(disc));
    await shot(page, '03-life-discoveries.png');
    await page.locator('.gx-tabs button[data-tab="civs"]').click();
    await page.evaluate((cyg) => window.__genesis.selectAlienCiv(`alien:${cyg}`), CYG);
    await ui(page);
    const cards = await page.evaluate(() => {
      const app = window.__genesis;
      const views = app.sim.alienCivViews(app.state);
      const els = [...document.querySelectorAll('.gx-acv')];
      const facts = Object.fromEntries([...document.querySelectorAll('.gx-acv.is-open .gx-fact')].map((f) => [f.querySelector('dt').textContent, f.querySelector('dd').textContent]));
      return {
        n: els.length, views: views.length,
        match: els.every((e, i) => e.getAttribute('data-civ') === views[i].id && e.getAttribute('data-stage') === views[i].stage && Math.abs(Number(e.getAttribute('data-observed-age')) - views[i].observedAge) < 1e-3),
        population: facts['Population'], stage: facts['Observed stage'],
      };
    });
    check('Civilization cards = sim.alienCivViews (stage, observed epoch); unknowns say "Unknown"', cards.n === cards.views && cards.match && cards.population === 'Unknown' && cards.stage === 'Spacefaring civilization', JSON.stringify(cards));
    await shot(page, '04-civ-observed.png');

    /* ---- targeted search programme decodes 61 Cygni B d ---- */
    await page.locator('.gx-tabs button[data-tab="discoveries"]').click();
    await ui(page);
    await page.selectOption('#gx-prog-target', '61-cygni-b');
    await ui(page);
    const prog = await page.evaluate(() => window.__genesis.state.life.programme);
    check('the search programme control sends life.observe', prog?.systemId === '61-cygni-b', JSON.stringify(prog));
    const dec = await advanceUntil(page, `app.sim.speciesView(s, 'species:${CYG}')?.insight === 'decoded'`, 20);
    check('targeted listening decodes the beacon within 20 years', dec.ok, `${dec.years} y`);
    await page.locator('.gx-tabs button[data-tab="species"]').click();
    await page.evaluate((cyg) => window.__genesis.selectSpecies(`species:${cyg}`), CYG);
    await ui(page);
    const sp = await page.evaluate((cyg) => {
      const app = window.__genesis, s = app.state;
      const v = app.sim.speciesView(s, `species:${cyg}`);
      const card = document.querySelector(`.gx-species[data-species="species:${cyg}"]`);
      const svg = card?.querySelector('svg.gx-portrait');
      const facts = Object.fromEntries([...(card?.querySelectorAll('.gx-species__body > .gx-facts .gx-fact') ?? [])].map((f) => [f.querySelector('dt').textContent, f.querySelector('dd').textContent]));
      const scores = [...(card?.querySelectorAll('.gx-suit__score') ?? [])].map((e) => e.getAttribute('data-score'));
      const home = v.profile ? app.sim.suitabilityView(s, v.homeBodyId, { profile: v.profile, civId: null }).score : null;
      const earth = v.profile ? app.sim.suitabilityView(s, s.player.homeBodyId, { profile: v.profile, civId: null }).score : null;
      return {
        name: v.name, insight: card?.getAttribute('data-insight'), title: card?.querySelector('.gx-species__titles strong')?.textContent,
        plan: svg?.getAttribute('data-plan'), viewPlan: v.bodyPlan, seed: svg?.getAttribute('data-seed'), viewSeed: v.portrait?.seed,
        parts: svg ? svg.querySelectorAll('path, ellipse, circle').length : 0,
        lifespanOk: facts['Lifespan'] !== 'Unknown' && facts['Social structure'] !== 'Unknown' && facts['Communication'] !== 'Unknown',
        scores, home, earth, profile: !!v.profile,
      };
    }, CYG);
    check('decoded species card: name, procedural portrait of its body plan, characteristics',
      sp.name && sp.insight === 'decoded' && sp.title.includes(sp.name) && sp.plan === sp.viewPlan && String(sp.viewSeed) === sp.seed && sp.parts > 10 && sp.lifespanOk, JSON.stringify(sp));
    check('a species whose home world is not surveyed shows its environmental needs as unknown', sp.profile || sp.scores.length === 0, JSON.stringify(sp.scores));
    await scrollTo(page, '.gx-species.is-open');
    await shot(page, '05-species-decoded.png');
    await page.evaluate((ac) => window.__genesis.selectSpecies(`species:${ac}`), AC);
    await ui(page);
    const su = await page.evaluate((ac) => {
      const app = window.__genesis, s = app.state;
      const v = app.sim.speciesView(s, `species:${ac}`);
      const card = document.querySelector(`.gx-species[data-species="species:${ac}"]`);
      const scores = [...(card?.querySelectorAll('.gx-suit__score') ?? [])].map((e) => e.getAttribute('data-score'));
      const home = v?.profile ? app.sim.suitabilityView(s, v.homeBodyId, { profile: v.profile, civId: null }).score : null;
      const earth = v?.profile ? app.sim.suitabilityView(s, s.player.homeBodyId, { profile: v.profile, civId: null }).score : null;
      return { insight: v?.insight, profile: !!v?.profile, portrait: !!card?.querySelector('svg.gx-portrait'), unknownPic: !!card?.querySelector('.gx-portrait.is-unknown'), leak: card?.textContent.includes('Siariathe') ?? null, scores, home, earth };
    }, AC);
    check('species suitability (home world and Earth, rated with their profile) = sim.suitabilityView',
      su.profile && su.scores.length === 2 && Number(su.scores[0]) === su.home && Number(su.scores[1]) === su.earth && su.home > su.earth, JSON.stringify(su));
    check('an undecoded species has no invented portrait or name', su.insight === 'detected' && !su.portrait && su.unknownPic && su.leak === false, JSON.stringify(su));
    await scrollTo(page, '.gx-species.is-open .gx-suit');
    await shot(page, '06-species-suitability.png');

    await page.locator('.gx-tabs button[data-tab="civs"]').click();
    await page.evaluate((cyg) => window.__genesis.selectAlienCiv(`alien:${cyg}`), CYG);
    await ui(page);
    const hist = await page.evaluate((cyg) => {
      const app = window.__genesis, v = app.sim.alienCivView(app.state, `alien:${cyg}`);
      const card = document.querySelector('.gx-acv.is-open');
      const facts = Object.fromEntries([...card.querySelectorAll('.gx-fact')].map((f) => [f.querySelector('dt').textContent, f.querySelector('dd').textContent]));
      return { shown: card.querySelectorAll('.gx-acv__history li').length, view: v.milestones.length, pop: facts['Population'], viewPop: v.population, name: card.querySelector('.gx-species__titles strong').textContent, viewName: v.name };
    }, CYG);
    check('decoded civilization: name, population and the observed history timeline (= sim view)', hist.view > 0 && hist.shown === hist.view && hist.pop !== 'Unknown' && hist.viewPop > 0 && hist.name === hist.viewName, JSON.stringify(hist));
    await scrollTo(page, '.gx-acv.is-open .gx-acv__history');
    await shot(page, '07-civ-history.png');

    /* ---- galaxy statistics (a labelled sample) ---- */
    await page.locator('.gx-tabs button[data-tab="galaxy"]').click();
    await ui(page, 1500);
    const gal = await page.evaluate(() => {
      const app = window.__genesis, st = app.sim.lifeStats(app.state);
      const note = document.querySelector('.gx-life__sample')?.textContent ?? '';
      const bars = Object.fromEntries([...document.querySelectorAll('.gx-lifebars li')].map((li) => [li.getAttribute('data-stage'), Number(li.getAttribute('data-count'))]));
      return { noteOk: note.includes(st.note) && /Estimate/.test(note), barsOk: st.byStage.every((r) => bars[r.stage] === r.count), n: st.sampleSystems };
    });
    check('Galaxy statistics are labelled as a sample estimate and equal sim.lifeStats', gal.noteOk && gal.barsOk && gal.n > 0, JSON.stringify(gal));
    await shot(page, '08-galaxy-stats.png');

    /* ---- 3D: the Dyson swarm of 61 Cygni B ---- */
    await closePanel(page);
    await page.evaluate((cyg) => window.__genesis.focusBody(cyg), CYG);
    await ui(page, 1500);
    await settle(page);
    await page.evaluate(() => window.__genesis.zoomToLevel('system'));
    await ui(page, 1500);
    await settle(page);
    await shot(page, '09-61cyg-system.png');
    // Close to the star: the Dyson swarm (drawn by the renderer from the observed visual) dims and surrounds it.
    await page.evaluate(() => { const app = window.__genesis; app.focusBody(app.sim.system(app.state, '61-cygni-b').star.id); });
    await ui(page, 1500);
    await settle(page);
    const vis = await page.evaluate((cyg) => ({ viewed: window.__genesis.viewedSystem.value, mega: window.__genesis.sim.observedVisual(window.__genesis.state, cyg).megastructure }), CYG);
    check('61 Cygni B is shown in 3D with its observed megastructure', vis.viewed === '61-cygni-b' && vis.mega === 'dyson-swarm', JSON.stringify(vis));
    await shot(page, '10-61cyg-dyson-swarm.png');

    /* ---- save / load keeps alien civilizations ---- */
    const saved = await page.evaluate(() => {
      const app = window.__genesis;
      const before = { life: JSON.stringify(app.state.life), civs: JSON.stringify(app.sim.alienCivViews(app.state)), n: Object.keys(app.state.life.civs).length };
      const meta = app.saveGame('e2e-life', 'e2e life');
      const ok = app.loadGame(meta.slot);
      return { ok, same: JSON.stringify(app.state.life) === before.life, views: JSON.stringify(app.sim.alienCivViews(app.state)) === before.civs, sel: [app.selectedSpecies.value, app.selectedAlienCiv.value], n: Object.keys(app.state.life.civs).length, n0: before.n };
    });
    check('save / load keeps alien civilizations, discoveries and decoding; selection is reset', saved.ok && saved.same && saved.views && saved.n >= 2 && saved.n === saved.n0 && saved.sel[0] === null && saved.sel[1] === null, JSON.stringify(saved));

    /* ---- an alien civilization evolves; we see it only after the light-travel time ---- */
    const evo = await page.evaluate((ac) => {
      const app = window.__genesis, s = app.state, id = `alien:${ac}`;
      const e0 = s.life.civs[id].energyW;
      let y = 0;
      while (y < 1200 && s.life.civs[id].stage === 'industrial') { app.sim.advance(s, 1); y++; }
      const truth = s.life.civs[id].stage;
      const m = s.life.civs[id].milestones.find((x) => x.kind === 'stage' && x.stage === truth);
      const d = app.sim.alienCivView(s, id).distanceLy;
      const seenEarly = { age: s.age, stage: app.sim.alienCivView(s, id).stage, lag: s.age - (m ? m.age : NaN) };
      let k = 0;
      while (k < 30 && app.sim.alienCivView(s, id).stage !== truth) { app.sim.advance(s, 0.5); k += 0.5; }
      const seen = app.sim.alienCivView(s, id);
      app.tick.value++;
      return { years: y, truth, d, mAge: m?.age ?? null, seenEarly, seenAt: s.age, seenStage: seen.stage, seenAfter: m ? s.age - m.age : null, e0, e1: s.life.civs[id].energyW, seenEnergy: seen.energyW };
    }, AC);
    check('Alpha Centauri A f develops over time (its stage advances, energy use grows)', evo.truth !== 'industrial' && evo.e1 > evo.e0 && evo.seenEnergy !== null, JSON.stringify(evo));
    check('the new stage is not visible before its light arrives, and visible soon after',
      evo.seenEarly.lag < evo.d && evo.seenEarly.stage === 'industrial' && evo.seenStage === evo.truth && evo.seenAfter >= evo.d - 1e-6 && evo.seenAfter <= evo.d + 2.5, JSON.stringify(evo));
    await rail(page, 'Life & species');
    await page.locator('.gx-tabs button[data-tab="civs"]').click();
    await page.evaluate((ac) => window.__genesis.selectAlienCiv(`alien:${ac}`), AC);
    await ui(page);
    const acCard = await page.evaluate((ac) => document.querySelector(`.gx-acv[data-civ="alien:${ac}"]`)?.getAttribute('data-stage'), AC);
    check('the Life panel shows the newly observed stage', acCard === evo.seenStage, `${acCard}`);
    await shot(page, '11-civ-evolved.png');
    await closePanel(page);

    /* ---- a ruined world (future start, seed "h": Alpha Centauri B e) ---- */
    await newGame(page, 'future', 'h');
    const ruin = await advanceUntil(page, `app.sim.discoveries(s).some((d) => d.kind === 'ruins')`, 6);
    const rv = await page.evaluate(() => {
      const app = window.__genesis, s = app.state;
      const d = app.sim.discoveries(s).find((x) => x.kind === 'ruins');
      if (!d) return null;
      const lv = app.sim.lifeView(s, d.bodyId);
      const civ = d.civId ? app.sim.alienCivView(s, d.civId) : null;
      return { body: d.bodyId, ruins: lv.ruins, stage: lv.stage, vis: app.sim.observedVisual(s, d.bodyId).ruins ?? 0, lights: app.sim.observedVisual(s, d.bodyId).cityLights, civStage: civ?.stage ?? null };
    });
    check('a dead civilization left ruins that are detected and drawn (no lights)', ruin.ok && rv && rv.ruins && (rv.stage === 'extinct' || rv.stage === 'abandoned') && rv.vis > 0 && !rv.lights && rv.civStage === rv.stage, JSON.stringify(rv));
    if (rv) {
      await page.evaluate((b) => { const app = window.__genesis; for (const e of [...app.majorEvents.value]) app.dismissMajorEvent(e.id); app.focusBody(b); }, rv.body);
      await ui(page, 1500);
      await settle(page);
      await shot(page, '12-ruined-world.png');
      await rail(page, 'Planet');
      await scrollTo(page, '.gx-life');
      const pr = await page.evaluate(() => ({ ruins: !!document.querySelector('.gx-life__ruins'), post: !!document.querySelector('.gx-ladder__step.is-post'), stage: document.querySelector('.gx-life [data-life-stage]')?.getAttribute('data-life-stage') }));
      check('the Planet panel shows the ruins and the post-civilization stage', pr.ruins && pr.post && pr.stage === rv.stage, JSON.stringify(pr));
      await shot(page, '13-ruined-world-panel.png');
    }

    check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  } catch (err) {
    check('life run completed without exceptions', false, String(err && err.stack || err));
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
