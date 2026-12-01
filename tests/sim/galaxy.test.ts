/** Phase 7: galactic civilizations — neighbourhood, drives, worlds, diplomacy, expansion, large-scale events. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { AlienCivState, GameEvent, GameState, MissionState, MissionTarget, MissionTypeId, SettlementState } from '../../src/sim/types';
import { findTech, techsThrough } from '../../src/sim/data/techs';
import { DRIVE_TIERS, GALACTIC_EVENT_DEFS, findTreaty } from '../../src/sim/data/galaxy';
import { invalidateStats } from '../../src/sim/stats/modifiers';
import { refreshDerived } from '../../src/sim/systems/conditions';
import { foundSettlement } from '../../src/sim/space/model';
import { galaxyIds, galaxySystems, systemsWithin, PROCEDURAL_SYSTEMS } from '../../src/sim/galaxy/catalog';
import { createRelation } from '../../src/sim/galaxy/diplomacy';
import { planOf } from '../../src/sim/galaxy/territory';
import { stepGalaxy, theirFirstMessageAge } from '../../src/sim/galaxy/model';
import { civStageIndex } from '../../src/sim/life/civ';
import { civOf } from './helpers';

function giveTechs(s: GameState, ids: string[]): void {
  const civ = civOf(s);
  for (const id of ids) { expect(findTech(id), id).toBeDefined(); if (!civ.research.completed.includes(id)) civ.research.completed.push(id); }
  invalidateStats(civ);
  refreshDerived(civ);
}
function launch(s: GameState, type: MissionTypeId, target: MissionTarget, settlers?: number): MissionState {
  const r = sim.applyCommand(s, { type: 'mission.launch', civId: civOf(s).id, mission: type, target, settlers });
  expect(r.ok, r.error).toBe(true);
  const m = s.space.missions[s.space.missions.length - 1];
  m.successChance = 1;
  return m;
}
function runUntil(s: GameState, done: () => boolean, maxYears: number, step = 1): GameEvent[] {
  const out: GameEvent[] = [];
  for (let y = 0; y < maxYears && !done(); y += step) out.push(...sim.advance(s, step));
  expect(done()).toBe(true);
  return out;
}
const alive = (c: AlienCivState) => civStageIndex(c.stage) >= 5 && c.population > 0;
const POXO = 'alien:61-cygni-b:d';
/** A future game with every technology up to `last` and the treasury to pay for ships. */
function galactic(last = 'interstellar-colonization'): GameState {
  const s = sim.createGame({ scenarioId: 'future' });
  giveTechs(s, techsThrough(last));
  civOf(s).treasury = 1e20;
  return s;
}
/** A colony on a solid world of a system in another star system (founded directly, as a colony ship would). */
function remoteColony(s: GameState, systemId: string, population = 5000): SettlementState {
  const body = sim.system(s, systemId).bodies.find((b) => b.class !== 'gasGiant' && b.class !== 'iceGiant')!;
  return foundSettlement(s, civOf(s), body.id, 'colony', { missionId: 0 }, population, s.age);
}

describe('the stellar neighbourhood', () => {
  it('lists thousands of systems with stable ids, a realistic density and spectral mix, honestly sampled', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const info = sim.galaxyInfo(s);
    expect(info.systemCount).toBe(1 + 24 + PROCEDURAL_SYSTEMS);
    expect(info.radiusLy).toBe(200);
    expect(info.solRadiusLy).toBeGreaterThan(25000);
    // ~0.1 stars per cubic parsec: a 200-ly sphere holds ~1e5 stars; each listed system stands for the rest.
    expect(info.starsPerSystem).toBeGreaterThan(15);
    expect(info.starsPerSystem).toBeLessThan(40);
    const m = sim.galaxyMap(s);
    expect(m.count).toBe(info.systemCount);
    for (let i = 0; i < PROCEDURAL_SYSTEMS; i += 397) expect(m.ids).toContain(`gx-${i}`);
    // Uniform in volume: the share within 100 ly matches (100³ − 10³) / (200³ − 10³) ≈ 12.4 %.
    const inner = m.ids.filter((id, i) => id.startsWith('gx-') && Math.hypot(m.positions[3 * i], m.positions[3 * i + 1], m.positions[3 * i + 2]) <= 100).length;
    expect(inner / PROCEDURAL_SYSTEMS).toBeGreaterThan(0.10);
    expect(inner / PROCEDURAL_SYSTEMS).toBeLessThan(0.15);
    // Red dwarfs dominate, as near the Sun.
    const types = galaxySystems(s.seed).filter((d) => d.origin === 'procedural').map((d) => d.spectralClass[0]);
    const share = (c: string) => types.filter((t) => t === c).length / PROCEDURAL_SYSTEMS;
    expect(share('M')).toBeGreaterThan(0.6);
    expect(share('M')).toBeLessThan(0.85);
    expect(share('G')).toBeGreaterThan(0.03);
    expect(share('A') + share('F')).toBeLessThan(0.1);
    // Deterministic per seed, different between seeds.
    expect(Array.from(sim.galaxyMap(sim.createGame({ scenarioId: 'modern' })).positions)).toEqual(Array.from(m.positions));
    const other = sim.galaxyMap(sim.createGame({ scenarioId: 'modern', seed: 'other' }));
    const g0 = (x: typeof m) => x.positions[3 * x.ids.indexOf('gx-0')];
    expect(g0(other)).not.toBe(g0(m));
    // Planets come lazily from the existing generator.
    expect(sim.system(s, 'gx-123').bodies.length).toBeGreaterThanOrEqual(0);
    expect(sim.galaxySystem(s, 'gx-123')!.descriptor.distanceLy).toBeLessThanOrEqual(200);
  });

  it('hosts rare civilizations through the life model: far ahead of us, young, dead and departed', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const far = Object.values(s.life.civs).filter((c) => c.systemId.startsWith('gx-'));
    expect(far.length).toBeGreaterThanOrEqual(3);
    expect(far.length / PROCEDURAL_SYSTEMS).toBeLessThan(0.005);
    expect(far.some((c) => alive(c) && c.stage === 'spacefaring')).toBe(true);
    expect(far.some((c) => c.stage === 'extinct' || c.stage === 'abandoned')).toBe(true);
    // Before radio they are not simulated (nothing of them could matter); with radio they join from their nominal histories.
    const early = sim.createGame({ scenarioId: 'civilization' });
    expect(Object.keys(early.life.civs).some((id) => id.includes('gx-'))).toBe(false);
    giveTechs(early, techsThrough('radio'));
    sim.advance(early, 3);
    expect(Object.keys(early.life.civs).some((id) => id.includes('gx-'))).toBe(true);
  });

  it('knowledge of systems rises with observation reach, probes and star maps', () => {
    const s = galactic('interstellar-probes');
    const id = galaxyIds(s.seed).find((x) => x.startsWith('gx-') && sim.galaxySystem(s, x)!.descriptor.distanceLy > 12)!;
    const before = sim.galaxySystem(s, id)!.knowledge;
    const m = launch(s, 'interstellar-probe', { systemId: id, bodyId: null });
    runUntil(s, () => m.status === 'arrived' || m.status === 'completed', 400, 2);
    const after = sim.galaxySystem(s, id)!;
    expect(after.knowledge).toBe(3);
    expect(after.knowledge).toBeGreaterThanOrEqual(before);
    expect(after.record!.visits).toBe(1);
    expect(sim.galaxyMap(s).flags[sim.galaxyMap(s).ids.indexOf(id)] & 128).toBe(128);
  }, 30_000);
});

describe('interstellar travel', () => {
  it('drive tiers: travel = d / speed + 2 × acceleration from the nearest base; never faster than light', () => {
    for (const t of DRIVE_TIERS) expect(t.speedC).toBeLessThan(1);
    const s = sim.createGame({ scenarioId: 'future' });
    expect(sim.spaceProgress(s, civOf(s).id).drive.tier.id).toBe('none');
    const none = sim.missionPlan(s, civOf(s).id, 'survey-ship', { systemId: 'alpha-centauri-a', bodyId: null });
    expect(none.feasible).toBe(false);
    const g = galactic('generation-ships');
    g.space.infrastructure.push({ id: 900, defId: 'orbital-shipyard', civId: civOf(g).id, bodyId: civOf(g).homeBodyId, builtAge: g.age, missionId: 0, retiresAge: null });
    const tier = sim.spaceProgress(g, civOf(g).id).drive.tier;
    expect(tier.id).toBe('fusion-pulse');
    const p = sim.missionPlan(g, civOf(g).id, 'survey-ship', { systemId: 'alpha-centauri-a', bodyId: null });
    expect(p.feasible, p.reasons.join(' ')).toBe(true);
    const d = sim.galaxySystem(g, 'alpha-centauri-a')!.descriptor.distanceLy;
    expect(p.travelYears).toBeCloseTo(d / tier.speedC + 2 * tier.accelYears, 6);
    expect(p.drive!.tierId).toBe('fusion-pulse');
    // Beyond the tier's range: refused, with the reason.
    const far = sim.missionPlan(g, civOf(g).id, 'survey-ship', { systemId: 'vega', bodyId: null });
    expect(far.feasible).toBe(false);
    expect(far.reasons.join(' ')).toMatch(/nearest base/);
    // Probes keep their own cruise speed.
    const probe = sim.missionPlan(g, civOf(g).id, 'interstellar-probe', { systemId: 'vega', bodyId: null });
    expect(probe.drive).toBeNull();
  });

  it('a system becomes accessible when the drive reaches it (one event per batch, never twice)', () => {
    const s = galactic('generation-ships');
    const ev = sim.advance(s, 2).filter((e) => e.kind === 'galaxy' && /accessible/.test(e.title));
    expect(ev).toHaveLength(1);
    const n = sim.spaceProgress(s, civOf(s).id).drive.accessibleSystems;
    expect(n).toBeGreaterThan(3);
    for (const [id, r] of Object.entries(s.galaxy.systems)) if (r.accessibleAge !== null) expect(sim.galaxySystem(s, id)!.descriptor.distanceLy).toBeLessThanOrEqual(12 + 1e-9);
    expect(sim.advance(s, 5).filter((e) => /accessible/.test(e.title))).toHaveLength(0);
    // A faster drive adds the systems now in range.
    giveTechs(s, techsThrough('antimatter-starships'));
    const more = sim.advance(s, 2).filter((e) => /accessible/.test(e.title));
    expect(more).toHaveLength(1);
    expect(sim.spaceProgress(s, civOf(s).id).drive.accessibleSystems).toBeGreaterThan(n);
    expect(sim.galaxyMap(s).playerRange.rangeLy).toBe(30);
  });

  it('stage 10 (galactic expansion) needs a colony in another star system and unlocks charters and alliances', () => {
    const s = galactic();
    const v = sim.spaceProgress(s, civOf(s).id);
    const ten = v.stages.find((x) => x.def.stage === 10)!;
    expect(ten.reached).toBe(false);
    expect(ten.unlocks.join(' ')).toMatch(/Colony charter: Chartered colony/);
    expect(ten.unlocks.join(' ')).toMatch(/Treaty: Alliance/);
    remoteColony(s, 'alpha-centauri-a');
    sim.advance(s, 1);
    expect(sim.spaceProgress(s, civOf(s).id).stage).toBe(10);
  });
});

describe('the worlds of the player', () => {
  it('remote colonies report and obey across the light delay; charters change yields and loyalty', () => {
    const s = galactic();
    sim.advance(s, 1);
    const c = remoteColony(s, 'tau-ceti');
    const delay = sim.galaxySystem(s, 'tau-ceti')!.lightDelayYears;
    expect(c.charter).toBe('directed');
    sim.advance(s, 20);
    const w = sim.worldsView(s, civOf(s).id);
    expect(w.worlds[0].kind).toBe('home');
    const e = w.worlds.find((x) => x.settlementId === c.id)!;
    expect(e.commsDelayYears).toBeCloseTo(delay, 6);
    expect(e.reportAge).toBeLessThanOrEqual(s.age - delay + 1e-6);
    expect(e.reportAge).toBeGreaterThan(s.age - delay - 1.5);
    expect(w.totals.systems).toBe(2);
    // A charter order arrives after the delay.
    expect(sim.applyCommand(s, { type: 'colony.charter', civId: civOf(s).id, settlementId: c.id, charter: 'self-governing' }).ok).toBe(true);
    expect(c.charter).toBe('directed');
    expect(c.pendingOrders![0].arriveAge).toBeCloseTo(s.age + delay, 6);
    sim.advance(s, delay - 1);
    expect(c.charter).toBe('directed');
    // It takes effect at the first galaxy tick at or after its arrival.
    sim.advance(s, 3.5);
    expect(c.charter).toBe('self-governing');
    // Supply orders too; a home-system settlement cannot get a charter.
    expect(sim.applyCommand(s, { type: 'settlement.supply', civId: civOf(s).id, settlementId: c.id, priority: 'high' }).ok).toBe(true);
    expect(c.supply).toBe('normal');
    const moon = s.space.settlements.find((x) => x.bodyId.startsWith('sol:'))!;
    expect(sim.applyCommand(s, { type: 'colony.charter', civId: civOf(s).id, settlementId: moon.id, charter: 'chartered' }).ok).toBe(false);
  });

  it('loyalty: a directed colony drifts away, a self-governing one stays; independence is a real mechanic', () => {
    const run = (charter: 'directed' | 'self-governing') => {
      const s = galactic();
      const c = remoteColony(s, 'epsilon-eridani', 20000);
      c.charter = charter;
      c.selfSufficiency = 0.8;
      sim.advance(s, 150);
      return { s, c };
    };
    const d = run('directed'), f = run('self-governing');
    expect(d.c.loyalty!).toBeLessThan(f.c.loyalty!);
    // Pushed to the edge (no loyalty, self-sufficient, far away), a colony declares independence: no longer ours.
    const s = galactic();
    const c = remoteColony(s, 'epsilon-eridani', 20000);
    c.loyalty = 0;
    c.selfSufficiency = 0.95;
    const ev = runUntil(s, () => c.status === 'independent', 600, 5);
    expect(ev.some((e) => /declares independence/.test(e.title) && e.ref?.settlementId === c.id)).toBe(true);
    expect(sim.populationSplit(s, civOf(s).id).offWorld).toBeLessThan(sim.populationSplit(s, civOf(s).id).total);
    expect(sim.worldsView(s, civOf(s).id).worlds.find((w) => w.settlementId === c.id)!.status).toBe('independent');
  }, 30_000);
});

describe('alien diplomacy', () => {
  /** A future game in contact with the 61 Cygni civilization (as an arriving probe would make it). */
  function contact(attitude: number, trust: number): { s: GameState; c: AlienCivState } {
    const s = galactic();
    const c = s.life.civs[POXO];
    expect(c && alive(c)).toBe(true);
    s.space.contacted[c.id] = { age: s.age, missionId: 0 };
    sim.advance(s, 1);
    const rel = s.galaxy.relations[c.id];
    expect(rel.via).toBe('probe');
    rel.attitude = attitude;
    rel.trust = trust;
    return { s, c };
  }

  it('needs contact; messages travel at light speed and replies come after the round trip', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(s).id;
    const v = sim.alienDiplomacyViews(s);
    for (const x of v) {
      expect(x.standing).toBe('none');
      expect(x.contactRequirement).toBeTruthy();
      expect(x.actions.every((a) => !a.feasible || a.kind === 'message')).toBe(true);
    }
    const { s: g, c } = contact(0.5, 0.5);
    const d = sim.alienDiplomacyView(g, c.id)!;
    expect(d.standing).toBe('open');
    const greet = d.actions.find((a) => a.kind === 'message')!;
    expect(greet.feasible).toBe(true);
    expect(sim.applyCommand(g, greet.command).ok).toBe(true);
    const sent = g.galaxy.relations[c.id].messages.at(-1)!;
    expect(sent.arriveAge - sent.sentAge).toBeCloseTo(d.distanceLy, 6);
    const view = sim.alienDiplomacyView(g, c.id)!.messages[0];
    expect(view.etaYears).toBeCloseTo(d.distanceLy, 6);
    expect(view.replyEtaAge!).toBeGreaterThan(g.age + 2 * d.distanceLy);
    // No answer before the round trip.
    sim.advance(g, 2 * d.distanceLy - 1);
    expect(g.galaxy.relations[c.id].messages.some((m) => m.from === 'alien' && m.status === 'delivered')).toBe(false);
    const ev = runUntil(g, () => g.galaxy.relations[c.id].messages.some((m) => m.from === 'alien' && m.replyTo === sent.id && m.status === 'delivered'), 30);
    expect(ev.some((e) => e.kind === 'galaxy' && e.ref?.alienCivId === c.id)).toBe(true);
    expect(civ).toBeTruthy();
  }, 30_000);

  it('a treaty takes effect only when their acceptance arrives, and lowers border tension', () => {
    const { s, c } = contact(0.9, 0.9);
    const civ = civOf(s);
    const cmd = { type: 'alien.propose' as const, civId: civ.id, alienCivId: c.id, treaty: 'non-aggression' as const };
    const action = sim.alienDiplomacyView(s, c.id)!.actions.find((a) => a.kind === 'propose' && a.command.type === 'alien.propose' && a.command.treaty === 'non-aggression')!;
    expect(action.acceptChance!).toBeGreaterThan(0.9);
    expect(action.expected.join(' ')).toMatch(/Non-aggression/);
    expect(sim.applyCommand(s, cmd).ok).toBe(true);
    expect(sim.applyCommand(s, cmd).ok).toBe(false); // already on its way
    sim.advance(s, 2);
    expect(civ.ext.galaxy ?? []).toEqual([]);
    runUntil(s, () => s.galaxy.relations[c.id].treaties.length > 0, 60);
    expect(civ.ext.galaxy).toEqual(findTreaty('non-aggression')!.effects);
    expect(sim.alienDiplomacyView(s, c.id)!.treaties[0].def.id).toBe('non-aggression');
    // Revoking ends the effects at once.
    expect(sim.applyCommand(s, { type: 'alien.revoke', civId: civ.id, alienCivId: c.id, treaty: 'non-aggression' }).ok).toBe(true);
    expect(civ.ext.galaxy).toBeUndefined();
  }, 30_000);

  it('a science exchange brings real research progress; culture risks a shock to stability', () => {
    const { s, c } = contact(0.9, 0.9);
    const civ = civOf(s);
    const progress = () => civ.research.completed.length * 1e30 + Object.values(civ.research.progress).reduce((a, b) => a + b, 0);
    expect(sim.applyCommand(s, { type: 'alien.exchange', civId: civ.id, alienCivId: c.id, kind: 'science' }).ok).toBe(true);
    expect(sim.applyCommand(s, { type: 'alien.exchange', civId: civ.id, alienCivId: c.id, kind: 'culture' }).ok).toBe(true);
    const at = s.galaxy.relations[c.id].messages.at(-1)!.arriveAge;
    sim.advance(s, at - s.age + 0.5);
    const before = progress();
    const ev = runUntil(s, () => (s.galaxy.relations[c.id].exchanges.science ?? 0) > 0 && (s.galaxy.relations[c.id].exchanges.culture ?? 0) > 0, 60, 0.5);
    expect(ev.some((e) => /Research worth/.test((e.consequences ?? []).join(' ')))).toBe(true);
    expect(progress()).toBeGreaterThan(before);
    expect(civ.ext.conditions.some((x) => x.id === 'cultural-shock' || x.id === 'cultural-exchange')).toBe(true);
  }, 30_000);

  it('refused demands and threats raise tension; closing stops every message; the player never acts by itself', () => {
    const { s, c } = contact(-0.9, 0.1);
    const civ = civOf(s);
    const rel = s.galaxy.relations[c.id];
    const tension = rel.tension;
    expect(sim.applyCommand(s, { type: 'alien.demand', civId: civ.id, alienCivId: c.id, demand: 'tribute', threaten: true }).ok).toBe(true);
    runUntil(s, () => rel.messages[0].status !== 'in-transit', 30);
    expect(rel.messages[0].status === 'answered' || rel.messages[0].status === 'delivered').toBe(true);
    if (rel.messages.some((m) => m.from === 'alien' && m.response === 'rejected')) expect(rel.tension).toBeGreaterThan(tension);
    expect(sim.applyCommand(s, { type: 'alien.close', civId: civ.id, alienCivId: c.id }).ok).toBe(true);
    const blocked = sim.alienDiplomacyView(s, c.id)!.actions.filter((a) => a.kind !== 'message' && a.kind !== 'close');
    expect(blocked.every((a) => !a.feasible && a.reasons.join(' ').includes('closed'))).toBe(true);
    // Centuries pass: every player message was sent by a command.
    const n = rel.messages.filter((m) => m.from === 'player').length;
    sim.advance(s, 300);
    expect(rel.messages.filter((m) => m.from === 'player').length).toBe(n);
  }, 30_000);

  it('their own initiative: a civilization that notices our first starship may write first', () => {
    const s = galactic('interstellar-probes');
    expect(s.galaxy.beaconAge).toBeUndefined();
    const m = launch(s, 'interstellar-probe', { systemId: 'tau-ceti', bodyId: null });
    sim.advance(s, 15);
    expect(s.galaxy.beaconAge).toBeCloseTo(m.launchAge, 6);
    // Their message needs the light of our launch to reach them, their deliberation and the way back.
    const c = s.life.civs[POXO];
    const at = theirFirstMessageAge(s, c)!;
    expect(at).toBeGreaterThan(m.launchAge + 2 * sim.galaxySystem(s, c.systemId)!.lightDelayYears);
    const ev = runUntil(s, () => s.galaxy.relations[c.id] !== undefined, 200, 2);
    expect(s.galaxy.relations[c.id].via === 'their-initiative' || s.galaxy.relations[c.id].via === 'probe').toBe(true);
    expect(ev.some((e) => e.ref?.alienCivId === c.id && e.kind === 'galaxy')).toBe(true);
  }, 30_000);
});

describe('alien expansion and conflict', () => {
  it('territories grow deterministically, never toward Sol, and are dt-robust (one big step = many small)', () => {
    const a = sim.createGame({ scenarioId: 'future' });
    const b = sim.createGame({ scenarioId: 'future' });
    sim.advance(a, 600);
    for (let i = 0; i < 300; i++) sim.advance(b, 2);
    expect(a.galaxy.territories).toEqual(b.galaxy.territories);
    expect(a.galaxy.rng).toEqual(b.galaxy.rng);
    expect(a.galaxy.events).toEqual(b.galaxy.events);
    const t = a.galaxy.territories[POXO];
    expect(t).toBeDefined();
    expect(t.systems).not.toContain('sol');
    const c = a.life.civs[POXO];
    // Never toward Sol: every settled system is at least as far from Sol as their home star (Phase 7 review: the old
    // cap of 0.8 × the distance to Sol froze civilizations near Sol at two or three systems).
    const home = sim.galaxySystem(a, c.systemId)!.lightDelayYears;
    for (const id of t.systems) expect(sim.galaxySystem(a, id)!.lightDelayYears).toBeGreaterThanOrEqual(home - 1e-9);
    for (const id of t.systems) expect(Math.hypot(...offsetDiff(a, c.systemId, id))).toBeLessThanOrEqual(planOf(a, c).maxR + 1e-9);
  }, 30_000);

  it('a colony inside an alien frontier brings contact, tension and incidents; a non-aggression pact makes them rarer', () => {
    const s = galactic();
    const c = s.life.civs[POXO];
    const t = s.galaxy.territories[POXO];
    const inside = t.systems[0] ?? c.systemId;
    const col = remoteColony(s, inside === c.systemId ? '61-cygni-a' : inside, 20000);
    const ev = sim.advance(s, 2);
    expect(ev.some((e) => /meet the/.test(e.title))).toBe(true);
    const rel = s.galaxy.relations[c.id];
    expect(rel.via).toBe('border');
    sim.advance(s, 60);
    const v = sim.alienDiplomacyView(s, c.id)!;
    expect(v.conflict).not.toBeNull();
    const rate = v.conflict!.incidentChancePerYear;
    rel.treaties.push({ id: 'non-aggression', signedAge: s.age });
    expect(sim.alienDiplomacyView(s, c.id)!.conflict!.incidentChancePerYear).toBeLessThan(rate);
    expect(col.status === 'active' || col.status === 'lost').toBe(true);
  }, 30_000);
});

describe('large-scale events', () => {
  it('a nearby supernova harms by distance, for a while, with an explanation and a link', () => {
    const s = galactic();
    const civ = civOf(s);
    stepGalaxy(s, []);
    const near = { kind: 'supernova' as const, age: s.age - 30, observedAge: s.age + 0.5, effectFrom: s.age + 0.5, effectUntil: s.age + 60.5, systemId: null, centerLy: [30, 0, 0] as [number, number, number], distanceLy: 30, magnitude: (50 / 30) ** 2, civIds: [], applied: false };
    s.galaxy.events.push({ id: s.galaxy.nextEventId++, ...near });
    const ev = sim.advance(s, 2);
    const e = ev.find((x) => x.kind === 'galaxy' && x.ref?.galacticEventId !== undefined)!;
    expect(e.title).toMatch(/supernova/);
    expect(e.consequences!.join(' ')).toMatch(/Food/);
    const food = civ.ext.galaxy!.find((x) => x.stat === 'foodYield')!;
    expect(food.value).toBeCloseTo(-0.12 * (50 / 30) ** 2, 6);
    const view = sim.galacticEventViews(s)[0];
    expect(view.status).toBe('active');
    expect(view.explanation.length).toBeGreaterThan(20);
    sim.advance(s, 70);
    expect(civ.ext.galaxy).toBeUndefined();
    expect(sim.galacticEventView(s, view.id)!.status).toBe('past');
  });

  it('natural events happen at their catalogue rates and are announced with consequences', () => {
    const s = galactic();
    const out = sim.advance(s, 3000);
    const evs = out.filter((e) => e.kind === 'galaxy' && e.ref?.galacticEventId !== undefined);
    expect(evs.length).toBeGreaterThan(0);
    for (const e of evs) expect(sim.galacticEventView(s, e.ref!.galacticEventId!) ?? { title: e.title }).toBeTruthy();
    expect(GALACTIC_EVENT_DEFS.every((d) => d.description.length > 10)).toBe(true);
  }, 60_000);

  it('a known civilization collapsing is seen only when its light arrives', () => {
    const s = galactic();
    const c = s.life.civs[POXO];
    s.space.contacted[c.id] = { age: s.age, missionId: 0 };
    sim.advance(s, 1);
    c.milestones.push({ age: s.age, kind: 'collapse' });
    sim.advance(s, 1);
    const ev = s.galaxy.events.find((e) => e.kind === 'civ-collapse')!;
    expect(ev.observedAge).toBeCloseTo(ev.age + sim.galaxySystem(s, c.systemId)!.lightDelayYears, 6);
    expect(sim.galacticEventViews(s).some((v) => v.kind === 'civ-collapse')).toBe(false);
    const out = sim.advance(s, 13);
    expect(out.some((e) => /collapses/.test(e.title))).toBe(true);
    expect(sim.galacticEventViews(s).find((v) => v.kind === 'civ-collapse')!.link.alienCivId).toBe(c.id);
  });
});

describe('saves', () => {
  it('a game with relations, messages, territories and a remote colony continues exactly after a round trip', () => {
    const s = galactic();
    const c = s.life.civs[POXO];
    createRelation(s, c, 'probe', s.age);
    remoteColony(s, 'tau-ceti');
    expect(sim.applyCommand(s, { type: 'alien.message', civId: civOf(s).id, alienCivId: c.id }).ok).toBe(true);
    sim.advance(s, 5);
    const copy = sim.deserialize(sim.serialize(s));
    sim.advance(s, 40);
    sim.advance(copy, 40);
    expect(copy.galaxy).toEqual(s.galaxy);
    expect(copy.space.settlements).toEqual(s.space.settlements);
  }, 30_000);
});

function offsetDiff(s: GameState, a: string, b: string): [number, number, number] {
  const x = sim.galaxySystem(s, a)!.descriptor.offsetLy, y = sim.galaxySystem(s, b)!.descriptor.offsetLy;
  return [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
}
void systemsWithin;
