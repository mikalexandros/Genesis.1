/** Phase 5 review fixes: light-speed honesty of the views, lower-bound stages, the civ model's pace, save validation, species variety. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { GameState } from '../../src/sim/types';
import { civTraits, lifeHistory } from '../../src/sim/life/model';
import { fullHistoryOf } from '../../src/sim/life/history';
import { civStageIndex, tickCiv, traitsOf, settleOrder } from '../../src/sim/life/civ';
import { lifeStageDef } from '../../src/sim/data/life';
import { techsThrough } from '../../src/sim/data/techs';
import { getSystem, generateProceduralSystem, NEARBY_SYSTEM_IDS } from '../../src/sim/universe';
import { seedRng, nextFloat } from '../../src/core/rng';
import { civOf } from './helpers';

function grantAll(state: GameState, ids: string[]): void {
  const civ = civOf(state);
  for (const id of ids) if (!civ.research.completed.includes(id)) civ.research.completed.push(id);
  sim.applyCommand(state, { type: 'policy.reset', civId: civ.id });
}

/** A copy of the game where the civilization collapses right now (its light has not left yet). */
function collapsedNow(s: GameState, civId: string): GameState {
  const c = structuredClone(s);
  const civ = c.life.civs[civId];
  const { traits, order } = civTraits(c.seed, civ);
  tickCiv(civ, traits, order, civ.steppedTo + 1, [0, 0.99, 0.99, 0.99], 40);
  expect(civ.stage).toBe('collapsed');
  return c;
}

describe('observed views never run ahead of the light', () => {
  it("a decoded civilization's condition, stage and worlds are those of the observed epoch", () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    grantAll(s, techsThrough('far-side-observatory'));
    grantAll(s, techsThrough('interferometers'));
    for (const sys of ['alpha-centauri-a', '61-cygni-b']) {
      expect(sim.applyCommand(s, { type: 'life.observe', civId: s.player.civId!, systemId: sys }).ok).toBe(true);
      sim.advance(s, 20);
    }
    for (const id of ['alien:alpha-centauri-a:f', 'alien:61-cygni-b:d']) {
      const before = sim.alienCivView(s, id)!;
      expect(before).not.toBeNull();
      const c = collapsedNow(s, id);
      const after = sim.alienCivView(c, id)!;
      expect(c.life.civs[id].status).toBe('collapsed');
      expect(after.status).toBe(before.status);
      expect(after.stage).toBe(before.stage);
      expect(after.settledBodyIds).toEqual(before.settledBodyIds);
      // Its settled worlds keep the look of the observed epoch.
      for (const b of getSystem(s.seed, c.life.civs[id].systemId).bodies) {
        expect(sim.observedVisual(c, b.id)).toEqual(sim.observedVisual(s, b.id));
      }
    }
    // 61 Cygni B d (spacefaring, several worlds) shows lights on a settled world, from the trail.
    const cyg = s.life.civs['alien:61-cygni-b:d'];
    const settled = civTraits(s.seed, cyg).order.slice(1, cyg.trail[0].settled);
    expect(settled.some((b) => (sim.observedVisual(s, b).cityLights ?? 0) > 0)).toBe(true);
  }, 60_000);

  it('a stage known only from biosignatures is marked as a lower bound, never above the truth', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    sim.advance(s, 1);
    let minima = 0;
    for (const sysId of NEARBY_SYSTEM_IDS) {
      if (sysId === s.player.homeSystemId) continue;
      for (const b of getSystem(s.seed, sysId).bodies) {
        const v = sim.lifeView(s, b.id);
        if (!v.stageIsMinimum) continue;
        minima++;
        expect(v.signatures.every((x) => x.category === 'biosignature')).toBe(true);
        const truth = lifeStageDef(lifeHistory(s.seed, b.id, v.observedAge).stage).index;
        expect(truth === null || truth >= v.stageIndex!).toBe(true);
      }
    }
    expect(minima).toBeGreaterThan(0);
    expect(sim.lifeView(s, 'sol:earth').stageIsMinimum).toBe(false);
  });
});

describe('the civilization model', () => {
  it('advances at its nominal pace on average (shocks included)', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    // The civilizations of the catalogue systems (Phase 7's wider neighbourhood uses the same model; its civilizations
    // would multiply the run time of this statistical test).
    for (const c0 of Object.values(s.life.civs).filter((c) => !c.systemId.startsWith('gx-'))) {
      const f = fullHistoryOf(s.seed, getSystem(s.seed, c0.systemId).bodies.find((b) => b.id === c0.homeBodyId)!);
      const tr = traitsOf(f, f.civ!, 1);
      const order = settleOrder(s.seed, f);
      for (const [i, stage] of (['early-civ', 'industrial', 'advanced'] as const).entries()) {
        const rng = seedRng(`pace|${c0.id}|${stage}`);
        let total = 0;
        const N = 150;
        for (let k = 0; k < N; k++) {
          const civ = structuredClone(c0);
          civ.stage = stage; civ.progress = 0; civ.stability = tr.stabilityTarget;
          let a = civ.steppedTo;
          const a0 = a;
          // No collapse / settlement draws (u0, u1 high); random shocks (u2, u3).
          while (civStageIndex(civ.stage) === 6 + i && a - a0 < 1e6) { a += 2; tickCiv(civ, tr, order, a, [0.99, 0.99, nextFloat(rng), nextFloat(rng)], 20); }
          total += a - a0;
        }
        const ratio = total / N / tr.durations[1 + i];
        expect(ratio).toBeGreaterThan(0.96);
        expect(ratio).toBeLessThan(1.04);
      }
    }
  }, 60_000);
});

describe('saves', () => {
  const base = () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    grantAll(s, techsThrough('far-side-observatory'));
    sim.advance(s, 10);
    expect(s.life.discoveries.length).toBeGreaterThan(0);
    return JSON.parse(sim.serialize(s));
  };
  it('reject life state that names unknown worlds, stages or signatures', () => {
    const raw = base();
    const id = Object.keys(raw.life.civs)[0];
    const bad = (mut: (r: any) => void) => { const r = structuredClone(raw); mut(r); return () => sim.deserialize(JSON.stringify(r)); };
    expect(bad(() => {})).not.toThrow();
    expect(bad((r) => { r.life.civs[id].homeBodyId = 'nowhere:x'; })).toThrow(/Invalid save|unknown world/);
    expect(bad((r) => { r.life.civs[id].settledBodyIds.push('nowhere:x'); })).toThrow(/unknown world/);
    expect(bad((r) => { r.life.civs[id].stage = 'banana'; })).toThrow(/unknown stage/);
    expect(bad((r) => { r.life.discoveries[0].bodyId = 'nowhere:x'; })).toThrow(/unknown world/);
    expect(bad((r) => { r.life.discoveries[0].kind = 'telepathy'; })).toThrow(/unknown signature/);
  });
  it('trail samples written before they carried status / settled count are completed on load', () => {
    const raw = base();
    for (const c of Object.values<any>(raw.life.civs)) for (const x of c.trail) { delete x.status; delete x.settled; }
    const s = sim.deserialize(JSON.stringify(raw));
    for (const c of Object.values(s.life.civs)) for (const x of c.trail) {
      expect(typeof x.status).toBe('string');
      expect(x.settled).toBeGreaterThanOrEqual(civStageIndex(x.stage) >= 5 ? 1 : 0);
    }
    sim.advance(s, 5);
  });
});

describe('species variety', () => {
  it('a large sample holds cold- and heat-adapted species and life under ice', () => {
    const habitats = new Set<string>(), extremes = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      for (const b of generateProceduralSystem('r', i).bodies) {
        const sp = fullHistoryOf('r', b).species;
        if (!sp) continue;
        habitats.add(sp.habitat);
        for (const e of sp.extremes) extremes.add(e);
      }
    }
    expect(extremes.has('cold')).toBe(true);
    expect(extremes.has('heat')).toBe(true);
    expect(habitats.has('ice-shell') || habitats.has('subsurface')).toBe(true);
    expect(habitats.size).toBeGreaterThanOrEqual(4);
  }, 120_000);

  it('decoding reveals generation time, offspring and temperament (null before)', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    grantAll(s, techsThrough('far-side-observatory'));
    sim.advance(s, 5);
    const id = 'species:alpha-centauri-a:f';
    const d = sim.speciesView(s, id)!;
    expect(d.generationYears).toBeNull();
    expect(d.offspring).toBeNull();
    expect(d.temperament).toBeNull();
    sim.applyCommand(s, { type: 'life.observe', civId: s.player.civId!, systemId: 'alpha-centauri-a' });
    sim.advance(s, 15);
    const v = sim.speciesView(s, id)!;
    expect(v.insight).toBe('decoded');
    expect(v.generationYears).toBeGreaterThan(0);
    expect(v.offspring).toBeGreaterThan(0);
    expect(v.temperament!.curiosity).toBeGreaterThanOrEqual(0);
  });
});
