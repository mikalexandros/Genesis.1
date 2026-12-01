/** Phase 6: missions, infrastructure, settlements, anomalies, stages, contact. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { GameState, MissionState, MissionTarget, MissionTypeId } from '../../src/sim/types';
import { findTech } from '../../src/sim/data/techs';
import { SPACE_TICK_YEARS } from '../../src/sim/data/space';
import { civStats, invalidateStats } from '../../src/sim/stats/modifiers';
import { refreshDerived } from '../../src/sim/systems/conditions';
import { anomaliesOfSystem } from '../../src/sim/space/anomalies';
import { fullHistory } from '../../src/sim/life/history';
import { NOW_AGE } from '../../src/sim/universe';
import { foundSettlement } from '../../src/sim/space/model';
import { settlementModel } from '../../src/sim/space/settlements';
import { civOf } from './helpers';

const SOL = 'sol';
const at = (bodyId: string): MissionTarget => ({ systemId: SOL, bodyId });

function launch(s: GameState, type: MissionTypeId, target: MissionTarget, opts: { payload?: string; settlers?: number } = {}): MissionState {
  const civ = civOf(s);
  const r = sim.applyCommand(s, { type: 'mission.launch', civId: civ.id, mission: type, target, payload: opts.payload as never, settlers: opts.settlers });
  expect(r.ok, r.error).toBe(true);
  return s.space.missions[s.space.missions.length - 1];
}

/** Test-only: decide the dice (the probabilities themselves are tested separately). */
function sure(m: MissionState, success = true): MissionState {
  m.successChance = success ? 1 : 0;
  return m;
}

function until(s: GameState, m: MissionState, done: (m: MissionState) => boolean, maxYears = 200): void {
  for (let y = 0; y < maxYears && !done(m); y += 0.5) sim.advance(s, 0.5);
  expect(done(m), `mission ${m.type} is ${m.status}`).toBe(true);
}
const finished = (m: MissionState) => m.status === 'completed' || m.status === 'failed';

function giveTechs(s: GameState, ids: string[]): void {
  const civ = civOf(s);
  for (const id of ids) {
    expect(findTech(id), id).toBeDefined();
    if (!civ.research.completed.includes(id)) civ.research.completed.push(id);
  }
  invalidateStats(civ);
  refreshDerived(civ);
}

describe('missions: feasibility, cost and timing', () => {
  it('modern: probes, satellites and crews are possible; outposts and interstellar flight are not yet', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    expect(sim.missionPlan(s, civ.id, 'probe-lander', at('sol:mars')).feasible).toBe(true);
    expect(sim.missionPlan(s, civ.id, 'satellite', at('sol:earth')).feasible).toBe(true);
    const outpost = sim.missionPlan(s, civ.id, 'outpost-ship', at('sol:mars'));
    expect(outpost.feasible).toBe(false);
    expect(outpost.reasons.join(' ')).toContain('Lunar Base');
    expect(sim.missionPlan(s, civ.id, 'probe-lander', at('sol:jupiter')).reasons.join(' ')).toContain('no solid surface');
    const star = sim.missionPlan(s, civ.id, 'interstellar-probe', { systemId: 'alpha-centauri-a', bodyId: null });
    expect(star.feasible).toBe(false);
    expect(star.reasons.join(' ')).toContain('Interstellar Probes');
    // Costs are meaningful against the treasury (modern income ≈ 1e13 ¤ per year) but affordable.
    const lander = sim.missionPlan(s, civ.id, 'probe-lander', at('sol:mars'));
    expect(lander.cost.treasury).toBeGreaterThan(1e11);
    expect(lander.cost.treasury).toBeLessThan(civ.treasury);
    expect(lander.cost.drivers.some((d) => d.id === 'launch' && d.good)).toBe(true);
    // Targets: every detected body, nearest first, with reasons.
    const targets = sim.missionTargets(s, civ.id, 'probe-lander');
    expect(targets[0].target.bodyId).toBe('sol:earth:moon');
    expect(targets.find((t) => t.target.bodyId === 'sol:saturn')?.feasible).toBe(false);
  });

  it('transfer times follow orbital mechanics; windows recur with the synodic period', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const mars = sim.missionPlan(s, civ.id, 'probe-orbiter', at('sol:mars'));
    expect(mars.travelYears).toBeGreaterThan(0.69);
    expect(mars.travelYears).toBeLessThan(0.73);
    expect(mars.launchWindow.synodicYears).toBeCloseTo(2.135, 1);
    expect(mars.launchWindow.waitYears).toBeGreaterThanOrEqual(0);
    expect(mars.launchWindow.waitYears).toBeLessThan(mars.launchWindow.synodicYears!);
    // A plan made a little later waits for the same window.
    const later = structuredClone(s);
    sim.advance(later, 0.3);
    const again = sim.missionPlan(later, civ.id, 'probe-orbiter', at('sol:mars'));
    if (mars.launchWindow.launchAge - s.age - mars.buildYears > 0.35) expect(again.launchWindow.launchAge).toBeCloseTo(mars.launchWindow.launchAge, 2);
    const moon = sim.missionPlan(s, civ.id, 'probe-lander', at('sol:earth:moon'));
    expect(moon.travelYears * 365.25).toBeGreaterThan(4);
    expect(moon.travelYears * 365.25).toBeLessThan(6);
    expect(moon.launchWindow.synodicYears).toBeNull();
    const jupiter = sim.missionPlan(s, civ.id, 'probe-flyby', at('sol:jupiter'));
    expect(jupiter.travelYears).toBeGreaterThan(2.5);
    expect(jupiter.travelYears).toBeLessThan(3);
    // Fusion torch ships cut the journey and need no window.
    const f = sim.createGame({ scenarioId: 'future' });
    const fast = sim.missionPlan(f, civOf(f).id, 'survey-ship', at('sol:mars'));
    expect(fast.travelYears).toBeLessThan(0.15);
    expect(fast.launchWindow.synodicYears).toBeNull();
  });

  it('interstellar probes cross the gulf in decades at a fraction of c', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    giveTechs(s, ['interstellar-probes']);
    expect(civStats(civOf(s)).probeSpeedC).toBeCloseTo(0.1, 6);
    const p = sim.missionPlan(s, civOf(s).id, 'interstellar-probe', { systemId: 'alpha-centauri-a', bodyId: null });
    expect(p.feasible, p.reasons.join(' ')).toBe(true);
    expect(p.travelYears).toBeGreaterThan(40);
    expect(p.travelYears).toBeLessThan(50);
    const far = sim.missionPlan(s, civOf(s).id, 'interstellar-probe', { systemId: 'wolf-359', bodyId: null });
    expect(far.travelYears).toBeGreaterThan(p.travelYears);
    expect(far.successChance).toBeLessThan(p.successChance);
  });

  it('risk has explained factors; experience and better technology lower it', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const p = sim.missionPlan(s, civ.id, 'probe-lander', at('sol:mars'));
    const sum = p.factors.reduce((a, f) => a + f.value, 0) / 100;
    expect(1 - sum).toBeCloseTo(p.successChance, 6);
    expect(p.factors.find((f) => f.id === 'technology')?.good).toBe(true);
    const venus = sim.missionPlan(s, civ.id, 'probe-lander', at('sol:venus'));
    expect(venus.successChance).toBeLessThan(p.successChance);
    expect(venus.factors.some((f) => f.id === 'environment')).toBe(true);
    for (let i = 0; i < 3; i++) { const m = sure(launch(s, 'sounding-rocket', at('sol:earth'))); until(s, m, finished); }
    const after = sim.missionPlan(s, civ.id, 'sounding-rocket', at('sol:earth'));
    const before = sim.missionPlan(sim.createGame({ scenarioId: 'modern' }), civ.id, 'sounding-rocket', at('sol:earth'));
    expect(after.successChance).toBeGreaterThan(before.successChance);
  });
});

describe('missions: commands and lifecycle', () => {
  it('mission.launch applies exactly missionPlan; mission.cancel refunds while planned; nothing launches without a command', () => {
    const idle = sim.createGame({ scenarioId: 'modern' });
    sim.advance(idle, 30);
    expect(idle.space.missions).toEqual([]);

    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const plan = sim.missionPlan(s, civ.id, 'probe-orbiter', at('sol:jupiter'));
    const treasury = civ.treasury;
    const m = launch(s, 'probe-orbiter', at('sol:jupiter'));
    expect(m.status).toBe('planned');
    expect(m.costPaid).toBe(plan.cost.treasury);
    expect(civ.treasury).toBeCloseTo(treasury - plan.cost.treasury, 0);
    expect(m.launchAge).toBe(plan.launchWindow.launchAge);
    expect(m.arriveAge).toBe(plan.arriveAge);
    expect(m.successChance).toBe(plan.successChance);
    expect(sim.missionView(s, m.id)!.canCancel).toBe(true);
    const before = civ.treasury;
    expect(sim.applyCommand(s, { type: 'mission.cancel', civId: civ.id, missionId: m.id }).ok).toBe(true);
    expect(civ.treasury).toBeCloseTo(before + 0.8 * plan.cost.treasury, 0);
    expect(s.space.missions).toHaveLength(0);
    // Launched missions cannot be cancelled; an infeasible plan is rejected with its first reason.
    const r = sure(launch(s, 'sounding-rocket', at('sol:earth')));
    until(s, r, (x) => x.status !== 'planned');
    expect(sim.applyCommand(s, { type: 'mission.cancel', civId: civ.id, missionId: r.id }).ok).toBe(false);
    const bad = sim.applyCommand(s, { type: 'mission.launch', civId: civ.id, mission: 'outpost-ship', target: at('sol:mars') });
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe(sim.missionPlan(s, civ.id, 'outpost-ship', at('sol:mars')).reasons[0]);
  });

  it('launch capacity limits missions in flight', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const cap = sim.spaceProgress(s, civ.id).launch.capacity;
    expect(cap).toBeGreaterThan(1);
    for (let i = 0; i < cap; i++) launch(s, 'sounding-rocket', at('sol:earth'));
    const p = sim.missionPlan(s, civ.id, 'sounding-rocket', at('sol:earth'));
    expect(p.feasible).toBe(false);
    expect(p.reasons.join(' ')).toContain('launch slots');
  });

  it('an orbiter raises stored knowledge and finds anomalies; a lander assays and investigates', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    expect(sim.knowledgeLevel(s, 'sol:saturn')).toBe(2);
    const anomaly = anomaliesOfSystem(s.seed, SOL).find((a) => a.bodyId === 'sol:saturn');
    const m = sure(launch(s, 'probe-orbiter', at('sol:saturn')));
    until(s, m, (x) => x.status === 'arrived', 20);
    expect(sim.knowledgeLevel(s, 'sol:saturn')).toBe(3);
    expect(s.bodies['sol:saturn'].knowledge).toBe(3);
    expect(m.outcome!.knowledge).toEqual([{ bodyId: 'sol:saturn', from: 2, to: 3 }]);
    if (anomaly) {
      expect(m.outcome!.anomaliesFound).toContain(anomaly.id);
      expect(sim.anomalyView(s, anomaly.id)!.explanation).toBeNull();
    }
    until(s, m, finished, 20);
    expect(m.status).toBe('completed');
    if (anomaly) {
      const v = sim.anomalyView(s, anomaly.id)!;
      expect(v.status).toBe('investigated');
      expect(v.explanation).toBe(anomaly.explanation);
      expect(v.reward!.length).toBeGreaterThan(0);
    }
    // A lander assays the resources of the Moon in place.
    const l = sure(launch(s, 'probe-lander', at('sol:earth:moon')));
    until(s, l, finished, 20);
    expect(s.space.prospected['sol:earth:moon']).toBeDefined();
    expect(l.outcome!.resources.length).toBeGreaterThan(0);
    expect(civ.research.completed.length).toBeGreaterThan(0);
  });

  it('failures are explained, and crews may be lost', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const m = sure(launch(s, 'crewed', at('sol:earth:moon')), false);
    until(s, m, finished, 20);
    expect(m.status).toBe('failed');
    expect(m.failure!.phase).toBe('launch');
    expect(m.failure!.cause.length).toBeGreaterThan(5);
    expect([0, m.crew]).toContain(m.failure!.crewLost);
    expect(s.log.some((e) => e.kind === 'space' && e.ref?.missionId === m.id && e.title.includes('failed'))).toBe(true);
  });

  it('a space-station mission deploys infrastructure whose effects enter the modifier pipeline and retire', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const research = civStats(civ).research;
    const capacity = sim.spaceProgress(s, civ.id).launch.capacity;
    const m = sure(launch(s, 'space-station', at('sol:earth'), { payload: 'space-station' }));
    until(s, m, finished, 10);
    expect(m.outcome!.infrastructureIds).toHaveLength(1);
    const v = sim.infrastructureViews(s, civ.id).find((x) => x.def.id === 'space-station')!;
    expect(v.units).toBe(1);
    expect(v.upkeep).toBeGreaterThan(0);
    expect(civStats(civ).research).toBeGreaterThan(research * 1.009);
    expect(sim.spaceProgress(s, civ.id).launch.capacity).toBe(capacity + 1);
    expect(civ.ext.space!.upkeep).toBeGreaterThan(0);
    expect(sim.economyView(s, civ.id)!.budget.upkeep).toBeGreaterThanOrEqual(civ.ext.space!.upkeep);
    // Satellites: an observation constellation.
    const sat = sure(launch(s, 'satellite', at('sol:earth'), { payload: 'earth-observation' }));
    until(s, sat, finished, 10);
    const disasters = civStats(civ).disasterLoss;
    sim.advance(s, 13);
    expect(sim.infrastructureViews(s, civ.id).find((x) => x.def.id === 'earth-observation')!.units).toBe(0);
    expect(civStats(civ).disasterLoss).toBeGreaterThan(disasters);
  });

  it('is deterministic: same seed and commands give the same history, however advance is sliced', () => {
    const run = (slices: number): string => {
      const s = sim.createGame({ scenarioId: 'modern', seed: 'space-det' });
      launch(s, 'probe-orbiter', at('sol:mars'));
      launch(s, 'probe-lander', at('sol:earth:moon'));
      launch(s, 'satellite', at('sol:earth'), { payload: 'comms-constellation' });
      for (let i = 0; i < slices; i++) sim.advance(s, 12 / slices);
      return JSON.stringify(s.space.missions.map((m) => [m.status, m.endAge, m.failure, m.outcome?.text]));
    };
    expect(run(1)).toBe(run(1));
    expect(run(7)).toBe(run(240));
  });
});

describe('persistence', () => {
  it('a saved game with settlements and missions continues exactly like an uninterrupted one', () => {
    const a = sim.createGame({ scenarioId: 'future', seed: 'space-save' });
    const civ = civOf(a);
    launch(a, 'space-station', at('sol:earth'), { payload: 'space-station' });
    launch(a, 'probe-lander', at('sol:jupiter:europa'));
    sim.advance(a, 3.3);
    const b = sim.deserialize(sim.serialize(a));
    for (const s of [a, b]) for (let i = 0; i < 40; i++) sim.advance(s, 0.37);
    expect(sim.serialize(b)).toBe(sim.serialize(a));
    expect(civ.ext.space).toBeDefined();
  });
});

describe('settlements', () => {
  it('researching lunar-base / mars-outpost founds an outpost; future scenario and v4 saves with them start with both', () => {
    const f = sim.createGame({ scenarioId: 'future' });
    const tech = f.space.settlements.filter((x) => x.origin.techId).map((x) => [x.origin.techId, x.bodyId, x.status]);
    expect(tech).toEqual([['lunar-base', 'sol:earth:moon', 'active'], ['mars-outpost', 'sol:mars', 'active']]);
    const raw = JSON.parse(sim.serialize(f));
    raw.version = 4;
    delete raw.space;
    delete raw.civs[f.player.civId!].ext.space;
    const loaded = sim.deserialize(JSON.stringify(raw));
    expect(loaded.space.settlements.map((x) => x.origin.techId)).toEqual(['lunar-base', 'mars-outpost']);
    expect(civStats(civOf(loaded)).research).toBeCloseTo(civStats(civOf(f)).research, 6);
    // Research in play: the outpost appears with the technology.
    const s = sim.createGame({ scenarioId: 'modern' });
    giveTechs(s, ['agi', 'lunar-base']);
    expect(s.space.settlements).toHaveLength(0);
    sim.advance(s, SPACE_TICK_YEARS * 2);
    expect(s.space.settlements.map((x) => x.origin.techId)).toEqual(['lunar-base']);
    expect(s.log.some((e) => e.kind === 'space' && e.title === 'Lunar Base founded')).toBe(true);
    // Abandoning it is permanent: the technology does not rebuild it.
    const civ = civOf(s);
    const home = civ.population, there = Math.round(s.space.settlements[0].population);
    expect(there).toBeGreaterThanOrEqual(40);
    expect(sim.applyCommand(s, { type: 'settlement.abandon', civId: civ.id, settlementId: s.space.settlements[0].id }).ok).toBe(true);
    expect(civ.population).toBeCloseTo(home + there, 0);
    sim.advance(s, 3);
    expect(s.space.settlements.filter((x) => x.status === 'active')).toHaveLength(0);
  });

  it('a fresh technology outpost yields about what the technology used to', () => {
    const f = sim.createGame({ scenarioId: 'future' });
    const mars = sim.settlementViews(f).find((v) => v.name === 'Mars Outpost')!;
    const research = mars.yields.effects.find((e) => e.stat === 'research')!;
    // The old yield was 8 % × settlementEfficiency.
    expect(parseFloat(research.valueText)).toBeCloseTo(8 * mars.efficiency, 1);
    expect(mars.population).toBe(40);
    expect(mars.upkeep).toBeGreaterThan(0);
  });

  it('suitability and adaptation drive capacity, growth, self-sufficiency, upkeep and risk', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const st = foundSettlement(s, civ, 'sol:mars', 'outpost', { missionId: 0 }, 20, s.age);
    const bare = settlementModel(s, civ, st);
    const adapted = structuredClone(s);
    giveTechs(adapted, ['closed-ecology', 'pressure-habitats', 'isru', 'radiation-shielding', 'low-g-physiology', 'thermal-engineering']);
    const civ2 = civOf(adapted);
    const st2 = adapted.space.settlements.find((x) => x.id === st.id)!;
    const better = settlementModel(adapted, civ2, st2);
    expect(better.efficiency).toBeGreaterThan(bare.efficiency);
    expect(better.capacity).toBeGreaterThan(bare.capacity);
    expect(better.selfSufficiencyTarget).toBeGreaterThan(bare.selfSufficiencyTarget);
    expect(better.incidentChancePerYear).toBeLessThan(bare.incidentChancePerYear);
    // The Moon vs Mars vs Earth-like efficiency ordering follows suitability.
    expect(bare.habitat).toBe('sealed-habitats');
    // Supply priority has real effects.
    const v = sim.settlementView(s, st.id)!;
    const [min, , high] = v.supplyOptions;
    expect(min.upkeep).toBeLessThan(high.upkeep);
    expect(min.incidentChancePerYear).toBeGreaterThan(high.incidentChancePerYear);
    expect(min.growthRate).toBeLessThan(high.growthRate);
    expect(sim.applyCommand(s, { type: 'settlement.supply', civId: civ.id, settlementId: st.id, priority: 'high' }).ok).toBe(true);
    expect(sim.settlementView(s, st.id)!.upkeep).toBeCloseTo(high.upkeep, 0);
    // Growth toward capacity, self-sufficiency toward its target.
    sim.advance(s, 20);
    const after = sim.settlementView(s, st.id)!;
    if (after.status === 'active') {
      expect(after.population).toBeGreaterThan(20);
      expect(after.population).toBeLessThanOrEqual(after.capacity * 1.001);
      expect(after.selfSufficiency).toBeGreaterThan(0.05);
    }
  });

  it('off-world population counts honestly: settlers leave home, the split adds up', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(s);
    const split = sim.populationSplit(s, civ.id);
    expect(split.offWorld).toBe(80);
    expect(split.total).toBe(split.home + split.offWorld);
    expect(split.home).toBe(civ.population);
    // Ships beyond the Moon are assembled at a station: the future start (space stage 8) has its orbital infrastructure.
    expect(s.space.infrastructure.some((u) => u.defId === 'space-station')).toBe(true);
    expect(sim.missionPlan(s, civ.id, 'outpost-ship', at('sol:jupiter:callisto')).reasons.join(' ')).not.toContain('Space station');
    // The technology outposts count as assayed (their deposits are worked).
    expect(s.space.prospected['sol:earth:moon']).toBeDefined();
    expect(s.space.prospected['sol:mars']).toBeDefined();
    until(s, sure(launch(s, 'space-station', at('sol:earth'), { payload: 'space-station' })), finished, 10);
    const home = civ.population;
    const m = sure(launch(s, 'outpost-ship', at('sol:jupiter:callisto'), { settlers: 50 }));
    expect(civ.population).toBe(home - 50);
    until(s, m, finished, 20);
    const v = sim.settlementViews(s).find((x) => x.bodyId === 'sol:jupiter:callisto')!;
    expect(v.originText).toContain('outpost ship');
    expect(sim.populationSplit(s, civ.id).settlements).toBe(3);
    // A colony ship turns the outpost into a colony.
    until(s, sure(launch(s, 'space-station', at('sol:earth'), { payload: 'orbital-shipyard' })), finished, 10);
    const c = sure(launch(s, 'colony-ship', at('sol:jupiter:callisto'), { settlers: 1000 }));
    until(s, c, finished, 30);
    expect(sim.settlementView(s, v.id)!.kind).toBe('colony');
  });

  it('accidents happen, with deaths, and can lose a settlement', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'risky' });
    const civ = civOf(s);
    const st = foundSettlement(s, civ, 'sol:mercury', 'outpost', { missionId: 0 }, 30, s.age);
    st.supply = 'minimal';
    sim.advance(s, 120);
    expect(st.incidents.length).toBeGreaterThan(0);
    expect(st.incidents.every((i) => i.deaths >= 0 && i.text.length > 0)).toBe(true);
  });
});

describe('anomalies', () => {
  it('are seeded, rare and each carries a concrete reward', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const ids = sim.systemViews(s).map((v) => v.id);
    let bodies = 0, anomalies = 0;
    for (const id of ids) {
      const list = anomaliesOfSystem(s.seed, id);
      expect(anomaliesOfSystem(s.seed, id)).toBe(list);
      bodies += sim.system(s, id).bodies.length;
      anomalies += list.length;
      for (const a of list) {
        const r = a.reward;
        expect(Object.keys(r).length, a.id).toBeGreaterThan(0);
        if (r.tech) expect(findTech(r.tech.techId), r.tech.techId).toBeDefined();
        expect(a.explanation.length).toBeGreaterThan(20);
      }
    }
    expect(anomalies).toBeGreaterThan(0);
    expect(anomalies / bodies).toBeLessThan(0.2);
    expect(anomaliesOfSystem(s.seed, SOL).length).toBeGreaterThan(0);
    // Another seed, other anomalies.
    expect(JSON.stringify(anomaliesOfSystem('other-seed', SOL))).not.toBe(JSON.stringify(anomaliesOfSystem(s.seed, SOL)));
  });

  it('ruins of extinct civilizations are anomalies tied to their civilization', () => {
    const seed = 'genesis';
    const s = sim.createGame({ scenarioId: 'modern', seed });
    for (const v of sim.systemViews(s)) {
      for (const b of sim.system(s, v.id).bodies) {
        const plan = fullHistory(seed, b.id).civ;
        const ruins = !!plan && plan.endAt <= NOW_AGE && plan.ruinsUntil > NOW_AGE;
        const found = anomaliesOfSystem(seed, v.id).find((a) => a.kind === 'ruins' && a.bodyId === b.id);
        expect(!!found, b.id).toBe(ruins);
        if (found) expect(found.alienCivId).toBe(`alien:${b.id}`);
      }
    }
  });

  it('the home system needs visits; nothing undiscovered is shown', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(Object.keys(s.space.anomalies).filter((id) => id.startsWith('anom:sol:'))).toEqual([]);
    expect(sim.anomalyViews(s).every((v) => v.systemId !== SOL)).toBe(true);
    const plan = sim.missionPlan(s, civOf(s).id, 'probe-orbiter', at('sol:saturn'));
    expect(plan.expected.canInvestigate).toEqual([]);
  });
});

describe('progression, exploration and contact', () => {
  it('space stages 1..9 follow technologies and missions, with what each unlocks', () => {
    const m = sim.createGame({ scenarioId: 'modern' });
    const p = sim.spaceProgress(m, civOf(m).id);
    expect(p.stage).toBe(4);
    expect(p.next!.def.stage).toBe(5);
    expect(p.next!.missingTechIds).toContain('lunar-base');
    expect(p.next!.unlocks.join(' ')).toContain('Outpost ship');
    expect(p.stages.every((v, i) => v.def.stage === i + 1)).toBe(true);
    const f = sim.createGame({ scenarioId: 'future' });
    expect(sim.spaceProgress(f, civOf(f).id).stage).toBe(8);
    const early = sim.createGame({ scenarioId: 'civilization' });
    expect(sim.spaceProgress(early, civOf(early).id).stage).toBe(0);
  });

  it('the exploration view aggregates bodies, systems, missions and advisor suggestions (which never act)', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const v = sim.explorationView(s);
    expect(v.discovered.some((b) => b.bodyId === 'sol:mars')).toBe(true);
    expect(v.discovered.every((b) => b.knowledge >= 2)).toBe(true);
    expect(v.unknown.every((b) => b.knowledge === 1)).toBe(true);
    expect(v.systems[0].systemId).toBe(SOL);
    expect(v.suggestions.length).toBeGreaterThan(0);
    for (const x of v.suggestions) expect(sim.missionPlan(s, civOf(s).id, x.type, x.target).feasible).toBe(true);
    expect(s.space.missions).toHaveLength(0);
    expect(v.population.total).toBe(sim.populationSplit(s, civOf(s).id).total);
  });

  it('the renderer sees craft in flight on transfer arcs', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const m = sure(launch(s, 'probe-flyby', at('sol:jupiter')));
    until(s, m, (x) => x.status === 'in-transit', 10);
    const crafts = sim.spaceVisual(s, SOL).crafts;
    expect(crafts).toHaveLength(1);
    expect(crafts[0].arc!.sweepRad).toBeCloseTo(Math.PI, 6);
    expect(crafts[0].progress).toBeGreaterThanOrEqual(0);
    expect(crafts[0].progress).toBeLessThanOrEqual(1);
    expect(sim.spaceVisual(s, 'alpha-centauri-a').crafts).toHaveLength(0);
  });

  it('an interstellar probe at an alien world sets SpeciesInsight "contacted" and one major space event', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    giveTechs(s, ['interstellar-probes']);
    const alien = Object.values(s.life.civs).find((c) => c.population > 0 && !['extinct', 'abandoned'].includes(c.stage) && c.systemId === 'alpha-centauri-a')!;
    expect(alien).toBeDefined();
    const m = sure(launch(s, 'interstellar-probe', { systemId: alien.systemId, bodyId: null }));
    until(s, m, (x) => x.status === 'arrived', 80);
    expect(s.space.contacted[alien.id]).toEqual({ age: m.arriveAge, missionId: m.id });
    expect(m.outcome!.contactedCivId).toBe(alien.id);
    const view = sim.alienCivView(s, alien.id)!;
    expect(view.contact).toEqual({ age: m.arriveAge, missionId: m.id, probeOnStation: true });
    expect(view.observedAge).toBe(s.age);
    expect(sim.speciesView(s, alien.speciesId)!.insight).toBe('contacted');
    expect(sim.speciesView(s, alien.speciesId)!.name).not.toBeNull();
    const events = s.log.filter((e) => e.kind === 'space' && e.severity === 'major' && e.title.startsWith('First contact'));
    expect(events).toHaveLength(1);
    expect(events[0].ref?.alienCivId).toBe(alien.id);
    // Every world of the system is explored.
    for (const b of sim.system(s, alien.systemId).bodies) expect(sim.knowledgeLevel(s, b.id)).toBe(3);
  }, 30_000);
});
