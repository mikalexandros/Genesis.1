/**
 * Phase 4 captures into test-output/phase4/: contact sheets of the procedural sample worlds and
 * Sol, knowledge-limited sheets, single close-ups. Needs the dev server:
 *   GENESIS_VITE_CACHE=node_modules/.vite-planet npx vite --port 5181 --strictPort &
 *   node tools/render-planet/phase4.cjs [name-filter ...]
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.env.PLANET_URL || 'http://127.0.0.1:5181/dev/planet.html';
const OUT = path.resolve(__dirname, '../../test-output/phase4');
const filters = process.argv.slice(2);
const SHOTS = [
  ['sheet-procedural', 'sheet=samples&cols=6&quality=low&phase=35', { width: 1500, height: 1060 }],
  ['sheet-sol', 'sheet=sol&cols=7&quality=low&phase=35', { width: 1400, height: 440 }],
  ['sheet-generated', 'sheet=gen&per=2&cols=6&quality=low&phase=35', { width: 1500, height: 1060 }],
  ['sheet-know2', 'sheet=samples&cols=6&quality=low&phase=35&know=2', { width: 1500, height: 1060 }],
  ['sheet-know1', 'sheet=samples&cols=6&quality=low&phase=35&know=1', { width: 900, height: 640 }],
  ['close-terra', 'body=sample:terra&quality=medium&phase=40&lat=20&lon=30', null],
  ['close-ochre', 'body=sample:ochre&quality=medium&phase=55&lat=10&lon=60&alt=0.5', null],
  ['close-ignis', 'body=sample:ignis&quality=medium&phase=60&lat=5&lon=0', null],
  ['night-magma', 'body=sample:magma&quality=medium&phase=130&lat=10&lon=0', null],
  ['close-umbra', 'body=sample:umbra&quality=medium&phase=35&lat=25&lon=-40', null],
  ['close-boreas', 'body=sample:boreas&quality=medium&phase=35&lat=45&lon=0', null],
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
