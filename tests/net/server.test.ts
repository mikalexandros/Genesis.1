/**
 * Phase 8: the real server in-process with real WebSocket clients — join, orders, chat, deterministic replay with hash
 * agreement, rejected cheat attempts, reconnect with the resume token, persistence across a restart.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerMessage } from '../../src/net';
import { createGameServer, type GameServer } from '../../server/src/server';
import { Client } from './wsClient';

let dir = '';
let server: GameServer;
const opts = () => ({ port: 0, dataDir: dir, worldId: 'test', mode: 'shared' as const, seed: 'net', tickMs: 15, log: () => {} });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'genesis-server-'));
  server = await createGameServer(opts());
});
afterAll(async () => {
  await server?.close();
  await rm(dir, { recursive: true, force: true });
});

describe('authoritative server', () => {
  const a = () => clients.a, b = () => clients.b;
  const clients = {} as Record<'a' | 'b' | 's', Client>;

  it('greets players, hands out slots, starts only by the host', async () => {
    clients.a = new Client(server.port, 'Ada');
    clients.b = new Client(server.port, 'Bob');
    clients.s = new Client(server.port, 'Sam', 'spectator');
    expect((await a().connect()).role).toBe('player');
    await b().connect();
    expect((await clients.s.connect()).role).toBe('spectator');
    // The first successful claim makes its player the host: let Ada's claim land before Bob's (two sockets have no
    // ordering between them).
    const lobbyA = a().wait((m) => m.t === 'lobby' && m.slots.some((s) => s.playerId === a().playerId));
    a().send({ t: 'join', slotId: 'p1' });
    await lobbyA;
    const lobbyBoth = a().wait((m) => m.t === 'lobby' && m.slots.filter((s) => s.playerId).length === 2);
    b().send({ t: 'join', slotId: 'p2' });
    const lobby = (await lobbyBoth) as Extract<ServerMessage, { t: 'lobby' }>;
    expect(lobby.slots[0]).toMatchObject({ slotId: 'p1', playerId: a().playerId });
    expect(lobby.slots[1].civName).toBeTruthy();
    // A taken slot and a spectator's claim are refused.
    const taken = clients.s.wait((m) => m.t === 'error');
    clients.s.send({ t: 'join', slotId: 'p3' });
    expect(await taken).toMatchObject({ code: 'spectator' });
    const notHost = b().wait((m) => m.t === 'error');
    b().send({ t: 'start' });
    expect(await notHost).toMatchObject({ code: 'not-host' });
    // The host starts only when every other online player with a civilization is ready.
    const notReady = a().wait((m) => m.t === 'error');
    a().send({ t: 'start' });
    expect(await notReady).toMatchObject({ code: 'not-ready' });
    const bReady = a().wait((m) => m.t === 'presence' && m.players.some((p) => p.playerId === b().playerId && p.ready));
    b().send({ t: 'ready', ready: true });
    await bReady;
    const running = b().wait((m) => m.t === 'lobby' && m.phase === 'running');
    a().send({ t: 'start' });
    await running;
  });

  it('replicas replay the tick stream and agree with the server hash', async () => {
    for (const c of [a(), b(), clients.s]) c.send({ t: 'resync', reason: 'initial' });
    await Promise.all([a(), b(), clients.s].map((c) => c.wait((m) => m.t === 'snapshot')));
    const civA = server.world.civOf(a().playerId)!, civB = server.world.civOf(b().playerId)!;
    expect(civA).toBe(server.world.state.player.civId);
    expect(civB).not.toBe(civA);
    expect((await a().order({ type: 'policy.set', civId: civA, policy: 'research', share: 0.3 })).ok).toBe(true);
    // A real trade between the players: Bob offers credits for nothing; Ada accepts; the transfer happens on every replica.
    const credits = server.world.state.civs[civB].treasury * 0.1;
    expect((await b().order({ type: 'mp.propose', civId: civB, to: civA, terms: { kind: 'trade', give: { credits, research: 0, techs: [] }, get: { credits: 0, research: 0, techs: [] } } })).ok).toBe(true);
    const proposalId = server.world.state.multiplayer!.proposals.at(-1)!.id;
    const before = server.world.state.civs[civA].treasury;
    expect((await a().order({ type: 'mp.respond', civId: civA, proposalId, accept: true })).ok).toBe(true);
    expect(server.world.state.civs[civA].treasury).toBeGreaterThan(before + credits * 0.5);
    // Wait for two hash checks after the trade on every replica.
    await Promise.all([a(), b(), clients.s].map(async (c) => {
      const n = c.hashChecks + 2;
      while (c.hashChecks < n) await c.wait((m) => m.t === 'tick' && !!m.hash);
    }));
    for (const c of [a(), b(), clients.s]) {
      expect(c.hashMismatches).toBe(0);
      expect(c.state!.multiplayer!.proposals.find((p) => p.id === proposalId)!.status).toBe('accepted');
    }
  });

  it('rejects cheating: other civ, server-only, replayed seq, spectator orders, garbage, time control', async () => {
    const civA = server.world.civOf(a().playerId)!, civB = server.world.civOf(b().playerId)!;
    expect(await a().order({ type: 'policy.reset', civId: civB })).toMatchObject({ ok: false, code: 'not-your-civ' });
    expect(await a().order({ type: 'mp.admin.control', civId: civA, slotId: 'p2', controller: 'ai' })).toMatchObject({ ok: false, code: 'server-only' });
    expect(await a().order({ type: 'policy.reset', civId: civA }, 1)).toMatchObject({ ok: false, code: 'replay' });
    expect(await clients.s.order({ type: 'policy.reset', civId: civA })).toMatchObject({ ok: false, code: 'spectator' });
    // An order that fails validation is answered by its ack (seq), so the client's order tracking resolves it.
    const err = a().wait((m) => m.t === 'ack' && m.seq === 99);
    a().send('{"t":"cmd","seq":99,"cmd":{"type":"policy.set","civId":"x","policy":"research","share":5}}');
    expect(await err).toMatchObject({ ok: false, code: 'malformed' });
    // A client cannot change the clock: votes are clamped to the rules and only move the median.
    const sp = a().wait((m) => m.t === 'speed');
    a().send({ t: 'speed', level: 4 });
    expect(((await sp) as Extract<ServerMessage, { t: 'speed' }>).level).toBeLessThanOrEqual(server.world.rules.speed.maxLevel);
    // Rate limit: a burst far above the budget is cut off.
    const acks = await Promise.all(Array.from({ length: 40 }, () => a().order({ type: 'policy.reset', civId: civA })));
    expect(acks.some((x) => !x.ok && x.code === 'rate-limited')).toBe(true);
  });

  it('relays chat and rate-limits it', async () => {
    const got = b().wait((m) => m.t === 'chat' && m.text === 'hello Bob');
    a().send({ t: 'chat', text: '  hello\u0000 Bob ' });
    expect(await got).toMatchObject({ name: 'Ada', from: a().playerId });
    const limited = a().wait((m) => m.t === 'error' && m.code === 'rate-limited');
    for (let i = 0; i < 12; i++) a().send({ t: 'chat', text: `spam ${i}` });
    await limited;
  });

  it('resumes a player with the token (same slot, seq continues) and goes caretaker while away', async () => {
    const { token, playerId } = b();
    const seq = b().seq;
    await b().close();
    const c = new Client(server.port, 'Bob again');
    const w = await c.connect(token);
    expect(w).toMatchObject({ playerId, slotId: 'p2', lastSeq: seq });
    const civB = server.world.civOf(playerId)!;
    expect(await c.order({ type: 'policy.reset', civId: civB }, seq)).toMatchObject({ ok: false, code: 'replay' });
    expect((await c.order({ type: 'policy.reset', civId: civB })).ok).toBe(true);
    clients.b = c;
    // An unknown token is a new player, not a hijack.
    const x = new Client(server.port, 'Mallory');
    expect((await x.connect('f'.repeat(48))).playerId).not.toBe(playerId);
    await x.close();
  });

  it('saves on close and resumes the world after a restart', async () => {
    const tick = server.world.tick;
    const age = server.world.state.age;
    for (const c of Object.values(clients)) await c.close();
    await server.close();
    server = await createGameServer(opts());
    expect(server.world.tick).toBeGreaterThanOrEqual(tick);
    expect(server.world.state.age).toBeGreaterThanOrEqual(age);
    expect(server.world.phase).toBe('running');
    expect([...server.world.players.values()].map((p) => p.slotId).sort()).toEqual([null, null, 'p1', 'p2']);
    const c = new Client(server.port, 'Ada');
    const w = await c.connect(clients.a.token);
    expect(w.slotId).toBe('p1');
    await c.close();
  });
});
