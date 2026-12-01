import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { GameState, TechView } from '../../src/sim/types';
import { civOf } from './helpers';

const CIV = 'civ:humanity';

function tech(state: GameState, id: string): TechView {
  const v = sim.techViews(state, CIV).find((x) => x.def.id === id);
  if (!v) throw new Error(`no view for ${id}`);
  return v;
}

function select(state: GameState, techId: string | null) {
  return sim.applyCommand(state, { type: 'research.select', civId: CIV, techId });
}

describe('research lifecycle', () => {
  it('views classify every technology', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const views = sim.techViews(s, CIV);
    expect(views.length).toBe(sim.techs.length);
    expect(tech(s, 'cities')).toMatchObject({ status: 'completed', progress: 1, etaYears: null, missing: [] });
    expect(tech(s, 'writing')).toMatchObject({ status: 'available', progress: 0, missing: [] });
    expect(tech(s, 'writing').etaYears).toBeGreaterThan(0);
    expect(tech(s, 'iron')).toMatchObject({ status: 'locked', missing: ['bronze'], etaYears: null });
    expect(tech(s, 'philosophy').missing).toEqual(['mathematics', 'iron']);
    expect(views.filter((v) => v.status === 'active')).toEqual([]);
    expect(sim.techViews(s, 'civ:nobody')).toEqual([]);
  });

  it('unlocks are derived from real dependencies', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    expect(tech(s, 'writing').unlocks).toEqual(['Unlocks development: Scientific Research', 'Leads to: Calendar & Astronomy, Codes of Law, Mathematics, Early Medicine, The Alphabet']);
    expect(tech(s, 'iron').unlocks[0]).toBe('Begins the Classical Era');
    expect(tech(s, 'storage').unlocks).toContain('Allows Energy Technology beyond level 9');
    expect(tech(s, 'genetics').unlocks).toContain('Unlocks development: Biotechnology');
    expect(tech(s, 'rocketry').unlocks).toContain('The worlds of the home system become surveyed');
    expect(tech(s, 'dyson').unlocks).toEqual([]);
    expect(tech(s, 'writing').effects.map((e) => `${e.label} ${e.valueText}`)).toEqual([
      'Research output +60%', 'Treasury income +10%', 'Education +3 pts', 'Social stability +3 pts',
    ]);
    expect(tech(s, 'agriculture').effects.find((e) => e.stat === 'landUse')).toMatchObject({ good: false, valueText: '+150%' });
  });

  it('auto-selects when nothing is chosen, and logs it', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    expect(civOf(s).research.activeId).toBeNull();
    const events = sim.advance(s, 1);
    expect(civOf(s).research.activeId).toBe('wheel');
    expect(events.find((e) => e.kind === 'tech')).toMatchObject({ severity: 'info', title: 'Research begins: The Wheel', ref: { techId: 'wheel' } });
    expect(tech(s, 'wheel').status).toBe('active');
    expect(tech(s, 'wheel').progress).toBeGreaterThan(0);
  });

  it('accumulates points at the research rate and keeps partial progress when switching', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    expect(select(s, 'writing')).toEqual({ ok: true });
    const rate = civ.derived.researchRate;
    sim.advance(s, 10);
    const points = civ.research.progress.writing;
    expect(points / (rate * 10)).toBeGreaterThan(0.95);
    expect(points / (rate * 10)).toBeLessThan(1.1);
    const v = tech(s, 'writing');
    expect(v.progress).toBeCloseTo(points / v.def.cost, 10);
    expect(v.etaYears).toBeCloseTo((v.def.cost - points) / civ.derived.researchRate, 6);

    expect(select(s, 'bronze')).toEqual({ ok: true });
    sim.advance(s, 10);
    expect(civ.research.progress.writing).toBe(points);
    expect(civ.research.progress.bronze).toBeGreaterThan(0);
    expect(tech(s, 'writing').status).toBe('available');
    select(s, 'writing');
    sim.advance(s, 1);
    expect(civ.research.progress.writing).toBeGreaterThan(points);
    // Deselecting hands the choice back to auto-selection on the next step.
    expect(select(s, null)).toEqual({ ok: true });
    sim.advance(s, 1);
    expect(civ.research.activeId).not.toBeNull();
  });

  it('completion applies effects, unlocks an upgrade line and emits an event', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    select(s, 'writing');
    const line = () => sim.upgradeViews(s, CIV).find((v) => v.def.id === 'scientific-research')!;
    expect(line()).toMatchObject({ levelCap: 0, lockedReason: 'Requires Writing' });
    const rate = civ.derived.researchRate;
    const eta = tech(s, 'writing').etaYears!;
    // The estimate assumes today's research rate; a growing society finishes a little sooner.
    sim.advance(s, eta * 0.4);
    expect(civ.research.completed).not.toContain('writing');
    const events = sim.advance(s, eta * 0.8);
    expect(civ.research.completed).toContain('writing');
    expect(civ.research.progress.writing).toBeUndefined();
    expect(tech(s, 'writing')).toMatchObject({ status: 'completed', progress: 1 });
    const e = events.find((x) => x.kind === 'tech' && x.title === 'Writing')!;
    expect(e.severity).toBe('major');
    expect(e.consequences).toEqual([
      'Research output +60%', 'Treasury income +10%', 'Education +3 pts', 'Social stability +3 pts',
      'Unlocks development: Scientific Research', 'Leads to: Calendar & Astronomy, Codes of Law, Mathematics, Early Medicine, The Alphabet',
    ]);
    expect(e.text).toMatch(/Marks on clay/);
    expect(civ.derived.researchRate).toBeGreaterThan(rate * 1.5);
    expect(line().levelCap).toBe(1);
    expect(line().lockedReason === null || /credits/.test(line().lockedReason!)).toBe(true);
    expect(tech(s, 'mathematics').status).not.toBe('locked');
    // Research never idles: the next project is already under way.
    expect(civ.research.activeId).not.toBeNull();
  });

  it('an era-defining discovery advances the era, raises level caps and changes the pace', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    const cap = () => sim.upgradeViews(s, CIV).find((v) => v.def.id === 'agriculture')!.levelCap;
    expect(cap()).toBe(5);
    expect(sim.timeRate(s, 2)).toBe(10);
    let era = null;
    for (let i = 0; i < 400 && !era; i++) era = sim.advance(s, 25).find((e) => e.kind === 'era') ?? null;
    expect(era).not.toBeNull();
    expect(era).toMatchObject({ severity: 'major', title: 'The Classical Era begins', ref: { techId: 'iron' } });
    expect(era!.consequences!.some((c) => c.startsWith('Higher development levels:') && c.includes('Agriculture'))).toBe(true);
    expect(era!.consequences).toContain('The pace of history changes from 100 to 60 years');
    expect(civ.era).toBe('classical');
    expect(cap()).toBe(8);
    expect(sim.timeRate(s, 2)).toBe(6);
    expect(sim.clock(s, 2).eraName).toBe('Classical Era');
    // The discovery itself is logged once, as a notable (not a second major) event.
    const iron = s.log.filter((e) => e.kind === 'tech' && e.title === 'Iron Working');
    expect(iron.length).toBe(1);
    expect(iron[0].severity).toBe('notable');
  });

  it('discoveries reveal the home system', () => {
    const early = sim.createGame({ scenarioId: 'civilization' });
    expect(sim.bodyInfo(early, 'sol:earth').knowledge).toBe(3);
    expect(sim.bodyInfo(early, 'sol:earth:moon').knowledge).toBe(1);
    expect(sim.bodyInfo(early, 'sol:mars').knowledge).toBe(1);
    expect(sim.bodyInfo(early, 'sol:neptune').knowledge).toBe(0);
    const modern = sim.createGame({ scenarioId: 'modern' });
    expect(sim.bodyInfo(modern, 'sol:neptune').knowledge).toBe(2);
    const future = sim.createGame({ scenarioId: 'future' });
    expect(sim.bodyInfo(future, 'sol:neptune').knowledge).toBe(3);
  });

  it('a huge step completes several technologies in order', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const events = sim.advance(s, 4000);
    const found = events.filter((e) => e.kind === 'tech' && e.severity !== 'info').map((e) => e.ref!.techId);
    expect(found.length).toBeGreaterThanOrEqual(3);
    expect(found.slice(0, 3)).toEqual(['wheel', 'writing', 'bronze']);
    const completed = civOf(s).research.completed;
    expect(new Set(completed).size).toBe(completed.length);
  });
});
