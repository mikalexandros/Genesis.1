/**
 * Phase 5 captures into test-output/phase5/: a contact sheet of living worlds at several stages, night
 * sides of an industrial and a spacefaring civilization, a ruined world, and Earth (must be unchanged).
 * Needs the dev server (see tools/render-planet/phase4.cjs):
 *   GENESIS_VITE_CACHE=node_modules/.vite-planet npx vite --port 5181 --strictPort &
 *   node tools/render-planet/phase5.cjs [name-filter ...]
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.env.PLANET_URL || 'http://127.0.0.1:5181/dev/planet.html';
const OUT = path.resolve(__dirname, '../../test-output/phase5');
const filters = process.argv.slice(2);
const SHOTS = [
  ['sheet-life', 'sheet=life&cols=4&quality=low&phase=35', { width: 1280, height: 1000 }],
  ['sheet-life-night', 'sheet=life&cols=4&quality=low&phase=125&only=industrial,advanced,spacefaring,ruined', { width: 1280, height: 340 }],
  ['close-microbial', 'case=microbial&quality=medium&phase=40&lat=15&lon=40&alt=0.6', null],
  ['close-crimson', 'case=crimson&quality=medium&phase=40&lat=20&lon=20', null],
  ['night-industrial', 'case=industrial&quality=medium&phase=150&lat=20&lon=10', null],
  ['night-industrial-low', 'case=industrial&quality=medium&phase=165&lat=15&lon=40&alt=0.35&pitch=20', null],
  ['spacefaring', 'case=spacefaring&quality=medium&phase=110&lat=18&lon=0&dist=3.2', null],
  ['spacefaring-day', 'case=spacefaring&quality=medium&phase=40&lat=25&lon=60&dist=3.2&time=40', null],
  ['ruined', 'case=ruined&quality=medium&phase=45&lat=20&lon=10', null],
  ['ruined-close', 'case=ruined&quality=medium&phase=50&lat=20&lon=10&alt=0.04&pitch=0', null],
  ['ruined-night', 'case=ruined&quality=medium&phase=150&lat=20&lon=10', null],
  ['earth-day', 'body=earth&quality=medium&phase=35&lat=20&lon=10&lights=0.6', null],
  ['earth-night', 'body=earth&quality=medium&phase=150&lat=30&lon=10&lights=0.6', null],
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
