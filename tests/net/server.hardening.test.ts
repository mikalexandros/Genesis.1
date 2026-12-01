/**
 * Phase 8: server hardening against hostile or careless clients — socket errors never take the process down, fatal
 * errors and silent sockets are disconnected, idle visitors cannot lock players out, the host is a slot holder and moves
 * on, start waits for ready players, slots are released on leave, names are unique and chat budgets hold per address.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import type { ServerMessage } from '../../src/net';
import { createGameServer, type GameServer, type ServerOptions } from '../../server/src/server';
import { medianVote } from '../../server/src/world';
import { Client } from './wsClient';

let dir = '';
let server: GameServer | null = null;
const open: Client[] = [];

async function start(patch: Partial<ServerOptions> = {}): Promise<GameServer> {
  dir = await mkdtemp(join(tmpdir(), 'genesis-hard-'));
  server = await createGameServer({ port: 0, dataDir: dir, worldId: 'hard', mode: 'shared', seed: 'net', tickMs: 15, log: () => {}, ...patch });
  return server;
}
async function client(name: string, role: 'player' | 'spectator' = 'player', token: string | null = null): Promise<Client> {
  const c = new Client(server!.port, name, role);
  await c.connect(token);
  open.push(c);
  return c;
}
const closed = (ws: WebSocket): Promise<number> => new Promise((res) => (ws.readyState === ws.CLOSED ? res(-1) : ws.once('close', (code) => res(code))));
const rawSocket = async (): Promise<WebSocket> => {
  const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`);
  ws.on('error', () => {});
  await new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej); });
  return ws;
};
const lobbyOf = (c: Client, pred: (m: Extract<ServerMessage, { t: 'lobby' }>) => boolean) =>
  c.wait((m) => m.t === 'lobby' && pred(m)) as Promise<Extract<ServerMessage, { t: 'lobby' }>>;
async function ticks(n: number): Promise<void> {
  const until = server!.world.tick + n;
  while (server!.world.tick < until) await new Promise((r) => setTimeout(r, 10));
}

afterEach(async () => {
  for (const c of open.splice(0)) if (c.ws.readyState === c.ws.OPEN) c.ws.close();
  await server?.close();
  server = null;
  await rm(dir, { recursive: true, force: true });
});

describe('server hardening', () => {
  it('an oversized or invalid frame closes only that socket; the world keeps ticking', async () => {
    await start();
    const a = await client('Ada');
    const big = await rawSocket();
    big.send('x'.repeat(70_000));
    await closed(big);
    const bad = await rawSocket();
    bad.send(Buffer.from([0xff, 0xfe, 0xfd]), { binary: false });
    await closed(bad);
    const t = server!.world.tick;
    await ticks(3);
    expect(server!.world.tick).toBeGreaterThan(t);
    // The honest client is still served.
    const pong = a.wait((m) => m.t === 'pong');
    a.send({ t: 'ping', id: 1, at: 0 });
    await pong;
  });

  it('fatal errors disconnect; a socket that never says hello is closed', async () => {
    await start({ helloTimeoutMs: 100 });
    const rude = await rawSocket();
    const msgs: ServerMessage[] = [];
    rude.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    rude.send(JSON.stringify({ t: 'ping', id: 1, at: 0 }));
    await closed(rude);
    expect(msgs[0]).toMatchObject({ t: 'error', fatal: true });
    const silent = await rawSocket();
    const t0 = Date.now();
    await closed(silent);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('the host is a slot holder (never a spectator), moves on when away, and start waits for ready players', async () => {
    await start({ hostGraceMs: 50 });
    const s = await client('Sam', 'spectator');
    const a = await client('Ada');
    const b = await client('Bob');
    expect(server!.world.hostId).toBeNull();
    const both = lobbyOf(a, (m) => m.slots.filter((x) => x.playerId).length === 2);
    a.send({ t: 'join', slotId: 'p1' });
    await lobbyOf(a, (m) => m.slots.some((x) => x.playerId === a.playerId));
    b.send({ t: 'join', slotId: 'p2' });
    expect((await both).hostId).toBe(a.playerId);
    // The spectator cannot start; neither can the host while Bob is not ready.
    const ns = s.wait((m) => m.t === 'error');
    s.send({ t: 'start' });
    expect(await ns).toMatchObject({ code: 'not-host' });
    // The host goes away: Bob, the remaining slot holder, becomes host after the grace time.
    await a.close();
    const bHost = await lobbyOf(b, (m) => m.hostId === b.playerId);
    expect(bHost.phase).toBe('lobby');
    // Ada left the lobby (explicitly or not) — her slot is kept while she only disconnected.
    expect(bHost.slots.find((x) => x.slotId === 'p1')!.playerId).toBe(a.playerId);
    const running = lobbyOf(b, (m) => m.phase === 'running');
    b.send({ t: 'start' });
    await running;
  });

  it('start is refused until every other online slot holder is ready', async () => {
    await start();
    const a = await client('Ada');
    const b = await client('Bob');
    a.send({ t: 'join', slotId: 'p1' });
    await lobbyOf(a, (m) => m.hostId === a.playerId);
    b.send({ t: 'join', slotId: 'p2' });
    await lobbyOf(a, (m) => m.slots.filter((x) => x.playerId).length === 2);
    const refused = a.wait((m) => m.t === 'error');
    a.send({ t: 'start' });
    expect(await refused).toMatchObject({ code: 'not-ready', message: expect.stringContaining('Bob') });
    b.send({ t: 'ready', ready: true });
    await a.wait((m) => m.t === 'presence' && m.players.some((p) => p.playerId === b.playerId && p.ready));
    const running = lobbyOf(a, (m) => m.phase === 'running');
    a.send({ t: 'start' });
    await running;
  });

  it('leaving the lobby or giving up the civilization frees the slot for newcomers', async () => {
    await start();
    const a = await client('Ada');
    const b = await client('Bob');
    a.send({ t: 'join', slotId: 'p1' });
    await lobbyOf(a, (m) => m.hostId === a.playerId);
    b.send({ t: 'join', slotId: 'p2' });
    await lobbyOf(a, (m) => m.slots[1].playerId === b.playerId);
    b.send({ t: 'leave' });
    await lobbyOf(a, (m) => m.slots[1].playerId === null);
    expect(server!.world.state.multiplayer!.slots[1]).toMatchObject({ playerName: null, controller: 'ai' });
    const c = await client('Cy');
    c.send({ t: 'join', slotId: 'p2' });
    await lobbyOf(a, (m) => m.slots[1].playerId === c.playerId);
    c.send({ t: 'ready', ready: true });
    await a.wait((m) => m.t === 'presence' && m.players.some((p) => p.playerId === c.playerId && p.ready));
    a.send({ t: 'start' });
    await lobbyOf(a, (m) => m.phase === 'running');
    // While running, a plain leave keeps the civ (caretaker); leave + release frees it.
    c.send({ t: 'leave', release: true });
    await lobbyOf(a, (m) => m.slots[1].playerId === null);
    const d = await client('Di');
    d.send({ t: 'join', slotId: 'p2' });
    await lobbyOf(a, (m) => m.slots[1].playerId === d.playerId);
  });

  it('persistent world: a drive-by claim (no order given) is released on leave; a real player keeps the civ', async () => {
    await start({ mode: 'persistent' });
    const a = await client('Ada');
    a.send({ t: 'join', slotId: 'p1' });
    await lobbyOf(a, (m) => m.slots[0].playerId === a.playerId);
    const civA = server!.world.civOf(a.playerId)!;
    expect((await a.order({ type: 'policy.reset', civId: civA })).ok).toBe(true);
    const drive = await client('Drive');
    drive.send({ t: 'join', slotId: 'p2' });
    await lobbyOf(a, (m) => m.slots[1].playerId === drive.playerId);
    drive.send({ t: 'leave' });
    await lobbyOf(a, (m) => m.slots[1].playerId === null);
    a.send({ t: 'leave' });
    await closed(a.ws);
    await ticks(3);
    expect(server!.world.players.get(a.playerId)!.slotId).toBe('p1');
    expect(server!.world.state.multiplayer!.slots[0].playerName).not.toBeNull();
  });

  it('idle visitors cannot lock a player out: the roster evicts the longest-seen visitor without a slot', async () => {
    await start({ maxRoster: 4 });
    const a = await client('Ada');
    a.send({ t: 'join', slotId: 'p1' });
    await lobbyOf(a, (m) => m.hostId === a.playerId);
    const idle = [await client('Idle1', 'spectator'), await client('Idle2', 'spectator'), await client('Idle3', 'spectator')];
    expect(server!.world.players.size).toBe(4);
    const kicked = closed(idle[0].ws);
    const newcomer = await client('New');
    await kicked;
    expect(server!.world.players.size).toBe(4);
    newcomer.send({ t: 'join', slotId: 'p2' });
    await lobbyOf(a, (m) => m.slots[1].playerId === newcomer.playerId);
  });

  it('names are unique; the chat budget holds per address across identities; unchanged ready is ignored', async () => {
    await start();
    const v = await client('Victim');
    const fakes = [await client('Victim'), await client('Victim'), await client('victim')];
    const names = [...server!.world.players.values()].map((p) => p.name);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
    let lines = 0;
    v.ws.on('message', (d) => { if ((JSON.parse(d.toString()) as ServerMessage).t === 'chat') lines++; });
    for (let i = 0; i < 5; i++) for (const f of fakes) f.send({ t: 'chat', text: `spam ${i}` });
    await ticks(5);
    // Burst of 3 per address (all fakes share 127.0.0.1), not 3 per identity.
    expect(lines).toBeLessThanOrEqual(3);
    let presence = 0;
    v.ws.on('message', (d) => { if ((JSON.parse(d.toString()) as ServerMessage).t === 'presence') presence++; });
    for (let i = 0; i < 30; i++) fakes[0].send({ t: 'ready', ready: true });
    await ticks(5);
    expect(presence).toBeLessThanOrEqual(1);
  });

  it('a speed vote of two players: neither can stop time alone', () => {
    expect(medianVote([0, 3])).toBe(2);
    expect(medianVote([0, 0])).toBe(0);
    expect(medianVote([0, 3, 3])).toBe(3);
    expect(medianVote([0, 0, 3])).toBe(0);
    expect(medianVote([1])).toBe(1);
  });

  it('caps open connections per address', async () => {
    await start({ maxConnectionsPerAddress: 2 });
    await client('One');
    await client('Two');
    const third = await rawSocket();
    expect(await closed(third)).toBe(1013);
  });
});
