/**
 * Phase 8 end-to-end: REAL multiplayer. Starts the authoritative GENESIS server (`server/src/main.ts` via tsx) on a free
 * port with its own data directory, serves dist/ (vite preview) and drives three Chromium clients:
 *   A and B join through the main menu, the lobby shows both, chat is relayed, the host starts; each client controls only
 *   its own civilization (a forged order for the other civ is refused by the server and shown); a trade from A to B is
 *   accepted by B and both replicas show the transfer; voting the speed to pause works and both replicas hash
 *   identically at the same tick; a spectator sees the world and cannot command; B drops and resumes (same slot), B
 *   reloads the page and resumes with its token; the server restarts and both resume from the saved world; singleplayer
 *   is unaffected; no console errors. Screenshots (1280×720, deviceScaleFactor 1) → test-output/multiplayer/.
 *
 *   npm run build && node tools/e2e/multiplayer.cjs      (E2E_URL=http://127.0.0.1:5173 to use a running web server)
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'test-output', 'multiplayer');
const VIEW = { width: 1280, height: 720 };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? '' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 600) : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function ping(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function startWeb() {
  if (process.env.E2E_URL) return { url: process.env.E2E_URL.replace(/\/$/, ''), stop: () => {} };
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run "npm run build" first.');
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    if (await ping(url + '/')) return { url, stop: () => child.kill() };
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  child.kill();
  throw new Error('preview server did not start:\n' + log);
}

/** The real GENESIS server as a child process (SIGINT = save and exit). */
async function startGameServer(port, dataDir) {
  const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const child = spawn(process.execPath, [tsx, path.join(ROOT, 'server', 'src', 'main.ts')], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, WORLD: 'e2e', WORLD_NAME: 'E2E Universe', MODE: 'shared', SCENARIO: 'modern', SEED: 'e2e-multiplayer' },
  });
  const srv = { child, log: '' };
  child.stdout.on('data', (d) => { srv.log += d; });
  child.stderr.on('data', (d) => { srv.log += d; });
  for (let i = 0; i < 120; i++) {
    if (/on ws:\/\/localhost:\d+/.test(srv.log)) return srv;
    if (child.exitCode !== null) break;
    await sleep(250);
  }
  child.kill('SIGKILL');
  throw new Error('game server did not start:\n' + srv.log);
}

function stopGameServer(srv) {
  return new Promise((resolve) => {
    if (srv.child.exitCode !== null) return resolve(srv.child.exitCode);
    const t = setTimeout(() => { srv.child.kill('SIGKILL'); }, 15000);
    srv.child.once('exit', (code) => { clearTimeout(t); resolve(code); });
    srv.child.kill('SIGINT');
  });
}

async function openClient(browser, url, label, errors, quality) {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // Expected while the game server restarts: the browser logs refused WebSocket connections.
    if (/WebSocket connection to .* failed|ERR_CONNECTION_REFUSED/.test(t)) return;
    errors.push(`[${label}] console: ${t}`);
  });
  await page.goto(`${url}/${quality ? `?quality=${quality}` : ''}`, { waitUntil: 'load', timeout: 60_000 });
  await page.waitForFunction(() => !!window.__genesis, null, { timeout: 60_000 });
  await autoDismiss(page);
  return { context, page, label };
}

/** Major-event cards are modal; this run is about multiplayer, so they are acknowledged as they come. */
const autoDismiss = (page) => page.evaluate(() => {
  setInterval(() => {
    const app = window.__genesis;
    for (const e of app.majorEvents.peek()) app.dismissMajorEvent(e.id);
  }, 150);
});

/** Main menu → Multiplayer → connect form → Connect (real UI). */
async function connectViaMenu(page, wsUrl, name, spectator = false) {
  await page.locator('[data-menu="multiplayer"]').click();
  await page.locator('input[name="server"]').fill(wsUrl);
  await page.locator('input[name="player"]').fill(name);
  if (spectator) await page.locator('[role="radio"]', { hasText: 'Spectator' }).click();
  await page.locator('[data-mp-connect]').click();
}

const info = (page) => page.evaluate(() => {
  const app = window.__genesis;
  const c = app.connection.value;
  const id = app.mpIdentity.value;
  const s = app.net?.state ?? null;
  return {
    screen: app.screen.value, mode: app.sessionMode.value, status: c?.status ?? null, tick: c?.tick ?? 0, hashOk: c?.hashOk ?? null,
    hashChecks: c?.hashChecks ?? 0, desyncs: c?.desyncs ?? 0, latency: c?.latencyMs ?? null, speed: c?.speed ?? null,
    playerId: id?.playerId ?? null, slotId: id?.slotId ?? null, role: id?.role ?? null, phase: id?.phase ?? null,
    myCiv: app.myCivId, viewCiv: app.state?.player.civId ?? null, age: s?.age ?? null,
  };
});

/** FNV over the replica's canonical text (same idea as src/net/hash.ts), with the tick it belongs to. */
const replicaHash = (page) => page.evaluate(() => {
  const app = window.__genesis;
  const text = app.sim.serialize(app.net.state);
  let a = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
  return { tick: app.connection.value.tick, hash: (a >>> 0).toString(16), age: app.net.state.age, len: text.length };
});

async function waitFor(page, fn, arg, timeout = 60_000) {
  return page.waitForFunction(fn, arg, { timeout, polling: 250 });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genesis-mp-'));
  const web = await startWeb();
  const gamePort = await freePort();
  let srv = await startGameServer(gamePort, dataDir);
  const wsUrl = `ws://127.0.0.1:${gamePort}`;
  const browser = await chromium.launch();
  const errors = [];
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) });

  try {
    const A = await openClient(browser, web.url, 'A', errors);
    const B = await openClient(browser, web.url, 'B', errors, 'low');

    /* ---- connect through the main menu ---- */
    await A.page.locator('[data-menu="multiplayer"]').click();
    await A.page.locator('input[name="server"]').fill(wsUrl);
    await A.page.locator('input[name="player"]').fill('Ada');
    await shot(A.page, '01-connect-form.png');
    const hostHelp = await A.page.locator('.gx-mphost summary').count();
    check('main menu has a Multiplayer entry with a connect form and host instructions', hostHelp === 1);
    await A.page.locator('[data-mp-connect]').click();
    await waitFor(A.page, () => window.__genesis.screen.value === 'lobby' && !!window.__genesis.lobby.value);
    await connectViaMenu(B.page, wsUrl, 'Babbage');
    await waitFor(B.page, () => window.__genesis.screen.value === 'lobby' && !!window.__genesis.lobby.value);

    /* ---- lobby: claim slots, both visible, rules shown ---- */
    await A.page.locator('[data-take="p1"]').click();
    await waitFor(A.page, () => window.__genesis.mpIdentity.value?.slotId === 'p1');
    await B.page.locator('[data-take="p2"]').click();
    await waitFor(B.page, () => window.__genesis.mpIdentity.value?.slotId === 'p2');
    await waitFor(A.page, () => !!document.querySelector('[data-slot="p2"][data-player="Babbage"]'));
    const lobbyA = await A.page.evaluate(() => ({
      p1: document.querySelector('[data-slot="p1"]')?.getAttribute('data-player'),
      p2: document.querySelector('[data-slot="p2"]')?.getAttribute('data-player'),
      rules: document.querySelectorAll('[data-rules] li').length,
      fairness: /caretaker/i.test(document.querySelector('[data-rules]')?.textContent ?? '') && /Catch-up/.test(document.querySelector('[data-rules]')?.textContent ?? ''),
      p2civ: document.querySelector('[data-slot="p2"] strong')?.textContent,
    }));
    check('lobby shows both players on their slots (A sees B on p2 with its founded civilization)', lobbyA.p1 === 'Ada' && lobbyA.p2 === 'Babbage' && !!lobbyA.p2civ && lobbyA.p2civ !== 'A new world', JSON.stringify(lobbyA));
    check('lobby lists the server rules incl. fairness (caretaker, catch-up)', lobbyA.rules >= 6 && lobbyA.fairness, JSON.stringify(lobbyA));

    /* ---- chat ---- */
    await A.page.locator('.gx-chat__form input').fill('Hello from Ada');
    await A.page.locator('.gx-chat__form button[type="submit"]').click();
    await waitFor(B.page, () => [...document.querySelectorAll('.gx-chat__line')].some((l) => /Hello from Ada/.test(l.textContent)));
    check('chat is relayed by the server (B sees A\'s message)', true);

    /* ---- ready + start ---- */
    await A.page.locator('[data-ready-toggle]').click();
    await B.page.locator('[data-ready-toggle]').click();
    await waitFor(A.page, () => !!document.querySelector('[data-slot="p2"][data-ready="1"]') && !!document.querySelector('[data-slot="p1"][data-ready="1"]'));
    await shot(A.page, '02-lobby-host.png');
    check('ready flags are shared (A sees both ready)', true);
    await A.page.locator('[data-start]').click();
    await waitFor(A.page, () => window.__genesis.screen.value === 'game', null, 120_000);
    await waitFor(B.page, () => window.__genesis.screen.value === 'game', null, 120_000);
    const ia = await info(A.page);
    const ib = await info(B.page);
    check('both clients enter the game, each viewing its own civilization', ia.myCiv && ib.myCiv && ia.myCiv !== ib.myCiv && ia.viewCiv === ia.myCiv && ib.viewCiv === ib.myCiv, JSON.stringify({ ia, ib }));

    /* ---- time runs on the server; hashes agree ---- */
    await waitFor(A.page, () => window.__genesis.connection.value?.hashChecks >= 2, null, 90_000);
    await waitFor(B.page, () => window.__genesis.connection.value?.hashChecks >= 2, null, 90_000);
    const ia2 = await info(A.page);
    const ib2 = await info(B.page);
    check('the server advances time; both replicas pass the server hash checks without desync', ia2.age > ia.age && ia2.hashOk === true && ib2.hashOk === true && ia2.desyncs === 0 && ib2.desyncs === 0, JSON.stringify({ ia2, ib2 }));
    check('connection indicator shows latency and sync state', await A.page.evaluate(() => {
      const el = document.querySelector('.gx-top .gx-net');
      return !!el && el.getAttribute('data-net-status') === 'synced';
    }) && ia2.latency !== null, JSON.stringify(ia2));

    /* ---- anti-cheat: an order for the other civ is refused and shown ---- */
    const forged = await B.page.evaluate((civA) => {
      const app = window.__genesis;
      return app.net.sendRaw({ type: 'policy.reset', civId: civA });
    }, ia.myCiv);
    await waitFor(B.page, () => window.__genesis.mpLastReject.value?.code === 'not-your-civ', null, 20_000);
    const rej = await B.page.evaluate(() => ({ r: window.__genesis.mpLastReject.value, notice: window.__genesis.notice.value?.text ?? '' }));
    check('a forged order for another civilization is refused by the server (not-your-civ) and shown to the player', forged > 0 && rej.r.code === 'not-your-civ' && /refused/.test(rej.notice), JSON.stringify(rej));
    const spoof = await B.page.evaluate(() => {
      const app = window.__genesis;
      return app.net.sendRaw({ type: 'mp.admin.claim', civId: app.state.player.civId, slotId: 'p3', playerName: 'x' });
    });
    await waitFor(B.page, () => window.__genesis.mpLastReject.value?.code === 'server-only', null, 20_000);
    check('a server-only command from a client is refused (server-only)', spoof > 0);

    /* ---- trade A → B through the Players panel ---- */
    await A.page.locator('[data-rail="players"]').click();
    await A.page.waitForTimeout(800);
    await shot(A.page, '03-players-standings.png');
    const board = await A.page.evaluate(() => [...document.querySelectorAll('.gx-board__row')].map((r) => ({ civ: r.getAttribute('data-civ'), score: Number(r.getAttribute('data-score')) })));
    check('players panel shows the leaderboard from sim stats (both civs, numeric scores)', board.length >= 2 && board.some((b) => b.civ === ia.myCiv) && board.some((b) => b.civ === ib.myCiv) && board.every((b) => Number.isFinite(b.score) && b.score > 0), JSON.stringify(board));
    await A.page.locator('[data-tab="civs"]').click();
    await A.page.locator(`[data-pciv="${ib.myCiv}"] .gx-pciv__head`).click();
    const amount = await A.page.evaluate(() => {
      const app = window.__genesis;
      const civ = app.state.civs[app.state.player.civId];
      return Math.max(1, Math.floor(civ.treasury * 0.1));
    });
    await A.page.locator(`[data-trade-form="${ib.myCiv}"] input[aria-label="We give: credits"]`).fill(String(amount));
    await A.page.waitForTimeout(300);
    await shot(A.page, '04-trade-offer.png');
    await A.page.locator(`[data-trade-form="${ib.myCiv}"] button[type="submit"]`).click();
    await waitFor(B.page, () => window.__genesis.mpInbox.value.length > 0, null, 30_000);
    const notified = await B.page.evaluate(() => ({ notice: window.__genesis.notice.value?.text ?? '', badge: document.querySelector('[data-rail="players"] .gx-rail__badge')?.textContent ?? '' }));
    check('B is notified of the incoming proposal (notice + badge on Players)', /proposes/.test(notified.notice) && notified.badge === '1', JSON.stringify(notified));
    await B.page.locator('[data-rail="players"]').click();
    await B.page.locator('[data-tab="proposals"]').click();
    await B.page.waitForTimeout(500);
    await shot(B.page, '05-incoming-proposal.png');
    const before = await B.page.evaluate((civA) => {
      const s = window.__genesis.net.state;
      return { a: s.civs[civA].treasury, b: s.civs[s.multiplayer.slots.find((x) => x.id === 'p2').civId].treasury };
    }, ia.myCiv);
    await B.page.locator('.gx-prop.is-in [data-accept]').first().click();
    await waitFor(B.page, () => window.__genesis.net.state.multiplayer.proposals.some((p) => p.status === 'accepted'), null, 30_000);
    await waitFor(A.page, () => window.__genesis.net.state.multiplayer.proposals.some((p) => p.status === 'accepted'), null, 30_000);
    const traded = await Promise.all([A.page, B.page].map((p) => p.evaluate(() => {
      const s = window.__genesis.net.state;
      const rel = Object.values(s.multiplayer.relations)[0];
      return { credits: rel?.traded.credits ?? 0, status: s.multiplayer.proposals.map((p) => p.status) };
    })));
    check('B accepts; both replicas record the transfer of exactly the offered credits', traded[0].credits === amount && traded[1].credits === amount, JSON.stringify({ amount, traded, before }));
    await B.page.waitForTimeout(500);
    await shot(B.page, '06-proposal-accepted.png');

    /* ---- speed: vote to pause, replicas identical at the same tick ---- */
    await A.page.keyboard.press('Escape');
    await A.page.locator('.gx-time__btn').first().click();
    await B.page.locator('.gx-time__btn').first().click();
    await waitFor(A.page, () => window.__genesis.connection.value?.speed === 0, null, 20_000);
    const ageP = (await info(A.page)).age;
    await A.page.waitForTimeout(2500);
    const ageP2 = (await info(A.page)).age;
    check('speed votes reach the server: both vote pause → the world stops', ageP2 === ageP, JSON.stringify({ ageP, ageP2 }));
    let same = null;
    for (let i = 0; i < 20 && !same; i++) {
      const [ha, hb] = await Promise.all([replicaHash(A.page), replicaHash(B.page)]);
      if (ha.tick === hb.tick) same = { ha, hb };
      else await sleep(150);
    }
    check('both replicas are byte-identical at the same server tick', same && same.ha.hash === same.hb.hash && same.ha.len === same.hb.len, JSON.stringify(same));
    await A.page.locator('.gx-time__btn').nth(2).click();
    await B.page.locator('.gx-time__btn').nth(2).click();
    await waitFor(A.page, () => window.__genesis.connection.value?.speed === 2, null, 20_000);

    /* ---- spectator ---- */
    const C = await openClient(browser, web.url, 'C', errors, 'low');
    await connectViaMenu(C.page, wsUrl, 'Watcher', true);
    await waitFor(C.page, () => window.__genesis.screen.value === 'game', null, 120_000);
    const sc = await C.page.evaluate(() => {
      const app = window.__genesis;
      const r = app.dispatch({ type: 'policy.reset', civId: app.state.player.civId });
      return { role: app.mpIdentity.value.role, ok: r.ok, error: r.error ?? '' };
    });
    check('a spectator sees the running world and cannot give orders', sc.role === 'spectator' && !sc.ok && /Spectators/.test(sc.error), JSON.stringify(sc));
    await C.context.close();

    /* ---- B drops and resumes ---- */
    const ib3 = await info(B.page);
    await B.page.evaluate(() => window.__genesis.net.dropConnection());
    await waitFor(B.page, () => window.__genesis.connection.value?.status === 'synced' && window.__genesis.connection.value.tick > 0, null, 60_000);
    const ib4 = await info(B.page);
    check('B loses the connection and resumes automatically (same player, slot and civ)', ib4.playerId === ib3.playerId && ib4.slotId === 'p2' && ib4.myCiv === ib.myCiv && ib4.screen === 'game', JSON.stringify({ ib3, ib4 }));

    /* ---- B reloads the page and resumes with its token ---- */
    await B.page.reload({ waitUntil: 'load' });
    await B.page.waitForFunction(() => !!window.__genesis, null, { timeout: 60_000 });
    await autoDismiss(B.page);
    await connectViaMenu(B.page, wsUrl, 'Babbage');
    await waitFor(B.page, () => window.__genesis.screen.value === 'game', null, 120_000);
    const ib5 = await info(B.page);
    check('after a page reload B resumes with its token straight into its civilization', ib5.playerId === ib3.playerId && ib5.slotId === 'p2' && ib5.myCiv === ib.myCiv, JSON.stringify(ib5));
    await waitFor(B.page, () => window.__genesis.connection.value?.hashOk === true, null, 60_000);

    /* ---- server restart: world saved, clients resume ---- */
    const ageBefore = (await info(A.page)).age;
    const code = await stopGameServer(srv);
    const saved = fs.existsSync(path.join(dataDir, 'worlds', 'e2e.json'));
    check('the server saves the world on shutdown', code === 0 && saved, `exit ${code}, file ${saved}`);
    await waitFor(A.page, () => ['reconnecting', 'closed', 'error'].includes(window.__genesis.connection.value?.status), null, 20_000);
    await shot(A.page, '07-server-down.png');
    srv = await startGameServer(gamePort, dataDir);
    check('the restarted server resumes the saved world', /resumed world "e2e"/.test(srv.log), srv.log.split('\n').slice(0, 3).join(' | '));
    await waitFor(A.page, () => window.__genesis.connection.value?.status === 'synced', null, 90_000);
    await waitFor(B.page, () => window.__genesis.connection.value?.status === 'synced', null, 90_000);
    const [ra, rb] = await Promise.all([info(A.page), info(B.page)]);
    const tradedAfter = await A.page.evaluate(() => Object.values(window.__genesis.net.state.multiplayer.relations)[0]?.traded.credits ?? 0);
    check('after the restart both clients are back in their civilizations with the saved history (age kept, trade kept)',
      ra.myCiv === ia.myCiv && rb.myCiv === ib.myCiv && ra.age >= ageBefore - 1e-9 && tradedAfter === amount, JSON.stringify({ ra, rb, ageBefore, tradedAfter }));
    await waitFor(A.page, () => window.__genesis.connection.value?.hashOk === true, null, 60_000);
    await A.page.locator('.gx-top .gx-net__chip').click();
    await A.page.waitForTimeout(300);
    await shot(A.page, '08-connection-details.png');
    await A.page.locator('.gx-top .gx-net__chip').click();

    /* ---- B (a civ on another world) has no Earth sections ---- */
    const railB = await B.page.evaluate(() => [...document.querySelectorAll('[data-rail]')].map((b) => b.getAttribute('data-rail')));
    const railA = await A.page.evaluate(() => [...document.querySelectorAll('[data-rail]')].map((b) => b.getAttribute('data-rail')));
    check('Earth sections (nations, wars, alien diplomacy) belong to slot 1 only; Players is on both rails', railA.includes('world') && !railB.includes('world') && !railB.includes('diplomacy') && railA[0] === 'players' && railB[0] === 'players', JSON.stringify({ railA, railB }));
    await B.page.keyboard.press('Escape');
    await B.page.waitForTimeout(1500);
    await shot(B.page, '09-b-homeworld.png');

    /* ---- leave → singleplayer still works exactly as before ---- */
    await A.page.evaluate(() => window.__genesis.leaveMultiplayer());
    await waitFor(A.page, () => window.__genesis.screen.value === 'menu' && window.__genesis.sessionMode.value === 'single');
    const sp = await A.page.evaluate(async () => {
      const app = window.__genesis;
      app.newGame({ scenarioId: 'modern' });
      const age0 = app.state.age;
      const mp = app.state.multiplayer;
      app.setSpeed(3);
      await new Promise((r) => setTimeout(r, 2500));
      return { mode: app.sessionMode.value, mp, advanced: app.state.age > age0, saved: !!app.saveGame('e2e-sp', 'sp') };
    });
    check('singleplayer after leaving: no multiplayer state, local time advances, saving works', sp.mode === 'single' && sp.mp === null && sp.advanced && sp.saved, JSON.stringify(sp));

    check('no console errors in any client', errors.length === 0, errors.slice(0, 6).join(' | '));
    await A.context.close();
    await B.context.close();
  } catch (err) {
    check('run completed', false, err && err.stack ? err.stack : String(err));
    console.log('client errors:', errors.slice(0, 10).join('\n'));
    if (process.env.E2E_DEBUG) for (const p of browser.contexts().flatMap((c) => c.pages())) console.log(JSON.stringify(await info(p).catch((e) => String(e))), JSON.stringify(await p.evaluate(() => window.__genesis.connection.value).catch(() => null)));
    console.log(srv.log.split('\n').slice(-20).join('\n'));
  } finally {
    await browser.close();
    await stopGameServer(srv);
    web.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots in ${path.relative(ROOT, OUT)}/`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
