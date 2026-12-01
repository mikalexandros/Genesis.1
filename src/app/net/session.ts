/**
 * Phase 8: the client side of a multiplayer game — connection, resume token, deterministic replay of the server's tick
 * stream, desync detection and recovery, command sending with ack / reject tracking, automatic reconnect.
 *
 * Contract (src/net/protocol.ts): after `welcome`, ask `resync('initial')`; on `snapshot` replace the local state with
 * `sim.deserialize(state)` (the snapshot always wins); on every `tick` apply `cmds` in order with sim.applyCommand, then
 * sim.advance(dt) (skipped when dt is 0); a tick that is not last + 1 → resync('gap'); a tick hash that differs from
 * `stateHash(local)` → resync('hash'). While a resync is outstanding, ticks are ignored (the snapshot supersedes them).
 * Commands go out as `cmd` with an increasing seq (continuing above welcome.lastSeq); nothing is applied locally until it
 * comes back in a tick. The resume token is kept in localStorage under RESUME_TOKEN_KEY + server URL (the world id is
 * only known after `welcome`), and also under RESUME_TOKEN_KEY + worldId once known.
 */
import { sim } from '@/sim';
import type { Command, GameEvent, GameState, PlayerSlotId, SpeedLevel } from '@/sim/types';
import { PROTOCOL_VERSION, type NetRole, type PlayerId, type RejectCode, type ServerMessage, type WorldPhase } from '@/net/protocol';
import { hashText, stateHash } from '@/net/hash';
import { NetClient } from './client';

export const RESUME_TOKEN_KEY = 'genesis.mp.token.';
/** Real seconds between reconnect attempts (doubles up to the last value). */
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000];
const MAX_RECONNECT_ATTEMPTS = 12;

export type ConnectionStatus = 'connecting' | 'lobby' | 'syncing' | 'synced' | 'resyncing' | 'reconnecting' | 'closed' | 'error';

/** GameApp.connection: what the connection indicator shows. */
export interface ConnectionInfo {
  url: string;
  status: ConnectionStatus;
  latencyMs: number | null;
  /** Last server tick applied locally. */
  tick: number;
  /** Result of the last hash comparison (null = none yet). */
  hashOk: boolean | null;
  /** Hash comparisons done / desyncs detected (and corrected by a snapshot) this session. */
  hashChecks: number;
  desyncs: number;
  /** Server-controlled speed (clients cannot change time unilaterally). */
  speed: SpeedLevel;
  policy: 'fixed' | 'host' | 'vote';
  votes: Record<PlayerId, SpeedLevel>;
  /** Commands sent and not yet answered. */
  pending: number;
  error: string | null;
}

export interface ChatLine {
  id: number;
  from: PlayerId | null;
  name: string;
  text: string;
  at: number;
}

export interface MultiplayerIdentity {
  playerId: PlayerId;
  name: string;
  role: NetRole;
  slotId: PlayerSlotId | null;
  worldId: string;
  phase: WorldPhase;
}

export interface SessionHooks {
  /** Any server message (after the session handled it). */
  message(m: ServerMessage): void;
  /** The authoritative state object changed (snapshot): views must re-read it. */
  state(state: GameState): void;
  /** One tick was replayed: its events (from the local replay) and how many game years passed. */
  tick(events: GameEvent[], dt: number): void;
  /** The server refused a command this client sent. */
  rejected(cmd: Command | null, code: RejectCode, error: string): void;
  /** The server accepted a command this client sent (it was applied in tick `tick`). */
  accepted(cmd: Command | null): void;
  /** Connection info changed. */
  info(info: ConnectionInfo): void;
}

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export function loadToken(key: string): string | null {
  try {
    return storage()?.getItem(RESUME_TOKEN_KEY + key) ?? null;
  } catch {
    return null;
  }
}

function storeToken(key: string, token: string): void {
  try {
    storage()?.setItem(RESUME_TOKEN_KEY + key, token);
  } catch {
    /* private mode: the session simply cannot be resumed after a reload */
  }
}

export class MultiplayerSession {
  client: NetClient;
  identity: MultiplayerIdentity | null = null;
  /** The authoritative replica (null until the first snapshot). Never write to it outside the replay. */
  state: GameState | null = null;
  readonly info: ConnectionInfo;
  private seq = 0;
  private readonly sent = new Map<number, Command>();
  private awaitingSnapshot = false;
  private closedByUser = false;
  private attempts = 0;
  private retryTimer = 0;
  private resyncTimer = 0;
  /** Real time (performance.now) of the last applied tick and the game years per real second it implied. */
  lastTickAt = 0;
  yearsPerSecond = 0;

  constructor(
    readonly url: string,
    private readonly name: string,
    private readonly role: NetRole,
    private readonly hooks: SessionHooks,
  ) {
    this.info = {
      url, status: 'connecting', latencyMs: null, tick: 0, hashOk: null, hashChecks: 0, desyncs: 0, speed: 0, policy: 'vote', votes: {}, pending: 0, error: null,
    };
    this.client = this.makeClient();
  }

  private makeClient(): NetClient {
    return new NetClient(this.url, (m) => this.handle(m), (reason) => this.onClosed(reason));
  }

  private update(patch: Partial<ConnectionInfo>): void {
    Object.assign(this.info, patch, { latencyMs: this.client.latencyMs ?? this.info.latencyMs, pending: this.sent.size });
    this.hooks.info({ ...this.info });
  }

  /** Opens the connection and says hello (with the stored resume token, if any). Rejects when the server is unreachable. */
  async connect(): Promise<void> {
    this.update({ status: this.attempts > 0 ? 'reconnecting' : 'connecting', error: null });
    await this.client.connect();
    const token = this.identity ? loadToken(this.identity.worldId + '@' + this.url) ?? loadToken(this.url) : loadToken(this.url);
    this.client.send({ t: 'hello', v: PROTOCOL_VERSION, name: this.name, token, role: this.role });
  }

  private onClosed(reason: string): void {
    this.sent.clear();
    if (this.closedByUser) {
      this.update({ status: 'closed' });
      return;
    }
    this.scheduleReconnect(reason);
  }

  private scheduleReconnect(reason: string): void {
    if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
      this.update({ status: 'error', error: `Connection lost (${reason}). Gave up after ${this.attempts} attempts.` });
      return;
    }
    const delay = RECONNECT_DELAYS_MS[Math.min(this.attempts, RECONNECT_DELAYS_MS.length - 1)];
    this.attempts++;
    this.update({ status: 'reconnecting', error: `Connection lost (${reason}). Reconnecting…` });
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => void this.reconnectNow(), delay);
  }

  /** Reconnect now (also the indicator's "Reconnect" button). Resumes with the token: same player, slot and seq counter. */
  async reconnectNow(): Promise<void> {
    window.clearTimeout(this.retryTimer);
    this.closedByUser = false;
    this.client.close();
    this.client = this.makeClient();
    try {
      await this.connect();
    } catch (err) {
      this.scheduleReconnect((err as Error)?.message ?? 'unreachable');
    }
  }

  private handle(m: ServerMessage): void {
    switch (m.t) {
      case 'welcome': {
        this.attempts = 0;
        this.seq = Math.max(this.seq, m.lastSeq);
        this.identity = { playerId: m.playerId, name: this.name, role: m.role, slotId: m.slotId, worldId: m.worldId, phase: m.phase };
        storeToken(this.url, m.token);
        storeToken(m.worldId + '@' + this.url, m.token);
        this.requestResync('initial');
        break;
      }
      case 'lobby':
        if (this.identity) {
          this.identity.phase = m.phase;
          const mine = m.slots.find((s) => s.playerId === this.identity!.playerId);
          if (mine) this.identity.slotId = mine.slotId;
        }
        if (this.info.status === 'connecting' || this.info.status === 'reconnecting') this.update({ status: 'lobby' });
        break;
      case 'snapshot':
        this.applySnapshot(m);
        break;
      case 'tick':
        this.applyTick(m);
        break;
      case 'ack': {
        const cmd = this.sent.get(m.seq) ?? null;
        this.sent.delete(m.seq);
        if (m.ok) this.hooks.accepted(cmd);
        else this.hooks.rejected(cmd, m.code, m.error);
        this.update({});
        break;
      }
      case 'speed':
        this.update({ speed: m.level, policy: m.policy, votes: m.votes });
        break;
      case 'pong':
        this.update({});
        break;
      case 'error':
        // A resync the server rate-limited: ask again shortly (ticks stay ignored until the snapshot arrives).
        if (m.code === 'rate-limited' && this.awaitingSnapshot && /resync/i.test(m.message)) {
          window.clearTimeout(this.resyncTimer);
          this.resyncTimer = window.setTimeout(() => { if (this.awaitingSnapshot) this.requestResync('hash'); }, 6000);
        }
        // Fatal (wrong version, world full, signed in elsewhere): do not fight it with automatic reconnects.
        if (m.fatal) this.closedByUser = true;
        this.update(m.fatal ? { error: m.message, status: 'closed' } : { error: m.message });
        break;
      default:
        break;
    }
    this.hooks.message(m);
  }

  private requestResync(reason: 'hash' | 'gap' | 'initial'): void {
    this.awaitingSnapshot = true;
    this.client.send({ t: 'resync', reason });
    this.update({ status: reason === 'initial' ? 'syncing' : 'resyncing' });
  }

  private applySnapshot(m: Extract<ServerMessage, { t: 'snapshot' }>): void {
    let state: GameState;
    try {
      state = sim.deserialize(m.state);
    } catch (err) {
      console.error('[genesis] could not read the server snapshot', err);
      this.update({ status: 'error', error: 'The server sent a world this client cannot read.' });
      return;
    }
    this.awaitingSnapshot = false;
    this.state = state;
    this.lastTickAt = performance.now();
    this.update({ status: 'synced', tick: m.tick, speed: m.speed, hashOk: hashText(m.state) === m.hash });
    this.hooks.state(state);
  }

  private applyTick(m: Extract<ServerMessage, { t: 'tick' }>): void {
    const s = this.state;
    if (!s || this.awaitingSnapshot) return;
    if (m.tick <= this.info.tick) return; // already contained in the snapshot
    if (m.tick !== this.info.tick + 1) {
      this.requestResync('gap');
      return;
    }
    const events: GameEvent[] = [];
    try {
      for (const c of m.cmds) {
        const before = s.log.length ? s.log[s.log.length - 1].id : 0;
        sim.applyCommand(s, c.cmd);
        for (let i = s.log.length - 1; i >= 0 && s.log[i].id > before; i--) events.unshift(s.log[i]);
      }
      if (m.dt > 0) events.push(...sim.advance(s, m.dt));
    } catch (err) {
      console.warn('[genesis] replay failed; asking for a snapshot', err);
      this.requestResync('hash');
      return;
    }
    const now = performance.now();
    const real = Math.min(1, Math.max(0.05, (now - this.lastTickAt) / 1000));
    this.lastTickAt = now;
    this.yearsPerSecond = m.dt > 0 ? this.yearsPerSecond * 0.6 + (m.dt / real) * 0.4 : 0;
    const patch: Partial<ConnectionInfo> = { tick: m.tick, speed: m.speed };
    if (Math.abs(s.age - m.age) > 1e-6 * Math.max(1, Math.abs(m.age))) {
      this.update({ ...patch, hashOk: false, desyncs: this.info.desyncs + 1 });
      this.requestResync('hash');
      return;
    }
    if (m.hash) {
      const ok = stateHash(s) === m.hash;
      patch.hashOk = ok;
      patch.hashChecks = this.info.hashChecks + 1;
      if (!ok) {
        patch.desyncs = this.info.desyncs + 1;
        this.update(patch);
        this.requestResync('hash');
        return;
      }
    }
    if (this.info.status !== 'synced') patch.status = 'synced';
    this.update(patch);
    this.hooks.tick(events, m.dt);
  }

  /** Sends a command; returns its seq (0 when not connected). */
  sendCommand(cmd: Command): number {
    const seq = this.seq + 1;
    if (!this.client.send({ t: 'cmd', seq, cmd })) return 0;
    this.seq = seq;
    this.sent.set(seq, cmd);
    this.update({});
    return seq;
  }

  /** Raw send for tools / tests (e.g. checking that the server refuses a forged command). */
  sendRaw(cmd: unknown): number {
    const seq = this.seq + 1;
    if (!this.client.send({ t: 'cmd', seq, cmd: cmd as Command })) return 0;
    this.seq = seq;
    this.sent.set(seq, cmd as Command);
    return seq;
  }

  join(slotId: PlayerSlotId): boolean {
    return this.client.send({ t: 'join', slotId });
  }

  ready(ready: boolean): boolean {
    return this.client.send({ t: 'ready', ready });
  }

  start(): boolean {
    return this.client.send({ t: 'start' });
  }

  chat(text: string): boolean {
    return this.client.send({ t: 'chat', text });
  }

  voteSpeed(level: SpeedLevel): void {
    this.client.send({ t: 'speed', level });
  }

  /** Simulate a dropped connection (tools / tests): closes the socket without `leave`, so the session reconnects. */
  dropConnection(): void {
    this.client.close();
    this.onClosed('dropped');
  }

  /** Leave the server; `release` gives up the civilization (its slot becomes free). */
  close(release = false): void {
    this.closedByUser = true;
    window.clearTimeout(this.retryTimer);
    this.client.send(release ? { t: 'leave', release: true } : { t: 'leave' });
    this.client.close();
    this.update({ status: 'closed' });
  }
}
