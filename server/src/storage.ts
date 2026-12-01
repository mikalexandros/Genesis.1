/**
 * Phase 8: world persistence. One JSON file per world in `<dataDir>/worlds/<worldId>.json`, written atomically
 * (temp file + rename). The game state inside is `sim.serialize` text, so it loads through `sim.deserialize` with the
 * normal save migrations; the envelope has its own `format` version.
 */
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SpeedLevel } from '../../src/sim/types';

export const WORLD_FORMAT = 1;
/** Unique temp names: two saves in flight never rename each other's file. */
let tmpSeq = 0;

export interface StoredPlayer {
  playerId: string;
  name: string;
  /** SHA-256 hex of the resume token (the token itself is never stored). */
  tokenHash: string;
  slotId: string | null;
  lastSeq: number;
  /** Last time (ms since epoch) this player was connected; absent in worlds saved before it existed. */
  lastSeenAt?: number;
  /** lastSeq when the slot was claimed: no order since then = a drive-by claim (released sooner, see server.ts). */
  claimSeq?: number;
}

export interface WorldFile {
  format: number;
  worldId: string;
  name: string;
  createdAt: string;
  savedAt: string;
  tick: number;
  speed: SpeedLevel;
  phase: 'lobby' | 'running' | 'ended';
  hostId: string | null;
  players: StoredPlayer[];
  /** sim.serialize(state) */
  state: string;
}

const SAFE_ID = /^[a-z0-9-]{1,48}$/;

export class WorldStore {
  constructor(private readonly dataDir: string) {}

  private path(worldId: string): string {
    if (!SAFE_ID.test(worldId)) throw new Error(`Invalid world id "${worldId}".`);
    return join(this.dataDir, 'worlds', `${worldId}.json`);
  }

  async save(file: WorldFile): Promise<void> {
    const path = this.path(file.worldId);
    await mkdir(join(this.dataDir, 'worlds'), { recursive: true });
    const tmp = `${path}.${process.pid}.${++tmpSeq}.tmp`;
    await writeFile(tmp, JSON.stringify(file), 'utf8');
    await rename(tmp, path);
  }

  async load(worldId: string): Promise<WorldFile | null> {
    let text: string;
    try {
      text = await readFile(this.path(worldId), 'utf8');
    } catch {
      return null;
    }
    const file = JSON.parse(text) as WorldFile;
    if (typeof file.format !== 'number' || file.format > WORLD_FORMAT) throw new Error(`World "${worldId}" was written by a newer server (format ${file.format}).`);
    return file;
  }

  async list(): Promise<string[]> {
    try {
      return (await readdir(join(this.dataDir, 'worlds'))).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
    } catch {
      return [];
    }
  }
}
