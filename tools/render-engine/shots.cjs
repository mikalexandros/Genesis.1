/**
 * Render-engine verification: drives dev/engine.html (stand-in views) with Playwright, checks the
 * engine's behaviour with numbers and saves screenshots to test-output/render-engine/.
 *
 *   GENESIS_VITE_CACHE=node_modules/.vite-engine npx vite --port 5183 --strictPort &
 *   node tools/render-engine/shots.cjs [--no-shots]
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = path.resolve(__dirname, '../../test-output/render-engine');
const URL = process.env.ENGINE_URL || 'http://127.0.0.1:5183/dev/engine.html';
const W = 960;
const H = 600;
const SHOTS = !process.argv.includes('--no-shots');
const AU = 149_597_870.7;

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`);
}
const f = (x, d = 3) => (typeof x === 'number' ? x.toFixed(d) : String(x));

/** Helpers installed in the page. */
function install() {
  const e = window.__engine;
  const T = {};
  T.step = (n = 1, dt = 1 / 60) => e.step(n, dt);
  /** Project a position (km, star-relative) with the camera the engine reports. */
  T.projectKm = (p) => {
    const c = e.debug.cameraPositionKm();
    const b = e.debug.cameraBasis();
    const pr = e.debug.projection();
    const r = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const dot = (a, v) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
    const vz = dot(r, b.forward);
    return { x: pr.width / 2 + (dot(r, b.right) / vz) * pr.focalPx, y: pr.height / 2 - (dot(r, b.up) / vz) * pr.focalPx, vz, dist: Math.hypot(...r), focalPx: pr.focalPx };
  };
  /** Ephemeris from core/orbits.ts at the engine's visual orbit time (independent of the engine's model). */
  T.ephemeris = (id) => (id === e.system.star.id ? [0, 0, 0] : e.position(id, e.debug.clock().orbitYears));
  T.project = (id) => T.projectKm(T.ephemeris(id));
  /** Bright blob around (x, y): luminance-weighted centroid and extent within `win` px. */
  T.blob = (x, y, win) => {
    const img = e.readPixels();
    let sw = 0, sx = 0, sy = 0, peak = 0, n = 0;
    const x0 = Math.max(0, Math.round(x - win)), x1 = Math.min(img.width - 1, Math.round(x + win));
    const y0 = Math.max(0, Math.round(y - win)), y1 = Math.min(img.height - 1, Math.round(y + win));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const k = (j * img.width + i) * 4;
      const l = img.data[k] + img.data[k + 1] + img.data[k + 2];
      if (l < 36) continue;
      sw += l; sx += l * (i + 0.5); sy += l * (j + 0.5); n++;
      if (l > peak) peak = l;
    }
    return n ? { x: sx / sw, y: sy / sw, n, peak } : null;
  };
  /** Disc containing the canvas centre: sub-pixel edges along the centre row and column. */
  T.disc = () => {
    const img = e.readPixels();
    const lum = (i, j) => { const k = (j * img.width + i) * 4; return img.data[k] + img.data[k + 1] + img.data[k + 2]; };
    const cx = img.width >> 1, cy = img.height >> 1;
    const ref = lum(cx, cy) / 2;
    const edge = (dx, dy) => {
      let i = cx, j = cy;
      for (;;) {
        const ni = i + dx, nj = j + dy;
        if (ni < 0 || nj < 0 || ni >= img.width || nj >= img.height) return NaN;
        const a = lum(i, j), b = lum(ni, nj);
        if (b < ref) return (dx ? i - cx : j - cy) * 1 + (dx || dy) * ((a - ref) / (a - b)) + 0.5;
        i = ni; j = nj;
      }
    };
    const l = edge(-1, 0), r = edge(1, 0), u = edge(0, -1), d = edge(0, 1);
    return { cx: cx + (l + r) / 2, cy: cy + (u + d) / 2, rx: (r - l) / 2, ry: (d - u) / 2, centre: lum(cx, cy) };
  };
  T.snap = () => ({
    view: e.host.getView(), cam: e.host.getCameraState(), pos: e.debug.cameraPositionKm(), pivot: e.debug.pivotKm(),
    basis: e.debug.cameraBasis(), clock: e.debug.clock(), busy: e.host.isBusy(), exposure: e.debug.skyExposure(),
  });
  /** Step until the camera transition ends; returns the simulated seconds it took. */
  T.settle = (dt = 1 / 30, max = 600) => {
    let n = 0;
    while (e.host.getView().transitioning && n < max) { e.step(1, dt); n++; }
    return n * dt;
  };
  window.T = T;
}

async function open(browser, query, size = { width: W, height: H }) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /genesis/.test(m.text()))) errors.push(m.text()); });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto(`${URL}?manual=1&${query}`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__engine, null, { timeout: 120000 });
  await page.evaluate(install);
  await page.evaluate(() => window.T.step(3, 1 / 60));
  return { page, errors };
}

const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.evaluate(() => window.T.step(1, 0));
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
};

async function geometryTests(browser) {
  // Flat, unlit discs on black at 1:1 pixels: outlines are measurable.
  const { page, errors } = await open(browser, 'flat=1&hud=0&labels=0&quality=high&rate=0&pr=1&msaa=4');

  // 1. Earth disc, centred and sized.
  for (const radii of [3, 6]) {
    const r = await page.evaluate((radii) => {
      const e = window.__engine;
      e.host.focus('sol:earth', { instant: true, distanceRadii: radii });
      T.step(2, 1 / 60);
      const pr = e.debug.projection();
      return { disc: T.disc(), focal: pr.focalPx, w: pr.width, h: pr.height, view: e.host.getView() };
    }, radii);
    const expected = r.focal / Math.sqrt(radii * radii - 1); // tangent cone of a sphere
    const d = r.disc;
    check(`earth disc centred @${radii}R`, Math.abs(d.cx - r.w / 2) < 0.75 && Math.abs(d.cy - r.h / 2) < 0.75, `centre (${f(d.cx, 2)}, ${f(d.cy, 2)}) vs (${r.w / 2}, ${r.h / 2})`);
    check(`earth disc radius @${radii}R`, Math.abs(d.rx - expected) < 1 && Math.abs(d.ry - expected) < 1, `rx ${f(d.rx, 2)} ry ${f(d.ry, 2)} expected ${f(expected, 2)} px; distanceKm ${f(r.view.distanceKm, 1)}`);
    if (radii === 3) await shot(page, 'flat-earth-3R');
  }

  // 2. Moon and Sun at the right angular positions (ephemeris from core/orbits.ts vs pixels).
  const ang = await page.evaluate(() => {
    const e = window.__engine;
    const out = [];
    for (let k = 0; k < 72 && out.length < 3; k++) {
      const yaw = (k * 5 * Math.PI) / 180;
      e.host.setCameraState({ focusId: 'sol:earth', distanceKm: 6371 * 40, yaw, pitch: 0.12 });
      T.step(1, 0);
      const pr = e.debug.projection();
      const row = { yaw };
      let ok = true;
      for (const id of ['sol:earth:moon', 'sol:sun']) {
        const p = T.project(id);
        // In view, clear of Earth's disc and of each other.
        if (!(p.vz > 0 && p.x > 30 && p.x < pr.width - 30 && p.y > 30 && p.y < pr.height - 30 && Math.hypot(p.x - pr.width / 2, p.y - pr.height / 2) > 60)) { ok = false; break; }
        row[id] = { expected: p, found: T.blob(p.x, p.y, 14), pxRadius: (p.focalPx * (id === 'sol:sun' ? 695700 : 1737.4)) / p.dist };
      }
      if (ok && Math.hypot(row['sol:sun'].expected.x - row['sol:earth:moon'].expected.x, row['sol:sun'].expected.y - row['sol:earth:moon'].expected.y) > 40) out.push(row);
    }
    return out;
  });
  check('found camera poses with Moon and Sun in view', ang.length > 0, `${ang.length} poses`);
  for (const row of ang) {
    for (const id of ['sol:earth:moon', 'sol:sun']) {
      const r = row[id];
      const err = r.found ? Math.hypot(r.found.x - r.expected.x, r.found.y - r.expected.y) : NaN;
      check(`${id} drawn where the ephemeris says (yaw ${f((row.yaw * 180) / Math.PI, 0)}°)`, err < 1.2, `expected (${f(r.expected.x, 1)}, ${f(r.expected.y, 1)}) found ${r.found ? `(${f(r.found.x, 1)}, ${f(r.found.y, 1)})` : 'nothing'} err ${f(err, 2)} px; apparent radius ${f(r.pxRadius, 2)} px`);
    }
  }
  if (ang.length) {
    await page.evaluate((yaw) => { window.__engine.host.setCameraState({ focusId: 'sol:earth', distanceKm: 6371 * 40, yaw, pitch: 0.12 }); }, ang[0].yaw);
    await shot(page, 'flat-earth-moon-sun');
  }

  // LOCAL -> SYSTEM representation hand-over: the disc keeps its size and place through it.
  const hand = await page.evaluate(() => {
    const e = window.__engine;
    const rows = [];
    for (const radii of [30, 60, 120, 200, 240]) {
      e.host.setCameraState({ focusId: 'sol:earth', distanceKm: 6371 * radii, yaw: 1.0, pitch: 0.3 });
      T.step(2, 1 / 60);
      const s = e.debug.scene();
      const pr = e.debug.projection();
      const b = T.blob(pr.width / 2, pr.height / 2, 30);
      const d = T.disc();
      rows.push({ radii, local: s.local.map((l) => `${l.id.split(':').pop()}:${l.kind}`), sys: s.systemSpheres.includes('sol:earth'), marker: (s.markers.find((m) => m.id === 'sol:earth') || {}).alpha || 0, blob: b, rx: d.rx, expected: pr.focalPx / Math.sqrt(radii * radii - 1), w: pr.width, h: pr.height });
    }
    return rows;
  });
  for (const r of hand) {
    const off = r.blob ? Math.hypot(r.blob.x - r.w / 2, r.blob.y - r.h / 2) : NaN;
    check(`earth at ${r.radii}R stays centred, right size`, off < 0.75 && (r.expected < 3.2 || Math.abs(r.rx - r.expected) < 0.75), `local [${r.local.join(' ')}] systemSphere ${r.sys} marker ${f(r.marker, 2)} offset ${f(off, 2)} px, radius ${f(r.rx, 2)} vs ${f(r.expected, 2)} px`);
  }
  check('no console errors (geometry page)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

async function behaviourTests(browser) {
  const { page, errors } = await open(browser, 'quality=low&rate=1&bake=0.5');
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const snap = () => ev(() => T.snap());

  /* ---- labels vs projection (planet level) */
  const labelCheck = async (tag) => {
    const rows = await ev(() => {
      const e = window.__engine;
      T.step(1, 0);
      return e.labels().map((a) => ({ a, p: T.project(a.id), r: a.id === e.system.star.id ? e.system.star.radiusKm : e.system.bodies.find((b) => b.id === a.id).radiusKm }));
    });
    let worst = 0, worstR = 0, n = 0;
    for (const { a, p, r } of rows) {
      if (!(p.vz > 0)) { if (a.visible) worst = Infinity; continue; }
      n++;
      worst = Math.max(worst, Math.hypot(a.x - p.x, a.y - p.y));
      const pr = p.dist > r ? (p.focalPx * r) / Math.sqrt(p.dist * p.dist - r * r) : Infinity;
      if (Number.isFinite(pr) && pr < 2000) worstR = Math.max(worstR, Math.abs(a.screenRadius - pr) / Math.max(pr, 1));
    }
    check(`labels match projected positions (${tag})`, worst < 0.05 && rows.length === 10, `${rows.length} anchors, ${n} in front, max position error ${worst.toExponential(2)} px, max radius error ${(worstR * 100).toFixed(2)} % ; visible: ${rows.filter((x) => x.a.visible).map((x) => x.a.name).join(',')}`);
    return rows;
  };
  await ev(() => { window.__engine.host.focus('sol:earth', { instant: true }); T.step(40, 1 / 30); });
  const s0 = await snap();
  check('initial view', s0.view.level === 'planet' && s0.view.focusId === 'sol:earth' && Math.abs(s0.view.distanceKm / 6371 - 3) < 1e-6, `level ${s0.view.level} focus ${s0.view.focusId} distance ${f(s0.view.distanceKm / 6371, 4)} R altitude ${f(s0.view.altitudeKm, 1)} km`);
  const sc0 = await ev(() => window.__engine.debug.scene());
  check('earth hero in LOCAL pass, not in SYSTEM pass; moon low in LOCAL', sc0.local.some((l) => l.id === 'sol:earth' && l.kind === 'hero') && sc0.local.some((l) => l.id === 'sol:earth:moon' && l.kind === 'low') && !sc0.systemSpheres.includes('sol:earth'), JSON.stringify({ local: sc0.local.map((l) => `${l.id}:${l.kind}`), systemSpheres: sc0.systemSpheres, passes: sc0.passes }));
  await labelCheck('planet level');
  await shot(page, 'level-planet-earth');

  /* ---- setCameraState(getCameraState()) is the identity */
  const rt = await ev(() => {
    const e = window.__engine;
    e.host.setCameraState({ focusId: 'sol:earth', distanceKm: 31234.56789, yaw: 0.7123456789, pitch: -0.3456789 });
    e.setSimRate(0);
    T.step(1, 1 / 60);
    const a = e.host.getCameraState(); const pa = e.debug.cameraPositionKm(); const ba = e.debug.cameraBasis();
    e.host.setCameraState(a);
    const a2 = e.host.getCameraState();
    T.step(1, 1 / 60);
    const b = e.host.getCameraState(); const pb = e.debug.cameraPositionKm(); const bb = e.debug.cameraBasis();
    e.setSimRate(1);
    return { a, a2, b, dp: Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]), db: Math.hypot(ba.forward[0] - bb.forward[0], ba.forward[1] - bb.forward[1], ba.forward[2] - bb.forward[2]) };
  });
  const same = (a, b) => a.focusId === b.focusId && a.distanceKm === b.distanceKm && a.yaw === b.yaw && a.pitch === b.pitch;
  check('setCameraState(getCameraState()) is the identity', same(rt.a, rt.a2) && same(rt.a, rt.b) && rt.dp === 0 && rt.db === 0 && rt.a.distanceKm === 31234.56789 && rt.a.yaw === 0.7123456789, `state ${JSON.stringify(rt.b)} camera moved ${rt.dp} km, forward changed ${rt.db}`);

  /* ---- pause freezes motion; visual clock is capped */
  const clk = await ev(() => {
    const e = window.__engine;
    const grab = () => ({ c: e.debug.clock(), earth: e.debug.bodyPositionKm('sol:earth'), moon: e.debug.bodyPositionKm('sol:earth:moon'), rot: e.debug.bodyRotation('sol:earth'), cam: e.host.getCameraState() });
    const out = {};
    e.host.focus('sol:earth', { instant: true });
    e.setSimRate(1); T.step(120, 1 / 30);
    out.run0 = grab(); T.step(60, 1 / 30); out.run1 = grab();
    e.setSimRate(0); T.step(1, 1 / 30);
    out.p0 = grab(); T.step(90, 1 / 30); out.p1 = grab();
    e.setSimRate(1e6); T.step(300, 1 / 30);
    out.fast0 = grab(); T.step(60, 1 / 30); out.fast1 = grab();
    e.setSimRate(1e-4); T.step(300, 1 / 30);
    out.slow0 = grab(); T.step(60, 1 / 30); out.slow1 = grab();
    e.host.focus('sol:sun', { instant: true }); e.setSimRate(1e6); T.step(300, 1 / 30);
    out.sys = grab();
    e.setSimRate(1); e.host.focus('sol:earth', { instant: true }); T.step(5, 1 / 30);
    return out;
  });
  const moved = (a, b) => Math.hypot(a.moon[0] - b.moon[0], a.moon[1] - b.moon[1], a.moon[2] - b.moon[2]);
  check('running: bodies move and spin', moved(clk.run0, clk.run1) > 100 && clk.run1.rot !== clk.run0.rot, `moon moved ${f(moved(clk.run0, clk.run1), 0)} km in 2 s, earth spin ${f(clk.run1.rot - clk.run0.rot, 4)} rad`);
  check('paused: motion frozen', moved(clk.p0, clk.p1) === 0 && clk.p0.rot === clk.p1.rot && clk.p0.c.orbitYears === clk.p1.c.orbitYears && clk.p0.c.seconds === clk.p1.c.seconds && clk.p0.earth[0] === clk.p1.earth[0], `3 s paused: moon moved ${moved(clk.p0, clk.p1)} km, spin delta ${clk.p1.rot - clk.p0.rot}, clock ${JSON.stringify(clk.p1.c)}`);
  const spinPeriod = (a, b) => (2 * Math.PI) / (Math.abs(b.rot - a.rot) / 2);
  const moonRev = (c) => 0.0748 / c.orbitRate;
  check('spin pace: one turn per 90-150 s', spinPeriod(clk.run0, clk.run1) >= 89 && spinPeriod(clk.run0, clk.run1) <= 151 && spinPeriod(clk.fast0, clk.fast1) >= 89 && spinPeriod(clk.fast0, clk.fast1) < spinPeriod(clk.run0, clk.run1), `rate 1: ${f(spinPeriod(clk.run0, clk.run1), 1)} s/turn; rate 1e6: ${f(spinPeriod(clk.fast0, clk.fast1), 1)} s/turn`);
  check('orbit cap at planet level: Moon revolution >= 40 s', moonRev(clk.fast1.c) >= 40 && moonRev(clk.fast1.c) <= 61, `rate 1e6: Moon revolution ${f(moonRev(clk.fast1.c), 1)} s (orbitRate ${clk.fast1.c.orbitRate.toExponential(3)} y/s)`);
  check('slow simRate is followed literally', Math.abs(clk.slow1.c.orbitRate - 1e-4) < 2e-6, `rate 1e-4: orbitRate ${clk.slow1.c.orbitRate.toExponential(4)} y/s`);
  check('orbit cap at system level: Mercury revolution 40-60 s', 0.2408 / clk.sys.c.orbitRate >= 40 && 0.2408 / clk.sys.c.orbitRate <= 61, `Mercury revolution ${f(0.2408 / clk.sys.c.orbitRate, 1)} s`);

  /* ---- real mouse: drag rotates (with inertia), pitch clamps, wheel zooms logarithmically */
  await ev(() => { window.__engine.host.focus('sol:earth', { instant: true }); T.step(5, 1 / 30); });
  const d0 = await snap();
  await page.mouse.move(700, 300);
  await page.mouse.down();
  // Moves and release go out back to back: the release velocity is measured in real time.
  for (let i = 1; i <= 10; i++) await page.mouse.move(700 - i * 12, 300, { steps: 1 });
  await page.mouse.up();
  const d1 = await ev(() => { T.step(1, 0); return T.snap(); });
  await ev(() => T.step(1, 1 / 60));
  const d2 = await snap();
  await ev(() => T.step(240, 1 / 60));
  const d3 = await snap();
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const dyaw = wrap(d1.cam.yaw - d0.cam.yaw);
  check('mouse drag rotates the camera', Math.abs(dyaw) > 0.05 && Math.abs(d1.cam.pitch - d0.cam.pitch) < 1e-6 && d1.cam.distanceKm === d0.cam.distanceKm, `120 px drag: yaw ${f(dyaw, 4)} rad, pitch delta ${f(d1.cam.pitch - d0.cam.pitch, 6)}`);
  const coast = wrap(d3.cam.yaw - d1.cam.yaw);
  check('inertia after release, then damped to rest', Math.sign(coast) === Math.sign(dyaw) && Math.abs(coast) > 0.002 && Math.abs(wrap(d3.cam.yaw - (await ev(() => { T.step(30, 1 / 60); return T.snap(); })).cam.yaw)) < 1e-4, `coasted ${f(coast, 4)} rad after release (first frame ${f(wrap(d2.cam.yaw - d1.cam.yaw), 4)})`);
  await page.mouse.move(480, 100);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) { await page.mouse.move(480, 100 + i * 60, { steps: 1 }); await ev(() => T.step(1, 1 / 60)); }
  await page.mouse.up();
  await ev(() => T.step(120, 1 / 60));
  const dp = await snap();
  check('pitch clamped short of the pole', Math.abs(dp.cam.pitch) <= (85 * Math.PI) / 180 + 1e-9 && Math.abs(dp.cam.pitch) > 1.2, `pitch after an 1800 px vertical drag: ${f((dp.cam.pitch * 180) / Math.PI, 2)}°`);

  await ev(() => { window.__engine.host.focus('sol:earth', { instant: true }); T.step(5, 1 / 30); });
  await page.mouse.move(480, 300);
  const z0 = await snap();
  await page.mouse.wheel(0, 100);
  await ev(() => T.step(1, 1 / 60));
  const z1 = await snap();
  await ev(() => T.step(90, 1 / 60));
  const z2 = await snap();
  await page.mouse.wheel(0, 100);
  await ev(() => T.step(90, 1 / 60));
  const z3 = await snap();
  check('wheel zoom: eased and logarithmic', z1.view.distanceKm > z0.view.distanceKm && z1.view.distanceKm < z2.view.distanceKm && Math.abs(z2.view.distanceKm / z0.view.distanceKm - z3.view.distanceKm / z2.view.distanceKm) < 1e-3, `one notch: x${f(z2.view.distanceKm / z0.view.distanceKm, 4)}, next notch: x${f(z3.view.distanceKm / z2.view.distanceKm, 4)}; first frame at x${f(z1.view.distanceKm / z0.view.distanceKm, 4)}`);
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -400);
  await ev(() => T.step(120, 1 / 60));
  const zmin = await snap();
  check('minimum distance 1.2 radii', Math.abs(zmin.view.distanceKm / 6371 - 1.2) < 1e-3, `after zooming in hard: ${f(zmin.view.distanceKm / 6371, 4)} R, level ${zmin.view.level}`);
  await shot(page, 'level-planet-earth-closest');

  /* ---- wheel zoom-out hands the focus to the Sun with a continuous camera */
  const track = [];
  const record = async () => track.push(await ev(() => { T.step(1, 1 / 30); const s = T.snap(); const e = window.__engine; return { focus: s.view.focusId, level: s.view.level, tr: s.view.transitioning, pos: s.pos, fwd: s.basis.forward, dist: s.view.distanceKm, earth: e.debug.bodyPositionKm('sol:earth'), local: e.debug.scene().local.length, heroes: e.debug.scene().heroes.length }; }));
  let handoverShots = 0;
  for (let i = 0; i < 400; i++) {
    const last = track[track.length - 1];
    if (!last || (last.focus === 'sol:earth' && !last.tr)) await page.mouse.wheel(0, 300);
    await record();
    const cur = track[track.length - 1];
    if (cur.focus === 'sol:sun' && handoverShots < 4 && (track.length % 12 === 0 || handoverShots === 0)) { await shot(page, `handover-zoom-${handoverShots++}`); }
    if (cur.focus === 'sol:sun' && !cur.tr) break;
  }
  const hi = track.findIndex((t) => t.focus === 'sol:sun');
  check('zooming out hands the focus to the Sun', hi > 0 && track[track.length - 1].focus === 'sol:sun' && !track[track.length - 1].tr && track[track.length - 1].level === 'system', `hand-over at frame ${hi} of ${track.length}, earth distance then ${f(track[Math.max(hi, 0)].dist / 6371, 0)} R (sun-relative ${f(track[Math.max(hi, 0)].dist / AU, 3)} AU); final distance ${f(track[track.length - 1].dist / AU, 2)} AU`);
  if (hi > 2) {
    // Camera position relative to Earth (the frame the player perceives), frame to frame.
    const rel = (t) => [t.pos[0] - t.earth[0], t.pos[1] - t.earth[1], t.pos[2] - t.earth[2]];
    const stepLen = (i) => { const a = rel(track[i - 1]), b = rel(track[i]); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
    const turn = (i) => { const a = track[i - 1].fwd, b = track[i].fwd; return Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])); };
    const before = stepLen(hi - 1), at = stepLen(hi), after = stepLen(hi + 1);
    const camDist = Math.hypot(...rel(track[hi]));
    check('camera position continuous across the hand-over frame', at < 2.5 * Math.max(before, after) + 1e-6 * camDist && at / camDist < 0.2, `step before ${f(before, 0)} km, at hand-over ${f(at, 0)} km, after ${f(after, 0)} km (camera ${f(camDist, 0)} km from Earth: ${f((at / camDist) * 100, 2)} % per frame)`);
    let maxTurn = 0;
    for (let i = Math.max(1, hi - 3); i < track.length; i++) maxTurn = Math.max(maxTurn, turn(i));
    check('camera orientation continuous through the hand-over flight', turn(hi) < 0.03 && maxTurn < 0.12, `turn at hand-over frame ${f((turn(hi) * 180) / Math.PI, 3)}°, max per frame in flight ${f((maxTurn * 180) / Math.PI, 2)}°`);
    // Speed changes gradually: the largest frame-to-frame change of step length against the top speed.
    let top = 0, maxChange = 0;
    for (let i = hi; i < track.length; i++) top = Math.max(top, stepLen(i));
    for (let i = hi; i < track.length - 1; i++) maxChange = Math.max(maxChange, Math.abs(stepLen(i + 1) - stepLen(i)));
    check('hand-over flight is smooth (no speed spikes)', maxChange / top < 0.2, `largest frame-to-frame speed change ${f((maxChange / top) * 100, 1)} % of the top speed (${f(top, 0)} km/frame)`);
  }
  check('never more than two hero views alive', Math.max(...track.map((t) => t.heroes)) <= 2, `max heroes ${Math.max(...track.map((t) => t.heroes))}`);
  await ev(() => T.step(120, 1 / 30));
  const scSys = await ev(() => window.__engine.debug.scene());
  check('after the hand-over: LOCAL pass off, marker dots for the planets in view, orbit lines on', scSys.local.length === 0 && scSys.passes[2].enabled === false && scSys.markers.length >= 4 && scSys.orbits.length >= 8, `local ${scSys.local.length}, markers ${scSys.markers.map((m) => `${m.id.split(':').pop()}:${f(m.alpha, 2)}`).join(' ')}, orbits ${scSys.orbits.length}, passes ${JSON.stringify(scSys.passes)}`);
  await shot(page, 'handover-done-system');

  /* ---- zoomToLevel('system') framing, labels and picking at system level */
  await ev(() => { window.__engine.host.focus('sol:earth', { instant: true }); T.step(10, 1 / 30); window.__engine.host.zoomToLevel('system'); });
  const tSys = await ev(() => T.settle());
  const sys = await snap();
  const nep = await ev(() => T.project('sol:neptune'));
  check("zoomToLevel('system')", sys.view.focusId === 'sol:sun' && sys.view.level === 'system' && Math.abs((sys.cam.pitch * 180) / Math.PI - 35) < 6 && tSys >= 1.1 && tSys <= 3.1, `focus ${sys.view.focusId}, pitch ${f((sys.cam.pitch * 180) / Math.PI, 1)}°, distance ${f(sys.view.distanceKm / AU, 1)} AU, flight ${f(tSys, 2)} s; Neptune at (${f(nep.x, 0)}, ${f(nep.y, 0)}) of ${W}x${H}`);
  check('system framed to the outermost orbit', sys.view.distanceKm / AU > 40 && sys.view.distanceKm / AU < 200 && nep.x > 0 && nep.x < W && nep.y > 0 && nep.y < H, `Neptune inside the viewport, camera ${f(sys.view.distanceKm / AU, 1)} AU out`);
  await ev(() => T.step(60, 1 / 30));
  const sysLabels = await labelCheck('system level');
  const scAll = await ev(() => window.__engine.debug.scene());
  // A dot within ~6 px of the star's dot is dropped on purpose (clutter), so only clear ones are required.
  const sunXY = sysLabels.find((r) => r.a.id === 'sol:sun').p;
  const clearOfSun = sysLabels.filter((r) => r.a.kind === 'planet' && Math.hypot(r.p.x - sunXY.x, r.p.y - sunXY.y) > 8).map((r) => r.a.id);
  check('system view: every planet clear of the star has a marker dot and an orbit line', clearOfSun.length >= 4 && clearOfSun.every((id) => scAll.markers.some((m) => m.id === id && m.alpha > 0.5) && scAll.orbits.some((o) => o.id === id)), `markers ${scAll.markers.map((m) => `${m.id.split(':').pop()}:${f(m.alpha, 2)}`).join(' ')}; orbits ${scAll.orbits.map((o) => `${o.id.split(':').pop()}:${f(o.opacity, 2)}`).join(' ')}`);
  await shot(page, 'level-system');

  // Picking: real clicks at projected positions.
  const clickPick = async (id) => {
    const p = await ev((id) => { window.__engine.setSimRate(0); T.step(1, 0); window.__engine.picks.length = 0; return T.project(id); }, id);
    await page.mouse.click(p.x + 3, p.y - 2);
    await ev(() => T.step(1, 1 / 60));
    return { p, picks: await ev(() => [...window.__engine.picks]), dbg: await ev((q) => window.__engine.debug.pick(q.x + 3, q.y - 2), p) };
  };
  for (const id of ['sol:neptune', 'sol:saturn', 'sol:jupiter', 'sol:uranus']) {
    const r = await clickPick(id);
    check(`click picks ${id} (marker-sized, 10 px tolerance)`, r.picks.length === 1 && r.picks[0] === id, `clicked (${f(r.p.x + 3, 0)}, ${f(r.p.y - 2, 0)}) -> ${JSON.stringify(r.picks)}`);
  }
  const empty = await ev(() => { window.__engine.picks.length = 0; return null; });
  await page.mouse.click(20, 580);
  await ev(() => T.step(1, 1 / 60));
  check('click on empty sky picks nothing', (await ev(() => window.__engine.picks.length)) === 0, '');
  // Inner system is crowded at this zoom: nearest hit must win.
  const inner = await ev(() => {
    const e = window.__engine; const out = [];
    for (const id of ['sol:sun', 'sol:mercury', 'sol:venus', 'sol:earth', 'sol:mars']) { const p = T.project(id); out.push({ id, x: p.x, y: p.y, got: e.debug.pick(p.x, p.y) }); }
    return out;
  });
  check('pick at each inner body centre returns a body within 10 px', inner.every((r) => r.got && Math.hypot(inner.find((q) => q.id === r.got).x - r.x, inner.find((q) => q.id === r.got).y - r.y) <= 10.5), inner.map((r) => `${r.id.split(':').pop()}->${(r.got || 'null').split(':').pop()}`).join(' '));
  void empty; void sysLabels;

  // Double click flies to the body.
  const pj = await ev(() => { window.__engine.setSimRate(1); T.step(1, 0); window.__engine.picks.length = 0; return T.project('sol:jupiter'); });
  await page.mouse.dblclick(pj.x, pj.y);
  const afterDbl = await snap();
  const picksDbl = await ev(() => [...window.__engine.picks]);
  const midShots = [];
  for (let i = 0; i < 3; i++) { await ev(() => T.step(12, 1 / 30)); midShots.push(await snap()); if (i === 1) await shot(page, 'flight-to-jupiter-mid'); }
  const tJ = (await ev(() => T.settle())) + 36 / 30;
  const j = await ev(() => { const s = T.snap(); const b = window.__engine.debug.bodyPositionKm('sol:jupiter'); const eph = T.ephemeris('sol:jupiter'); return { s, err: Math.hypot(s.pivot[0] - b[0], s.pivot[1] - b[1], s.pivot[2] - b[2]), ephErr: Math.hypot(eph[0] - b[0], eph[1] - b[1], eph[2] - b[2]), sc: T.project('sol:jupiter') }; });
  check('double click flies to the body', afterDbl.view.focusId === 'sol:jupiter' && afterDbl.view.transitioning && picksDbl.length === 1 && picksDbl[0] === 'sol:jupiter', `picks ${JSON.stringify(picksDbl)}, transitioning ${afterDbl.view.transitioning}`);
  check('flight ends exactly on target (Jupiter)', j.err === 0 && !j.s.view.transitioning && Math.abs(j.sc.x - W / 2) < 0.01 && Math.abs(j.sc.y - H / 2) < 0.01 && j.s.view.level === 'planet', `pivot error ${j.err} km (engine vs core/orbits ${j.ephErr.toExponential(1)} km), screen (${f(j.sc.x, 3)}, ${f(j.sc.y, 3)}), distance ${f(j.s.view.distanceKm / 69911, 4)} R, duration ${f(tJ, 2)} s`);
  check('flight duration 1.2-3 s', tJ >= 1.15 && tJ <= 3.05, `${f(tJ, 2)} s`);
  await ev(() => T.step(60, 1 / 30));
  await shot(page, 'level-planet-jupiter');

  /* ---- focus(): lit three-quarter arrival, exact end, lazy hero + busy flag */
  const flights = [];
  for (const [id, R] of [['sol:earth:moon', 1737.4], ['sol:saturn', 58232], ['sol:earth', 6371], ['sol:sun', 695700]]) {
    const start = await ev((id) => { window.__engine.host.focus(id); T.step(1, 1 / 30); return { busy: window.__engine.host.isBusy(), heroes: window.__engine.debug.scene().heroes }; }, id);
    let maxHeroes = start.heroes.length, sawBusy = start.busy, t = 1 / 30;
    for (let k = 0; k < 200; k++) {
      const s = await ev(() => { T.step(3, 1 / 30); return { tr: window.__engine.host.getView().transitioning, busy: window.__engine.host.isBusy(), heroes: window.__engine.debug.scene().heroes.length }; });
      maxHeroes = Math.max(maxHeroes, s.heroes); sawBusy = sawBusy || s.busy;
      if (!s.tr) break;
      t += 0.1;
    }
    await ev(() => T.step(90, 1 / 30));
    const r = await ev((id) => {
      const e = window.__engine; const s = T.snap(); const b = e.debug.bodyPositionKm(id);
      const cam = [s.pos[0] - b[0], s.pos[1] - b[1], s.pos[2] - b[2]]; const cl = Math.hypot(...cam); const bl = Math.hypot(...b) || 1;
      // Phase angle: 0 = sun behind the camera (full disc), 180 = back-lit.
      const phase = (Math.acos((cam[0] * -b[0] + cam[1] * -b[1] + cam[2] * -b[2]) / (cl * bl)) * 180) / Math.PI;
      return { s, err: Math.hypot(s.pivot[0] - b[0], s.pivot[1] - b[1], s.pivot[2] - b[2]), phase, sc: e.debug.scene() };
    }, id);
    flights.push({ id, r, t, maxHeroes, sawBusy });
    const expectedDist = id === 'sol:saturn' ? 3 * 0.75 * 140180 / R : id === 'sol:sun' ? 5 : 3;
    check(`focus(${id}) ends exactly on target`, r.err === 0 && r.s.view.focusId === id && !r.s.view.transitioning, `pivot error ${r.err} km, distance ${f(r.s.view.distanceKm / R, 4)} R (default ~${f(expectedDist, 2)} R), level ${r.s.view.level}, duration ~${f(t, 1)} s, busy seen ${sawBusy}, busy now ${r.s.busy}, max heroes ${maxHeroes}`);
    if (id !== 'sol:sun') {
      check(`focus(${id}) arrives on a lit three-quarter view`, r.phase > 25 && r.phase < 80, `phase angle ${f(r.phase, 1)}°, pitch ${f((r.s.cam.pitch * 180) / Math.PI, 1)}°`);
      check(`focus(${id}): one hero, ready, not busy after arrival`, r.sc.heroes.length === 1 && r.sc.heroes[0] === id && !r.s.busy && maxHeroes <= 2, `heroes ${JSON.stringify(r.sc.heroes)} local [${r.sc.local.map((l) => `${l.id.split(':').pop()}:${l.kind}`).join(' ')}]`);
    }
    await shot(page, `level-${id === 'sol:sun' ? 'star-sun' : `planet-${id.split(':').pop()}`}`);
    if (id === 'sol:earth:moon') check('from the Moon: Earth (parent) is in the LOCAL pass', r.sc.local.some((l) => l.id === 'sol:earth' && l.kind === 'low'), '');
  }
  check('isBusy() is true while a hero view bakes', flights.some((x) => x.sawBusy), flights.map((x) => `${x.id.split(':').pop()}:${x.sawBusy}`).join(' '));
  const sun = flights[3].r;
  check('star: level system, minimum 1.5 radii', sun.s.view.level === 'system', `distance ${f(sun.s.view.distanceKm / 695700, 3)} R`);
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -400);
  await ev(() => T.step(120, 1 / 60));
  const sunMin = await snap();
  check('star minimum distance 1.5 radii', Math.abs(sunMin.view.distanceKm / 695700 - 1.5) < 1e-3, `${f(sunMin.view.distanceKm / 695700, 4)} R`);
  for (let i = 0; i < 80; i++) await page.mouse.wheel(0, 400);
  await ev(() => T.step(240, 1 / 60));
  const sunMax = await snap();
  check('maximum distance: several times the outermost orbit', sunMax.view.distanceKm / AU > 60 && sunMax.view.distanceKm / AU < 600, `${f(sunMax.view.distanceKm / AU, 1)} AU (Neptune 30.07 AU)`);
  await shot(page, 'level-system-max');

  /* ---- zoomToLevel('planet') */
  await ev(() => window.__engine.host.zoomToLevel('planet'));
  await ev(() => T.settle());
  const zp = await snap();
  check("zoomToLevel('planet') from the star returns to the last planet", zp.view.focusId === 'sol:earth' && Math.abs(zp.view.distanceKm / 6371 - 3) < 1e-6, `focus ${zp.view.focusId} at ${f(zp.view.distanceKm / 6371, 4)} R`);
  await ev(() => { window.__engine.host.setCameraState({ focusId: 'sol:mars', distanceKm: 3389.5 * 30, yaw: 1, pitch: 0.2 }); T.step(2, 1 / 30); window.__engine.host.zoomToLevel('planet'); });
  await ev(() => T.settle());
  const zm = await snap();
  check("zoomToLevel('planet') goes to ~3 radii of the current body", zm.view.focusId === 'sol:mars' && Math.abs(zm.view.distanceKm / 3389.5 - 3) < 1e-6 && zm.view.level === 'planet', `mars at ${f(zm.view.distanceKm / 3389.5, 4)} R`);
  const lv = await ev(() => {
    const e = window.__engine; const out = [];
    for (const radii of [1.2, 3, 79, 81, 400]) { e.host.setCameraState({ focusId: 'sol:mars', distanceKm: 3389.5 * radii, yaw: 1, pitch: 0.2 }); T.step(1, 0); out.push(`${radii}R:${e.host.getView().level}`); }
    return out;
  });
  check('view level thresholds', lv.join(' ') === '1.2R:planet 3R:planet 79R:planet 81R:system 400R:system', lv.join(' '));

  /* ---- moon -> planet hand-over */
  await ev(() => { window.__engine.host.focus('sol:earth:moon', { instant: true }); T.step(5, 1 / 30); });
  await page.mouse.move(480, 300);
  let mh = null;
  for (let i = 0; i < 300 && !mh; i++) { await page.mouse.wheel(0, 300); const s = await ev(() => { T.step(1, 1 / 30); return T.snap(); }); if (s.view.focusId !== 'sol:earth:moon') mh = s; }
  check('zooming out of the Moon hands the focus to Earth', mh && mh.view.focusId === 'sol:earth', mh ? `at ${f(mh.view.distanceKm, 0)} km from Earth` : 'never handed over');
  await ev(() => T.settle());

  /* ---- sky exposure (eye adaptation) */
  const ex = await ev(() => {
    const e = window.__engine; const out = {};
    const settle = () => T.step(240, 1 / 30);
    e.host.focus('sol:earth', { instant: true, distanceRadii: 1.6 }); settle(); out.nearEarthLit = e.debug.skyExposure();
    const c = e.host.getCameraState(); e.host.setCameraState({ ...c, yaw: c.yaw + Math.PI }); T.step(1, 1 / 30); out.jump = e.debug.skyExposure();
    e.host.setCameraState({ focusId: 'sol:neptune', distanceKm: 24622 * 200, yaw: 0, pitch: 0.2 }); settle(); out.deep = e.debug.skyExposure();
    e.host.focus('sol:sun', { instant: true, distanceRadii: 3 }); settle(); out.nearSun = e.debug.skyExposure();
    e.host.focus('sol:earth', { instant: true, distanceRadii: 1.6 }); T.step(1, 1 / 30); const a = e.debug.skyExposure();
    e.host.zoomToLevel('system'); const seq = [a]; for (let i = 0; i < 12; i++) { T.step(10, 1 / 30); seq.push(e.debug.skyExposure()); }
    out.seq = seq;
    return out;
  });
  let maxJump = 0; for (let i = 1; i < ex.seq.length; i++) maxJump = Math.max(maxJump, Math.abs(ex.seq[i] - ex.seq[i - 1]));
  check('sky exposure adapts', ex.nearEarthLit < 0.6 && ex.nearSun < 0.4 && ex.deep > 0.9 && maxJump < 0.35, `near lit Earth ${f(ex.nearEarthLit, 2)}, 3 R from the Sun ${f(ex.nearSun, 2)}, deep space ${f(ex.deep, 2)}; recovery during zoom-out: ${ex.seq.map((x) => f(x, 2)).join(' ')}`);

  /* ---- system change rebuilds cleanly; resources are released */
  const sw = await ev(() => {
    const e = window.__engine; const out = {};
    e.host.focus('sol:earth', { instant: true }); T.step(60, 1 / 30);
    out.mem0 = e.debug.memory();
    e.useSystem('kepra'); T.step(30, 1 / 30);
    out.kepra = { view: e.host.getView(), labels: e.labels().map((a) => a.id), mem: e.debug.memory(), scene: e.debug.scene() };
    e.host.focus('kepra:halo'); T.settle(); T.step(60, 1 / 30);
    out.halo = { view: e.host.getView(), local: e.debug.scene().local.map((l) => `${l.id}:${l.kind}`) };
    e.useSystem('sol'); e.host.focus('sol:earth', { instant: true }); T.step(60, 1 / 30);
    out.back = { view: e.host.getView(), labels: e.labels().length, mem: e.debug.memory() };
    return out;
  });
  check('switching system rebuilds cleanly', sw.kepra.view.focusId === 'kepra:star' && sw.kepra.labels.length === 4 && sw.halo.view.focusId === 'kepra:halo' && sw.halo.local.includes('kepra:halo:hero') && sw.halo.local.includes('kepra:halo:pearl:low') && sw.back.view.focusId === 'sol:earth' && sw.back.labels === 10, `kepra: focus ${sw.kepra.view.focusId} level ${sw.kepra.view.level}, labels ${sw.kepra.labels.join(',')}; halo local [${sw.halo.local.join(' ')}]`);
  check('GPU resources return to baseline after sol -> kepra -> sol', sw.back.mem.geometries <= sw.mem0.geometries && sw.back.mem.textures <= sw.mem0.textures, `sol ${JSON.stringify(sw.mem0)} kepra ${JSON.stringify(sw.kepra.mem)} sol again ${JSON.stringify(sw.back.mem)}`);

  /* ---- quality, resize, stats */
  const q = await ev(() => {
    const e = window.__engine; const out = {};
    for (const lvl of ['low', 'medium', 'high', 'ultra', 'low']) { e.setQuality(lvl); T.step(3, 1 / 30); out[lvl] = { ...e.debug.frame(), view: e.host.getView().focusId, stats: e.host.stats() }; }
    return out;
  });
  check('setQuality applies the quality table', q.high.msaaSamples === 4 && q.low.msaaSamples === 0 && q.medium.msaaSamples === 2 && q.high.hdr && q.low.bufferWidth < q.high.bufferWidth && q.low.view === 'sol:earth', `low ${q.low.bufferWidth}x${q.low.bufferHeight} msaa ${q.low.msaaSamples}; medium ${q.medium.bufferWidth}x${q.medium.bufferHeight} msaa ${q.medium.msaaSamples}; high ${q.high.bufferWidth}x${q.high.bufferHeight} msaa ${q.high.msaaSamples}; ultra msaa ${q.ultra.msaaSamples}; hdr ${q.high.hdr}`);
  check('stats()', q.low.stats.drawCalls > 0 && q.low.stats.triangles > 0 && q.low.stats.frameMs > 0, JSON.stringify(q.low.stats));
  await page.setViewportSize({ width: 700, height: 820 });
  const rs = await ev(() => { const e = window.__engine; T.step(2, 1 / 30); const a = { ...e.debug.frame(), pr: e.debug.projection(), disc: T.project('sol:earth') }; const b0 = e.glCounters.blits; T.step(5, 1 / 30); return { a, same: JSON.stringify(e.debug.frame()) === JSON.stringify({ ...a, pr: undefined, disc: undefined }) }; });
  check('resize() follows the canvas (portrait widens the vertical FOV)', rs.a.pr.width === 700 && rs.a.pr.height === 820 && Math.abs(rs.a.disc.x - 350) < 0.01 && Math.abs(rs.a.disc.y - 410) < 0.01 && rs.a.pr.fovY > (45 * Math.PI) / 180, `buffer ${rs.a.bufferWidth}x${rs.a.bufferHeight}, fovY ${f((rs.a.pr.fovY * 180) / Math.PI, 1)}°`);
  await shot(page, 'portrait-earth');
  await page.setViewportSize({ width: W, height: H });
  await ev(() => T.step(2, 1 / 30));

  /* ---- WebGL context loss and restore */
  const cl = await page.evaluate(async () => {
    const e = window.__engine; const gl = e.host.canvas.getContext('webgl2'); const ext = gl.getExtension('WEBGL_lose_context');
    if (!ext) return { skipped: true };
    const out = {};
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    ext.loseContext(); await wait(100);
    try { T.step(5, 1 / 30); out.lost = e.debug.frame().contextLost; out.threwLost = false; } catch (err) { out.threwLost = String(err); }
    ext.restoreContext(); await wait(300);
    try { T.step(30, 1 / 30); out.restored = !e.debug.frame().contextLost; out.threw = false; } catch (err) { out.threw = String(err); }
    const img = e.readPixels(); let lit = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i] + img.data[i + 1] + img.data[i + 2] > 90) lit++;
    out.lit = lit / (img.data.length / 4);
    out.view = e.host.getView();
    return out;
  });
  if (cl.skipped) check('context loss (WEBGL_lose_context unavailable)', true, 'skipped');
  else check('survives webglcontextlost / restored and draws again', cl.lost === true && cl.restored === true && !cl.threw && !cl.threwLost && cl.lit > 0.02 && cl.view.focusId === 'sol:earth', JSON.stringify(cl));
  await shot(page, 'after-context-restore');

  /* ---- touch: pinch zooms, tap picks (synthetic pointer events) */
  const touch = await ev(() => {
    const e = window.__engine; const c = e.host.canvas;
    e.host.focus('sol:earth', { instant: true }); T.step(3, 1 / 30);
    const fire = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: id === 11, button: 0 }));
    const d0 = e.host.getView().distanceKm;
    fire('pointerdown', 11, 400, 300); fire('pointerdown', 12, 560, 300);
    for (let i = 1; i <= 10; i++) { fire('pointermove', 11, 400 + i * 4, 300); fire('pointermove', 12, 560 - i * 4, 300); T.step(1, 1 / 60); }
    fire('pointerup', 11, 440, 300); fire('pointerup', 12, 520, 300);
    T.step(90, 1 / 60);
    const d1 = e.host.getView().distanceKm;
    e.picks.length = 0;
    fire('pointerdown', 13, 480, 300); fire('pointerup', 13, 480, 300); T.step(1, 1 / 60);
    return { ratio: d1 / d0, picks: [...e.picks] };
  });
  check('pinch zooms by the finger-span ratio; tap picks', Math.abs(touch.ratio - 2) < 0.02 && touch.picks[0] === 'sol:earth', `pinch 160 -> 80 px: distance x${f(touch.ratio, 3)}; tap -> ${JSON.stringify(touch.picks)}`);

  /* ---- label occlusion behind the focused body */
  const occ = await ev(() => {
    const e = window.__engine;
    e.setSimRate(0);
    // Put the camera on the far side of Earth from the Moon, so the Moon is behind the disc.
    const m = e.debug.bodyPositionKm('sol:earth:moon'), b = e.debug.bodyPositionKm('sol:earth');
    const d = [m[0] - b[0], m[1] - b[1], m[2] - b[2]];
    let best = null;
    for (let k = 0; k < 720; k++) {
      const yaw = (k * 0.5 * Math.PI) / 180;
      for (const pitch of [-0.2, -0.1, 0, 0.1, 0.2]) {
        e.host.setCameraState({ focusId: 'sol:earth', distanceKm: 6371 * 3, yaw, pitch }); T.step(1, 0);
        const p = T.project('sol:earth:moon'); const off = Math.hypot(p.x - 480, p.y - 300);
        if (p.vz > 0 && p.dist > 6371 * 3 && (!best || off < best.off)) best = { yaw, pitch, off };
      }
    }
    e.host.setCameraState({ focusId: 'sol:earth', distanceKm: 6371 * 3, yaw: best.yaw, pitch: best.pitch }); T.step(2, 0);
    const hidden = e.labels().find((a) => a.id === 'sol:earth:moon');
    const pickHidden = e.debug.pick(hidden.x, hidden.y);
    e.host.setCameraState({ focusId: 'sol:earth', distanceKm: 6371 * 3, yaw: best.yaw + Math.PI, pitch: -best.pitch }); T.step(2, 0);
    const behind = e.labels().find((a) => a.id === 'sol:earth:moon');
    e.setSimRate(1);
    void d;
    return { best, hidden, pickHidden, behind };
  });
  check('label hidden when its body is behind the focused body / behind the camera', occ.best.off < 200 && occ.hidden.visible === false && occ.pickHidden === 'sol:earth' && occ.behind.visible === false, `Moon ${f(occ.best.off, 0)} px from Earth's centre (disc radius ~256 px): visible ${occ.hidden.visible}, pick there -> ${occ.pickHidden}; Moon behind camera: visible ${occ.behind.visible}`);

  /* ---- dispose */
  const disp = await ev(() => {
    const e = window.__engine;
    try { e.host.dispose(); e.host.dispose(); e.host.frame({ dtReal: 0.016, simRate: 1, age: 1, system: e.system, visual: () => null }); e.host.focus('sol:earth'); e.host.resize(); return { ok: true, mem: e.debug.memory(), labels: e.host.getLabels().length }; } catch (err) { return { ok: false, err: String(err) }; }
  });
  check('dispose() frees everything and later calls are harmless', disp.ok && disp.mem.geometries === 0 && disp.mem.textures === 0, JSON.stringify(disp));

  check('no console errors (behaviour page)', errors.length === 0, errors.slice(0, 4).join(' | '));
  await page.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
    if (!only || only === 'geometry') await geometryTests(browser);
    if (!only || only === 'behaviour') await behaviourTests(browser);
  } catch (err) {
    check('harness ran to completion', false, err.stack || String(err));
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
