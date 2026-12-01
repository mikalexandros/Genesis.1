/**
 * Phase 5 engine check with the REAL views (dev/engine.html?real=1): Epsilon Eridani sample system whose
 * terra carries a spacefaring civilization (lights, orbital traffic, a Dyson swarm, then an orbital ring),
 * screenshots into test-output/phase5/, and GPU memory over Sol <-> Epsilon Eridani round trips (the
 * megastructure and orbital layers must dispose with the scene). Dev server as in tools/render-planet/phase5.cjs.
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const URL = process.env.ENGINE_URL || 'http://127.0.0.1:5181/dev/engine.html';
const OUT = path.resolve(__dirname, '../../test-output/phase5');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(`${URL}?real=1&manual=1&quality=low&labels=1&hud=0&system=epseri&mega=dyson-swarm&focus=epseri:star`);
  await page.waitForFunction(() => window.__engine);
  const failures = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };
  const settle = (cap) => page.evaluate(async (cap) => {
    const e = window.__engine;
    e.frameTimes.length = 0;
    let n = 0;
    do {
      e.step(1, 1 / 30);
      n++;
      await new Promise((r) => setTimeout(r, 0));
    } while ((e.host.isBusy() || n < 40) && n < cap);
    return { frames: n, maxMs: Math.round(Math.max(...e.frameTimes)), busy: e.host.isBusy() };
  }, cap);
  const memory = () => page.evaluate(() => window.__engine.debug.memory());
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });

  await page.evaluate(() => window.__engine.host.focus('epseri:star', { instant: true, distanceRadii: 260 }));
  let r = await settle(400);
  console.log('epseri system', JSON.stringify(r));
  await shot('system-dyson-swarm');
  // The same view without the swarm (to compare the star's brightness).
  await page.evaluate(() => window.__engine.setVisual('epseri:terra', { megastructure: null }));
  r = await settle(80);
  await shot('system-no-swarm');
  await page.evaluate(() => window.__engine.setVisual('epseri:terra', { megastructure: 'statite-swarm' }));
  r = await settle(80);
  await shot('system-statite-swarm');

  await page.evaluate(() => {
    const e = window.__engine;
    e.setVisual('epseri:terra', { megastructure: 'orbital-ring' });
    e.host.focus('epseri:terra', { instant: true, distanceRadii: 3.4 });
  });
  r = await settle(600);
  console.log('terra', JSON.stringify(r));
  await shot('engine-spacefaring-terra');

  const mems = [];
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => { window.__engine.useSystem('sol'); window.__engine.host.focus('sol:earth', { instant: true, distanceRadii: 3.2 }); });
    r = await settle(500);
    mems.push(['sol', await memory()]);
    if (i === 0) await shot('engine-earth');
    await page.evaluate(() => { window.__engine.useSystem('epseri'); window.__engine.host.focus('epseri:terra', { instant: true, distanceRadii: 3.4 }); });
    r = await settle(600);
    mems.push(['epseri', await memory()]);
  }
  console.log('memory', JSON.stringify(mems));
  const [, a] = mems[0];
  const [, b] = mems[2];
  // Sol's Earth streams its source textures while baking, so its count may wobble by a few.
  check(b.textures <= a.textures + 4 && b.geometries <= a.geometries, `no GPU leak over round trips (sol: ${a.textures}/${a.geometries} -> ${b.textures}/${b.geometries} textures/geometries)`);
  const [, c] = mems[1];
  const [, d] = mems[3];
  check(d.textures <= c.textures && d.geometries <= c.geometries, `epseri revisits stable (${c.textures}/${c.geometries} -> ${d.textures}/${d.geometries})`);
  for (const l of [...new Set(logs)].slice(0, 12)) console.log(`     ${l.slice(0, 600)}`);
  check(!logs.some((l) => /error|failed/i.test(l)), 'no console errors');
  await browser.close();
  console.log(failures.length ? `${failures.length} FAILED` : 'all passed');
  process.exit(failures.length ? 1 : 0);
})();
