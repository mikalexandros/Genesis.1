/**
 * Interface verification: drives dev/ui.html (real GameApp + UI over the stand-in renderer) with
 * Playwright, checks behaviour and saves screenshots to test-output/ui/.
 *
 *   GENESIS_VITE_CACHE=node_modules/.vite-ui npx vite --port 5184 --strictPort &
 *   node tools/ui/shots.cjs [--no-inert]
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = path.resolve(__dirname, '../../test-output/ui');
const URL = process.env.UI_URL || 'http://127.0.0.1:5184/dev/ui.html';
const INERT = !process.argv.includes('--no-inert');
fs.mkdirSync(OUT, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  let dialogs = 0;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => { dialogs++; d.dismiss(); });
  const shot = async (name) => { await sleep(350); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); };
  const rail = (label) => page.click(`.gx-rail__btn[aria-label="${label}"]`);
  const app = (fn, arg) => page.evaluate(fn, arg);

  await page.goto(URL);
  await page.evaluate(() => { try { localStorage.clear(); } catch {} });
  await page.reload();
  await page.waitForSelector('.gx-wordmark');
  await page.evaluate(() => document.fonts.ready);

  /* ---- main menu ---- */
  await shot('01-menu');
  check('menu: no Continue without an autosave', (await page.locator('.gx-menu__item', { hasText: 'Continue' }).count()) === 0);
  await page.click('.gx-menu__item:has-text("Settings")');
  await shot('02-menu-settings');
  await page.keyboard.press('Escape');
  await page.click('.gx-menu__item:has-text("New Game")');
  await page.waitForSelector('.gx-timeline');
  check('picker: all scenarios listed', (await page.locator('.gx-timeline__item').count()) === (await app(() => window.__genesis.sim.scenarios.length)));
  await shot('03-picker');
  await page.click('.gx-timeline__item.is-locked >> nth=0');
  check('picker: unavailable scenario cannot be started', (await page.locator('.gx-picker__start').count()) === 0 && (await page.locator('.gx-picker__detail .gx-note').count()) === 1);
  await shot('04-picker-locked');
  await page.click('.gx-timeline__item:has-text("Modern") button').catch(() => page.click('.gx-timeline__item:not(.is-locked) >> nth=-2'));
  await page.fill('.gx-picker__form input >> nth=0', 'Terran Union');
  await page.click('.gx-picker__start');
  await page.waitForSelector('.gx-top');
  check('new game: civilization name applied', (await page.textContent('.gx-top__civname')) === 'Terran Union');
  await app(() => window.__genesis.setSpeed(0));
  await shot('05-hud');

  /* ---- keyboard ---- */
  await page.keyboard.press('3');
  check('keyboard: 3 selects Fast', (await app(() => window.__genesis.speed.value)) === 3);
  await page.keyboard.press('Space');
  check('keyboard: Space pauses', (await app(() => window.__genesis.speed.value)) === 0);
  await page.hover('.gx-stat[data-stat="treasury"]');
  await shot('06-stat-popover');
  await page.mouse.move(640, 500);

  /* ---- development: start an upgrade, watch it complete ---- */
  await rail('Development');
  await page.waitForSelector('.gx-up');
  await shot('07-development');
  const before = await app(() => { const a = window.__genesis; return a.sim.playerCiv(a.state).treasury; });
  const btn = page.locator('.gx-up .gx-btn.is-primary:not([disabled])').first();
  const upId = await btn.evaluate((el) => el.closest('.gx-up').dataset.upgrade);
  const lvl0 = await app((id) => { const a = window.__genesis; return a.sim.playerCiv(a.state).upgrades[id].level; }, upId);
  await btn.click();
  await sleep(200);
  const after = await app(() => { const a = window.__genesis; return a.sim.playerCiv(a.state).treasury; });
  check('upgrade: cost deducted immediately', after < before, `${before.toExponential(3)} -> ${after.toExponential(3)}`);
  check('upgrade: card switches to in-progress', (await page.locator(`.gx-up[data-upgrade="${upId}"].is-building .gx-bar`).count()) === 1);
  await shot('08-upgrade-started');
  check('locked upgrade shows its reason', (await page.locator('.gx-up__locked').count()) > 0 || (await page.locator('.gx-up .gx-btn.is-primary[disabled]').count()) === 0);
  await app(() => { const a = window.__genesis; a.updateSettings({ pauseOnMajorEvent: true }); a.setSpeed(4); });
  await page.waitForFunction((id) => { const a = window.__genesis; return a.sim.playerCiv(a.state).upgrades[id].building === null; }, upId, { timeout: 60000 });
  await app(() => window.__genesis.setSpeed(0));
  const lvl1 = await app((id) => { const a = window.__genesis; return a.sim.playerCiv(a.state).upgrades[id].level; }, upId);
  check('upgrade: completes and level increments', lvl1 === lvl0 + 1, `${upId} ${lvl0} -> ${lvl1}`);
  await shot('09-upgrade-complete');
  for (const tab of ['Economy', 'Technology', 'Environment']) {
    await page.click(`.gx-tabs button:has-text("${tab}")`);
    check(`development tab ${tab} lists lines`, (await page.locator('.gx-up').count()) > 0);
  }
  await shot('10-development-environment');

  /* ---- technology: research selection ---- */
  await rail('Technology');
  await page.waitForSelector('.gx-tech');
  await shot('11-technology');
  const pick = page.locator('.gx-tech.is-available .gx-btn.is-primary').last();
  const techId = await pick.evaluate((el) => el.closest('.gx-tech').dataset.tech);
  await pick.click();
  await sleep(200);
  check('research: selection becomes the active project', (await app(() => { const a = window.__genesis; return a.sim.playerCiv(a.state).research.activeId; })) === techId, techId);
  check('research: active card shown', (await page.locator(`.gx-tech.is-active[data-tech="${techId}"]`).count()) === 1);
  await shot('12-research-selected');

  /* ---- other panels ---- */
  await rail('Overview');
  await page.waitForSelector('.gx-era');
  await shot('13-overview');
  await rail('Planet');
  await page.waitForSelector('.gx-facts');
  await shot('14-planet');
  await page.click('.gx-body:has-text("Mars")');
  await page.click('.gx-panel__head .gx-btn:has-text("Focus")');
  await sleep(300);
  check('planet: Focus moves the camera', (await app(() => window.__genesis.view.value.focusId)) === 'sol:mars');
  await shot('15-planet-mars');
  await page.click('.gx-body.is-home');
  await page.click('.gx-panel__head .gx-btn:has-text("Focus")');
  await page.click('.gx-view .gx-seg button:has-text("System")');
  await sleep(300);
  check('view: System level reachable', (await app(() => window.__genesis.view.value.level)) === 'system');
  await shot('16-system-view');
  await page.click('.gx-view .gx-seg button:has-text("Planet")');

  await rail('Statistics');
  await page.waitForSelector('.gx-chart svg');
  const box = await page.locator('.gx-chart svg').boundingBox();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  check('chart: hover readout', (await page.locator('.gx-chart__tip').count()) === 1);
  await shot('17-statistics');
  await page.click('.gx-chip:has-text("Energy")');
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await shot('18-statistics-energy');
  await page.click('.gx-tabs button:has-text("Timeline")');
  await page.waitForSelector('.gx-ev');
  await page.click('.gx-ev__head >> nth=0');
  check('timeline: event opens', (await page.locator('.gx-ev.is-open .gx-ev__body').count()) === 1);
  await shot('19-timeline');

  /* ---- major event ---- */
  await page.keyboard.press('Escape');
  check('keyboard: Esc closes the panel', (await page.locator('.gx-panel').count()) === 0);
  await app(() => window.__genesis.setSpeed(4));
  await page.waitForSelector('.gx-major', { timeout: 120000 });
  check('major event: time auto-paused', (await app(() => window.__genesis.speed.value)) === 0);
  await shot('20-major-event');
  while (await page.locator('.gx-major').count()) { await page.click('.gx-major__continue'); await sleep(150); }
  check('major event: Continue dismisses and resumes', (await app(() => window.__genesis.majorEvents.value.length)) === 0 && (await app(() => window.__genesis.speed.value)) === 4);
  await sleep(2500);
  await shot('21-feed');
  await app(() => window.__genesis.setSpeed(0));

  /* ---- save -> reload -> load ---- */
  await rail('Game menu');
  await page.fill('.gx-saveform input', 'Round trip');
  await page.click('.gx-saveform button');
  await sleep(250);
  await shot('22-game-menu');
  const saved = await app(() => { const a = window.__genesis; return { age: a.state.age, pop: a.sim.playerCiv(a.state).population, clock: a.sim.clock(a.state, 0).primary }; });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), page.click('.gx-export .gx-btn')]);
  check('export: a save file is offered', !!download && /\.genesis\.json$/.test(download.suggestedFilename()), download && download.suggestedFilename());
  await page.keyboard.press('Control+s');
  await sleep(200);
  check('keyboard: Ctrl+S quick-saves', await app(() => window.__genesis.saveList.value.some((m) => m.slot === 'quicksave')));
  await page.reload();
  await page.waitForSelector('.gx-wordmark');
  check('menu: Continue offered after an autosave', (await page.locator('.gx-menu__item', { hasText: 'Continue' }).count()) === 1);
  await shot('23-menu-continue');
  await page.click('.gx-menu__item:has-text("Load Game")');
  await page.waitForSelector('.gx-save');
  await shot('24-load');
  await page.click('.gx-save:has-text("Round trip") .gx-btn.is-primary');
  await page.waitForSelector('.gx-top');
  const loaded = await app(() => { const a = window.__genesis; return { age: a.state.age, pop: a.sim.playerCiv(a.state).population, clock: a.sim.clock(a.state, 0).primary }; });
  check('save round trip: identical state after reload', loaded.age === saved.age && loaded.pop === saved.pop, `${saved.clock} -> ${loaded.clock}`);

  /* ---- UI scale ---- */
  await app(() => window.__genesis.updateSettings({ uiScale: 1.3 }));
  await rail('Overview');
  await shot('25-scale-130');
  await app(() => window.__genesis.updateSettings({ uiScale: 1 }));

  /* ---- no clickable-but-inert controls ---- */
  if (INERT) {
    await app(() => { const a = window.__genesis; a.setSpeed(0); a.saveGame('inert-base', 'Inert baseline'); });
    const snapshot = () => page.evaluate(() => {
      const a = window.__genesis;
      const civ = a.state ? a.sim.playerCiv(a.state) : null;
      return document.querySelector('.gx-root').innerHTML + JSON.stringify([a.screen.value, a.speed.value, a.selection.value, a.view.value, a.settings.value, a.saveList.value.length, civ && civ.treasury, civ && civ.research.activeId, a.notice.value && a.notice.value.id]);
    });
    const inert = [];
    let tested = 0;
    for (const label of [null, 'Overview', 'Development', 'Technology', 'Planet', 'Statistics', 'Game menu']) {
      const open = async () => {
        await app(() => { const a = window.__genesis; a.loadGame('inert-base'); a.clearNotice(a.notice.value ? a.notice.value.id : -1); });
        await page.keyboard.press('Escape');
        if (label) await rail(label);
        await sleep(120);
      };
      await open();
      const sel = label ? '.gx-panel button, .gx-panel [role=switch]' : '.gx-top button, .gx-view button';
      const count = await page.locator(sel).count();
      for (let i = 0; i < count; i++) {
        await open();
        const el = page.locator(sel).nth(i);
        if (!(await el.count())) continue;
        const meta = await el.evaluate((b) => ({ disabled: b.disabled, on: b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true', text: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 40), visible: b.getClientRects().length > 0 }));
        if (meta.disabled || meta.on || !meta.visible) continue;
        const a0 = await snapshot();
        let external = false;
        const onChooser = () => { external = true; };
        const onDownload = () => { external = true; };
        page.once('filechooser', onChooser);
        page.once('download', onDownload);
        await el.click({ timeout: 5000 }).catch((e) => inert.push(`${label}: "${meta.text}" not clickable (${String(e).slice(0, 60)})`));
        await sleep(220);
        page.off('filechooser', onChooser);
        page.off('download', onDownload);
        tested++;
        if (!external && (await snapshot()) === a0) inert.push(`${label ?? 'HUD'}: "${meta.text}"`);
      }
    }
    check(`no clickable-but-inert controls (${tested} tested)`, inert.length === 0, inert.join(' | '));
    await app(() => { const a = window.__genesis; a.deleteSave('inert-base'); });
  }

  /* ---- narrow layout ---- */
  await page.setViewportSize({ width: 740, height: 800 });
  await page.keyboard.press('Escape');
  await sleep(200);
  await shot('26-narrow-hud');
  await rail('Development');
  await shot('27-narrow-development');
  await rail('Statistics');
  await shot('28-narrow-statistics');
  const overflow = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll('.gx-root *')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1) && !el.closest('.gx-stat__pop') && !el.closest('.gx-labels') && !el.closest('.gx-tabs')) bad.push(el.className || el.tagName);
    }
    return bad.slice(0, 6);
  });
  check('narrow: nothing overflows horizontally', overflow.length === 0, overflow.join(', '));
  await page.setViewportSize({ width: 390, height: 780 });
  await rail('Overview');
  await shot('29-phone-overview');
  await rail('Game menu');
  await page.locator('.gx-panel .gx-btn.is-danger').scrollIntoViewIfNeeded();
  await page.click('.gx-panel .gx-btn.is-danger');
  await page.click('.gx-confirm .gx-btn.is-danger');
  await page.waitForSelector('.gx-wordmark');
  check('quit to menu works (in-page confirmation)', (await app(() => window.__genesis.screen.value)) === 'menu');
  await shot('30-phone-menu');
  await page.click('.gx-menu__item:has-text("New Game")');
  await shot('31-phone-picker');

  check('no browser dialogs used', dialogs === 0, `${dialogs}`);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
