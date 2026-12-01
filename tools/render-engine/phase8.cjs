/**
 * Phase 8 captures (REAL views, dev/engine.html?real=1&space=demo&missions=demo&galaxy=demo) into test-output/phase8/:
 * Earth, a station close-up, the Moon and Mars outposts, the Solar System with craft, the galaxy map near Sol
 * (territories). Needs the dev server:
 *   GENESIS_VITE_CACHE=node_modules/.vite-render8 npx vite --port 5188 --strictPort &
 *   node tools/render-engine/phase8.cjs [--prefix=after] [--quality=medium] [name-filter ...]
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const URL = process.env.ENGINE_URL || 'http://127.0.0.1:5188/dev/engine.html';
const OUT = path.resolve(__dirname, '../../test-output/phase8');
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
    return { frames: n, avgMs: Math.round(t.reduce((a, b) => a + b, 0) / t.length), calls: e.host.stats().drawCalls };
  }, [cap, min]);
  const want = (name) => !only.length || only.some((f) => name.includes(f));
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${prefix}-${name}.png`) });
  const atDefault = (body, yawOffset, pitch) => page.evaluate(([b, dy, p]) => {
    const e = window.__engine;
    e.host.focus(b, { instant: true });
    e.step(2, 1 / 30);
    const s = e.host.getCameraState();
    e.host.setCameraState({ ...s, yaw: s.yaw + dy, pitch: p });
  }, [body, yawOffset, pitch]);
  // Camera on the radial line through a LOCAL object (station / outpost), `aboveKm` beyond it, looking at the body.
  // Steps with a tiny dt afterwards so the (orbiting) object stays where the camera was aimed.
  const above = (body, name, index, aboveKm, tilt = 0) => page.evaluate(([b, name, index, aboveKm, tilt]) => {
    const e = window.__engine;
    const p = e.debug.localObjectKm(name, index);
    if (!p) return null;
    const r = Math.hypot(p[0], p[1], p[2]);
    const pitch = Math.asin(p[1] / r) + tilt;
    const yaw = Math.atan2(-p[2], p[0]) + tilt * 0.5;
    e.host.setCameraState({ ...e.host.getCameraState(), focusId: b, distanceKm: r + aboveKm, yaw, pitch });
    e.step(4, 1e-4);
    return { p, cam: e.host.getCameraState().distanceKm - r };
  }, [body, name, index, aboveKm, tilt]);

  // Advances time until the settlement of `body` is in the afternoon sun (dot(site, sun) > 0.55).
  const toDaylight = (body, rate) => page.evaluate(async ([body, rate]) => {
    const e = window.__engine;
    e.setSimRate(rate);
    let d = -1;
    // The visual clocks are rate-limited: big frame steps turn the body faster.
    for (let i = 0; i < 1500; i++) {
      e.step(1, 0.5);
      const p = e.debug.localObjectKm('colony-site');
      const m = e.debug.bodyPositionKm(body);
      if (!p || !m) break;
      d = -(p[0] * m[0] + p[1] * m[1] + p[2] * m[2]) / (Math.hypot(...p) * Math.hypot(...m));
      if (d > 0.55) break;
    }
    e.setSimRate(0.0005);
    return d;
  }, [body, rate]);

  if (want('earth')) {
    await atDefault('sol:earth', 0.75, 0.3);
    console.log('earth', JSON.stringify(await settle(900, 60)));
    await shot('earth');
  }
  if (want('station')) {
    await atDefault('sol:earth', 0.75, 0.3);
    await settle(600, 40);
    const p = await above('sol:earth', 'station-mesh', 0, 14, 0.0004);
    check(!!p, `station found ${JSON.stringify(p)}`);
    await shot('station');
  }
  if (want('moon')) {
    await page.evaluate(async () => {
      const e = window.__engine;
      e.host.focus('sol:earth:moon', { instant: true });
      e.setSimRate(0.02);
      for (let i = 0; i < 90; i++) e.step(1, 1 / 30);
      e.setSimRate(0.0005);
    });
    await atDefault('sol:earth:moon', -0.05, 0.15);
    console.log('moon', JSON.stringify(await settle(900, 60)));
    const def = await page.evaluate(() => window.__engine.host.getCameraState().distanceKm);
    await above('sol:earth:moon', 'colony-site', 0, 700, 0.03);
    await shot('moon-outpost-night');
    console.log('moon sun', (await toDaylight('sol:earth:moon', 0.02)).toFixed(2));
    await settle(200, 10);
    // The camera at the default distance, turned toward the outpost (a little off-axis so the disc reads as the Moon).
    await above('sol:earth:moon', 'colony-site', 0, def - 1737.4, 0.35);
    await shot('moon-outpost');
    await above('sol:earth:moon', 'colony-site', 0, 700, 0.03);
    await shot('moon-outpost-close');
  }
  if (want('mars')) {
    await atDefault('sol:mars', 0.0, 0.25);
    await settle(900, 60);
    const sun = await toDaylight('sol:mars', 0.0002);
    console.log('mars sun', sun.toFixed(2));
    const p = await above('sol:mars', 'colony-site', 0, 900, 0.02);
    console.log('mars', JSON.stringify(p));
    await shot('mars-outpost');
  }
  if (want('system')) {
    await page.evaluate((AU) => window.__engine.host.setCameraState({ focusId: 'sol:sun', distanceKm: 3.2 * AU, yaw: 0.6, pitch: 0.55 }), AU);
    console.log('system', JSON.stringify(await settle(300, 60)));
    await shot('system');
    await page.evaluate((AU) => window.__engine.host.setCameraState({ focusId: 'sol:earth', distanceKm: 0.9 * AU, yaw: 0.9, pitch: 0.45 }), AU);
    console.log('system-near', JSON.stringify(await settle(300, 60)));
    await shot('system-near');
  }
  if (want('galaxy')) {
    await page.evaluate(() => window.__engine.setMode('galaxy'));
    await page.evaluate(() => window.__engine.host.focusGalaxy('sol', { instant: true, radiusLy: 40 }));
    console.log('galaxy-near', JSON.stringify(await settle(200, 40)));
    await shot('galaxy-near');
    await page.evaluate(() => window.__engine.host.focusGalaxy('sol', { instant: true, radiusLy: 400 }));
    console.log('galaxy-mid', JSON.stringify(await settle(200, 40)));
    await shot('galaxy-mid');
    await page.evaluate(() => window.__engine.setMode('system'));
    await settle(30, 10);
  }
  await browser.close();
  if (logs.length) console.log('console:', logs.filter((l) => !l.includes('GPU stall')).slice(0, 12).join('\n'));
  if (failures.length) { console.log(`${failures.length} failure(s)`); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
