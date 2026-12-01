/** Phase 5 models: life histories, biospheres, species, alien civilizations, detection, views. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { AlienCivState, BodyDescriptor, GameState, LifeStage } from '../../src/sim/types';
import { biosphere, createLife, lifeHistory, speciesOfBody, stepLife } from '../../src/sim/life/model';
import { fullHistoryOf, stageOf } from '../../src/sim/life/history';
import { recordedBasis, recordedPreHistory, lifeLevelOf, preStageAt } from '../../src/sim/life/prehistory';
import { civStageIndex, tickCiv, traitsOf, settleOrder, ruinsUntil } from '../../src/sim/life/civ';
import { generateSpecies } from '../../src/sim/life/species';
import { getSystem, NEARBY_SYSTEM_IDS, NOW_AGE, generateProceduralSystem } from '../../src/sim/universe';
import { techsThrough } from '../../src/sim/data/techs';
import { civOf } from './helpers';

const LIVING: LifeStage[] = ['intelligent', 'early-civ', 'industrial', 'advanced', 'spacefaring'];
const alive = (c: AlienCivState) => LIVING.includes(c.stage);
const nearbyBodies = (seed: string): BodyDescriptor[] => NEARBY_SYSTEM_IDS.flatMap((id) => getSystem(seed, id).bodies);

function grantAll(state: GameState, ids: string[]): void {
  const civ = civOf(state);
  for (const id of ids) if (!civ.research.completed.includes(id)) civ.research.completed.push(id);
  sim.applyCommand(state, { type: 'policy.reset', civId: civ.id }); // invalidates the stats
}

/** Bodies with an intelligent species or its ruins, and an exceptional case (ancient / beyond humanity / ruins). */
function neighbourhoodFacts(s: GameState) {
  const civs = Object.values(s.life.civs);
  const living = civs.filter(alive);
  const exceptional = civs.filter((c) => (alive(c) && (s.age - c.emergedAt > 1e6 || civStageIndex(c.stage) >= 8))
    || ((c.stage === 'extinct' || c.stage === 'abandoned') && s.age < ruinsUntil(c)));
  return { civs, living, exceptional };
}

describe('life histories', () => {
  it('are pure and deterministic, and every stage follows the one before', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    for (const b of nearbyBodies(s.seed)) {
      const h = lifeHistory(s.seed, b.id, NOW_AGE);
      expect(lifeHistory(s.seed, b.id, NOW_AGE)).toEqual(h);
      if (h.abiogenesisAt === null) { expect(h.stage).toBe('none'); continue; }
      expect(h.abiogenesisAt).toBeGreaterThan(b.formedAt);
      const order: LifeStage[] = ['primitive', 'aquatic', 'complex', 'land', 'intelligent', 'early-civ', 'industrial', 'advanced', 'spacefaring'];
      let prev = -Infinity;
      for (const st of order) {
        const t = h.stageAt[st];
        if (t === undefined) continue;
        expect(t, `${b.id} ${st}`).toBeGreaterThan(prev);
        prev = t;
      }
    }
  });

  it('the present-day descriptor agrees with the history (BodyDescriptor.life, vegetation, oxygen)', () => {
    const bodies = [...nearbyBodies('genesis'), ...Array.from({ length: 150 }, (_, i) => generateProceduralSystem('agree', i).bodies).flat()];
    let living = 0;
    for (const b of bodies) {
      const basis = recordedBasis(b), pre = recordedPreHistory(b);
      if (!basis || !pre) { expect(b.life).toBe('none'); continue; }
      const k = NOW_AGE < basis.habitableUntil ? preStageAt(pre, NOW_AGE) : 0;
      expect(b.life, b.id).toBe(lifeLevelOf(basis, k));
      if (b.life === 'vegetation') { living++; expect(b.atmosphere?.composition.O2 ?? 0).toBeGreaterThan(0.05); }
    }
    expect(living).toBeGreaterThan(0);
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(sim.bodyVisual(s, 'sol:earth').vegetation).toBeGreaterThan(0);
    expect(sim.bodyVisual(s, 'sol:mars').vegetation).toBe(0);
  });

  it('Earth keeps its real history; other Sol bodies are lifeless', () => {
    const e = lifeHistory('genesis', 'sol:earth', NOW_AGE);
    expect(NOW_AGE - e.abiogenesisAt!).toBeCloseTo(3.8e9, -7);
    expect(e.stageAt.intelligent).toBeLessThan(NOW_AGE);
    expect(lifeHistory('genesis', 'sol:mars', NOW_AGE).abiogenesisAt).toBeNull();
    expect(biosphere('genesis', 'sol:earth', NOW_AGE)?.biomassEarth).toBe(1);
  });

  it('biospheres fit their environment: chemosynthesis under ice, other chemistry in hydrocarbon seas', () => {
    let sub = 0, hydro = 0, water = 0;
    for (let i = 0; i < 400 && (sub < 3 || hydro < 2 || water < 3); i++) {
      for (const b of generateProceduralSystem('bio', i).bodies) {
        const f = fullHistoryOf('bio', b);
        const bio = f.basis ? biosphere('bio', b.id, NOW_AGE) : null;
        if (!bio) continue;
        expect(bio.domains.reduce((s, d) => s + d.share, 0)).toBeCloseTo(1, 2);
        if (f.basis!.solvent === 'subsurface') {
          sub++;
          expect(bio.photosynthesis).toBe(false);
          expect(bio.domains.every((d) => d.domain === 'subsurface' || d.domain === 'ice-shell')).toBe(true);
          expect(b.life).not.toBe('vegetation');
        } else if (f.basis!.solvent === 'hydrocarbon') {
          hydro++;
          expect(bio.biochemistry).toBe('other');
          expect(bio.complexity).toBeLessThan(0.5);
        } else {
          water++;
          expect(bio.photosynthesis).toBe(bio.complexity > 0.02 || stageOf(f, NOW_AGE) !== 'primitive');
        }
      }
    }
    expect(sub).toBeGreaterThanOrEqual(3);
    expect(hydro).toBeGreaterThanOrEqual(2);
    expect(water).toBeGreaterThanOrEqual(3);
  });
});

describe('procedural species', () => {
  // Every body that could host a biosphere gets a hypothetical species: enough variety to test coherence.
  const species = Array.from({ length: 250 }, (_, i) => generateProceduralSystem('species', i)).flatMap((sys) => sys.bodies
    .filter((b) => recordedBasis(b) && recordedBasis(b)!.solvent !== 'none')
    .map((b) => ({ b, sp: generateSpecies('species', b, recordedBasis(b)!, sys.id) })));

  it('are varied and coherent with their home world', () => {
    expect(species.length).toBeGreaterThan(100);
    expect(new Set(species.map((x) => x.sp.bodyPlan)).size).toBeGreaterThanOrEqual(7);
    expect(new Set(species.map((x) => x.sp.habitat)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(species.map((x) => x.sp.communication)).size).toBeGreaterThanOrEqual(5);
    for (const { b, sp } of species) {
      expect(sp.name).toMatch(/^[A-Z][a-z']{2,20}$/);
      expect(sp.name).toMatch(/[aeiouy]/);
      expect(sp.profile.homeBodyId).toBe(b.id);
      if (b.gravityG > 1.5) expect(sp.extremes).toContain('high-gravity');
      if (sp.habitat === 'ice-shell' || sp.habitat === 'subsurface') expect(sp.extremes).toContain('darkness');
      if (sp.habitat === 'underwater' || sp.habitat === 'ice-shell') {
        expect(sp.techPotential).toBeLessThan(0.6); // no fire
        expect(sp.profile.waterCoverage.ideal[0]).toBeGreaterThanOrEqual(0.9);
      }
      for (const v of [sp.adaptability, sp.techPotential, sp.temperament.aggression, sp.temperament.curiosity, sp.temperament.cooperation, sp.portrait.saturation, sp.portrait.lightness]) {
        expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1);
      }
      expect(sp.generationYears).toBeLessThan(sp.lifespanYears);
    }
    // Aquatic species mostly talk with sound (light carries poorly under water).
    const aquatic = species.filter((x) => x.sp.habitat === 'underwater' || x.sp.habitat === 'ice-shell');
    expect(aquatic.filter((x) => x.sp.communication === 'sound').length / aquatic.length).toBeGreaterThan(0.4);
    // Heavy worlds make short, squat bodies.
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
    const land = species.filter((x) => x.sp.habitat === 'land');
    expect(mean(land.filter((x) => x.b.gravityG > 1.4).map((x) => x.sp.sizeM))).toBeLessThan(mean(land.filter((x) => x.b.gravityG < 0.9).map((x) => x.sp.sizeM)));
  });

  it('are deterministic per seed and body', () => {
    const { b } = species[0];
    expect(generateSpecies('species', b, recordedBasis(b)!, 'x')).toEqual(generateSpecies('species', b, recordedBasis(b)!, 'x'));
  });

  it('have a SpeciesProfile that suitabilityView accepts', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = Object.values(s.life.civs)[0];
    const profile = sim.speciesProfile(s, civ.speciesId);
    expect(profile.id).toBe(civ.speciesId);
    expect(profile.homeBodyId).toBe(civ.homeBodyId);
    s.bodies[civ.homeBodyId] = { knowledge: 3 };
    const atHome = sim.suitabilityView(s, civ.homeBodyId, { profile, civId: null });
    const onEarth = sim.suitabilityView(s, 'sol:earth', { profile, civId: null });
    expect(atHome.score).not.toBeNull();
    expect(onEarth.score).not.toBeNull();
    expect(atHome.score!).toBeGreaterThan(70);
    expect(() => sim.speciesProfile(s, 'species:nowhere')).toThrow();
  });
});

describe('the neighbourhood', () => {
  it('default seed: several biospheres at different stages, a living intelligence and an exceptional case', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const stages = new Map<string, LifeStage>();
    for (const b of nearbyBodies(s.seed)) {
      if (b.id.startsWith('sol:')) continue;
      const st = lifeHistory(s.seed, b.id, s.age).stage;
      if (st !== 'none') stages.set(b.id, st);
    }
    expect(stages.size).toBeGreaterThanOrEqual(5);
    expect(new Set(stages.values()).size).toBeGreaterThanOrEqual(3);
    // Without counting the civilizations: biospheres at three or more pre-intelligent stages.
    const pre = new Set([...stages.values()].filter((st) => ['primitive', 'aquatic', 'complex', 'land'].includes(st)));
    expect(pre.size).toBeGreaterThanOrEqual(3);
    const f = neighbourhoodFacts(s);
    expect(f.living.length).toBeGreaterThanOrEqual(1);
    expect(f.exceptional.length).toBeGreaterThanOrEqual(1);
    // Different bodies play the two roles, so the player has two kinds of civilization to find.
    expect(new Set([...f.living, ...f.exceptional].map((c) => c.id)).size).toBeGreaterThanOrEqual(2);
    for (const c of f.civs) expect(speciesOfBody(s.seed, c.homeBodyId)?.id).toBe(c.speciesId);
  });

  it('random seeds: the guarantee holds statistically', () => {
    let living = 0, exceptional = 0;
    const N = 16;
    for (let i = 0; i < N; i++) {
      const s = sim.createGame({ scenarioId: 'modern', seed: `nb${i}` });
      const f = neighbourhoodFacts(s);
      if (f.living.length) living++;
      if (f.exceptional.length) exceptional++;
    }
    expect(living / N).toBeGreaterThanOrEqual(0.8);
    expect(exceptional / N).toBeGreaterThanOrEqual(0.7);
  }, 30_000);

  it('galaxy statistics over a sample: microbes common-ish, complex life rare, intelligence very rare', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const st = sim.lifeStats(s, { sampleSize: 400 });
    expect(st.sampleSystems).toBe(400);
    expect(st.byStage.reduce((n, x) => n + x.count, 0)).toBe(st.sampleBodies);
    const share = (n: number) => n / st.sampleSystems;
    expect(share(st.systemsWithLife)).toBeGreaterThan(0.25);
    expect(share(st.systemsWithLife)).toBeLessThan(0.75);
    expect(share(st.systemsWithComplexLife)).toBeGreaterThan(0.01);
    expect(share(st.systemsWithComplexLife)).toBeLessThan(0.2);
    expect(share(st.systemsWithIntelligence)).toBeLessThan(0.02);
    expect(st.note).toMatch(/400 generated systems/);
    expect(sim.lifeStats(s, { sampleSize: 400 })).toBe(st); // cached
  }, 30_000);

  it('the early universe is lifeless across the generated systems too', () => {
    for (let i = 0; i < 60; i++) for (const b of generateProceduralSystem('early', i).bodies) expect(stageOf(fullHistoryOf('early', b), 5e8)).toBe('none');
  });
});

describe('alien civilizations', () => {
  it('a new game holds the civilizations that exist at its start, with dated milestones', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    for (const c of Object.values(s.life.civs)) {
      expect(c.emergedAt).toBeLessThanOrEqual(s.age);
      for (let i = 1; i < c.milestones.length; i++) expect(c.milestones[i].age).toBeGreaterThanOrEqual(c.milestones[i - 1].age);
      expect(c.milestones.every((m) => m.age <= s.age)).toBe(true);
      expect(c.trail[c.trail.length - 1].age).toBeCloseTo(s.age, 6);
      if (alive(c)) expect(c.population).toBeGreaterThan(0);
    }
    // A prehistoric start sees the same worlds 52,000 years earlier.
    const p = sim.createGame({ scenarioId: 'prehistoric' });
    for (const c of Object.values(p.life.civs)) expect(c.emergedAt).toBeLessThanOrEqual(p.age);
  });

  it('advance independently, on a fixed grid: one big step equals many small ones', () => {
    const a = sim.createGame({ scenarioId: 'modern' });
    const b = sim.createGame({ scenarioId: 'modern' });
    sim.advance(a, 120);
    for (let i = 0; i < 600; i++) sim.advance(b, 0.2);
    expect(Object.keys(a.life.civs)).toEqual(Object.keys(b.life.civs));
    for (const id of Object.keys(a.life.civs)) {
      const x = a.life.civs[id], y = b.life.civs[id];
      expect(x.stage).toBe(y.stage);
      expect(x.milestones).toEqual(y.milestones);
      // (Phase 7: dead civilizations — population 0 in both runs — are now among them.)
      expect(Math.abs(x.population - y.population)).toBeLessThanOrEqual(1e-6 * Math.max(1, y.population));
    }
    expect(a.life.rng).toEqual(b.life.rng);
  });

  it('collapse, recovery and extinction follow from the hazards; stages advance with progress', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = structuredClone(Object.values(s.life.civs).find((c) => c.stage === 'industrial')!);
    const f = fullHistoryOf(s.seed, getSystem(s.seed, civ.systemId).bodies.find((b) => b.id === civ.homeBodyId)!);
    const tr = traitsOf(f, f.civ!, 1);
    const order = settleOrder(s.seed, f);
    let age = civ.steppedTo;
    const safe = [0.99, 0.99, 0.99, 0.99];
    // Forced collapse (u0 = 0), then recovery (u1 = 0), then a later collapse and extinction.
    tickCiv(civ, tr, order, ++age, [0, 0.99, 0.99, 0.99], 20);
    expect(civ.stage).toBe('collapsed');
    expect(civ.milestones.at(-1)!.kind).toBe('collapse');
    tickCiv(civ, tr, order, ++age, [0.99, 0, 0.99, 0.99], 20);
    expect(civ.status).toBe('recovering');
    expect(LIVING).toContain(civ.stage);
    tickCiv(civ, tr, order, ++age, [0, 0.99, 0.99, 0.99], 20);
    tickCiv(civ, tr, order, ++age, [0, 0.99, 0.99, 0.99], 20);
    expect(civ.stage).toBe('extinct');
    expect(civ.population).toBe(0);
    expect(civ.milestones.map((m) => m.kind)).toEqual(expect.arrayContaining(['collapse', 'recovery', 'extinction']));
    // A quiet run follows the nominal progress: it reaches the next stage.
    const calm = structuredClone(Object.values(s.life.civs).find((c) => c.stage === 'industrial')!);
    const before = civStageIndex(calm.stage);
    let a2 = calm.steppedTo;
    for (let i = 0; i < 3000 && civStageIndex(calm.stage) === before; i++) tickCiv(calm, tr, order, ++a2, safe, 20);
    expect(civStageIndex(calm.stage)).toBe(before + 1);
    expect(calm.trail.length).toBeLessThanOrEqual(22);
  });

  it('a species that becomes intelligent during play becomes a civilization then', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = Object.values(s.life.civs)[0];
    // Rewind this world to shortly before its species became intelligent.
    delete s.life.civs[civ.id];
    s.age = civ.emergedAt - 9;
    s.life.nextTickAge = s.age;
    stepLife(s, []);
    expect(s.life.civs[civ.id]).toBeUndefined();
    s.age += 12;
    stepLife(s, []);
    const born = s.life.civs[civ.id];
    expect(born).toBeDefined();
    expect(born.stage).toBe('intelligent');
    expect(born.emergedAt).toBeCloseTo(civ.emergedAt, 3);
    expect(born.steppedTo).toBeGreaterThanOrEqual(civ.emergedAt);
  });
});

describe('detection', () => {
  it('modern start: biosignatures within spectroscopy reach, no technosignature yet; each discovery once', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const events = sim.advance(s, 1);
    const found = s.life.discoveries;
    for (const d of found) {
      expect(d.category).toBe('biosignature');
      expect(sim.knowledgeLevel(s, d.bodyId)).toBeGreaterThanOrEqual(2);
      expect(d.age - d.emittedAge).toBeCloseTo(sim.lifeView(s, d.bodyId).distanceLy, 4);
    }
    expect(events.filter((e) => e.kind === 'discovery' && e.ref?.discoveryId).length).toBe(found.length);
    const n = found.length;
    const again = sim.advance(s, 20);
    expect(again.filter((e) => e.ref?.discoveryId && found.slice(0, n).some((d) => d.id === e.ref!.discoveryId)).length).toBe(0);
    expect(new Set(s.life.discoveries.map((d) => `${d.bodyId}|${d.kind}`)).size).toBe(s.life.discoveries.length);
  });

  it('technosignatures need the technology, and arrive after the light-travel time', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = Object.values(s.life.civs).find((c) => alive(c) && civStageIndex(c.stage) === 7)!;
    const d = sim.lifeView(s, civ.homeBodyId).distanceLy;
    // Pretend it became industrial one year ago: before that it was a pre-industrial civilization.
    for (const x of civ.trail) if (x.age < s.age - 1) x.stage = 'early-civ';
    sim.advance(s, 1);
    expect(s.life.discoveries.some((x) => x.kind === 'radio-leakage' && x.civId === civ.id)).toBe(false); // no reach yet
    grantAll(s, ['radio-arrays']);
    sim.advance(s, 1);
    expect(s.life.discoveries.some((x) => x.kind === 'radio-leakage' && x.civId === civ.id)).toBe(false); // its radio has not arrived
    let ev: ReturnType<typeof sim.advance> = [];
    for (let y = 0; y < Math.ceil(d) + 2 && !ev.some((e) => e.ref?.alienCivId === civ.id); y++) ev = sim.advance(s, 1);
    const rec = s.life.discoveries.find((x) => x.kind === 'radio-leakage' && x.civId === civ.id)!;
    expect(rec).toBeDefined();
    expect(rec.techId).toBe('radio-arrays');
    expect(rec.age - rec.emittedAge).toBeCloseTo(d, 4);
    expect(rec.emittedAge).toBeGreaterThanOrEqual(s.startAge - 1 - 1e-6);
    const e = ev.find((x) => x.ref?.discoveryId === rec.id)!;
    expect(e.severity).toBe('major');
    expect(e.title).toMatch(/Artificial signal from/);
  });

  it('views are gated: unknown species stay hidden; detection shows existence, decoding the rest', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(sim.speciesViews(s)).toEqual([]);
    expect(sim.alienCivViews(s)).toEqual([]);
    const civ = Object.values(s.life.civs).find((c) => alive(c) && civStageIndex(c.stage) >= 7)!;
    expect(sim.speciesView(s, civ.speciesId)).toBeNull();
    grantAll(s, techsThrough('far-side-observatory'));
    sim.advance(s, 30);
    const sv = sim.speciesView(s, civ.speciesId)!;
    expect(sv.insight).toBe('detected');
    expect(sv.name).toBeNull();
    expect(sv.portrait).toBeNull();
    const cv = sim.alienCivView(s, civ.id)!;
    expect(cv.name).toBeNull();
    expect(cv.observedAge).toBeCloseTo(s.age - cv.lightDelayYears, 6);
    expect(cv.stage).toBe(sim.lifeView(s, civ.homeBodyId).stage);
    expect(cv.stability).toBeNull();
    // A targeted programme decodes its radio signals.
    expect(sim.applyCommand(s, { type: 'life.observe', civId: s.player.civId!, systemId: civ.systemId }).ok).toBe(true);
    const events = sim.advance(s, 15);
    expect(events.some((e) => /decoded/.test(e.title) && e.ref?.alienCivId === civ.id)).toBe(true);
    const dec = sim.speciesView(s, civ.speciesId)!;
    expect(dec.insight).toBe('decoded');
    expect(dec.name).toBe(speciesOfBody(s.seed, civ.homeBodyId)!.name);
    expect(dec.portrait).not.toBeNull();
    expect(sim.alienCivView(s, civ.id)!.name).toMatch(dec.name!);
    expect(sim.alienCivView(s, civ.id)!.milestones.length).toBeGreaterThan(0);
    expect(sim.discoveries(s)[0].id).toBe(s.life.discoveries.at(-1)!.id);
  }, 30_000);

  it('life.observe: needs SETI, a nearby system, and doubles the reach toward the target', () => {
    const p = sim.createGame({ scenarioId: 'prehistoric' });
    expect(sim.applyCommand(p, { type: 'life.observe', civId: p.player.civId!, systemId: 'tau-ceti' }).ok).toBe(false);
    const s = sim.createGame({ scenarioId: 'modern' });
    const id = s.player.civId!;
    expect(sim.applyCommand(s, { type: 'life.observe', civId: id, systemId: 'nowhere' }).ok).toBe(false);
    expect(sim.applyCommand(s, { type: 'life.observe', civId: id, systemId: 'sol' }).ok).toBe(false);
    // Radio reach 1.5 ly ×5 for a beacon: 7.5 ly; ×2 toward the target: 15 ly.
    const far = sim.lifeView(s, 'tau-ceti:f');
    const before = far.next.find((n) => /Radio/.test(n.text));
    expect(sim.applyCommand(s, { type: 'life.observe', civId: id, systemId: 'tau-ceti' }).ok).toBe(true);
    expect(s.life.programme?.systemId).toBe('tau-ceti');
    const after = sim.lifeView(s, 'tau-ceti:f').next.find((n) => /Radio/.test(n.text));
    if (before && after) expect(after.text).not.toBe(before.text);
    expect(sim.applyCommand(s, { type: 'life.observe', civId: id, systemId: null }).ok).toBe(true);
    expect(s.life.programme).toBeNull();
  });

  it('observed visuals show only detected features; the home system is unchanged', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = Object.values(s.life.civs).find((c) => alive(c) && civStageIndex(c.stage) >= 7)!;
    expect(sim.observedVisual(s, civ.homeBodyId).cityLights).toBe(0);
    grantAll(s, techsThrough('interferometers'));
    sim.advance(s, 30);
    const v = sim.observedVisual(s, civ.homeBodyId);
    expect(v.cityLights).toBeGreaterThan(0);
    expect(v.cityLightsTint).toBeDefined();
    for (const b of sim.system(s, 'sol').bodies) expect(sim.observedVisual(s, b.id)).toEqual(sim.bodyVisual(s, b.id));
  });
});

describe('persistence', () => {
  it('life survives a save mid-game and continues identically', () => {
    const a = sim.createGame({ scenarioId: 'modern' });
    grantAll(a, ['radio-arrays']);
    sim.advance(a, 40);
    const b = sim.deserialize(sim.serialize(a));
    sim.advance(a, 40);
    sim.advance(b, 40);
    expect(b.life).toEqual(a.life);
  });

  it('an old (version 3) prehistoric save gets the life of its own epoch', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    sim.advance(s, 500);
    const raw = JSON.parse(sim.serialize(s));
    raw.version = 3;
    delete raw.life;
    const loaded = sim.deserialize(JSON.stringify(raw));
    expect(loaded.life).toEqual(createLife(loaded));
    for (const c of Object.values(loaded.life.civs)) expect(c.emergedAt).toBeLessThanOrEqual(loaded.age);
    stepLife(loaded, []);
  });
});
