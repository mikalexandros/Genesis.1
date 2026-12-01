/** Phase 6 contract invariants (hold for the stubs and must keep holding for the real models). */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { STATE_VERSION } from '../../src/sim/types';
import { findTech } from '../../src/sim/data/techs';
import { EARTH_MASS_SOLAR, KM_PER_AU, hohmannPhaseRad, hohmannYears, synodicYears, transferArcPosition } from '../../src/core/orbits';

describe('space exploration contracts', () => {
  it('catalogs reference real technologies, stages and mission types', () => {
    const types = new Set(sim.missionTypes.map((t) => t.id));
    expect(types.size).toBe(sim.missionTypes.length);
    expect(sim.spaceStages.map((s) => s.stage)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const techOk = (id: string): void => expect(findTech(id), id).toBeDefined();
    for (const s of sim.spaceStages) { s.techIds.forEach(techOk); s.missionTypes?.forEach((m) => expect(types.has(m), m).toBe(true)); }
    const infra = new Set(sim.infrastructureDefs.map((d) => d.id));
    for (const t of sim.missionTypes) {
      t.requires.forEach(techOk);
      Object.values(t.requiresByRange).forEach((l) => l!.forEach(techOk));
      Object.values(t.infrastructureByRange ?? {}).forEach((l) => l!.forEach((i) => expect(infra.has(i), i).toBe(true)));
      t.builds?.forEach((i) => expect(sim.infrastructureDefs.find((d) => d.id === i)?.builtBy, i).toBe(t.id));
      expect(Object.keys(t.requiresByRange).length, t.id).toBeGreaterThan(0);
      expect(t.baseRisk).toBeGreaterThanOrEqual(0);
      expect(t.baseRisk).toBeLessThan(1);
    }
    for (const d of sim.infrastructureDefs) { d.requires.forEach(techOk); expect(types.has(d.builtBy)).toBe(true); }
    for (const a of sim.anomalyDefs) a.investigateBy.forEach((m) => expect(types.has(m), m).toBe(true));
  });

  it('a new game has a space state that survives a save round trip', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(s.version).toBe(STATE_VERSION);
    expect(Array.isArray(s.space.missions)).toBe(true);
    expect(sim.deserialize(sim.serialize(s)).space).toEqual(s.space);
  });

  it('a version-4 save gains the space state on load (as a new game builds it)', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const raw = JSON.parse(sim.serialize(s));
    raw.version = 4;
    delete raw.space;
    const loaded = sim.deserialize(JSON.stringify(raw));
    expect(loaded.version).toBe(STATE_VERSION);
    expect(loaded.space).toEqual(s.space);
  });

  it('queries answer for any state without throwing', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = s.player.civId!;
    const split = sim.populationSplit(s, civ);
    expect(split.total).toBe(split.home + split.offWorld);
    expect(split.home).toBe(sim.playerCiv(s)!.population);
    for (const t of sim.missionTypes) {
      for (const o of sim.missionTargets(s, civ, t.id)) expect(o.target.systemId).toBeTruthy();
      const plan = sim.missionPlan(s, civ, t.id, { systemId: 'sol', bodyId: 'sol:mars' });
      expect(plan.feasible).toBe(plan.reasons.length === 0);
      expect(plan.successChance).toBeGreaterThanOrEqual(0);
      expect(plan.successChance).toBeLessThanOrEqual(1);
    }
    const p = sim.spaceProgress(s, civ);
    expect(p.stage).toBeGreaterThanOrEqual(0);
    expect(p.stage).toBeLessThanOrEqual(9);
    expect(sim.explorationView(s).population.total).toBe(split.total);
    expect(sim.spaceVisual(s, 'sol').crafts).toBeDefined();
    expect(sim.missionView(s, 999_999)).toBeNull();
    expect(sim.settlementView(s, 999_999)).toBeNull();
    expect(sim.anomalyView(s, 'anom:none:0')).toBeNull();
  });

  it('transfer mechanics (core/orbits.ts)', () => {
    const earth = KM_PER_AU, mars = 1.523_7 * KM_PER_AU;
    expect(hohmannYears(earth, mars, 1)).toBeCloseTo(0.709, 2);
    expect(synodicYears(1, 1.880_8)).toBeCloseTo(2.135, 2);
    expect(hohmannPhaseRad(earth, mars)).toBeCloseTo((44.3 * Math.PI) / 180, 1);
    expect(hohmannYears(6_771, 384_400, EARTH_MASS_SOLAR) * 365.25).toBeGreaterThan(4);
    expect(hohmannYears(6_771, 384_400, EARTH_MASS_SOLAR) * 365.25).toBeLessThan(6);
    for (const [r1, r2] of [[earth, mars], [mars, earth]]) {
      const a = transferArcPosition(r1, r2, 0.3, 0), b = transferArcPosition(r1, r2, 0.3, 1);
      expect(Math.hypot(a[0], a[2]) / r1).toBeCloseTo(1, 6);
      expect(Math.hypot(b[0], b[2]) / r2).toBeCloseTo(1, 6);
      expect(Math.atan2(-a[2], a[0])).toBeCloseTo(0.3, 6);
      expect(Math.atan2(-b[2], b[0])).toBeCloseTo(0.3 + Math.PI - 2 * Math.PI, 6);
    }
  });

  // Builder obligations (details in tests/sim/space.test.ts).
  it('researching lunar-base / mars-outpost founds an outpost; future scenario and v4 saves with them start with both', () => {
    const f = sim.createGame({ scenarioId: 'future' });
    expect(f.space.settlements.map((x) => [x.origin.techId, x.bodyId])).toEqual([['lunar-base', 'sol:earth:moon'], ['mars-outpost', 'sol:mars']]);
    const raw = JSON.parse(sim.serialize(f));
    raw.version = 4;
    delete raw.space;
    expect(sim.deserialize(JSON.stringify(raw)).space.settlements.map((x) => x.origin.techId)).toEqual(['lunar-base', 'mars-outpost']);
    const m = sim.createGame({ scenarioId: 'modern' });
    const civ = sim.playerCiv(m)!;
    civ.research.completed.push('agi', 'lunar-base');
    sim.advance(m, 1);
    expect(m.space.settlements.map((x) => x.origin.techId)).toEqual(['lunar-base']);
  });

  it('mission.launch applies exactly missionPlan; mission.cancel refunds while planned; nothing launches without a command', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = sim.playerCiv(s)!;
    sim.advance(s, 20);
    expect(s.space.missions).toEqual([]);
    const target = { systemId: 'sol', bodyId: 'sol:mars' };
    const plan = sim.missionPlan(s, civ.id, 'probe-orbiter', target);
    const before = civ.treasury;
    expect(sim.applyCommand(s, { type: 'mission.launch', civId: civ.id, mission: 'probe-orbiter', target }).ok).toBe(true);
    const m = s.space.missions[0];
    expect([m.costPaid, m.launchAge, m.arriveAge, m.successChance]).toEqual([plan.cost.treasury, plan.launchWindow.launchAge, plan.arriveAge, plan.successChance]);
    expect(sim.applyCommand(s, { type: 'mission.cancel', civId: civ.id, missionId: m.id }).ok).toBe(true);
    expect(civ.treasury).toBeCloseTo(before - 0.2 * plan.cost.treasury, 0);
  });

  it('an interstellar probe at an alien world sets SpeciesInsight "contacted" and one major space event', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = sim.playerCiv(s)!;
    civ.research.completed.push('interstellar-probes');
    sim.advance(s, 0.01);
    const alien = Object.values(s.life.civs).find((c) => c.systemId === 'alpha-centauri-a' && c.population > 0)!;
    expect(sim.applyCommand(s, { type: 'mission.launch', civId: civ.id, mission: 'interstellar-probe', target: { systemId: alien.systemId, bodyId: null } }).ok).toBe(true);
    const m = s.space.missions[0];
    m.successChance = 1; // the dice are tested elsewhere
    while (m.status !== 'arrived' && m.status !== 'failed') sim.advance(s, 1);
    expect(sim.speciesView(s, alien.speciesId)!.insight).toBe('contacted');
    expect(sim.alienCivView(s, alien.id)!.contact?.probeOnStation).toBe(true);
    expect(s.log.filter((e) => e.kind === 'space' && e.severity === 'major' && e.ref?.alienCivId === alien.id)).toHaveLength(1);
  }, 30_000);
});
