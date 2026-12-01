/**
 * Captures planet-harness screenshots (dev/planet.html) into test-output/render-planet/.
 *
 *   GENESIS_VITE_CACHE=node_modules/.vite-planet npx vite --port 5181 --strictPort &
 *   node tools/render-planet/shots.cjs [name-filter ...] [--quality=medium] [--size=960x600]
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.env.PLANET_URL || 'http://127.0.0.1:5181/dev/planet.html';
const OUT = path.resolve(__dirname, '../../test-output/render-planet');
const args = process.argv.slice(2);
const opt = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || `--${k}=${d}`).split('=')[1];
const filters = args.filter((a) => !a.startsWith('--'));
const quality = opt('quality', 'medium');
const [VW, VH] = opt('size', '960x600').split('x').map(Number);

const E = 'body=earth';
const SHOTS = [
  ['earth-day', `${E}&phase=20&lat=15&lon=15&lights=1`],
  ['earth-day-americas', `${E}&phase=35&lat=10&lon=-80&lights=1`],
  ['earth-day-pacific', `${E}&phase=25&lat=-10&lon=175&lights=1`],
  ['earth-north-pole', `${E}&phase=40&lat=88&lon=0&sunLat=-20&lights=1`],
  ['earth-terminator', `${E}&phase=100&lat=35&lon=10&lights=1&dist=2.6`],
  ['earth-night', `${E}&phase=150&lat=30&lon=95&lights=1&dist=2.6`],
  ['earth-backlit', `${E}&phase=176&lat=10&lon=20&lights=1&sunLat=2`],
  ['earth-close', `${E}&alt=0.3&phase=40&lat=42&lon=12&lights=1`],
  ['earth-close-oblique', `${E}&alt=0.3&phase=55&lat=28&lon=84&pitch=28&lights=1`],
  ['earth-close-noclouds', `${E}&alt=0.3&phase=40&lat=42&lon=12&clouds=0`],
  ['earth-iceage', `${E}&phase=20&lat=35&lon=-40&temp=-6`],
  ['earth-warm', `${E}&phase=20&lat=35&lon=-40&temp=4`],
  ['earth-baseline', `${E}&phase=20&lat=35&lon=-40`],
  ['earth-lights0', `${E}&phase=120&lat=40&lon=10&lights=0&dist=2.6`],
  ['earth-lights1', `${E}&phase=120&lat=40&lon=10&lights=1&dist=2.6`],
  ['earth-veg0', `${E}&phase=20&lat=5&lon=-55&veg=0`],
  ['earth-veg1', `${E}&phase=20&lat=5&lon=-55&veg=1`],
  ['earth-haze1', `${E}&phase=30&lat=25&lon=90&haze=1`],
  ['earth-sea70', `${E}&phase=20&lat=5&lon=110&sea=70&clouds=0.3`],
  ['earth-seaminus120', `${E}&phase=20&lat=5&lon=110&sea=-120&clouds=0.3`],
  ['earth-molten', `${E}&phase=70&lat=15&lon=15&molten=1&clouds=0.2`],
  ['earth-low', `${E}&detail=low&phase=30&lat=15&lon=15&dist=6`],
  ['mercury', 'body=mercury&phase=45'],
  ['venus', 'body=venus&phase=40'],
  ['moon', 'body=moon&phase=35&lon=0'],
  ['moon-close', 'body=moon&phase=70&alt=0.4'],
  ['mars', 'body=mars&phase=35&lat=20'],
  ['mars-pole', 'body=mars&phase=35&lat=70'],
  ['jupiter', 'body=jupiter&phase=30&lat=-8&lon=185'],
  ['saturn', 'body=saturn&phase=40&lat=22'],
  ['saturn-backlit', 'body=saturn&phase=140&lat=18'],
  ['uranus', 'body=uranus&phase=35&lat=10'],
  ['neptune', 'body=neptune&phase=35&lat=10'],
  ['strip-low', 'strip=1&detail=low&phase=40&sizes=80,28,7', { width: 1180, height: 260 }],
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let failed = 0;
  for (const [name, query, size] of SHOTS) {
    if (filters.length && !filters.some((f) => name.includes(f))) continue;
    const page = await browser.newPage({ viewport: size || { width: VW, height: VH }, deviceScaleFactor: 1 });
    const logs = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
    page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
    const t0 = Date.now();
    try {
      await page.goto(`${BASE}?hud=0&quality=${quality}&${query}`);
      await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 300000 });
      const err = await page.evaluate(() => window.__error);
      if (err) throw new Error(err);
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      const info = await page.evaluate(() => window.__info);
      console.log(`ok   ${name}  ${Date.now() - t0} ms  ${JSON.stringify(info)}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}: ${e.message}`);
    }
    for (const l of [...new Set(logs)].slice(0, 12)) console.log(`     ${l.slice(0, 600)}`);
    await page.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
