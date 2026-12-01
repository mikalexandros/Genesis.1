import { SCENARIO_SETUPS } from '../../src/sim/data/scenarios';
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { createSpace } from '../../src/sim/space/model';
import { STATS } from '../../src/sim/data/stats';
import { TECHS } from '../../src/sim/data/techs';
import { evaluate } from '../../src/sim/systems/conditions';
import type { GameState, TechView } from '../../src/sim/types';
import { autopilot, civOf } from './helpers';

const CIV = 'civ:humanity';
const view = (s: GameState, id: string): TechView => sim.techViews(s, CIV).find((v) => v.def.id === id)!;
const queue = (s: GameState, ids: string[]) => sim.applyCommand(s, { type: 'research.queue', civId: CIV, queue: ids });

describe('technology tree', () => {
  it('has 150+ technologies across all six domains and every era', () => {
    expect(TECHS.length).toBeGreaterThanOrEqual(150);
    const perDomain: Record<string, number> = {};
    for (const t of TECHS) perDomain[t.domain] = (perDomain[t.domain] ?? 0) + 1;
    for (const d of ['science', 'industry', 'society', 'military', 'space', 'advanced']) expect(perDomain[d], d).toBeGreaterThanOrEqual(12);
    for (const era of sim.eras) expect(TECHS.filter((t) => t.era === era.id).length, era.id).toBeGreaterThanOrEqual(8);
    expect(new Set(TECHS.map((t) => t.id)).size).toBe(TECHS.length);
    expect(new Set(TECHS.map((t) => t.name)).size).toBe(TECHS.length);
  });

  it('is in historical order, and prerequisites are never from a later era', () => {
    const eraIndex = (id: string) => sim.eras.find((e) => e.id === id)!.index;
    for (let i = 1; i < TECHS.length; i++) expect(TECHS[i].year, TECHS[i].id).toBeGreaterThanOrEqual(TECHS[i - 1].year);
    for (const t of TECHS) {
      for (const r of t.requires) {
        const parent = TECHS.find((x) => x.id === r)!;
        expect(parent.year, `${t.id} ← ${r}`).toBeLessThan(t.year);
        expect(eraIndex(parent.era), `${t.id} ← ${r}`).toBeLessThanOrEqual(eraIndex(t.era));
      }
      expect(t.effects.length, t.id).toBeGreaterThan(0);
      expect(t.description.length, t.id).toBeGreaterThan(15);
    }
    // Everything hangs together: only the very first technology has no prerequisite.
    expect(TECHS.filter((t) => t.requires.length === 0).map((t) => t.id)).toEqual(['toolmaking']);
  });

  it('every effect of every technology changes a stat that a formula reads', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    const civ = civOf(s);
    const known = new Set(STATS.map((x) => x.id as string));
    const touched = new Set<string>();
    for (const t of TECHS) for (const e of t.effects) { expect(known.has(e.stat), `${t.id}: ${e.stat}`).toBe(true); touched.add(e.stat); }
    // Completing each technology in turn changes the evaluated civilization (derived values or society targets).
    for (const stat of ['urbanisation', 'services', 'recycling', 'foodStorage', 'security', 'epidemic']) expect(touched.has(stat), stat).toBe(true);
    const fingerprint = () => {
      const c = evaluate(civ);
      const society = sim.societyView(s, civ.id)!;
      return JSON.stringify([c.derived, c.targets, c.rates, c.reserveCapacity, c.grossIncome, society.hazards, society.plagueRatePerYear]);
    };
    civ.resources.mineralDepletion = 0.9;
    civ.resources.fossilDepletion = 0.9;
    civ.environment.climateAnomalyC = 2;
    civ.environment.seaLevelM = 1;
    civ.society.unrest = 0.3;
    let before = fingerprint();
    for (const t of TECHS) {
      if (civ.research.completed.includes(t.id)) continue;
      civ.research.completed.push(t.id);
      // Phase 6: a settlement technology's yield is that of the outpost it founds (sim/space), not of the technology.
      if (t.settlement) s.space = createSpace(s);
      const after = fingerprint();
      expect(after, `${t.id} changes nothing`).not.toBe(before);
      before = after;
    }
  });

  it('the modern world knows everything up to 2018; later discoveries are still ahead', () => {
    const civ = civOf(sim.createGame({ scenarioId: 'modern' }));
    // Plus the scenario's explicit extras (JWST-era spectroscopy, 2021).
    const extra = SCENARIO_SETUPS.modern.extraTechs ?? [];
    for (const t of TECHS) expect(civ.research.completed.includes(t.id), t.id).toBe(t.year <= 2018 || extra.includes(t.id));
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(view(s, 'mrna').status).toBe('available');
    expect(view(s, 'agi').status).toBe('available');
    expect(view(s, 'fusion').status).toBe('locked');
  });
});

describe('research queue', () => {
  it('validates the command', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    expect(queue(s, ['nope'])).toEqual({ ok: false, error: 'Unknown technology "nope".' });
    expect(queue(s, ['cities']).error).toMatch(/already been discovered/);
    expect(queue(s, ['writing', 'writing']).error).toMatch(/queued twice/);
    expect(sim.applyCommand(s, { type: 'research.queue', civId: CIV, queue: 'writing' as never }).ok).toBe(false);
    expect(sim.applyCommand(s, { type: 'research.queue', civId: 'civ:nobody', queue: [] }).ok).toBe(false);
    expect(civOf(s).research.queue).toEqual([]);
    expect(queue(s, ['bronze', 'writing'])).toEqual({ ok: true });
    expect(civOf(s).research.queue).toEqual(['bronze', 'writing']);
    expect(view(s, 'bronze').queuePosition).toBe(0);
    expect(view(s, 'writing').queuePosition).toBe(1);
    expect(view(s, 'wheel').queuePosition).toBeNull();
    expect(queue(s, [])).toEqual({ ok: true });
    expect(civOf(s).research.queue).toEqual([]);
  });

  it('is worked through in order instead of the automatic choice', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    queue(s, ['bronze', 'writing']);
    const events = sim.advance(s, 1);
    expect(civOf(s).research.activeId).toBe('bronze');
    expect(civOf(s).research.queue).toEqual(['writing']);
    // The player chose: no "scholars turn to…" notice.
    expect(events.some((e) => e.title.startsWith('Research begins'))).toBe(false);
    const found: string[] = [];
    for (let i = 0; i < 400 && found.length < 2; i++) {
      for (const e of sim.advance(s, 10)) if (e.kind === 'tech' && e.severity !== 'info') found.push(e.ref!.techId!);
    }
    expect(found.slice(0, 2)).toEqual(['bronze', 'writing']);
    expect(civOf(s).research.queue).toEqual([]);
  });

  it('researches what a locked entry still needs first', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    // Philosophy needs mathematics (← writing) and iron (← bronze).
    expect(view(s, 'philosophy').status).toBe('locked');
    expect(queue(s, ['philosophy'])).toEqual({ ok: true });
    const order: string[] = [];
    for (let i = 0; i < 2000 && !civOf(s).research.completed.includes('philosophy'); i++) {
      for (const e of sim.advance(s, 10)) if (e.kind === 'tech' && e.severity !== 'info') order.push(e.ref!.techId!);
    }
    expect(order).toEqual(['writing', 'bronze', 'mathematics', 'iron', 'philosophy']);
    expect(civOf(s).research.queue).toEqual([]);
  });

  it('selecting a queued technology by hand takes it out of the queue; the rest stays', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    queue(s, ['wheel', 'writing', 'bronze']);
    expect(sim.applyCommand(s, { type: 'research.select', civId: CIV, techId: 'writing' })).toEqual({ ok: true });
    expect(civOf(s).research.activeId).toBe('writing');
    expect(civOf(s).research.queue).toEqual(['wheel', 'bronze']);
    expect(view(s, 'writing').queuePosition).toBeNull();
    const copy = sim.deserialize(sim.serialize(s));
    expect(civOf(copy).research.queue).toEqual(['wheel', 'bronze']);
  });
});

describe('era change text', () => {
  it('mentions the pace only when it actually changes', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    autopilot(s, 140, (st) => civOf(st).era === 'fusion');
    const eras = s.log.filter((e) => e.kind === 'era');
    const intelligence = eras.find((e) => e.title === 'The Intelligence Era begins')!;
    const fusion = eras.find((e) => e.title === 'The Fusion Era begins')!;
    expect(intelligence).toBeDefined();
    expect(fusion).toBeDefined();
    // Information → Intelligence: both eras run at 2 years.
    expect(intelligence.consequences!.some((c) => /pace of history/.test(c))).toBe(false);
    expect(fusion.consequences).toContain('The pace of history changes from 2 to 3 years');
    for (const e of eras) for (const c of e.consequences ?? []) expect(c).not.toMatch(/from (\d+) to \1 years/);
  });
});
