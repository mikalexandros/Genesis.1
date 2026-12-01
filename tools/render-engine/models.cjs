/**
 * Phase 8: captures the Blender model gallery (dev/models.html, the in-game model shader) into
 * test-output/phase8/models[-<suffix>].png. Needs the dev server:
 *   GENESIS_VITE_CACHE=node_modules/.vite-render8 npx vite --port 5188 --strictPort &
 *   node tools/render-engine/models.cjs [--suffix=x] [--query=yaw=2.4&pitch=0.2]
 */
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const URL = process.env.ENGINE_URL || 'http://127.0.0.1:5188/dev/models.html';
const OUT = path.resolve(__dirname, '../../test-output/phase8');
const args = process.argv.slice(2);
const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: Number(opt('w', 1280)), height: Number(opt('h', 760)) }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text()); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(`${URL}?${opt('query', '')}`);
  await page.waitForFunction(() => window.__models && window.__models.ready, null, { timeout: 120000 });
  await page.waitForTimeout(1500);
  const status = await page.evaluate(() => window.__models.status);
  const suffix = opt('suffix', '');
  const file = path.join(OUT, `models${suffix ? `-${suffix}` : ''}.png`);
  await page.screenshot({ path: file });
  console.log(JSON.stringify(status));
  console.log('saved', path.relative(process.cwd(), file));
  if (logs.length) console.log('console:', logs.slice(0, 10).join('\n'));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
