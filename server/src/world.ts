/**
 * Phase 8: one authoritative world — the GameState, its clock, the command queue, the players and the speed policy.
 * The state is only ever changed through sim.applyCommand / sim.advance, in `step()`; what a step did is returned as the
 * `tick` message content so that every client replays exactly the same stream.
 */
import { sim } from '../../src/sim';
import type { CivId, Command, GameEvent, GameState, MultiplayerMode, MultiplayerRules, SpeedLevel } from '../../src/sim/types';
import { HASH_EVERY_TICKS, stateHash, type AppliedCommand, type PlayerId } from '../../src/net';
import type { WorldFile, StoredPlayer } from './storage';
import { WORLD_FORMAT } from './storage';

/** Real seconds per server tick (the sim is advanced by timeRate × this). */
export const TICK_SECONDS = 0.25;
/** Caretaker / AI policy runs every N ticks (once per real second). */
export const CARETAKER_EVERY_TICKS = 4;

/**
 * Median of sorted speed votes; with an even count the rounded-up mean of the two middle votes, so that in a two-player
 * world neither player alone can stop time (a pause needs every vote of a pair, or a majority).
 */
export function medianVote(sorted: readonly number[]): number {
  const n = sorted.length;
  if (n % 2 === 1) return sorted[(n - 1) / 2];
  return Math.round((sorted[n / 2 - 1] + sorted[n / 2]) / 2);
}

export interface QueuedCommand {
  cmd: Command;
  playerId: PlayerId | null;
  seq: number | null;
}

export interface StepResult {
  /** Every command the server passed to the sim this tick, in order (a refused one changes nothing on any replica). */
  cmds: AppliedCommand[];
  results: { c: QueuedCommand; ok: boolean; error?: string }[];
  dt: number;
  hash: string | null;
  events: GameEvent[];
}

export class World {
  tick = 0;
  speed: SpeedLevel;
  phase: WorldFile['phase'] = 'lobby';
  hostId: PlayerId | null = null;
  readonly players = new Map<PlayerId, StoredPlayer>();
  /** Speed votes of players ('vote' policy) or the host's choice ('host'), by player. Not persisted. */
  readonly votes = new Map<PlayerId, SpeedLevel>();
  private queue: QueuedCommand[] = [];

  constructor(readonly worldId: string, readonly name: string, readonly state: GameState, readonly createdAt = new Date().toISOString()) {
    this.speed = state.multiplayer?.rules.speed.level ?? 0;
    // A persistent world runs from the start: it does not wait for a lobby.
    if (state.multiplayer?.rules.mode === 'persistent') this.phase = 'running';
  }

  static create(worldId: string, name: string, scenarioId: string, seed: string, mode: MultiplayerMode, rules?: Partial<MultiplayerRules>): World {
    const state = sim.createMultiplayerGame({ scenarioId, seed }, { ...sim.defaultRules(mode), ...rules });
    return new World(worldId, name, state);
  }

  static fromFile(file: WorldFile): World {
    const state = sim.deserialize(file.state);
    if (!state.multiplayer) throw new Error(`World "${file.worldId}" is not a multiplayer game.`);
    const w = new World(file.worldId, file.name, state, file.createdAt);
    w.tick = file.tick;
    w.speed = file.speed;
    w.phase = file.phase;
    w.hostId = file.hostId;
    for (const p of file.players) w.players.set(p.playerId, { ...p });
    return w;
  }

  toFile(): WorldFile {
    return {
      format: WORLD_FORMAT, worldId: this.worldId, name: this.name, createdAt: this.createdAt, savedAt: new Date().toISOString(),
      tick: this.tick, speed: this.speed, phase: this.phase, hostId: this.hostId, players: [...this.players.values()].map((p) => ({ ...p })),
      state: sim.serialize(this.state),
    };
  }

  get rules(): MultiplayerRules {
    return this.state.multiplayer!.rules;
  }

  /** The civ of a player's slot (null = no slot or not founded). */
  civOf(playerId: PlayerId): CivId | null {
    const slotId = this.players.get(playerId)?.slotId;
    if (!slotId) return null;
    return this.state.multiplayer!.slots.find((s) => s.id === slotId)?.civId ?? null;
  }

  /** Routing civ of server-issued admin commands. */
  get hostCivId(): CivId {
    return this.state.player.civId!;
  }

  enqueue(c: QueuedCommand): void {
    this.queue.push(c);
  }

  get queued(): number {
    return this.queue.length;
  }

  /**
   * The speed the policy gives: 'fixed' → rules level; 'host' → the host's choice; 'vote' → the median (see medianVote) of the
   * votes of `voters` (online players with a slot); no votes → the rules level. Never above rules.speed.maxLevel.
   */
  policySpeed(voters: readonly PlayerId[]): SpeedLevel {
    const sp = this.rules.speed;
    const cap = (l: number): SpeedLevel => Math.max(0, Math.min(sp.maxLevel, l)) as SpeedLevel;
    if (sp.policy === 'fixed') return cap(sp.level);
    if (sp.policy === 'host') return cap(this.hostId !== null && this.votes.has(this.hostId) ? this.votes.get(this.hostId)! : sp.level);
    const v = voters.filter((id) => this.votes.has(id)).map((id) => this.votes.get(id)!).sort((a, b) => a - b);
    return cap(v.length ? medianVote(v) : sp.level);
  }

  /** Caretaker / AI commands for every founded slot without an active human (server-issued). */
  enqueueCaretakers(): void {
    for (const s of this.state.multiplayer!.slots) {
      if (!s.civId || s.controller === 'human') continue;
      for (const cmd of sim.caretakerCommands(this.state, s.civId)) this.enqueue({ cmd, playerId: null, seq: null });
    }
  }

  /**
   * One server tick: apply the queue in order, then advance by `dt` years (0 = time stands still). Returns the `tick`
   * message content and each command's verdict (for acks).
   */
  step(running: boolean): StepResult {
    const cmds: AppliedCommand[] = [];
    const results: StepResult['results'] = [];
    const queue = this.queue;
    this.queue = [];
    for (const c of queue) {
      const r = sim.applyCommand(this.state, c.cmd);
      results.push({ c, ok: r.ok, error: r.error });
      cmds.push({ cmd: c.cmd, playerId: c.playerId, seq: c.seq });
    }
    const dt = running && this.phase === 'running' ? sim.timeRate(this.state, this.speed) * TICK_SECONDS : 0;
    const events = dt > 0 ? sim.advance(this.state, dt) : [];
    this.tick++;
    // A decided competitive / cooperative game ends (a persistent world goes on).
    if (this.state.multiplayer!.victory && this.phase === 'running' && this.rules.mode !== 'persistent' && this.rules.mode !== 'shared') this.phase = 'ended';
    const hash = this.tick % HASH_EVERY_TICKS === 0 ? stateHash(this.state) : null;
    return { cmds, results, dt, hash, events };
  }
}
