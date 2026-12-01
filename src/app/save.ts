/**
 * Save-game storage. The simulation state is serialized by `sim.serialize`; this module only decides
 * where the text lives. Browser storage can be unavailable (private windows, embedded previews), so
 * every access is guarded and falls back to memory; export/import to a file is always available.
 */
import { sim } from '@/sim';
import type { CameraState } from '@/render/api';
import type { GameState, ScenarioId, SpeedLevel } from '@/sim/types';

const INDEX_KEY = 'genesis.saves.index.v1';
const SLOT_PREFIX = 'genesis.save.v1.';
export const AUTOSAVE_SLOT = 'autosave';
export const SAVE_FILE_KIND = 'genesis-save';

export interface SessionState {
  speed: SpeedLevel;
  playtimeSec: number;
  camera: CameraState | null;
}

export interface SaveMeta {
  slot: string;
  name: string;
  scenarioId: ScenarioId;
  scenarioName: string;
  /** Clock label at save time, e.g. "Year 2031". */
  clockText: string;
  eraName: string;
  civName: string;
  population: number;
  /** Epoch milliseconds. */
  savedAt: number;
  playtimeSec: number;
  stateVersion: number;
}

interface SaveEnvelope {
  kind: typeof SAVE_FILE_KIND;
  meta: SaveMeta;
  session: SessionState;
  /** Output of sim.serialize. */
  state: string;
}

export interface LoadedSave {
  meta: SaveMeta;
  session: SessionState;
  state: GameState;
}

/** Minimal key-value storage with a guaranteed in-memory fallback. */
class SafeStorage {
  private mem = new Map<string, string>();
  private ls: Storage | null = null;
  readonly persistent: boolean;

  constructor() {
    try {
      const s = globalThis.localStorage;
      const probe = '__genesis_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      this.ls = s;
    } catch {
      this.ls = null;
    }
    this.persistent = this.ls !== null;
  }

  get(key: string): string | null {
    try {
      if (this.ls) return this.ls.getItem(key);
    } catch { /* fall through */ }
    return this.mem.get(key) ?? null;
  }

  /** Returns false when the value could not be persisted (quota, blocked storage). */
  set(key: string, value: string): boolean {
    try {
      if (this.ls) {
        this.ls.setItem(key, value);
        return true;
      }
    } catch { /* fall through to memory */ }
    this.mem.set(key, value);
    return false;
  }

  remove(key: string): void {
    try { this.ls?.removeItem(key); } catch { /* ignore */ }
    this.mem.delete(key);
  }
}

export class SaveStore {
  private storage = new SafeStorage();

  /** False when saves only live in memory for this session (the UI should say so). */
  get persistent(): boolean {
    return this.storage.persistent;
  }

  list(): SaveMeta[] {
    const raw = this.storage.get(INDEX_KEY);
    if (!raw) return [];
    try {
      const arr = JSON.parse(raw) as SaveMeta[];
      return Array.isArray(arr) ? arr.slice().sort((a, b) => b.savedAt - a.savedAt) : [];
    } catch {
      return [];
    }
  }

  private writeIndex(list: SaveMeta[]): void {
    this.storage.set(INDEX_KEY, JSON.stringify(list));
  }

  private buildMeta(slot: string, name: string, state: GameState, session: SessionState): SaveMeta {
    const civ = sim.playerCiv(state);
    const clock = sim.clock(state, session.speed);
    const scenario = sim.scenarios.find((s) => s.id === state.scenarioId);
    return {
      slot,
      name,
      scenarioId: state.scenarioId,
      scenarioName: state.empire ? 'Empire' : scenario?.name ?? state.scenarioId,
      clockText: clock.primary,
      eraName: clock.eraName,
      civName: civ?.name ?? '—',
      population: state.empire ? state.empire.population * 1e6 : civ?.population ?? 0,
      savedAt: Date.now(),
      playtimeSec: Math.round(session.playtimeSec),
      stateVersion: state.version,
    };
  }

  private envelope(slot: string, name: string, state: GameState, session: SessionState): SaveEnvelope {
    return { kind: SAVE_FILE_KIND, meta: this.buildMeta(slot, name, state, session), session, state: sim.serialize(state) };
  }

  /** Write a slot. Throws if the state cannot be serialized. Returns the stored metadata. */
  write(slot: string, state: GameState, session: SessionState, name?: string): SaveMeta {
    const previous = this.list().find((m) => m.slot === slot);
    const env = this.envelope(slot, name ?? previous?.name ?? (slot === AUTOSAVE_SLOT ? 'Autosave' : slot), state, session);
    this.storage.set(SLOT_PREFIX + slot, JSON.stringify(env));
    const list = this.list().filter((m) => m.slot !== slot);
    list.push(env.meta);
    this.writeIndex(list);
    return env.meta;
  }

  private parse(text: string): LoadedSave {
    let env: SaveEnvelope;
    try {
      env = JSON.parse(text) as SaveEnvelope;
    } catch {
      throw new Error('This file is not a valid GENESIS save (unreadable JSON).');
    }
    if (!env || env.kind !== SAVE_FILE_KIND || typeof env.state !== 'string') {
      throw new Error('This file is not a GENESIS save.');
    }
    const state = sim.deserialize(env.state);
    const session: SessionState = {
      speed: (env.session?.speed ?? 0) as SpeedLevel,
      playtimeSec: Number(env.session?.playtimeSec) || 0,
      camera: env.session?.camera ?? null,
    };
    return { meta: env.meta, session, state };
  }

  /** Read a slot. Throws a readable Error when missing or corrupt. */
  read(slot: string): LoadedSave {
    const text = this.storage.get(SLOT_PREFIX + slot);
    if (!text) throw new Error('Save slot not found.');
    return this.parse(text);
  }

  remove(slot: string): void {
    this.storage.remove(SLOT_PREFIX + slot);
    this.writeIndex(this.list().filter((m) => m.slot !== slot));
  }

  /** Text of a portable save file for the current game. */
  exportText(state: GameState, session: SessionState, name: string): string {
    return JSON.stringify(this.envelope('export', name, state, session));
  }

  /** Parse a portable save file. Throws a readable Error on bad input. */
  importText(text: string): LoadedSave {
    return this.parse(text);
  }

  /** Next free manual slot id. */
  newSlotId(): string {
    const used = new Set(this.list().map((m) => m.slot));
    let i = 1;
    while (used.has(`slot-${i}`)) i++;
    return `slot-${i}`;
  }
}
