/**
 * Screenshot set for the space environment (sky, star, orbit lines) through dev/space.html.
 *
 *   GENESIS_VITE_CACHE=node_modules/.vite-space npx vite --port 5182 --strictPort   (in another shell)
 *   node tools/render-space/shots.cjs [name-filter] [--quality=medium]
 *
 * Images land in test-output/render-space/. There is no GPU in CI (SwiftShader), hence the small
 * viewport and long timeouts.
 */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'render-space');
const BASE = process.env.SPACE_URL || 'http://127.0.0.1:5182/dev/space.html';
const args = process.argv.slice(2);
const filter = args.find((a) => !a.startsWith('--')) || '';
const quality = (args.find((a) => a.startsWith('--quality=')) || '--quality=medium').split('=')[1];

const SKY = 'star=0&orbits=0&bodies=0';
const SHOTS = [
  // sky
  ['sky-core', `look=core&fov=60&${SKY}`],
  ['sky-anticore', `look=anticore&fov=60&${SKY}`],
  ['sky-band', `look=band&fov=60&${SKY}`],
  ['sky-pole', `look=pole&fov=60&${SKY}`],
  ['sky-wide', `look=core&fov=100&${SKY}`],
  ['sky-narrow', `look=core&fov=12&${SKY}`],
  ['sky-exposure-0.4', `look=core&fov=60&exposure=0.4&${SKY}`],
  ['sky-exposure-0.1', `look=core&fov=60&exposure=0.1&${SKY}`],
  // star
  ['sun-1au', 'dist=1au&fov=45&el=10&orbits=0'],
  ['sun-30au', 'dist=30au&fov=45&el=10&orbits=0'],
  ['sun-3r', 'dist=3r&fov=45&el=10&orbits=0&time=40'],
  ['sun-8r', 'dist=8r&fov=45&el=10&orbits=0&time=40'],
  ['sun-0.2au', 'dist=0.2au&fov=45&el=10&orbits=0'],
  // orbits
  ['system-above', 'dist=85au&el=90&fov=45&highlight=sol:earth'],
  ['system-oblique', 'dist=75au&el=32&fov=45&highlight=sol:jupiter'],
  ['system-grazing', 'dist=60au&el=4&fov=45'],
  ['system-inner', 'dist=4.2au&el=38&fov=45&highlight=sol:earth'],
  ['orbit-near-earth', 'at=sol:earth&off=600000&fov=45&highlight=sol:earth'],
  ['orbit-near-neptune', 'at=sol:neptune&off=3000000&fov=45'],
  // depth: Earth straight in front of the Sun hides the disc and the part of the glare behind it
  ['sun-eclipsed', 'at=sol:earth&off=60000&occ=1&look=sun&fov=45&orbits=0&bodies=0'],
  // progressive bake running live, one tile per frame
  ['sky-live-bake', 'look=core&fov=60&star=0&orbits=0&bodies=0&wait=0'],
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  for (const [name, query] of SHOTS) {
    if (filter && !name.includes(filter)) continue;
    const t0 = Date.now();
    const q = name.startsWith('sky') ? quality : 'low'; // the bake dominates the time under SwiftShader
    await page.goto(`${BASE}?${query}&quality=${q}&hud=0&freeze=1`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 240_000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    const info = await page.evaluate(() => window.__space);
    const worst = Math.max(...Object.values(info.orbitAxisError));
    const disposed = await page.evaluate(() => { try { window.__dispose(); return 'ok'; } catch (e) { return String(e); } });
    console.log(`${name}  ${((Date.now() - t0) / 1000).toFixed(1)} s  bake frames ${info.bakeFrames}  dispose ${disposed}  orbit-vs-orbitPath rel. error ${worst.toExponential(2)}`);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
