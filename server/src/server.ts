/**
 * Phase 8: the GENESIS multiplayer server — one authoritative world over WebSockets (see src/net/protocol.ts).
 *
 * Authority: only this process calls sim.applyCommand / sim.advance on the world. Clients send orders (`cmd`) that are
 * checked here (schema → validateCommand in parseClientMessage; spectators; server-only commands; own civ; seq strictly
 * increasing = replay protection; token-bucket rate limit) and then queued; each tick (TICK_SECONDS) applies the queue,
 * adds the caretaker / AI orders for civs without an active human, advances time at the speed the rules give (never a
 * client's), and broadcasts one `tick` {cmds, dt, age, hash every HASH_EVERY_TICKS}. Snapshots on request (`resync`).
 * Presence (human / caretaker) changes are server-issued commands in the same stream. Worlds are saved atomically on an
 * interval (rules.saveIntervalSec), when the last player leaves and on shutdown; a restart resumes them.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  PROTOCOL_VERSION, TokenBucket, checkCommandAuthority, releaseAfterHoursOf, encode, hashText, parseClientMessage, type ClientMessage, type NetRole, type PlayerId,
  type PlayerPresence, type RejectCode, type ServerMessage,
} from '../../src/net';
import type { MultiplayerMode, MultiplayerRules } from '../../src/sim/types';
import { World, CARETAKER_EVERY_TICKS, TICK_SECONDS } from './world';
import { WorldStore, type StoredPlayer } from './storage';


export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface ServerOptions {
  /** 0 = any free port. */
  port: number;
  dataDir: string;
  worldId: string;
  worldName?: string;
  mode: MultiplayerMode;
  scenarioId?: string;
  seed?: string;
  /** Rule overrides for a new world (an existing world keeps its stored rules). */
  rules?: Partial<MultiplayerRules>;
  /** Real milliseconds per tick (default TICK_SECONDS; tests may run faster — the game time per tick stays the same). */
  tickMs?: number;
  log?: (line: string) => void;
  /** Limits (defaults below; tests shrink them). */
  helloTimeoutMs?: number;
  hostGraceMs?: number;
  maxRoster?: number;
  maxConnectionsPerAddress?: number;
}

export interface GameServer {
  port: number;
  world: World;
  /** Saves the world and closes every connection. */
  close(): Promise<void>;
  save(): Promise<void>;
}

interface Conn {
  ws: WebSocket;
  /** Remote address (per-address connection and chat limits). */
  addr: string;
  openedAt: number;
  helloTimer: ReturnType<typeof setTimeout> | null;
  playerId: PlayerId | null;
  role: NetRole;
  alive: boolean;
  pingSentAt: number;
  /** Per-connection flood guard (any message) and resync guard. */
  messages: TokenBucket;
  resyncs: TokenBucket;
}

interface Runtime {
  ready: boolean;
  lastActive: number;
  latencyMs: number | null;
  cmds: TokenBucket;
  chat: TokenBucket;
}

const CHAT_KEEP = 50;
/** Stored players (with or without a slot) a world remembers. */
const MAX_PLAYERS = 64;
const PING_EVERY_MS = 5000;
/** Open sockets in total / per remote address; a connection must say hello within HELLO_TIMEOUT_MS. */
const MAX_CONNECTIONS = 256;
const MAX_CONNECTIONS_PER_ADDRESS = 32;
const HELLO_TIMEOUT_MS = 5000;
/** A host that is offline this long hands the host role to the longest-connected online slot holder. */
const HOST_GRACE_MS = 15_000;
/** How often absent players' slots are checked for release (real ms). */
const RELEASE_CHECK_MS = 60_000;
/** A slot claimed without a single order since is released after this much absence (drive-by claims). */
const DRIVE_BY_RELEASE_MS = 3_600_000;

export async function createGameServer(opts: ServerOptions): Promise<GameServer> {
  const log = opts.log ?? ((l: string) => console.log(`[genesis-server] ${l}`));
  const maxRoster = opts.maxRoster ?? MAX_PLAYERS;
  const maxPerAddress = opts.maxConnectionsPerAddress ?? MAX_CONNECTIONS_PER_ADDRESS;
  const hostGraceMs = opts.hostGraceMs ?? HOST_GRACE_MS;
  const store = new WorldStore(opts.dataDir);
  const file = await store.load(opts.worldId);
  const world = file ? World.fromFile(file) : World.create(opts.worldId, opts.worldName ?? 'Genesis', opts.scenarioId ?? 'modern', opts.seed ?? 'genesis', opts.mode, opts.rules);
  log(file ? `resumed world "${world.worldId}" at tick ${world.tick} (${world.rules.mode})` : `created world "${world.worldId}" (${world.rules.mode})`);

  const conns = new Set<Conn>();
  const runtime = new Map<PlayerId, Runtime>();
  const chatLog: Extract<ServerMessage, { t: 'chat' }>[] = [];
  let chatId = 1;
  let saving: Promise<void> | null = null;
  let lastSave = Date.now();
  let closed = false;
  let presenceDirty = false;
  let hostOfflineSince: number | null = null;
  let lastReleaseCheck = 0;
  /** Chat budget per remote address (on top of the per-player one): many identities share one budget. */
  const chatByAddr = new Map<string, TokenBucket>();

  const send = (c: Conn, m: ServerMessage): void => {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(encode(m));
  };
  const broadcast = (m: ServerMessage): void => {
    const text = encode(m);
    for (const c of conns) if (c.playerId && c.ws.readyState === c.ws.OPEN) c.ws.send(text);
  };
  const rt = (id: PlayerId): Runtime => {
    let r = runtime.get(id);
    if (!r) {
      const b = world.rules.budget;
      r = { ready: false, lastActive: Date.now(), latencyMs: null, cmds: new TokenBucket(b.commandsPerMinute, b.burst, Date.now()), chat: new TokenBucket(b.chatPerMinute, 3, Date.now()) };
      runtime.set(id, r);
    }
    return r;
  };
  const connOf = (id: PlayerId): Conn | undefined => [...conns].find((c) => c.playerId === id);
  const online = (id: PlayerId): boolean => !!connOf(id);
  const presence = (): PlayerPresence[] => [...world.players.values()].map((p) => {
    const c = connOf(p.playerId);
    return {
      playerId: p.playerId, name: p.name, role: c?.role ?? (p.slotId ? 'player' : 'spectator'), slotId: p.slotId, online: !!c,
      ready: runtime.get(p.playerId)?.ready ?? false, isHost: world.hostId === p.playerId, latencyMs: runtime.get(p.playerId)?.latencyMs ?? null,
    };
  });
  const lobby = (): ServerMessage => ({
    t: 'lobby', phase: world.phase, worldId: world.worldId, worldName: world.name, scenarioId: world.state.scenarioId,
    rules: world.rules, hostId: world.hostId, players: presence(),
    slots: world.state.multiplayer!.slots.map((s) => ({
      slotId: s.id, civName: s.civId ? world.state.civs[s.civId]?.name ?? null : null,
      playerId: [...world.players.values()].find((p) => p.slotId === s.id)?.playerId ?? null, controller: s.controller,
    })),
  });
  const speedMsg = (): ServerMessage => ({ t: 'speed', level: world.speed, policy: world.rules.speed.policy, votes: Object.fromEntries(world.votes) });
  const snapshot = (): ServerMessage => {
    const state = world.toFile().state;
    return { t: 'snapshot', tick: world.tick, age: world.state.age, hash: hashText(state), speed: world.speed, state };
  };
  /** A fatal error also closes the connection (the client must not stay half-connected). */
  const reject = (c: Conn, code: RejectCode, message: string, fatal = false): void => {
    send(c, { t: 'error', code, message, fatal });
    if (fatal) c.ws.close(4001, code);
  };
  const slotHolders = (): StoredPlayer[] => [...world.players.values()].filter((p) => p.slotId !== null);
  /** Frees a player's slot through the command stream (the civ stays, run by the AI). */
  const releaseSlot = (p: StoredPlayer, why: string): void => {
    if (!p.slotId) return;
    world.enqueue({ cmd: { type: 'mp.admin.release', civId: world.hostCivId, slotId: p.slotId }, playerId: null, seq: null });
    log(`slot ${p.slotId} released (${p.name}: ${why})`);
    p.slotId = null;
    rt(p.playerId).ready = false;
    world.votes.delete(p.playerId);
  };
  /** Claimed a slot but has not given an order since. */
  const driveBy = (p: StoredPlayer): boolean => p.claimSeq !== undefined && p.lastSeq === p.claimSeq;
  /** Host = a slot holder. Reassigned to the longest-connected online slot holder when the host has no slot or is away. */
  const updateHost = (now: number): void => {
    const host = world.hostId ? world.players.get(world.hostId) : undefined;
    const hostOk = !!host?.slotId && online(host.playerId);
    if (hostOk) { hostOfflineSince = null; return; }
    if (host?.slotId) {
      hostOfflineSince ??= now;
      if (now - hostOfflineSince < hostGraceMs) return;
    }
    const next = [...conns].filter((c) => c.playerId && c.role === 'player' && world.players.get(c.playerId)?.slotId)
      .sort((a, b) => a.openedAt - b.openedAt)[0];
    const nextId = next?.playerId ?? null;
    if (nextId === world.hostId || (nextId === null && host?.slotId)) return;
    world.hostId = nextId;
    hostOfflineSince = null;
    if (nextId) log(`host is now ${world.players.get(nextId)!.name}`);
    broadcast(lobby());
  };

  /** Players with a slot whose connection is open and who acted recently (idle → caretaker). */
  const activeHumans = (): Set<PlayerId> => {
    const idleMs = world.rules.caretaker.idleMinutes * 60_000;
    const now = Date.now();
    const out = new Set<PlayerId>();
    for (const p of world.players.values()) {
      if (!p.slotId || !online(p.playerId) || connOf(p.playerId)!.role !== 'player') continue;
      if (idleMs > 0 && now - rt(p.playerId).lastActive > idleMs) continue;
      out.add(p.playerId);
    }
    return out;
  };

  const save = async (): Promise<void> => {
    if (saving) return saving;
    saving = store.save(world.toFile()).then(() => { lastSave = Date.now(); }).finally(() => { saving = null; });
    return saving;
  };

  /* ------------------------------------------------------------------ the clock */

  const tickLoop = (): void => {
    if (closed) return;
    const mp = world.state.multiplayer!;
    const now = Date.now();
    for (const p of world.players.values()) if (online(p.playerId)) p.lastSeenAt = now;
    updateHost(now);
    // Slots of players who stayed away longer than the rules allow are released (in the stream).
    if (now - lastReleaseCheck >= RELEASE_CHECK_MS) {
      lastReleaseCheck = now;
      const hours = releaseAfterHoursOf(world.rules);
      if (hours > 0) {
        for (const p of slotHolders()) if (!online(p.playerId) && now - (p.lastSeenAt ?? now) > hours * 3_600_000) releaseSlot(p, `away for more than ${hours} h`);
      }
      for (const p of slotHolders()) if (!online(p.playerId) && driveBy(p) && now - (p.lastSeenAt ?? now) > DRIVE_BY_RELEASE_MS) releaseSlot(p, 'claimed without giving an order, away for an hour');
    }
    // Presence → controllers (server-issued, in the stream).
    const humans = activeHumans();
    for (const p of world.players.values()) {
      const slot = p.slotId ? mp.slots.find((s) => s.id === p.slotId) : undefined;
      if (!slot || slot.playerName === null) continue;
      const want = humans.has(p.playerId) ? 'human' : 'caretaker';
      if (slot.controller !== want) world.enqueue({ cmd: { type: 'mp.admin.control', civId: world.hostCivId, slotId: slot.id, controller: want }, playerId: null, seq: null });
    }
    if (world.phase === 'running' && world.tick % CARETAKER_EVERY_TICKS === 0) world.enqueueCaretakers();
    // Speed from the rules; time stops while nobody is online when the rules say so.
    world.speed = world.policySpeed([...humans]);
    const empty = humans.size === 0 && ![...world.players.values()].some((p) => p.slotId && online(p.playerId));
    const running = !(world.rules.speed.pauseWhenEmpty && empty);
    const phaseBefore = world.phase;
    let r: ReturnType<World['step']>;
    try {
      r = world.step(running);
    } catch (err) {
      log(`tick failed: ${err instanceof Error ? err.stack : String(err)}`);
      return;
    }
    broadcast({ t: 'tick', tick: world.tick, cmds: r.cmds, dt: r.dt, age: world.state.age, hash: r.hash, speed: world.speed });
    for (const x of r.results) {
      const { playerId, seq } = x.c;
      if (playerId === null || seq === null) {
        if (x.c.cmd.type === 'mp.admin.claim') {
          // The verdict of a slot claim goes to the player who asked for it.
          const slotId = x.c.cmd.slotId;
          const who = pendingClaims.get(slotId);
          pendingClaims.delete(slotId);
          const pl = who ? world.players.get(who) : undefined;
          if (pl && x.ok) {
            pl.slotId = slotId;
            pl.claimSeq = pl.lastSeq;
            log(`${pl.name} took slot ${slotId}`);
            // The first slot holder becomes host (spectators never do).
            const host = world.hostId ? world.players.get(world.hostId) : undefined;
            if (!host?.slotId) world.hostId = pl.playerId;
          } else if (pl) {
            const c = connOf(pl.playerId);
            if (c) reject(c, 'slot-taken', x.error ?? 'That slot is taken.');
          }
        }
        continue;
      }
      const c = connOf(playerId);
      if (c) send(c, x.ok ? { t: 'ack', seq, ok: true, tick: world.tick } : { t: 'ack', seq, ok: false, code: 'sim-rejected', error: x.error ?? 'Refused.' });
    }
    if (presenceDirty) { presenceDirty = false; broadcast({ t: 'presence', players: presence() }); }
    const notable = r.events.filter((e) => e.severity === 'major');
    if (notable.length) broadcast({ t: 'events', tick: world.tick, events: notable });
    if (r.cmds.some((c) => c.cmd.type.startsWith('mp.admin.')) || world.phase !== phaseBefore) {
      // Slots / controllers / phase changed: everyone's lobby view follows.
      broadcast(lobby());
    }
    const every = world.rules.saveIntervalSec;
    if (every > 0 && Date.now() - lastSave >= every * 1000) void save().catch((e) => log(`save failed: ${String(e)}`));
  };

  /** Slot claims waiting for their tick: slot → player. */
  const pendingClaims = new Map<string, PlayerId>();

  /* ------------------------------------------------------------------ messages */

  /** Display names are unique in the roster ("Ada", "Ada (2)", …): nobody can chat under another player's name. */
  const uniqueName = (name: string): string => {
    const taken = new Set([...world.players.values()].map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) {
      const n = `${name.slice(0, 20)} (${i})`;
      if (!taken.has(n.toLowerCase())) return n;
    }
  };

  const onMessage = (c: Conn, m: ClientMessage): void => {
    if (m.t !== 'hello' && c.playerId === null) return reject(c, 'malformed', 'Say hello first.', true);
    const p = c.playerId ? world.players.get(c.playerId) : undefined;
    switch (m.t) {
      case 'hello': {
        if (c.playerId) return reject(c, 'malformed', 'Already greeted.');
        const known = m.token ? [...world.players.values()].find((x) => x.tokenHash === hashToken(m.token!)) : undefined;
        const token = known ? m.token! : randomBytes(24).toString('hex');
        const player = known ?? { playerId: randomUUID(), name: uniqueName(m.name), tokenHash: hashToken(token), slotId: null, lastSeq: 0, lastSeenAt: Date.now() };
        if (!known) {
          // Bounded roster: forget the visitors without a slot that were seen longest ago — offline ones first, then
          // online spectators (closed) — so idle sockets can never lock a player with a free slot out.
          const visitors = [...world.players.values()].filter((o) => !o.slotId && o.playerId !== world.hostId)
            .sort((a, b) => Number(online(a.playerId)) - Number(online(b.playerId)) || (a.lastSeenAt ?? 0) - (b.lastSeenAt ?? 0));
          for (const o of visitors) {
            if (world.players.size < maxRoster) break;
            const oc = connOf(o.playerId);
            if (oc) { reject(oc, 'full', 'This world needed room for a new player; you were the longest without a civilization.', true); oc.playerId = null; conns.delete(oc); }
            world.players.delete(o.playerId);
            runtime.delete(o.playerId);
            world.votes.delete(o.playerId);
          }
          if (world.players.size >= maxRoster) return reject(c, 'full', 'This world has too many players.', true);
          world.players.set(player.playerId, player);
        }
        // One connection per player: a resumed session replaces the old one.
        const old = connOf(player.playerId);
        if (old) { reject(old, 'malformed', 'Signed in from another connection.', true); old.playerId = null; old.ws.close(4000, 'replaced'); conns.delete(old); }
        c.playerId = player.playerId;
        c.role = player.slotId ? 'player' : m.role;
        player.lastSeenAt = Date.now();
        rt(player.playerId).lastActive = Date.now();
        send(c, {
          t: 'welcome', v: PROTOCOL_VERSION, playerId: player.playerId, token, role: c.role, slotId: player.slotId,
          worldId: world.worldId, phase: world.phase, serverTime: Date.now(), lastSeq: player.lastSeq,
        });
        for (const line of chatLog) send(c, line);
        send(c, speedMsg());
        broadcast(lobby());
        log(`${known ? 'resumed' : 'joined'}: ${player.name} (${c.role})`);
        return;
      }
      case 'ping':
        return send(c, { t: 'pong', id: m.id, at: m.at, serverTime: Date.now() });
      case 'resync':
        if (!c.resyncs.take(Date.now())) return reject(c, 'rate-limited', 'Too many resync requests; wait a moment.');
        return send(c, snapshot());
      case 'leave':
        // Giving up the civilization (or leaving the lobby before the game starts) frees the slot for others.
        // So does leaving without having given a single order since the claim (a drive-by claim).
        if (p?.slotId && (m.release || world.phase === 'lobby' || driveBy(p))) releaseSlot(p, m.release ? 'gave up the civilization' : world.phase === 'lobby' ? 'left the lobby' : 'left without giving an order');
        c.ws.close(1000, 'left');
        return;
      default:
        break;
    }
    const r = rt(p!.playerId);
    switch (m.t) {
      case 'join': {
        if (c.role === 'spectator') return reject(c, 'spectator', 'Spectators cannot take a civilization.');
        if (p!.slotId) return reject(c, 'slot-taken', `You already play slot ${p!.slotId}.`);
        if (world.phase === 'ended') return reject(c, 'not-running', 'This game has ended.');
        const slot = world.state.multiplayer!.slots.find((s) => s.id === m.slotId);
        if (!slot) return reject(c, 'malformed', `Unknown slot "${m.slotId}".`);
        if (slot.playerName !== null || pendingClaims.has(slot.id) || [...world.players.values()].some((o) => o.slotId === slot.id)) return reject(c, 'slot-taken', 'That slot is taken.');
        if ([...pendingClaims.values()].includes(p!.playerId)) return reject(c, 'slot-taken', 'Your claim is already being processed.');
        pendingClaims.set(slot.id, p!.playerId);
        world.enqueue({ cmd: { type: 'mp.admin.claim', civId: world.hostCivId, slotId: slot.id, playerName: p!.name }, playerId: null, seq: null });
        r.lastActive = Date.now();
        return;
      }
      case 'ready':
        // Unchanged values are ignored; presence goes out at most once per tick.
        if (r.ready === m.ready) return;
        r.ready = m.ready;
        r.lastActive = Date.now();
        presenceDirty = true;
        return;
      case 'start': {
        if (world.hostId !== p!.playerId) return reject(c, 'not-host', 'Only the host can start the game.');
        if (world.phase !== 'lobby') return reject(c, 'not-running', 'The game is already running.');
        if (!p!.slotId) return reject(c, 'not-ready', 'Take a civilization first.');
        const waiting = slotHolders().filter((o) => o.playerId !== p!.playerId && online(o.playerId) && !rt(o.playerId).ready);
        if (waiting.length) return reject(c, 'not-ready', `Waiting for ${waiting.map((o) => o.name).join(', ')} to be ready.`);
        world.phase = 'running';
        log(`started by ${p!.name}`);
        return broadcast(lobby());
      }
      case 'cmd': {
        if (c.role === 'spectator') return send(c, { t: 'ack', seq: m.seq, ok: false, code: 'spectator', error: 'Spectators cannot give orders.' });
        if (m.seq <= p!.lastSeq) return send(c, { t: 'ack', seq: m.seq, ok: false, code: 'replay', error: `Sequence number ${m.seq} was already used (last ${p!.lastSeq}).` });
        if (world.phase !== 'running') return send(c, { t: 'ack', seq: m.seq, ok: false, code: 'not-running', error: world.phase === 'ended' ? 'This game has ended.' : 'The game has not started yet.' });
        const denied = checkCommandAuthority(m.cmd, world.civOf(p!.playerId));
        if (denied) return send(c, { t: 'ack', seq: m.seq, ok: false, ...denied });
        if (!r.cmds.take(Date.now())) return send(c, { t: 'ack', seq: m.seq, ok: false, code: 'rate-limited', error: 'Too many orders; slow down.' });
        p!.lastSeq = m.seq;
        r.lastActive = Date.now();
        world.enqueue({ cmd: m.cmd, playerId: p!.playerId, seq: m.seq });
        return;
      }
      case 'chat': {
        let addrBucket = chatByAddr.get(c.addr);
        if (!addrBucket) {
          if (chatByAddr.size > 1024) chatByAddr.clear();
          addrBucket = new TokenBucket(world.rules.budget.chatPerMinute, 3, Date.now());
          chatByAddr.set(c.addr, addrBucket);
        }
        if (!r.chat.take(Date.now()) || !addrBucket.take(Date.now())) return reject(c, 'rate-limited', 'You are sending messages too quickly.');
        r.lastActive = Date.now();
        const line: Extract<ServerMessage, { t: 'chat' }> = { t: 'chat', id: chatId++, from: p!.playerId, name: p!.name, text: m.text, at: Date.now() };
        chatLog.push(line);
        if (chatLog.length > CHAT_KEEP) chatLog.shift();
        return broadcast(line);
      }
      case 'speed': {
        const pol = world.rules.speed.policy;
        if (pol === 'fixed') return reject(c, 'not-host', 'The speed is fixed by the server rules.');
        if (pol === 'host' && world.hostId !== p!.playerId) return reject(c, 'not-host', 'Only the host sets the speed.');
        if (c.role === 'spectator' || !p!.slotId) return reject(c, 'spectator', 'Only players with a civilization vote on the speed.');
        world.votes.set(p!.playerId, Math.min(world.rules.speed.maxLevel, m.level) as typeof m.level);
        r.lastActive = Date.now();
        world.speed = world.policySpeed([...activeHumans()]);
        return broadcast(speedMsg());
      }
    }
  };

  /* ------------------------------------------------------------------ transport */

  const wss = new WebSocketServer({ port: opts.port, maxPayload: 64 * 1024, perMessageDeflate: true });
  await new Promise<void>((resolve, reject) => {
    wss.once('listening', resolve);
    wss.once('error', reject);
  });
  // After listening, a server-level error is logged; it never takes the process down.
  wss.on('error', (err) => log(`server socket error: ${String(err)}`));
  wss.on('connection', (ws, req) => {
    const now = Date.now();
    // A socket error (oversized or invalid frame, reset) closes that connection only.
    ws.on('error', (err) => {
      log(`connection error: ${err instanceof Error ? err.message : String(err)}`);
      ws.terminate();
    });
    const addr = req.socket.remoteAddress ?? 'unknown';
    let fromAddr = 0;
    for (const x of conns) if (x.addr === addr) fromAddr++;
    if (conns.size >= MAX_CONNECTIONS || fromAddr >= maxPerAddress) {
      ws.close(1013, 'too many connections');
      return;
    }
    const c: Conn = {
      ws, addr, openedAt: now, helloTimer: null, playerId: null, role: 'player', alive: true, pingSentAt: 0,
      messages: new TokenBucket(600, 60, now), resyncs: new TokenBucket(6, 3, now),
    };
    c.helloTimer = setTimeout(() => {
      c.helloTimer = null;
      // Closed without a fatal error: a legitimate but busy client (main thread blocked past the timeout) must reconnect
      // on its own, not give up for good as it does on a fatal error.
      if (c.playerId === null && conns.has(c)) c.ws.close(4002, 'No hello received in time.');
    }, opts.helloTimeoutMs ?? HELLO_TIMEOUT_MS);
    conns.add(c);
    ws.on('pong', () => {
      c.alive = true;
      if (c.playerId && c.pingSentAt) rt(c.playerId).latencyMs = Date.now() - c.pingSentAt;
    });
    ws.on('message', (data, isBinary) => {
      if (!c.messages.take(Date.now())) return reject(c, 'rate-limited', 'Too many messages.');
      if (isBinary) return reject(c, 'malformed', 'Text frames only.');
      const parsed = parseClientMessage(data.toString());
      if (!parsed.ok) {
        // An order that fails validation still gets its ack (the client tracks orders by seq).
        if (parsed.seq !== undefined && c.playerId) return send(c, { t: 'ack', seq: parsed.seq, ok: false, code: parsed.code, error: parsed.error });
        return reject(c, parsed.code, parsed.error, parsed.code === 'version');
      }
      try {
        onMessage(c, parsed.value);
      } catch (err) {
        log(`message failed: ${err instanceof Error ? err.stack : String(err)}`);
        reject(c, 'malformed', 'The server could not handle that message.');
      }
    });
    ws.on('close', () => {
      if (c.helloTimer) clearTimeout(c.helloTimer);
      const had = c.playerId;
      conns.delete(c);
      if (!had) return;
      const pl = world.players.get(had);
      if (pl) pl.lastSeenAt = Date.now();
      presenceDirty = true;
      // Last player gone: save now (the world may pause or keep running per its rules).
      if (!closed && ![...conns].some((x) => x.playerId)) void save().catch((e) => log(`save failed: ${String(e)}`));
    });
  });
  const pinger = setInterval(() => {
    for (const c of conns) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.pingSentAt = Date.now();
      c.ws.ping();
    }
  }, PING_EVERY_MS);
  const ticker = setInterval(tickLoop, opts.tickMs ?? TICK_SECONDS * 1000);
  const port = (wss.address() as AddressInfo).port;
  log(`world "${world.worldId}" (${world.rules.mode}) on ws://localhost:${port}`);

  return {
    port,
    world,
    save,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      clearInterval(ticker);
      clearInterval(pinger);
      for (const c of conns) c.ws.close(1001, 'server shutting down');
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      if (saving) await saving;
      await store.save(world.toFile());
    },
  };
}

