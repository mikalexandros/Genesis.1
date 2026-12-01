/**
 * Phase 7 captures (REAL views, dev/engine.html?real=1&space=demo&missions=demo&galaxy=demo) into test-output/phase7/:
 * Earth, the Moon with its outpost, the Solar System, the galaxy map near (local neighbourhood) and far (Milky Way disc),
 * plus a GPU-memory check over repeated system <-> galaxy switches. Needs the dev server:
 *   GENESIS_VITE_CACHE=node_modules/.vite-render7 npx vite --port 5187 --strictPort &
 *   node tools/render-engine/phase7.cjs [--prefix=after] [--quality=medium] [name-filter ...]
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const URL = process.env.ENGINE_URL || 'http://127.0.0.1:5187/dev/engine.html';
const OUT = path.resolve(__dirname, '../../test-output/phase7');
const args = process.argv.slice(2);
const opt = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || `=${d}`).split('=')[1];
const prefix = opt('prefix', 'after');
const quality = opt('quality', 'medium');
const only = args.filter((a) => !a.startsWith('--'));
const AU = 149_597_870.7;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(`${URL}?real=1&manual=1&quality=${quality}&labels=1&hud=0&missions=demo&space=demo&galaxy=demo&rate=0.0005&focus=sol:earth`);
  await page.waitForFunction(() => window.__engine);
  const failures = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };
  const settle = (cap, min = 30) => page.evaluate(async ([cap, min]) => {
    const e = window.__engine;
    e.frameTimes.length = 0;
    let n = 0;
    do {
      e.step(1, 1 / 30);
      n++;
      await new Promise((r) => setTimeout(r, 0));
    } while ((e.host.isBusy() || n < min) && n < cap);
    const t = e.frameTimes.slice(-10);
    return { frames: n, avgMs: Math.round(t.reduce((a, b) => a + b, 0) / t.length), busy: e.host.isBusy(), calls: e.host.stats().drawCalls };
  }, [cap, min]);
  const want = (name) => !only.length || only.some((f) => name.includes(f));
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${prefix}-${name}.png`) });
  const cam = (s) => page.evaluate((s) => { window.__engine.host.setCameraState(s); }, s);
  const mode = (m) => page.evaluate((m) => window.__engine.setMode(m), m);
  const hasGalaxy = await page.evaluate(() => typeof window.__engine.setMode === 'function');

  // Default focus distance, the camera turned so the terminator crosses the disc (day side + night lights).
  const atDefault = (body, yawOffset, pitch) => page.evaluate(([b, dy, p]) => {
    const e = window.__engine;
    e.host.focus(b, { instant: true });
    e.step(2, 1 / 30);
    const s = e.host.getCameraState();
    e.host.setCameraState({ ...s, yaw: s.yaw + dy, pitch: p });
  }, [body, yawOffset, pitch]);
  if (want('earth')) {
    await atDefault('sol:earth', 0.75, 0.3);
    console.log('earth', JSON.stringify(await settle(900, 60)));
    await shot('earth');
  }
  if (want('moon')) {
    // Half a lunar month on, so the outpost (Mare Tranquillitatis) is in daylight — the Phase 6 gap.
    await page.evaluate(async () => {
      const e = window.__engine;
      e.host.focus('sol:earth:moon', { instant: true });
      e.setSimRate(0.02);
      for (let i = 0; i < 90; i++) e.step(1, 1 / 30);
      e.setSimRate(0.0005);
    });
    await atDefault('sol:earth:moon', -0.05, 0.15);
    console.log('moon', JSON.stringify(await settle(900, 60)));
    await shot('moon-outpost');
  }
  if (want('system')) {
    await cam({ focusId: 'sol:sun', distanceKm: 3.2 * AU, yaw: 0.6, pitch: 0.55 });
    console.log('system', JSON.stringify(await settle(300, 60)));
    await shot('system');
  }
  if (hasGalaxy && want('galaxy')) {
    await mode('galaxy');
    await page.evaluate(() => window.__engine.host.focusGalaxy('sol', { instant: true, radiusLy: 40 }));
    console.log('galaxy-near', JSON.stringify(await settle(200, 40)));
    await shot('galaxy-near');
    const lbl = await page.evaluate(() => window.__engine.host.getGalaxyLabels().filter((l) => l.visible).length);
    check(lbl > 3, `galaxy labels visible (${lbl})`);
    await page.evaluate(() => window.__engine.host.focusGalaxy('sol', { instant: true, radiusLy: 400 }));
    console.log('galaxy-mid', JSON.stringify(await settle(200, 40)));
    await shot('galaxy-mid');
    await page.evaluate(() => window.__engine.host.focusGalaxy('sol', { instant: true, radiusLy: 42000 }));
    console.log('galaxy-far', JSON.stringify(await settle(200, 40)));
    await shot('galaxy-far');
    // Picking: the screen position of a label must resolve to that system.
    const pick = await page.evaluate(() => {
      const e = window.__engine;
      e.host.focusGalaxy('sol', { instant: true, radiusLy: 40 });
      e.step(3, 1 / 30);
      const l = e.host.getGalaxyLabels().find((a) => a.visible && a.id !== 'sol');
      return l ? { id: l.id, got: e.host.galaxySystemAt(l.x, l.y) } : null;
    });
    check(!!pick && pick.id === pick.got, `galaxy pick at a label resolves to it ${JSON.stringify(pick)}`);
    await mode('system');
    await settle(60, 10);
  }
  if (hasGalaxy && want('memory')) {
    const mems = [];
    for (let i = 0; i < 3; i++) {
      await mode('galaxy');
      await settle(20, 10);
      await mode('system');
      await page.evaluate(() => { window.__engine.useSystem(['kepra', 'sol'][0]); });
      await settle(40, 10);
      await page.evaluate(() => { window.__engine.useSystem('sol'); });
      await settle(40, 10);
      mems.push(await page.evaluate(() => window.__engine.debug.memory()));
    }
    console.log('memory', JSON.stringify(mems));
    const a = mems[1], b = mems[2];
    check(a.geometries === b.geometries && a.textures === b.textures, 'GPU memory stable over system <-> galaxy switches');
  }
  await browser.close();
  if (logs.length) console.log('console:', logs.slice(0, 12).join('\n'));
  if (failures.length) { console.log(`${failures.length} failure(s)`); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
