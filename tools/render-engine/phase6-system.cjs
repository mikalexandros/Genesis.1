/**
 * Phase 6 engine check with the REAL views (dev/engine.html?real=1&missions=demo&space=demo): the player's
 * craft on their transfer arcs in Sol, an interstellar probe leaving the system, Earth / Moon / Mars with
 * satellites, stations and outposts at engine zoom; screenshots into test-output/phase6/, and GPU memory
 * over Sol <-> Kepra round trips (the traffic view must dispose with the scene). Dev server as in
 * tools/render-planet/phase6.cjs.
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const URL = process.env.ENGINE_URL || 'http://127.0.0.1:5181/dev/engine.html';
const OUT = path.resolve(__dirname, '../../test-output/phase6');
const AU = 149_597_870.7;
const only = process.argv.slice(2);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(`${URL}?real=1&manual=1&quality=low&labels=1&hud=0&missions=demo&space=demo&rate=0.02&focus=sol:sun`);
  await page.waitForFunction(() => window.__engine);
  const failures = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };
  const settle = (cap, min = 40) => page.evaluate(async ([cap, min]) => {
    const e = window.__engine;
    e.frameTimes.length = 0;
    let n = 0;
    do {
      e.step(1, 1 / 30);
      n++;
      await new Promise((r) => setTimeout(r, 0));
    } while ((e.host.isBusy() || n < min) && n < cap);
    return { frames: n, maxMs: Math.round(Math.max(...e.frameTimes)), busy: e.host.isBusy() };
  }, [cap, min]);
  const memory = () => page.evaluate(() => window.__engine.debug.memory());
  const want = (name) => !only.length || only.some((f) => name.includes(f));
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const cam = (s) => page.evaluate((s) => { window.__engine.host.setCameraState(s); }, s);

  if (want('system-missions')) {
    await cam({ focusId: 'sol:sun', distanceKm: 3.2 * AU, yaw: 0.6, pitch: 0.75 });
    console.log('inner', JSON.stringify(await settle(200)));
    await shot('system-missions-inner');
    await cam({ focusId: 'sol:sun', distanceKm: 13 * AU, yaw: 0.6, pitch: 0.6 });
    console.log('outer', JSON.stringify(await settle(120)));
    await shot('system-missions-outer');
  }
  if (want('interstellar')) {
    await cam({ focusId: 'sol:sun', distanceKm: 40 * AU, yaw: 2.2, pitch: 0.25 });
    console.log('interstellar', JSON.stringify(await settle(120)));
    await shot('system-interstellar-departing');
  }
  if (want('engine-earth')) {
    await page.evaluate(() => window.__engine.host.focus('sol:earth', { instant: true, distanceRadii: 3.0 }));
    console.log('earth', JSON.stringify(await settle(600)));
    await shot('engine-earth-satellites');
    await page.evaluate(() => window.__engine.host.focus('sol:earth', { instant: true, distanceRadii: 90 }));
    console.log('earth-moon', JSON.stringify(await settle(300)));
    await shot('engine-earth-moon-transfer');
  }
  if (want('engine-mars')) {
    await page.evaluate(() => window.__engine.host.focus('sol:mars', { instant: true, distanceRadii: 3.0 }));
    console.log('mars', JSON.stringify(await settle(600)));
    await shot('engine-mars');
  }
  if (want('memory')) {
    const mems = [];
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => { window.__engine.useSystem('kepra'); window.__engine.host.focus('kepra:star', { instant: true, distanceRadii: 400 }); });
      await settle(200);
      mems.push(['kepra', await memory()]);
      await page.evaluate(() => { window.__engine.useSystem('sol'); window.__engine.host.focus('sol:sun', { instant: true, distanceRadii: 700 }); });
      await settle(200);
      mems.push(['sol', await memory()]);
    }
    console.log('memory', JSON.stringify(mems));
    const [, a] = mems[1];
    const [, b] = mems[3];
    check(b.geometries <= a.geometries && b.textures <= a.textures + 4, `no GPU leak over system switches (${a.textures}/${a.geometries} -> ${b.textures}/${b.geometries} textures/geometries)`);
  }
  for (const l of [...new Set(logs)].slice(0, 12)) console.log(`     ${l.slice(0, 600)}`);
  check(!logs.some((l) => /error|failed/i.test(l)), 'no console errors');
  await browser.close();
  console.log(failures.length ? `${failures.length} FAILED` : 'all passed');
  process.exit(failures.length ? 1 : 0);
})();
