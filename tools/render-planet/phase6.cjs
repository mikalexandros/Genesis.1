/**
 * Phase 6 captures into test-output/phase6/: the player's satellites, stations and settlements on Sol bodies.
 * Needs the dev server (see tools/render-planet/phase4.cjs):
 *   GENESIS_VITE_CACHE=node_modules/.vite-planet npx vite --port 5181 --strictPort &
 *   node tools/render-planet/phase6.cjs [name-filter ...]
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.env.PLANET_URL || 'http://127.0.0.1:5181/dev/planet.html';
const OUT = path.resolve(__dirname, '../../test-output/phase6');
const filters = process.argv.slice(2);
const SHOTS = [
  ['earth-satellites', 'body=earth&quality=medium&phase=60&lat=25&lon=20&dist=2.6&lights=0.6&sats=11&stations=2&time=40&settle=12', null],
  ['earth-satellites-night', 'body=earth&quality=medium&phase=135&lat=25&lon=20&dist=2.6&lights=0.6&sats=11&stations=2&time=40&settle=12', null],
  ['earth-station-closeup', 'body=earth&quality=medium&phase=70&lat=25&lon=20&lights=0.6&sats=11&stations=2&station=0&stationDist=0.0008&settle=12', null],
  ['earth-station-closeup-2', 'body=earth&quality=medium&phase=150&sunLat=20&lat=25&lon=20&lights=0.6&sats=11&stations=2&station=1&stationAz=200&stationEl=12&stationDist=0.0007&settle=12', null],
  ['moon-outpost-night', 'body=moon&quality=medium&phase=120&sunLat=0&lat=2&lon=23&dist=2.2&colony=0.3&domes=0.6&settle=12', null],
  ['moon-outpost-day', 'body=moon&quality=medium&phase=40&lat=3&lon=23&alt=0.25&colony=0.3&domes=0.6&settle=12', null],
  ['mars-colony-night', 'body=mars&quality=medium&phase=92&sunLat=0&lat=18&lon=77&alt=0.3&colony=0.8&domes=0.7&settle=12', null],
  ['mars-colony-orbit', 'body=mars&quality=medium&phase=70&lat=22&lon=60&dist=2.4&colony=0.8&domes=0.7&sats=3&stations=1&time=10&settle=12', null],
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let failed = 0;
  for (const [name, query, size] of SHOTS) {
    if (filters.length && !filters.some((f) => name.includes(f))) continue;
    const page = await browser.newPage({ viewport: size || { width: 960, height: 600 }, deviceScaleFactor: 1 });
    const logs = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
    page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
    const t0 = Date.now();
    try {
      await page.goto(`${BASE}?hud=0&${query}`);
      await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 600000 });
      const err = await page.evaluate(() => window.__error);
      if (err) throw new Error(err);
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      console.log(`ok   ${name}  ${Date.now() - t0} ms  ${JSON.stringify(await page.evaluate(() => window.__info))}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}: ${e.message}`);
    }
    for (const l of [...new Set(logs)].slice(0, 12)) console.log(`     ${l.slice(0, 800)}`);
    await page.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
