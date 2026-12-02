import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noteGpuReset, recentGpuReset, resolveAutoQuality } from '@/render/engine/quality';
import { resetStoredQuality } from '@/app/settings';

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.m.set(k, v); }
  removeItem(k: string): void { this.m.delete(k); }
}

const g = globalThis as { localStorage?: unknown };

describe('GPU reset memory', () => {
  beforeEach(() => { g.localStorage = new MemoryStorage(); });
  afterEach(() => { delete g.localStorage; });

  it('keeps auto quality on low long after a reset (no expiry)', () => {
    const at = Date.UTC(2026, 0, 1);
    noteGpuReset(at);
    expect(recentGpuReset(at + 365 * 24 * 3600 * 1000)).toBe(true);
    const probe = { renderer: 'NVIDIA GeForce RTX 4070', maxTextureSize: 16384, physicalPixels: 2e6, coarsePointer: false, hardwareConcurrency: 8 };
    expect(resolveAutoQuality(probe).level).toBe('high');
    expect(resolveAutoQuality({ ...probe, recentGpuReset: true }).level).toBe('low');
  });

  it('drops a hand-picked heavy level back to auto after a reset, and keeps low', () => {
    const ls = g.localStorage as MemoryStorage;
    ls.setItem('genesis.settings.v1', JSON.stringify({ quality: 'high', masterVolume: 0.3 }));
    resetStoredQuality();
    expect(JSON.parse(ls.getItem('genesis.settings.v1')!)).toEqual({ quality: 'auto', masterVolume: 0.3 });
    ls.setItem('genesis.settings.v1', JSON.stringify({ quality: 'low' }));
    resetStoredQuality();
    expect(JSON.parse(ls.getItem('genesis.settings.v1')!).quality).toBe('low');
  });
});
