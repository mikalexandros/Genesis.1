/**
 * Co-op "play together": several people run ONE Earth (Empire mode) peer-to-peer, no server of our own.
 *
 * The host's browser owns the game: it runs the simulation as in singleplayer and sends every guest a compressed
 * snapshot of the whole state about once a second (and right after any change). Guests do not simulate; they show the
 * latest snapshot and send their actions (build, research, colonize, attack) and speed changes to the host, which
 * applies them and answers with the result. Connections go browser-to-browser over WebRTC (PeerJS); the free public
 * PeerJS broker only introduces the browsers to each other via the room code.
 *
 * Testing / own broker: `?peer=host:port` in the page URL uses that PeerJS server instead (plain ws on localhost).
 */
import type { DataConnection, Peer as PeerT, PeerOptions } from 'peerjs';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { GameEvent, SpeedLevel } from '@/sim/types';

/** One player action in Empire mode, as data (so a guest can send it to the host). */
export type EmpireAction =
  | { k: 'build'; id: string }
  | { k: 'buildSite'; body: string; id: string }
  | { k: 'research'; id: string }
  | { k: 'colonize'; id: string }
  | { k: 'attack'; id: string }
  | { k: 'survey'; id: string }
  | { k: 'mine'; id: string }
  | { k: 'stopMine'; id: string }

  | { k: 'emigrate'; id: string };

export type CoopRole = 'host' | 'guest';
export type CoopStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface CoopInfo {
  role: CoopRole;
  code: string;
  status: CoopStatus;
  /** People in the room, including the host. */
  players: number;
  error: string | null;
}

export interface ActionResult { ok: boolean; error?: string; message?: string }

type Msg =
  | { t: 'snap'; z: Uint8Array; speed: SpeedLevel; players: number }
  | { t: 'events'; events: GameEvent[] }
  | { t: 'act'; id: number; a: EmpireAction }
  | { t: 'res'; id: number; r: ActionResult }
  | { t: 'speed'; level: SpeedLevel }
  | { t: 'bye' };

const ID_PREFIX = 'genesis-earth-';
/** No 0/O, 1/I/L: easy to read aloud and type. */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
const CONNECT_TIMEOUT_MS = 15_000;

export function makeRoomCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}

/** What the player typed → a clean code (spaces / dashes / lower case allowed), or null. */
export function normalizeRoomCode(input: string): string | null {
  const c = input.toUpperCase().replace(/[\s-]/g, '');
  return c.length === CODE_LENGTH && [...c].every((ch) => CODE_CHARS.includes(ch)) ? c : null;
}

/* ---- compression: the state is ~300 KB of JSON, gzip makes it a fraction of that. Synchronous (fflate, a few ms):
   stream-based CompressionStream needs many event-loop turns, which a busy render loop stretches into seconds. ---- */

export const gzipText = (text: string): Uint8Array => gzipSync(strToU8(text), { level: 6 });
export const gunzipText = (z: Uint8Array): string => strFromU8(gunzipSync(z));

function peerOptions(): PeerOptions {
  const opts: PeerOptions = { debug: 0 };
  try {
    const custom = new URLSearchParams(location.search).get('peer');
    if (custom) {
      const [host, port] = custom.split(':');
      Object.assign(opts, { host, port: Number(port) || 9000, path: '/', secure: false });
    }
  } catch { /* no location (tests) */ }
  return opts;
}

async function newPeer(id?: string): Promise<PeerT> {
  const { Peer } = await import('peerjs');
  return id ? new Peer(id, peerOptions()) : new Peer(peerOptions());
}

function friendlyError(type: string | undefined, fallback: string): string {
  switch (type) {
    case 'peer-unavailable': return 'No game found with that code. Check the code, and that the host still has the game open.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed': return 'Could not reach the connection service. Check your internet connection and try again.';
    case 'browser-incompatible': return 'This browser cannot play together. Use a recent Chrome, Edge or Firefox.';
    default: return fallback;
  }
}

export interface CoopHostHooks {
  /** A guest wants to do something; return the result (the host applies it to its own state). */
  action(a: EmpireAction): ActionResult;
  /** A guest changed the speed. */
  speed(level: SpeedLevel): void;
  /** The serialized state and the current speed, for a snapshot. */
  snapshot(): { text: string; speed: SpeedLevel };
  info(info: CoopInfo): void;
}

export interface CoopGuestHooks {
  /** A new snapshot of the host's game arrived. */
  state(text: string, speed: SpeedLevel): void;
  events(events: GameEvent[]): void;
  result(r: ActionResult): void;
  info(info: CoopInfo): void;
  /** The host ended the game or the connection broke for good. */
  ended(reason: string): void;
}

/** Host side: opens a room, accepts guests, broadcasts snapshots. */
export class CoopHost {
  info: CoopInfo;
  private peer: PeerT | null = null;
  private readonly guests = new Set<DataConnection>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(private readonly hooks: CoopHostHooks, readonly intervalMs = 1000) {
    this.info = { role: 'host', code: '', status: 'connecting', players: 1, error: null };
  }

  /** Opens the room (retries a few codes if one is taken). Resolves with the code. */
  async open(): Promise<string> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = makeRoomCode();
      const peer = await newPeer(ID_PREFIX + code);
      const ok = await new Promise<string | true>((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), CONNECT_TIMEOUT_MS);
        peer.once('open', () => { clearTimeout(timer); resolve(true); });
        peer.once('error', (e: { type?: string }) => { clearTimeout(timer); resolve(e?.type ?? 'error'); });
      });
      if (this.closed) { peer.destroy(); throw new Error('closed'); }
      if (ok === true) {
        this.peer = peer;
        this.info = { ...this.info, code, status: 'open' };
        peer.on('connection', (c) => this.accept(c));
        peer.on('disconnected', () => { if (!this.closed) peer.reconnect(); });
        peer.on('error', (e: { type?: string }) => console.warn('[genesis] co-op host:', e?.type, e));
        this.timer = setInterval(() => this.push(), this.intervalMs);
        this.emit();
        return code;
      }
      peer.destroy();
      if (ok !== 'unavailable-id') {
        this.info = { ...this.info, status: 'error', error: friendlyError(ok, 'Could not start sharing. Try again.') };
        this.emit();
        throw new Error(this.info.error!);
      }
    }
    this.info = { ...this.info, status: 'error', error: 'Could not start sharing. Try again.' };
    this.emit();
    throw new Error(this.info.error!);
  }

  private accept(c: DataConnection): void {
    c.on('open', () => {
      this.guests.add(c);
      this.info = { ...this.info, players: this.guests.size + 1 };
      this.emit();
      this.push();
    });
    c.on('data', (raw) => this.onData(c, raw as Msg));
    const drop = (): void => {
      if (!this.guests.delete(c)) return;
      this.info = { ...this.info, players: this.guests.size + 1 };
      this.emit();
    };
    c.on('close', drop);
    c.on('error', drop);
  }

  private onData(c: DataConnection, m: Msg): void {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'act' && m.a && typeof m.a.k === 'string' && typeof m.a.id === 'string') {
      let r: ActionResult;
      try { r = this.hooks.action(m.a); } catch (err) { r = { ok: false, error: (err as Error)?.message ?? 'Action failed.' }; }
      c.send({ t: 'res', id: m.id, r } satisfies Msg);
      if (r.ok) this.push();
    } else if (m.t === 'speed' && [0, 1, 2, 3, 4, 5].includes(m.level)) {
      this.hooks.speed(m.level);
      this.push();
    } else if (m.t === 'bye') {
      c.close();
    }
  }

  /** Send a fresh snapshot to every guest now. */
  push(): void {
    if (this.closed || this.guests.size === 0) return;
    try {
      const { text, speed } = this.hooks.snapshot();
      const m: Msg = { t: 'snap', z: gzipText(text), speed, players: this.guests.size + 1 };
      for (const g of this.guests) if (g.open) g.send(m);
    } catch (err) {
      console.warn('[genesis] co-op snapshot failed', err);
    }
  }

  /** Major events (cinematic popups) the guests should see too. */
  events(events: GameEvent[]): void {
    if (!events.length) return;
    for (const g of this.guests) if (g.open) g.send({ t: 'events', events } satisfies Msg);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    for (const g of this.guests) { try { g.send({ t: 'bye' } satisfies Msg); } catch { /* gone */ } }
    const peer = this.peer;
    // Let the goodbye go out before the connections close.
    setTimeout(() => peer?.destroy(), 300);
    this.guests.clear();
    this.info = { ...this.info, status: 'closed', players: 1 };
    this.emit();
  }

  private emit(): void { this.hooks.info({ ...this.info }); }
}

/** Guest side: joins a room by code, shows the host's game, sends actions. */
export class CoopGuest {
  info: CoopInfo;
  private peer: PeerT | null = null;
  private conn: DataConnection | null = null;
  private nextId = 1;
  private closed = false;

  constructor(code: string, private readonly hooks: CoopGuestHooks) {
    this.info = { role: 'guest', code, status: 'connecting', players: 0, error: null };
  }

  /** Resolves once the first snapshot arrived (rejects with a friendly message). */
  async join(): Promise<void> {
    const peer = await newPeer();
    this.peer = peer;
    await new Promise<void>((resolve, reject) => {
      let first = true;
      const fail = (msg: string): void => {
        if (!first) return;
        first = false;
        clearTimeout(timer);
        this.info = { ...this.info, status: 'error', error: msg };
        this.emit();
        peer.destroy();
        reject(new Error(msg));
      };
      const timer = setTimeout(() => fail('No answer from that game. Check the code and try again.'), CONNECT_TIMEOUT_MS);
      peer.on('error', (e: { type?: string }) => {
        if (first) fail(friendlyError(e?.type, 'Could not join. Try again.'));
        else console.warn('[genesis] co-op guest:', e?.type, e);
      });
      peer.once('open', () => {
        const c = peer.connect(ID_PREFIX + this.info.code, { reliable: true });
        this.conn = c;
        c.on('data', (raw) => {
          const m = raw as Msg;
          if (m?.t === 'snap' && first) {
            first = false;
            clearTimeout(timer);
            this.info = { ...this.info, status: 'open', players: m.players };
            this.emit();
            void this.onSnap(m).then(resolve, reject);
            return;
          }
          void this.onData(m);
        });
        c.on('close', () => {
          if (first) fail('The game closed the connection.');
          else this.end('The host left the game.');
        });
        c.on('error', () => { if (first) fail('Could not join. Try again.'); });
      });
    });
  }

  private async onSnap(m: Extract<Msg, { t: 'snap' }>): Promise<void> {
    const z = m.z instanceof Uint8Array ? m.z : new Uint8Array(m.z as ArrayBuffer);
    const text = gunzipText(z);
    if (this.closed) return;
    if (m.players !== this.info.players) { this.info = { ...this.info, players: m.players }; this.emit(); }
    this.hooks.state(text, m.speed);
  }

  private async onData(m: Msg): Promise<void> {
    if (!m || typeof m !== 'object' || this.closed) return;
    if (m.t === 'snap') await this.onSnap(m);
    else if (m.t === 'events') this.hooks.events(m.events);
    else if (m.t === 'res') this.hooks.result(m.r);
    else if (m.t === 'bye') this.end('The host ended the game.');
  }

  act(a: EmpireAction): boolean {
    if (!this.conn?.open) return false;
    this.conn.send({ t: 'act', id: this.nextId++, a } satisfies Msg);
    return true;
  }

  speed(level: SpeedLevel): boolean {
    if (!this.conn?.open) return false;
    this.conn.send({ t: 'speed', level } satisfies Msg);
    return true;
  }

  private end(reason: string): void {
    if (this.closed) return;
    this.close();
    this.hooks.ended(reason);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try { if (this.conn?.open) this.conn.send({ t: 'bye' } satisfies Msg); } catch { /* gone */ }
    const peer = this.peer;
    setTimeout(() => peer?.destroy(), 300);
    this.info = { ...this.info, status: 'closed' };
    this.emit();
  }

  private emit(): void { this.hooks.info({ ...this.info }); }
}
