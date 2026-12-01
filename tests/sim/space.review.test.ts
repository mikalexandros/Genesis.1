/** Phase 6 review fixes: settlers, upkeep, experience, outposts, anomalies beyond Sol, craft visuals. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { GameEvent, GameState, MissionState, MissionTarget, MissionTypeId } from '../../src/sim/types';
import { findTech } from '../../src/sim/data/techs';
import { invalidateStats } from '../../src/sim/stats/modifiers';
import { refreshDerived } from '../../src/sim/systems/conditions';
import { foundSettlement, stepSpace } from '../../src/sim/space/model';
import { settlementModel } from '../../src/sim/space/settlements';
import { civOf } from './helpers';

const at = (bodyId: string): MissionTarget => ({ systemId: 'sol', bodyId });

function launch(s: GameState, type: MissionTypeId, target: MissionTarget, opts: { payload?: string; settlers?: number } = {}): MissionState {
  const r = sim.applyCommand(s, { type: 'mission.launch', civId: civOf(s).id, mission: type, target, payload: opts.payload as never, settlers: opts.settlers });
  expect(r.ok, r.error).toBe(true);
  return s.space.missions[s.space.missions.length - 1];
}
const sure = (m: MissionState): MissionState => { m.successChance = 1; return m; };
const finished = (m: MissionState) => m.status === 'completed' || m.status === 'failed';
function until(s: GameState, m: MissionState, done: (m: MissionState) => boolean, maxYears = 200): GameEvent[] {
  const out: GameEvent[] = [];
  for (let y = 0; y < maxYears && !done(m); y += 0.5) out.push(...sim.advance(s, 0.5));
  expect(done(m), `mission ${m.type} is ${m.status}`).toBe(true);
  return out;
}
function giveTechs(s: GameState, ids: string[]): void {
  const civ = civOf(s);
  for (const id of ids) { expect(findTech(id), id).toBeDefined(); if (!civ.research.completed.includes(id)) civ.research.completed.push(id); }
  invalidateStats(civ);
  refreshDerived(civ);
}

describe('colony ships to other stars', () => {
  it('need a surveyed target: a world only detected (knowledge 1) is refused', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'ic' });
    giveTechs(s, ['interstellar-probes', 'generation-ships', 'orbital-habitats', 'orbital-industry']);
    const civ = civOf(s);
    s.space.infrastructure.push({ id: 99, defId: 'orbital-shipyard', civId: civ.id, bodyId: civ.homeBodyId, builtAge: s.age, missionId: 0, retiresAge: null });
    const far = sim.missionTargets(s, civ.id, 'colony-ship').filter((o) => o.range === 'interstellar' && o.target.bodyId && o.knowledge === 1);
    expect(far.length).toBeGreaterThan(0);
    for (const o of far.slice(0, 10)) {
      const p = sim.missionPlan(s, civ.id, 'colony-ship', o.target);
      expect(p.feasible).toBe(false);
      expect(p.reasons.join(' ')).toContain('must be surveyed');
    }
  });
});

describe('settlers and capacity', () => {
  it('settlers beyond the room fly home; over-capacity people return home (never silently removed)', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(s);
    const base = s.space.settlements.find((x) => x.origin.techId === 'lunar-base')!;
    const cap = settlementModel(s, civ, base).capacity;
    base.population = cap - 10;
    const p = sim.missionPlan(s, civ.id, 'outpost-ship', at('sol:earth:moon'), { settlers: 200 });
    expect(p.feasible, p.reasons.join(' ')).toBe(true);
    expect(p.expected.text.join(' ')).toContain('would fly home');
    const m = sure(launch(s, 'outpost-ship', at('sol:earth:moon'), { settlers: 200 }));
    const homeBefore = civ.population;
    until(s, m, finished, 20);
    expect(base.population).toBeLessThanOrEqual(settlementModel(s, civ, base).capacity + 1);
    expect(m.outcome!.text.join(' ')).toContain('fly home');
    // Over capacity at a settlement tick: the excess goes home with an event.
    const extra = 150;
    base.population = settlementModel(s, civ, base).capacity + extra;
    const pop0 = civ.population;
    const out: GameEvent[] = [];
    for (let i = 0; i < 4; i++) out.push(...sim.advance(s, 0.5));
    expect(out.some((e) => e.kind === 'space' && e.title.includes('return from'))).toBe(true);
    expect(base.population).toBeLessThanOrEqual(settlementModel(s, civ, base).capacity + 1);
    expect(homeBefore).toBeGreaterThan(0);
    expect(civ.population - pop0).toBeGreaterThan(0);
  });
});

describe('settlement upkeep', () => {
  it('scales with the economy and bites: a low-suitability outpost costs about a percent of income, supply priority matters', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const st = foundSettlement(s, civ, 'sol:mars', 'outpost', { missionId: 0 }, 40, s.age);
    const share = settlementModel(s, civ, st).upkeep / civ.derived.income;
    expect(share).toBeGreaterThan(0.005);
    expect(share).toBeLessThan(0.05);
    expect(settlementModel(s, civ, st, 'high').upkeep).toBeGreaterThan(settlementModel(s, civ, st, 'minimal').upkeep * 2);
    // Adaptations raise the efficiency, which lowers the upkeep.
    const before = settlementModel(s, civ, st).upkeep;
    giveTechs(s, ['pressure-habitats']);
    expect(settlementModel(s, civ, st).efficiency).toBeGreaterThanOrEqual(settlementModel(sim.createGame({ scenarioId: 'modern' }), civ, st).efficiency);
    expect(settlementModel(s, civ, st).upkeep).toBeLessThanOrEqual(before);
    // The budget pays it: the treasury income falls by the upkeep.
    sim.advance(s, 1);
    expect(civ.ext.space?.upkeepShare).toBeGreaterThan(0);
  });

  it('is unpaid when the budget is in deficit and the treasury cannot cover it (not only at a treasury of exactly 0)', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const st = foundSettlement(s, civ, 'sol:mars', 'outpost', { missionId: 0 }, 40, s.age);
    expect(settlementModel(s, civ, st).unpaid).toBe(false);
    civ.treasury = settlementModel(s, civ, st).upkeep * 0.5;
    civ.derived = { ...civ.derived, income: -1e9 };
    expect(settlementModel(s, civ, st).unpaid).toBe(true);
    civ.treasury = settlementModel(s, civ, st).upkeep * 3;
    expect(settlementModel(s, civ, st).unpaid).toBe(false);
  });
});

describe('experience', () => {
  it('is kept in lifetime counters (finished missions are trimmed) and earlier stages count less', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const fresh = sim.missionPlan(s, civ.id, 'probe-lander', at('sol:earth:moon')).successChance;
    const m = sure(launch(s, 'probe-lander', at('sol:earth:moon')));
    const events = until(s, m, finished, 20);
    expect(events.some((e) => e.title === 'First lander launched')).toBe(true);
    expect(s.space.experience['probe-lander']).toEqual({ launched: 1, completed: 1 });
    const one = sim.missionPlan(s, civ.id, 'probe-lander', at('sol:earth:moon')).successChance;
    expect(one).toBeGreaterThan(fresh);
    s.space.missions = []; // as if trimmed
    expect(sim.missionPlan(s, civ.id, 'probe-lander', at('sol:earth:moon')).successChance).toBeCloseTo(one, 9);
    const again = sure(launch(s, 'probe-lander', at('sol:earth:moon')));
    expect(until(s, again, finished, 20).some((e) => e.title.startsWith('First lander'))).toBe(false);
    // 70 sounding rockets buy little for a lander (stage 1 vs 4).
    const t = sim.createGame({ scenarioId: 'modern' });
    const base = 1 - sim.missionPlan(t, civ.id, 'probe-lander', at('sol:earth:moon')).successChance;
    t.space.experience['sounding-rocket'] = { launched: 70, completed: 70 };
    const after = 1 - sim.missionPlan(t, civ.id, 'probe-lander', at('sol:earth:moon')).successChance;
    expect(after / base).toBeGreaterThan(0.9);
    expect(after / base).toBeLessThan(1);
  });

  it('saves without the counters load and rebuild them from the missions', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const m = sure(launch(s, 'sounding-rocket', at('sol:earth')));
    until(s, m, finished, 5);
    const json = JSON.parse(sim.serialize(s));
    delete json.space.experience;
    const back = sim.deserialize(JSON.stringify(json));
    expect(back.space.experience['sounding-rocket']).toEqual({ launched: 1, completed: 1 });
  });
});

describe('technology outposts', () => {
  it('a lost Lunar Base is restored by an outpost ship (its technology yield comes back)', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(s);
    const base = s.space.settlements.find((x) => x.origin.techId === 'lunar-base')!;
    base.status = 'lost'; base.population = 0; base.endAge = s.age;
    const m = sure(launch(s, 'outpost-ship', at('sol:earth:moon'), { settlers: 24 }));
    until(s, m, finished, 20);
    const s2 = s.space.settlements.find((x) => x.status === 'active' && x.bodyId === 'sol:earth:moon')!;
    expect(s2.origin.techId).toBe('lunar-base');
    expect(s2.name).toBe(findTech('lunar-base')!.name);
    const tech = findTech('lunar-base')!.effects.filter((e) => !e.stat.startsWith('adapt'));
    const effects = settlementModel(s, civ, s2).effects.map((e) => e.stat);
    for (const e of tech) if (!['launchCost', 'missionRisk', 'probeSpeedC', 'lifeSupport', 'launchCapacity'].includes(e.stat)) expect(effects).toContain(e.stat);
  });

  it('are assayed, and the future start has the orbital infrastructure of its stages', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const ids = s.space.infrastructure.map((u) => u.defId);
    expect(ids).toContain('space-station');
    expect(ids).toContain('comms-constellation');
    const base = sim.settlementViews(s).find((x) => x.bodyId === 'sol:earth:moon')!;
    expect(base.yields.resources.length).toBeGreaterThan(0);
    expect(sim.explorationView(s).suggestions.some((x) => x.type === 'probe-lander' && (x.target.bodyId === 'sol:mars' || x.target.bodyId === 'sol:earth:moon'))).toBe(false);
    // The modern start stays bare.
    expect(sim.createGame({ scenarioId: 'modern' }).space.infrastructure).toHaveLength(0);
  });
});

describe('anomalies beyond Sol', () => {
  it('offer only types that can reach them, and every kind can be investigated by an interstellar probe', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    giveTechs(s, ['interstellar-probes']);
    const civ = civOf(s);
    const far = sim.anomalyViews(s).filter((a) => a.systemId !== 'sol' && a.investigate);
    expect(far.length).toBeGreaterThan(0);
    for (const a of far) {
      for (const t of a.investigate!.missionTypes) expect(sim.missionTypes.find((d) => d.id === t)!.requiresByRange.interstellar, `${a.title}: ${t}`).toBeDefined();
      const p = sim.missionPlan(s, civ.id, 'interstellar-probe', { systemId: a.systemId, bodyId: null });
      expect(p.expected.canInvestigate, a.title).toContain(a.id);
    }
    expect(sim.anomalyDefs.every((d) => d.investigateBy.includes('interstellar-probe'))).toBe(true);
  });
});

describe('outcome texts', () => {
  it('name resources, never their ids', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const m = sure(launch(s, 'probe-lander', at('sol:mars')));
    until(s, m, finished, 30);
    const text = m.outcome!.text.join(' ');
    expect(text).toContain('Assayed on Mars');
    expect(text).not.toMatch(/rareElements|helium3/);
  });
});

describe('craft visuals follow the mission ages', () => {
  it('a craft appears at launch and moves along its arc from the start; a flyby is not held at the target', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const m = sure(launch(s, 'probe-flyby', at('sol:mars')));
    const step = 0.01;
    while (s.age < m.launchAge - step) sim.advance(s, step);
    expect(sim.spaceVisual(s, 'sol').crafts).toHaveLength(0);
    while (s.age < m.launchAge + 0.02) sim.advance(s, step);
    const c = sim.spaceVisual(s, 'sol').crafts[0];
    expect(c).toBeDefined();
    expect(c.status).toBe('in-transit');
    expect(c.progress).toBeLessThan(0.1);
    expect(c.arc).not.toBeNull();
    while (s.age < m.arriveAge + 0.01) sim.advance(s, step);
    if (m.status !== 'completed') expect(sim.spaceVisual(s, 'sol').crafts).toHaveLength(0);
  });

  it('an interstellar probe on station is drawn at the target system only', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    giveTechs(s, ['interstellar-probes']);
    const m = sure(launch(s, 'interstellar-probe', { systemId: 'alpha-centauri-a', bodyId: null }));
    until(s, m, (x) => x.status === 'arrived', 80);
    expect(sim.spaceVisual(s, 'sol').crafts.filter((c) => c.missionId === m.id)).toHaveLength(0);
    const there = sim.spaceVisual(s, 'alpha-centauri-a').crafts.filter((c) => c.missionId === m.id);
    expect(there).toHaveLength(1);
    expect(there[0].status).toBe('arrived');
  }, 30_000);

  it('stepSpace stays on its grid (visual phases do not touch the state)', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const text = sim.serialize(s);
    sim.spaceVisual(s, 'sol');
    expect(sim.serialize(s)).toBe(text);
    expect(stepSpace(s, [])).toBe(false);
  });
});
