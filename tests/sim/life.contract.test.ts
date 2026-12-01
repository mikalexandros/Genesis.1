/** Phase 5 contract invariants (hold for the stubs and must keep holding for the real models). */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { STATE_VERSION, type GameState } from '../../src/sim/types';
import { lifeHistory } from '../../src/sim/life/model';

const ids = (s: GameState): string[] => sim.systemViews(s).flatMap((v) => sim.system(s, v.id).bodies.map((b) => b.id));

describe('alien life contracts', () => {
  it('catalogs: 13 stages (none, 1..9, three post-civilization states) and signatures with valid requirements', () => {
    expect(sim.lifeStages.map((d) => d.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, null, null, null]);
    expect(new Set(sim.lifeStages.map((d) => d.id)).size).toBe(sim.lifeStages.length);
    for (const d of sim.signatureDefs) {
      expect(d.reachStat !== null || d.minKnowledge !== null, d.id).toBe(true);
      expect(d.reachScale).toBeGreaterThan(0);
      if (d.category === 'biosignature') expect(d.minKnowledge).toBeGreaterThanOrEqual(2);
    }
  });

  it('a new game has a life state and survives a save round trip', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(s.life).toBeDefined();
    expect(Array.isArray(s.life.discoveries)).toBe(true);
    const back = sim.deserialize(sim.serialize(s));
    expect(back.life).toEqual(s.life);
  });

  it('a version-3 save gains the life state on load', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const raw = JSON.parse(sim.serialize(s));
    raw.version = 3;
    delete raw.life;
    const loaded = sim.deserialize(JSON.stringify(raw));
    expect(loaded.version).toBe(STATE_VERSION);
    expect(loaded.life).toEqual(sim.createGame({ scenarioId: 'modern' }).life);
  });

  it('the early universe has no life anywhere (life history is a pure function of age)', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    for (const id of ids(s)) {
      const h = lifeHistory(s.seed, id, 5e8);
      expect(h.stage, id).toBe('none');
      if (h.abiogenesisAt !== null) expect(h.abiogenesisAt).toBeGreaterThan(5e8);
    }
  });

  it('views are honest: unknown bodies reveal no stage, the home system visual is unchanged', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    for (const id of ids(s)) {
      const v = sim.lifeView(s, id);
      expect(v.observedAge).toBeCloseTo(s.age - v.lightDelayYears, 6);
      if (v.knowledge === 0) {
        expect(v.stage).toBeNull();
        expect(v.biosphere).toBeNull();
      }
    }
    for (const b of sim.system(s, s.player.homeSystemId).bodies) expect(sim.observedVisual(s, b.id)).toEqual(sim.bodyVisual(s, b.id));
    const stats = sim.lifeStats(s);
    expect(stats.byStage.map((x) => x.stage)).toEqual(sim.lifeStages.map((d) => d.id));
    expect(stats.note).toMatch(/sample/);
  });
});
