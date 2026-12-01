/** One-off capture: node tools/render-planet/one.cjs <name> "<query>" [WxH]  ->  test-output/render-planet/<name>.png */
const { chromium } = require('playwright');
const path = require('node:path');
(async () => {
  const [name, query, size = '960x600'] = process.argv.slice(2);
  const [width, height] = size.split('x').map(Number);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
  await page.goto(`${process.env.PLANET_URL || 'http://127.0.0.1:5181/dev/planet.html'}?hud=0&${query}`);
  await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 300000 });
  console.log(name, JSON.stringify(await page.evaluate(() => window.__error || window.__info)));
  await page.screenshot({ path: path.resolve(__dirname, '../../test-output/render-planet', `${name}.png`) });
  await browser.close();
})();
