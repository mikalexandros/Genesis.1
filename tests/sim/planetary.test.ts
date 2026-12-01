/** Phase 4 models: generator, climate, biomes, resources, hazards, knowledge gating, suitability, adaptation. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { effectText, effectView } from '../../src/sim/stats/effects';
import { biomeFractions, climateModel, KM_PER_AU } from '../../src/sim/planetary/model';
import { contextOf } from '../../src/sim/planetary/derived';
import { generateProceduralSystem, getSystem, NEARBY_SYSTEM_IDS } from '../../src/sim/universe';
import { NEARBY_STARS } from '../../src/sim/universe/stars';
import type { BodyDescriptor, GameState, PlanetClass, SystemDescriptor } from '../../src/sim/types';
import { civOf } from './helpers';
import { settlementEfficiency } from '../../src/sim/planetary/suitability';
import { computeStats } from '../../src/sim/stats/modifiers';

const ALL_CLASSES: PlanetClass[] = ['terran', 'ocean', 'forest', 'desert', 'tundra', 'ice', 'volcanic', 'lava', 'toxic', 'barren', 'gasGiant', 'iceGiant'];

function grant(state: GameState, ids: string[]): void {
  const civ = civOf(state);
  for (const id of ids) if (!civ.research.completed.includes(id)) civ.research.completed.push(id);
}

function allNumbers(x: unknown, out: number[] = []): number[] {
  if (typeof x === 'number') out.push(x);
  else if (Array.isArray(x)) for (const v of x) allNumbers(v, out);
  else if (x && typeof x === 'object') for (const v of Object.values(x)) allNumbers(v, out);
  return out;
}

const SYSTEMS_500: SystemDescriptor[] = Array.from({ length: 500 }, (_, i) => generateProceduralSystem('variety', i));

describe('procedural star systems', () => {
  it('are deterministic for (seed, star) and differ between seeds', () => {
    expect(JSON.stringify(generateProceduralSystem('a', 7))).toBe(JSON.stringify(generateProceduralSystem('a', 7)));
    expect(JSON.stringify(generateProceduralSystem('a', 7))).not.toBe(JSON.stringify(generateProceduralSystem('b', 7)));
    const s1 = sim.createGame({ scenarioId: 'modern', seed: 'one' });
    const s2 = sim.createGame({ scenarioId: 'modern', seed: 'one' });
    expect(JSON.stringify(sim.system(s1, 'tau-ceti'))).toBe(JSON.stringify(sim.system(s2, 'tau-ceti')));
    // Procedural stars resolve by id through the same lookup.
    expect(sim.system(s1, 'gx-42').bodies.length).toBeGreaterThan(0);
  });

  it('yield every planet class, no NaN and physical values over 500 systems', () => {
    const seen = new Set<PlanetClass>();
    let bodies = 0;
    for (const sys of SYSTEMS_500) {
      expect(sys.id).not.toContain(':');
      expect(sys.origin).toEqual({ star: 'procedural', bodies: 'procedural' });
      for (const b of sys.bodies) {
        bodies++;
        seen.add(b.class);
        expect(b.id.startsWith(`${sys.id}:`)).toBe(true);
        for (const n of allNumbers(b)) expect(Number.isFinite(n), `${b.id}`).toBe(true);
        expect(b.surface.meanTempC).toBeGreaterThan(-273.15);
        expect(b.surface.meanTempC).toBeLessThan(3000);
        expect(b.gravityG).toBeGreaterThan(0);
        expect(b.gravityG).toBeLessThan(60);
        expect(b.radiusKm).toBeGreaterThan(50);
        expect(b.surface.waterCoverage).toBeGreaterThanOrEqual(0);
        expect(b.surface.waterCoverage + 0).toBeLessThanOrEqual(1);
        expect(b.surface.iceCoverage).toBeLessThanOrEqual(1);
        const c = b.recipe.cover;
        expect(c.ocean + c.ice + c.vegetation + c.desert + c.lava).toBeLessThanOrEqual(1.002);
        if (b.atmosphere) {
          expect(b.atmosphere.pressureBar).toBeGreaterThan(0);
          const sum = Object.values(b.atmosphere.composition).reduce((s, v) => s + (v ?? 0), 0);
          expect(Math.abs(sum - 1)).toBeLessThan(0.01);
        }
        if (b.class === 'gasGiant' || b.class === 'iceGiant') expect(b.recipe.bands).not.toBeNull();
        else expect(b.recipe.bands).toBeNull();
        if (b.life !== 'none') expect(b.class === 'gasGiant' || b.class === 'iceGiant').toBe(false);
      }
    }
    expect([...seen].sort()).toEqual([...ALL_CLASSES].sort());
    expect(bodies / 500).toBeGreaterThan(4);
    // Life is possible but not common.
    const living = SYSTEMS_500.flatMap((s) => s.bodies).filter((b) => b.life !== 'none').length;
    expect(living).toBeGreaterThan(10);
    expect(living / bodies).toBeLessThan(0.1);
  });

  it('the nearby catalogue uses real stars at their real distances', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const sol = sim.system(s, 'sol');
    for (const c of NEARBY_STARS) {
      const sys = getSystem(s.seed, c.id);
      expect(sys.star.name).toBe(c.name);
      expect(sys.star.spectralClass).toBe(c.spectralClass);
      expect(sys.origin).toEqual({ star: 'catalog', bodies: 'procedural' });
      const d = Math.hypot(...sys.positionLy.map((p, i) => p - sol.positionLy[i]) as [number, number, number]);
      expect(Math.abs(d - c.distanceLy)).toBeLessThan(1e-6);
      expect(sys.star.distanceLy).toBe(c.distanceLy);
      // Companion truncation: no planet beyond the stable zone.
      if (c.maxOrbitAu) for (const b of sys.bodies) if (b.kind === 'planet') expect(b.orbit.semiMajorAxisKm / KM_PER_AU).toBeLessThan(c.maxOrbitAu * 1.0001);
    }
    expect(NEARBY_SYSTEM_IDS).toContain('alpha-centauri-a');
    expect(NEARBY_SYSTEM_IDS).toContain('tau-ceti');
  });
});

describe('climate', () => {
  const s = sim.createGame({ scenarioId: 'future' });
  const cv = (id: string) => sim.climateView(s, id)!;

  it('reproduces the Solar System', () => {
    const earth = sim.climateView(sim.createGame({ scenarioId: 'modern' }), 'sol:earth')!;
    // modern Earth carries the simulated +1.3 °C anomaly
    expect(earth.meanTempC).toBeGreaterThan(14);
    expect(earth.meanTempC).toBeLessThan(18);
    expect(earth.equilibriumTempK).toBeGreaterThan(250);
    expect(earth.equilibriumTempK).toBeLessThan(260);
    expect(earth.greenhouseK).toBeGreaterThan(28);
    expect(earth.greenhouseK).toBeLessThan(38);
    const tropic = earth.zones.find((z) => z.name === 'Tropical')!, pole = earth.zones.find((z) => z.name === 'North polar')!;
    expect(tropic.meanTempC).toBeGreaterThan(22);
    expect(pole.meanTempC).toBeLessThan(-5);
    expect(earth.zones.reduce((a, z) => a + z.share, 0)).toBeCloseTo(1, 6);
    expect(earth.zones.every((z) => z.axis === 'latitude')).toBe(true);
    expect(earth.weather.precipitationMmYr).toBeGreaterThan(600);
    expect(earth.weather.precipitationMmYr).toBeLessThan(1400);
    expect(earth.regime).toMatch(/Temperate/);
    expect(cv('sol:venus').meanTempC).toBeGreaterThan(440);
    expect(cv('sol:venus').regime).toBe('Runaway greenhouse');
    expect(cv('sol:venus').maxTempC - cv('sol:venus').minTempC).toBeLessThan(20);
    expect(cv('sol:mars').meanTempC).toBeGreaterThan(-70);
    expect(cv('sol:mars').meanTempC).toBeLessThan(-50);
    expect(cv('sol:mars').diurnalRangeK).toBeGreaterThan(40);
    expect(cv('sol:jupiter:europa').meanTempC).toBeLessThan(-150);
    expect(cv('sol:earth:moon').maxTempC).toBeGreaterThan(90);
    expect(cv('sol:earth:moon').weather.precipitationMmYr).toBe(0);
  });

  it('the Sol greenhouse offsets agree with the climate model', () => {
    for (const b of sim.system(s, 'sol').bodies) {
      const c = cv(b.id);
      expect(Math.abs(c.equilibriumTempK + c.greenhouseK - 273.15 - b.surface.meanTempC)).toBeLessThan(0.5);
    }
  });

  it('a temperature anomaly shifts every zone', () => {
    const earth = getSystem(s.seed, 'sol').bodies.find((b) => b.id === 'sol:earth')!;
    const ctx = contextOf(s.seed, earth);
    const base = climateModel(earth, ctx), warm = climateModel(earth, ctx, 4);
    expect(warm.meanTempC - base.meanTempC).toBeCloseTo(4, 5);
    for (let i = 0; i < base.zones.length; i++) expect(warm.zones[i].meanTempC).toBeGreaterThan(base.zones[i].meanTempC);
  });

  it('tidally locked planets get day-side / night-side zones', () => {
    const locked = SYSTEMS_500.flatMap((x) => x.bodies).find((b) => b.kind === 'planet' && b.geophysics.tidallyLocked && !b.atmosphere)!;
    const sys = SYSTEMS_500.find((x) => x.bodies.includes(locked))!;
    const c = climateModel(locked, { star: sys.star, orbitAu: locked.orbit.semiMajorAxisKm / KM_PER_AU, parent: null });
    expect(c.axis).toBe('stellar');
    expect(c.zones[0].name).toBe('Substellar');
    expect(c.zones[0].meanTempC).toBeGreaterThan(c.zones[c.zones.length - 1].meanTempC + 50);
  });
});

describe('biomes, resources and hazards', () => {
  const s = sim.createGame({ scenarioId: 'future' });

  it('Earth biomes are roughly right and sum to one', () => {
    const v = sim.biomeView(s, 'sol:earth')!;
    const f = (id: string) => v.biomes.find((b) => b.id === id)?.fraction ?? 0;
    expect(v.biomes.reduce((a, b) => a + b.fraction, 0)).toBeCloseTo(1, 6);
    expect(f('ocean') + f('shallowSea')).toBeGreaterThan(0.55);
    expect(f('ocean') + f('shallowSea')).toBeLessThan(0.72);
    const forests = f('rainforest') + f('temperateForest') + f('borealForest');
    expect(forests).toBeGreaterThan(0.04);
    expect(forests).toBeLessThan(0.15);
    expect(f('hotDesert') + f('coldDesert')).toBeGreaterThan(0.02);
    expect(f('hotDesert') + f('coldDesert')).toBeLessThan(0.12);
    expect(v.biomes.some((b) => b.living)).toBe(true);
    for (let i = 1; i < v.biomes.length; i++) expect(v.biomes[i].fraction).toBeLessThanOrEqual(v.biomes[i - 1].fraction);
  });

  it('lifeless worlds have abiotic biomes only', () => {
    const living = new Set(sim.biomeDefs.filter((d) => d.living).map((d) => d.id));
    for (const sys of SYSTEMS_500.slice(0, 200)) {
      for (const b of sys.bodies) {
        if (b.life !== 'none') continue;
        const ctx = { star: sys.star, orbitAu: 1, parent: null };
        ctx.orbitAu = (b.kind === 'moon' ? sys.bodies.find((p) => p.id === b.parentId)! : b).orbit.semiMajorAxisKm / KM_PER_AU;
        const f = biomeFractions(b, climateModel(b, ctx));
        for (const id of Object.keys(f)) expect(living.has(id as never), `${b.id} ${id}`).toBe(false);
      }
    }
    expect(sim.biomeView(s, 'sol:mars')!.biomes.every((b) => !b.living)).toBe(true);
    expect(sim.biomeView(s, 'sol:jupiter:io')!.biomes.map((b) => b.id)).toContain('sulfurPlains');
    expect(sim.biomeView(s, 'sol:saturn:titan')!.biomes.map((b) => b.id)).toContain('hydrocarbonSea');
    expect(sim.biomeView(s, 'sol:jupiter')!.biomes).toEqual([{ id: 'cloudDeck', name: 'Cloud deck', fraction: 1, living: false }]);
  });

  it('resources are graded and sorted', () => {
    const titan = sim.resourceView(s, 'sol:saturn:titan')!;
    expect(titan[0].id).toBe('hydrocarbons');
    expect(titan[0].grade).toBe('exceptional');
    for (const r of sim.resourceView(s, 'sol:earth')!) {
      const want = r.abundance < 0.15 ? 'trace' : r.abundance < 0.35 ? 'poor' : r.abundance < 0.6 ? 'moderate' : r.abundance < 0.85 ? 'rich' : 'exceptional';
      expect(r.grade).toBe(want);
    }
    expect(sim.resourceView(s, 'sol:jupiter')!.map((r) => r.id)).toContain('helium3');
  });

  it('hazards follow the conditions', () => {
    const ids = (id: string) => sim.envHazards(s, id)!.map((h) => h.id);
    expect(ids('sol:venus')).toEqual(expect.arrayContaining(['crushingPressure', 'toxicAir', 'extremeHeat', 'acidRain']));
    expect(ids('sol:mars')).toEqual(expect.arrayContaining(['vacuum', 'extremeCold', 'radiation', 'dustStorms']));
    expect(ids('sol:jupiter:io')).toEqual(expect.arrayContaining(['volcanism', 'tidalStress', 'radiation']));
    expect(ids('sol:earth:moon')).toContain('impacts');
    const venus = sim.envHazards(s, 'sol:venus')!;
    for (let i = 1; i < venus.length; i++) expect(venus[i].severity).toBeLessThanOrEqual(venus[i - 1].severity);
    expect(venus.find((h) => h.id === 'crushingPressure')!.text).toMatch(/92 bar/);
  });
});

describe('knowledge gating', () => {
  it('nothing beyond the Solar System is known without exoplanet astronomy', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const views = sim.systemViews(s);
    expect(views.length).toBe(1 + NEARBY_SYSTEM_IDS.length);
    for (const v of views.slice(1)) {
      expect(v.bodies).toEqual([]);
      expect(v.knowledge.level).toBe(0);
      expect(v.star.name.length).toBeGreaterThan(0);
      expect(v.knowledge.next?.techIds).toContain('exoplanet-detection');
    }
    expect(sim.observation(s).detectLy).toBe(0);
  });

  it('detection reveals planets (orbit, size) but nothing else; moons need a survey', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    // The modern start already has JWST-class spectroscopy; take it away to see detection alone.
    const civ = civOf(s);
    civ.research.completed = civ.research.completed.filter((id) => id !== 'space-telescopes');
    expect(sim.observation(s).sources.map((x) => x.techId)).toEqual(['exoplanet-detection']);
    const prox = sim.systemView(s, 'proxima-centauri');
    expect(prox.bodies.length).toBeGreaterThan(0);
    for (const b of prox.bodies) {
      expect(b.knowledge).toBe(1);
      expect(b.kind).toBe('planet');
      expect(b.class).toBeNull();
      expect(b.radiusKm).not.toBeNull();
      expect(b.suitability).toBeNull();
      const c = sim.bodyConditions(s, b.id);
      expect(c.classLabel).toBe('Unclassified world');
      expect(c.orbitAu).not.toBeNull();
      expect(c.meanTempC).toBeNull();
      expect(c.atmosphere).toBeNull();
      expect(sim.climateView(s, b.id)).toBeNull();
      expect(sim.suitabilityView(s, b.id).grade).toBe('Unknown');
    }
    expect(prox.knowledge.next?.techIds).toContain('space-telescopes');
    // Too far for the detection reach of the modern world.
    expect(sim.systemView(s, 'vega').bodies).toEqual([]);
  });

  it('spectroscopy surveys the nearest systems; surface mapping needs more', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    grant(s, ['space-telescopes']);
    expect(sim.observation(s).surveyLy).toBe(6);
    const sys = sim.system(s, 'proxima-centauri');
    for (const b of sys.bodies) {
      expect(sim.knowledgeLevel(s, b.id)).toBe(2);
      const c = sim.bodyConditions(s, b.id);
      expect(c.class).toBe(b.class);
      expect(c.meanTempC).toBe(b.surface.meanTempC);
      expect(c.life).toBeNull();
      expect(c.biospherePotential).toBeNull();
      expect(sim.biomeView(s, b.id)).toBeNull();
      expect(sim.resourceView(s, b.id)).toBeNull();
      const hz = sim.envHazards(s, b.id)!;
      expect(hz.every((h) => !['volcanism', 'quakes', 'acidRain', 'impacts'].includes(h.id))).toBe(true);
      const v = sim.suitabilityView(s, b.id);
      expect(v.score).not.toBeNull();
      expect(v.confidence).toBe('partial');
      expect(v.factors.filter((f) => !f.known).map((f) => f.id).sort()).toEqual(['biology', 'hazards', 'resources']);
    }
    expect(sim.knowledge(s, sys.bodies[0].id).source).toBe('observation');
    grant(s, ['interferometers']);
    expect(sim.knowledgeLevel(s, sys.bodies[0].id)).toBe(3);
    expect(sim.biomeView(s, sys.bodies[0].id)).not.toBeNull();
    expect(sim.suitabilityView(s, sys.bodies[0].id).confidence).toBe('full');
  });

  it('the home system follows the reveal technologies', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    expect(sim.knowledgeLevel(s, 'sol:jupiter:europa')).toBe(0);
    expect(sim.knowledgeLevel(s, 'sol:mars')).toBe(1);
    expect(sim.knowledge(s, 'sol:mars').next).toMatchObject({ level: 2, techIds: ['rocketry'] });
    expect(sim.knowledgeLevel(s, s.player.homeBodyId!)).toBe(3);
    expect(sim.knowledge(s, s.player.homeBodyId!).source).toBe('home');
  });
});

describe('suitability for humans', () => {
  const modern = sim.createGame({ scenarioId: 'modern' });

  it('ranks Earth on top, Mars low, Venus and the giants at the bottom', () => {
    const earth = sim.suitabilityView(modern, 'sol:earth');
    expect(earth.score).toBeGreaterThanOrEqual(95);
    expect(earth.grade).toBe('Ideal');
    expect(earth.settlement).toBe('open-air');
    expect(earth.confidence).toBe('full');
    const mars = sim.suitabilityView(modern, 'sol:mars');
    expect(mars.score!).toBeLessThan(20);
    expect(mars.score!).toBeGreaterThan(earth.score! - 100);
    expect(mars.settlement).toBe('sealed-habitats');
    expect(mars.factors.find((f) => f.id === 'pressure')!.severity).toBe('lethal');
    const venus = sim.suitabilityView(modern, 'sol:venus');
    expect(venus.score!).toBeLessThan(10);
    expect(venus.settlement).toBe('impossible');
    expect(venus.summary).toMatch(/hot/);
    expect(sim.suitabilityView(modern, 'sol:jupiter').score).toBe(0);
    for (const v of [earth, mars, venus]) {
      const pen = v.factors.reduce((a, f) => a + f.penalty, 0);
      expect(v.score!).toBeCloseTo(Math.max(0, Math.min(100, 100 - pen)), 0);
      for (const f of v.factors) {
        expect(f.penalty).toBeLessThanOrEqual(f.rawPenalty + 1e-9);
        expect(f.rawPenalty).toBeLessThanOrEqual(f.maxPenalty);
        expect(f.explanation.length).toBeGreaterThan(5);
      }
    }
  });

  it('penalises a temperate high-gravity world for its gravity', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    let found: BodyDescriptor | null = null;
    for (let i = 0; i < 3000 && !found; i++) {
      for (const b of sim.system(s, `gx-${i}`).bodies) {
        if (b.kind === 'planet' && !b.geophysics.tidallyLocked && b.gravityG > 1.5 && b.gravityG < 2.4 && b.surface.meanTempC > 5 && b.surface.meanTempC < 25 && b.atmosphere && b.atmosphere.pressureBar < 3) { found = b; break; }
      }
    }
    expect(found).not.toBeNull();
    s.bodies[found!.id] = { knowledge: 3 };
    const v = sim.suitabilityView(s, found!.id);
    const g = v.factors.find((f) => f.id === 'gravity')!;
    expect(g.rawPenalty).toBeGreaterThan(3);
    expect(g.severity).not.toBe('none');
    expect(v.factors.find((f) => f.id === 'temperature')!.rawPenalty).toBe(0);
    expect(g.mitigatedBy.map((m) => m.techId)).toContain('high-g-medicine');
  });

  it('adaptation technologies raise the score by what they promise', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const before = sim.suitabilityView(s, 'sol:mars');
    const pick = before.improvements.find((i) => i.techId === 'pressure-habitats')!;
    expect(pick.gain).toBeGreaterThan(2);
    expect(pick.factorIds).toContain('pressure');
    for (let i = 1; i < before.improvements.length; i++) expect(before.improvements[i].gain).toBeLessThanOrEqual(before.improvements[i - 1].gain);
    grant(s, ['lunar-base', 'pressure-habitats']);
    const after = sim.suitabilityView(s, 'sol:mars');
    expect(after.score!).toBeGreaterThan(before.score!);
    expect(after.baseScore).toBe(before.baseScore);
    const pressure = after.factors.find((f) => f.id === 'pressure')!;
    expect(pressure.penalty).toBeLessThan(pressure.rawPenalty);
    expect(pressure.mitigatedBy.find((m) => m.techId === 'pressure-habitats')).toMatchObject({ researched: true });
    expect(after.improvements.some((i) => i.techId === 'pressure-habitats')).toBe(false);
    // Without a civilization nothing is mitigated.
    expect(sim.suitabilityView(s, 'sol:mars', { civId: null }).score).toBe(before.baseScore);
  });

  it('far-future technology makes Mars marginal but keeps Venus hostile and giants uninhabitable', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const mars = sim.suitabilityView(s, 'sol:mars');
    expect(mars.score!).toBeGreaterThan(40);
    expect(mars.score!).toBeLessThan(85);
    expect(sim.suitabilityView(s, 'sol:venus').score!).toBeLessThan(40);
    expect(sim.suitabilityView(s, 'sol:saturn').score).toBe(0);
  });

  it('humans are derived from Earth and other profiles can be rated', () => {
    const p = sim.speciesProfile(modern);
    const earth = sim.body(modern, 'sol:earth');
    expect(p.temperatureC.ideal[0]).toBeLessThan(earth.surface.meanTempC);
    expect(p.temperatureC.ideal[1]).toBeGreaterThan(earth.surface.meanTempC);
    expect(p.gravityG.ideal[0]).toBeLessThan(1);
    expect(() => sim.speciesProfile(modern, 'species:nobody')).toThrow();
    const cold = { ...p, id: 'species:test', name: 'Cryophiles', temperatureC: { ideal: [-80, -40] as [number, number], limit: [-200, 10] as [number, number] } };
    const v = sim.suitabilityView(modern, 'sol:mars', { profile: cold });
    expect(v.factors.find((f) => f.id === 'temperature')!.rawPenalty).toBe(0);
    expect(v.speciesName).toBe('Cryophiles');
  });

  it('biosphere potential separates living, dead and icy worlds', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const bp = (id: string) => sim.bodyConditions(s, id).biospherePotential!;
    expect(bp('sol:earth')).toBeGreaterThan(0.7);
    expect(bp('sol:mars')).toBeLessThan(0.3);
    expect(bp('sol:jupiter:europa')).toBeGreaterThan(bp('sol:earth:moon'));
    expect(bp('sol:jupiter')).toBeLessThan(0.05);
    expect(sim.bodyConditions(s, 'sol:earth').life).toBe('vegetation');
    expect(sim.bodyConditions(s, 'sol:mars').life).toBe('none');
    expect(sim.bodyConditions(s, 'sol:venus').dayLengthHours!).toBeLessThan(-2000);
    expect(sim.bodyConditions(s, 'sol:earth').dayLengthHours!).toBeCloseTo(24, 0);
  });
});

describe('planetary technologies', () => {
  it('describe their effects in their own units', () => {
    const exo = sim.techs.find((t) => t.id === 'exoplanet-detection')!;
    expect(effectText(effectView(exo.effects[0]))).toBe('Planet detection reach +20 ly');
    const hab = sim.techs.find((t) => t.id === 'pressure-habitats')!;
    expect(effectText(effectView(hab.effects[0]))).toBe('Pressure adaptation +30%');
  });

  it('systemViews and knowledgeLevel stay cheap', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    sim.systemViews(s);
    let t = performance.now();
    sim.systemViews(s);
    expect(performance.now() - t).toBeLessThan(100);
    const ids = sim.systemViews(s).flatMap((v) => v.bodies.map((b) => b.id));
    t = performance.now();
    for (let i = 0; i < 20; i++) for (const id of ids) sim.knowledgeLevel(s, id);
    expect((performance.now() - t) / 20).toBeLessThan(5);
  });
});

describe('phase 4 review fixes', () => {
  const liquidShare = (b: BodyDescriptor) => {
    const c = climateModel(b, contextOf('variety', b));
    const P = b.atmosphere?.pressureBar ?? 0;
    const boil = P <= 0.00612 ? 0.01 : 1 / (1 / 373.15 - Math.log(P / 1.01325) / 4895) - 273.15;
    let liquid = 0, warm = 0;
    for (const z of c.bands) { if (z.tempC >= -2 && z.tempC < boil) liquid += z.share; if (z.tempC > 5) warm += z.share; }
    return { c, liquid, warm };
  };

  it('keeps oceans where the climate is liquid and ice where it is cold (disjoint shares)', () => {
    let oceans = 0;
    for (const sys of SYSTEMS_500.slice(0, 300)) for (const b of sys.bodies) {
      expect(b.surface.waterCoverage + b.surface.iceCoverage, b.id).toBeLessThanOrEqual(1.0005);
      if (b.recipe.oceanLiquid !== 'water') continue;
      const { c, liquid, warm } = liquidShare(b);
      expect(b.surface.waterCoverage, b.id).toBeLessThanOrEqual(liquid + 1e-3);
      expect(b.surface.iceCoverage, b.id).toBeLessThanOrEqual(1 - warm + 1e-3);
      if (b.surface.waterCoverage > 0.01) { oceans++; expect(c.liquidWater, b.id).toBe(true); }
    }
    expect(oceans).toBeGreaterThan(20);
  });

  it('the nearby catalogue holds every required kind of world for the default seed', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const seen = new Set<PlanetClass>();
    for (const id of NEARBY_SYSTEM_IDS) for (const b of sim.system(s, id).bodies) seen.add(b.class);
    for (const k of ['ice', 'volcanic', 'ocean', 'desert', 'forest', 'toxic', 'gasGiant', 'barren', 'terran'] as PlanetClass[]) expect(seen.has(k), k).toBe(true);
    // Procedural planets keep their host's component letter.
    expect(sim.system(s, 'alpha-centauri-a').bodies[0].name.startsWith('Alpha Centauri A ')).toBe(true);
  });

  it('scores temperature on the climate zones, not only the global mean', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    let checked = 0;
    for (let i = 0; i < 600 && checked < 5; i++) for (const b of sim.system(s, `gx-${i}`).bodies) {
      if (!b.geophysics.tidallyLocked || b.kind !== 'planet' || b.class === 'gasGiant' || b.class === 'iceGiant') continue;
      if (b.surface.meanTempC < -10 || b.surface.meanTempC > 40) continue;
      const zones = climateModel(b, contextOf(s.seed, b)).zones;
      if (zones.some((z) => z.meanTempC > -10 && z.meanTempC < 40)) continue;
      s.bodies[b.id] = { knowledge: 3 };
      const t = sim.suitabilityView(s, b.id, { civId: null }).factors.find((f) => f.id === 'temperature')!;
      expect(t.rawPenalty, b.id).toBeGreaterThan(8);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('grades agree with the settlement verdict', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    for (let i = 0; i < 120; i++) for (const b of sim.system(s, `gx-${i}`).bodies) {
      s.bodies[b.id] = { knowledge: 3 };
      const v = sim.suitabilityView(s, b.id, { civId: null });
      if (v.settlement === 'sealed-habitats') expect(['Good', 'Ideal'], b.id).not.toContain(v.grade);
      if (v.grade === 'Uninhabitable') expect(v.settlement, b.id).toBe('impossible');
      expect(v.minScore).toBe(v.score);
    }
  });

  it('partly known worlds carry a worst-case score', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const b = sim.systemViews(s).flatMap((v) => v.bodies).find((x) => x.knowledge === 2 && (x.suitability ?? 0) > 25)!;
    expect(b.suitabilityMin!).toBeLessThanOrEqual(b.suitability!);
    const v = sim.suitabilityView(s, b.id);
    expect(v.confidence).toBe('partial');
    expect(v.minScore).toBe(b.suitabilityMin);
    expect(v.score! - v.minScore!).toBeGreaterThan(0);
  });

  it('weather hazards follow the weather model', () => {
    for (const sys of SYSTEMS_500.slice(0, 200)) for (const b of sys.bodies) {
      const s = sim.createGame({ scenarioId: 'future', seed: 'variety' });
      s.bodies[b.id] = { knowledge: 3 };
      const c = climateModel(b, contextOf('variety', b));
      for (const h of sim.envHazards(s, b.id) ?? []) {
        if (h.id === 'storms') { expect(c.storminess, b.id).toBeGreaterThan(0.3); expect(c.windMs).toBeGreaterThanOrEqual(3); }
        if (h.id === 'dustStorms') expect(b.surface.iceCoverage + b.surface.waterCoverage, b.id).toBeLessThan(0.5);
      }
      break;
    }
  });

  it('Sol: plausible Mercury dose; the modern start knows JWST-era spectroscopy and has mapped Mars', () => {
    const modern = sim.createGame({ scenarioId: 'modern' });
    expect(sim.body(modern, 'sol:mercury').surface.radiationMSvYr).toBeLessThan(5000);
    expect(civOf(modern).research.completed).toContain('space-telescopes');
    expect(sim.observation(modern).surveyLy).toBeGreaterThan(0);
    expect(sim.knowledgeLevel(modern, 'sol:mars')).toBe(3);
    expect(sim.knowledgeLevel(modern, 'sol:jupiter:europa')).toBe(3);
    expect(sim.resourceView(modern, 'sol:mars')).not.toBeNull();
    // Before telescopes the planets are points of light: no size.
    const pre = sim.createGame({ scenarioId: 'prehistoric' });
    expect(sim.knowledgeLevel(pre, 'sol:mars')).toBe(1);
    expect(sim.bodyConditions(pre, 'sol:mars').radiusKm).toBeNull();
    expect(sim.knowledge(pre, 'sol:mars').known).not.toContain('Size');
    expect(sim.systemView(pre, 'sol').bodies.find((b) => b.id === 'sol:mars')!.radiusKm).toBeNull();
    grant(pre, ['scientific-method']);
    expect(sim.bodyConditions(pre, 'sol:mars').radiusKm).toBe(sim.body(pre, 'sol:mars').radiusKm);
  });

  it('settlements yield in proportion to their suitability, and adaptation raises it', () => {
    const none = settlementEfficiency('sol:earth', 'sol:mars', {});
    const adapted = settlementEfficiency('sol:earth', 'sol:mars', { adaptCold: 0.6, adaptAtmosphere: 0.6, adaptPressure: 0.6, adaptRadiation: 0.6, adaptWater: 0.6, adaptLowGravity: 0.6 });
    expect(none).toBeLessThan(0.3);
    expect(adapted).toBeGreaterThan(none + 0.2);
    expect(settlementEfficiency('sol:earth', 'sol:earth', {})).toBeCloseTo(1, 5);
    // In play: a future civilization's research bonus from its Mars outpost is below the nominal 8%.
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(s);
    expect(civ.research.completed).toContain('mars-outpost');
    const withOutpost = computeStats(civ).research;
    // Phase 6: the yield is the outpost's (founded by the technology); without it (evacuated) the bonus is gone.
    const copy = structuredClone(s);
    const mars = copy.space.settlements.find((x) => x.origin.techId === 'mars-outpost')!;
    expect(sim.applyCommand(copy, { type: 'settlement.abandon', civId: civ.id, settlementId: mars.id }).ok).toBe(true);
    const ratio = withOutpost / computeStats(civOf(copy)).research;
    expect(ratio).toBeGreaterThan(1);
    expect(ratio).toBeLessThan(1.08);
  });

  it('systemViews is cached between UI refreshes', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    sim.systemViews(s);
    const t = performance.now();
    for (let i = 0; i < 10; i++) sim.systemViews(s);
    expect((performance.now() - t) / 10).toBeLessThan(8);
  });
});
