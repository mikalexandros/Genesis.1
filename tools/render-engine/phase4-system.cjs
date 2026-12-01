/**
 * Phase 4 system-switch check with the REAL views (dev/engine.html?real=1): Sol -> Epsilon Eridani
 * (procedural sample system) -> Sol -> Epsilon Eridani. Records the longest frame during each
 * switch, GPU memory after each round trip (leaks), knowledge-gated drawing, and screenshots into
 * test-output/phase4/. Needs a dev server (default port 5181, see tools/render-planet/phase4.cjs).
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const URL = process.env.ENGINE_URL || 'http://127.0.0.1:5181/dev/engine.html';
const OUT = path.resolve(__dirname, '../../test-output/phase4');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(`${URL}?real=1&manual=1&quality=low&labels=1&hud=0&focus=sol:sun`);
  await page.waitForFunction(() => window.__engine);
  const failures = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };

  /** Step until no view is baking (or the cap); returns {frames, maxMs, firstMs}. */
  const settle = (cap) => page.evaluate(async (cap) => {
    const e = window.__engine;
    e.frameTimes.length = 0;
    let n = 0;
    do {
      e.step(1, 1 / 30);
      n++;
      await new Promise((r) => setTimeout(r, 0));
    } while ((e.host.isBusy() || n < 4) && n < cap);
    return { frames: n, maxMs: Math.round(Math.max(...e.frameTimes)), firstMs: Math.round(e.frameTimes[0]), busy: e.host.isBusy() };
  }, cap);
  const memory = () => page.evaluate(() => window.__engine.debug.memory());
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });

  let r = await settle(400);
  console.log('sol initial', JSON.stringify(r));
  const memSol = await memory();

  await page.evaluate(() => window.__engine.useSystem('epseri'));
  r = await settle(600);
  console.log('switch -> epseri', JSON.stringify(r));
  check(r.firstMs < 1500, `switch frame ${r.firstMs} ms < 1500 ms (software WebGL)`);
  const labels = await page.evaluate(() => window.__engine.labels().map((l) => l.id));
  check(labels.includes('epseri:terra') && !labels.some((id) => id.startsWith('sol:')), `labels are the new system's (${labels.length})`);
  await shot('system-epseri');

  await page.evaluate(() => { window.__engine.host.focus('epseri:terra', { instant: true }); });
  r = await settle(600);
  await shot('system-epseri-terra');
  await page.evaluate(() => { window.__engine.host.focus('epseri:zeus', { instant: true, distanceRadii: 9 }); });
  r = await settle(600);
  await shot('system-epseri-zeus');

  // Knowledge: hide one planet, show one as unresolved, one surveyed.
  await page.evaluate(() => {
    const e = window.__engine;
    e.setKnowledge('epseri:ochre', 0);
    e.setKnowledge('epseri:terra', 1);
    e.setKnowledge('epseri:saltpan', 2);
    e.host.zoomToLevel('system');
  });
  r = await settle(300);
  const scene = await page.evaluate(() => window.__engine.debug.scene());
  const ids = await page.evaluate(() => window.__engine.labels().map((l) => l.id));
  check(!ids.includes('epseri:ochre') && ids.includes('epseri:terra'), 'knowledge 0 body has no label, level 1 body has one');
  check(!JSON.stringify(scene).includes('epseri:ochre'), 'knowledge 0 body is not in the scene');
  await page.evaluate(() => { window.__engine.host.focus('epseri:terra', { instant: true, distanceRadii: 4 }); });
  await settle(300);
  await shot('know1-terra');
  await page.evaluate(() => { window.__engine.host.focus('epseri:saltpan', { instant: true, distanceRadii: 4 }); });
  await settle(300);
  await shot('know2-saltpan');
  await page.evaluate(() => { const e = window.__engine; for (const id of ['epseri:ochre', 'epseri:terra', 'epseri:saltpan']) e.setKnowledge(id, null); });

  // Round trips: memory must come back to the same level.
  const mems = [];
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => { window.__engine.useSystem('sol'); window.__engine.host.focus('sol:sun', { instant: true }); });
    r = await settle(400);
    mems.push(['sol', await memory()]);
    await page.evaluate(() => window.__engine.useSystem('epseri'));
    r = await settle(600);
    mems.push(['epseri', await memory(), r.firstMs]);
  }
  console.log('memory', JSON.stringify(memSol), JSON.stringify(mems));
  const [, a] = mems[0];
  const [, b] = mems[2];
  check(b.textures <= a.textures && b.geometries <= a.geometries, `no GPU leak over round trips (sol: ${a.textures}/${a.geometries} -> ${b.textures}/${b.geometries} textures/geometries)`);
  for (const l of [...new Set(logs)].slice(0, 12)) console.log(`     ${l.slice(0, 600)}`);
  await browser.close();
  console.log(failures.length ? `${failures.length} FAILED` : 'all passed');
  process.exit(failures.length ? 1 : 0);
})();
