import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { LOG_MAX_MINOR } from '../../src/sim/data/balance';
import { CONDITIONS, findCondition } from '../../src/sim/data/conditions';
import { civStats } from '../../src/sim/stats/modifiers';
import { evaluate, refreshDerived } from '../../src/sim/systems/conditions';
import { startCondition } from '../../src/sim/systems/ext';
import { plagueChance, plagueMortality } from '../../src/sim/systems/historic';
import type { GameEvent, GameState } from '../../src/sim/types';
import { autopilot, civOf, expectSane } from './helpers';

/** Advance in small steps, applying `hold` before each, until an event with this title appears. */
function until(s: GameState, title: string | RegExp, years: number, step: number, hold?: () => void): { event: GameEvent | null; all: GameEvent[] } {
  const all: GameEvent[] = [];
  for (let t = 0; t < years; t += step) {
    hold?.();
    const events = sim.advance(s, step);
    all.push(...events);
    const event = events.find((e) => (typeof title === 'string' ? e.title === title : title.test(e.title)));
    if (event) return { event, all };
  }
  return { event: null, all };
}

describe('timed conditions', () => {
  it('apply their effects while they last and end on time for any step size', () => {
    expect(CONDITIONS.length).toBeGreaterThanOrEqual(5);
    for (const stepYears of [0.01, 0.37, 50]) {
      const s = sim.createGame({ scenarioId: 'modern' });
      const civ = civOf(s);
      const before = civStats(civ).research;
      const spec = startCondition(s, civ, 'golden-age');
      expect(civStats(civ).research / before).toBeCloseTo(1.15, 10);
      const until = civ.ext.conditions[0].untilAge;
      expect(until - s.age).toBeCloseTo(spec.paces * 2, 6);
      const v = sim.societyView(s, civ.id)!;
      expect(v.conditions).toHaveLength(1);
      expect(v.conditions[0]).toMatchObject({ id: 'golden-age', name: 'Golden age' });
      expect(v.conditions[0].remainingYears).toBeCloseTo(6, 6);
      expect(v.conditions[0].effects.map((e) => `${e.label} ${e.valueText}`)).toEqual(['Research output +15%', 'Treasury income +10%', 'Quality of life +3 pts']);
      let faded: GameEvent | undefined;
      while (!faded) faded = sim.advance(s, stepYears).find((e) => e.title === 'The golden age fades');
      expect(Math.abs(faded.age - until)).toBeLessThan(1e-4);
      expect(faded.consequences).toEqual(['Ends: Research output +15%, Treasury income +10%, Quality of life +3 pts']);
      expect(civ.ext.conditions).toEqual([]);
      expect(sim.societyView(s, civ.id)!.conditions).toEqual([]);
    }
  });

  it('survive a save and keep running identically', () => {
    const a = sim.createGame({ scenarioId: 'modern', seed: 'cond' });
    startCondition(a, civOf(a), 'dark-age');
    sim.advance(a, 1);
    const b = sim.deserialize(sim.serialize(a));
    expect(civOf(b).ext).toEqual(civOf(a).ext);
    expect(civOf(b).derived).toEqual(civOf(a).derived);
    sim.advance(a, 30);
    sim.advance(b, 30);
    expect(sim.serialize(b)).toBe(sim.serialize(a));
  });
});

describe('famine', () => {
  it('begins when the granaries are empty, kills, feeds unrest, and ends when food returns', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    civ.population = civ.derived.foodSupply * 1.3;
    refreshDerived(civ);
    const reserve = civ.resources.foodReserve;
    // The stores last reserve / deficit years.
    const first = sim.advance(s, 1);
    expect(first.some((e) => e.title === 'Famine')).toBe(false);
    const { event } = until(s, 'Famine', 20, 0.5);
    expect(event).not.toBeNull();
    const expected = reserve / (1 - 1 / 1.3);
    expect(event!.age - s.startAge).toBeGreaterThan(expected * 0.8);
    expect(event!.age - s.startAge).toBeLessThan(expected * 1.3 + 0.5);
    expect(event!.consequences![0]).toMatch(/^Population −/);
    expect(event!.consequences![1]).toBe('Unrest +10 pts');
    expect(civ.ext.flags.famine).toBe(true);
    expect(civ.society.unrest).toBeGreaterThan(0.1);
    // No second "Famine" while it lasts.
    const more = sim.advance(s, 30);
    expect(more.filter((e) => e.title === 'Famine')).toEqual([]);
    const end = until(s, 'The famine ends', 400, 5);
    expect(end.event).not.toBeNull();
    expect(civ.ext.flags.famine).toBeUndefined();
    expect(civ.population).toBeLessThan(civ.derived.foodSupply * 1.02);
  });
});

describe('plague', () => {
  it('is likelier and deadlier in crowded, unhealthy, well-connected societies', () => {
    const medieval = sim.createGame({ scenarioId: 'civilization' });
    const mciv = civOf(medieval);
    const modern = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(modern);
    expect(plagueMortality(civStats(civ), civ, 0.9)).toBeLessThan(plagueMortality(civStats(mciv), mciv, 0.9) * 0.4);
    // Urbanisation raises the odds; medicine lowers them.
    const base = plagueChance(civStats(mciv), mciv);
    mciv.society.urbanisation = 0.4;
    expect(plagueChance(civStats(mciv), mciv)).toBeGreaterThan(base * 1.8);
    const risk = civStats(civ).epidemic;
    civ.research.completed.push('mrna');
    expect(civStats(civ).epidemic).toBeCloseTo(risk * 0.85, 10);
    civ.indices.health = 0.3;
    expect(plagueChance(civStats(civ), civ)).toBeGreaterThan(plagueChance(civStats(civ), { ...civ, indices: { ...civ.indices, health: 0.9 } }) * 1.5);
  });

  it('kills, damages health and is reported with what it did', () => {
    let found: { event: GameEvent; before: number; health: number; state: GameState } | null = null;
    for (let seed = 0; seed < 40 && !found; seed++) {
      const s = sim.createGame({ scenarioId: 'civilization', seed: `pl${seed}` });
      const civ = civOf(s);
      civ.society.urbanisation = 0.3;
      for (let i = 0; i < 80 && !found; i++) {
        const before = civ.population;
        const health = civ.indices.health;
        const event = sim.advance(s, 25).find((e) => /^(Plague|Great plague)$/.test(e.title));
        if (event) found = { event, before, health, state: s };
      }
    }
    expect(found).not.toBeNull();
    const { event, before, state } = found!;
    const civ = civOf(state);
    expect(event.kind).toBe('disaster');
    expect(event.consequences![0]).toMatch(/^Population −\d/);
    expect(event.consequences![1]).toMatch(/^Health −\d/);
    expect(event.consequences!.some((c) => c.startsWith('Aftermath of the plague for'))).toBe(true);
    const lost = parseFloat(event.consequences![0].replace('Population −', '')) / 100;
    expect(lost).toBeGreaterThanOrEqual(0.02);
    expect(civ.population).toBeLessThan(before * (1 - lost * 0.5) * 1.3);
    expect(civ.ext.conditions.some((c) => c.id === 'plague-aftermath') || state.age > event.age).toBe(true);
    expect(event.text).toMatch(/of the people live in cities/);
    expectSane(state);
  });
});

describe('revolution, collapse and recovery', () => {
  it('unrest is announced, a revolution follows, and it resets the grievances at a price', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'rev' });
    const civ = civOf(s);
    const hold = () => { civ.society.unrest = Math.max(civ.society.unrest, 0.7); };
    hold();
    const first = sim.advance(s, 0.1);
    expect(first.some((e) => e.title === 'Widespread unrest')).toBe(true);
    const treasury: number[] = [];
    const { event } = until(s, 'Revolution', 80, 0.5, () => { hold(); treasury.push(civ.treasury); });
    expect(event).not.toBeNull();
    expect(event!.severity).toBe('major');
    expect(event!.consequences![0]).toMatch(/^Treasury −¤/);
    expect(event!.consequences![1]).toMatch(/^Unrest −/);
    expect(event!.consequences![2]).toBe('Reforms of the new order for 8 years: Social stability +6 pts, Education +2 pts, Treasury income −8%');
    expect(civ.treasury).toBeLessThan(treasury[treasury.length - 1] * 0.75);
    expect(civ.society.unrest).toBeLessThan(0.4);
    expect(civ.ext.conditions.map((c) => c.id)).toContain('new-order');
    // No second revolution during the cooldown, even if unrest is forced up again.
    const again = until(s, 'Revolution', 10, 0.5, hold);
    expect(again.event).toBeNull();
    // Left alone, order returns.
    const calm = until(s, 'Order returns', 80, 1);
    expect(calm.event).not.toBeNull();
    expectSane(s);
  });

  it('a calm society has no revolutions or collapses', () => {
    for (const id of ['civilization', 'modern']) {
      const s = sim.createGame({ scenarioId: id, seed: 'calm' });
      autopilot(s, id === 'modern' ? 150 : 3000);
      expect(s.log.filter((e) => e.title === 'Revolution' || e.title === 'Collapse')).toEqual([]);
    }
  });

  it('a society that breaks down collapses into a dark age, and recovers when order returns', () => {
    const s = sim.createGame({ scenarioId: 'civilization', seed: 'fall' });
    const civ = civOf(s);
    autopilot(s, 300);
    const levels = Object.fromEntries(Object.entries(civ.upgrades).map(([k, v]) => [k, v.level]));
    const population = () => civ.population;
    let before = population();
    let treasury = civ.treasury;
    const hold = () => { civ.indices.stability = 0.05; civ.society.unrest = 0.9; before = population(); treasury = civ.treasury; };
    const { event } = until(s, 'Collapse', 3000, 1, hold);
    expect(event).not.toBeNull();
    expect(event!.severity).toBe('major');
    expect(event!.consequences![0]).toMatch(/^Population −(8|9|1\d|20)/);
    expect(civ.population).toBeLessThan(before * 0.95);
    expect(civ.treasury).toBeLessThan(treasury * 0.5 + 1);
    const fallen = event!.consequences!.filter((c) => / falls to level \d+$/.test(c));
    expect(fallen.length).toBeGreaterThan(0);
    expect(fallen.length).toBeLessThanOrEqual(3);
    const lostLevels = Object.entries(civ.upgrades).filter(([k, v]) => v.level < levels[k]).length;
    // (A project finishing in the same year can win one of them back.)
    expect(lostLevels).toBeGreaterThanOrEqual(1);
    expect(lostLevels).toBeLessThanOrEqual(fallen.length);
    const dark = findCondition('dark-age')!;
    expect(event!.consequences![event!.consequences!.length - 1]).toMatch(/^Dark age for 400 years: Research output −35%/);
    expect(civ.ext.conditions.map((c) => c.id)).toContain('dark-age');
    const research = evaluate(civ).derived.researchRate;
    // While the dark age lasts there is no second collapse and no golden age.
    const during = sim.advance(s, 100);
    expect(during.filter((e) => e.title === 'Collapse' || e.title === 'A golden age')).toEqual([]);
    // Recovery comes when the dark age has run its course and stability is back.
    const { event: recovery } = until(s, 'Recovery', dark.paces * 100 + 400, 25);
    expect(recovery).not.toBeNull();
    expect(recovery!.consequences![0]).toMatch(/^Ends: Research output −35%/);
    expect(recovery!.consequences![1]).toMatch(/^Recovery for 300 years: Economic productivity \+6%/);
    expect(civ.ext.conditions.map((c) => c.id)).toEqual(['recovery']);
    expect(evaluate(civ).derived.researchRate).toBeGreaterThan(research * 1.3);
    expectSane(s);
  });
});

describe('golden ages and breakthroughs', () => {
  it('a golden age needs a stable, solvent society, and raises research and income while it lasts', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'gold' });
    const civ = civOf(s);
    const { event } = until(s, 'A golden age', 200, 0.5);
    expect(event).not.toBeNull();
    expect(event!.consequences).toEqual(['Golden age for 6 years: Research output +15%, Treasury income +10%, Quality of life +3 pts']);
    expect(civ.indices.stability).toBeGreaterThanOrEqual(0.6);
    expect(civ.ext.conditions.map((c) => c.id)).toContain('golden-age');
    const fade = until(s, 'The golden age fades', 10, 0.5);
    expect(fade.event).not.toBeNull();
    expect(fade.event!.age - event!.age).toBeCloseTo(6, 3);
    // Not during unrest:
    const t = sim.createGame({ scenarioId: 'modern', seed: 'gold' });
    const none = until(t, 'A golden age', 60, 0.5, () => { civOf(t).society.unrest = 0.3; });
    expect(none.event).toBeNull();
  });

  it('a breakthrough adds real research points to the active project', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'idea' });
    const civ = civOf(s);
    let checked = 0;
    for (let i = 0; i < 400 && checked < 3; i++) {
      const active = civ.research.activeId;
      const points = active ? civ.research.progress[active] ?? 0 : 0;
      const completed = civ.research.completed.length;
      const rate = civ.derived.researchRate;
      const events = sim.advance(s, 0.25);
      const b = events.find((e) => e.title.startsWith('Breakthrough: '));
      if (!b || !active || civ.research.completed.length !== completed) continue;
      // A quarter of a year of ordinary research plus a year's worth from the breakthrough (half a pace of two years).
      const gained = (civ.research.progress[active] ?? 0) - points;
      expect(gained / rate).toBeGreaterThan(1.1);
      expect(gained / rate).toBeLessThan(1.5);
      expect(b.ref!.techId).toBe(active);
      expect(b.consequences![0]).toMatch(/research pts \(1 year of work\)$/);
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe('bookkeeping in the private slot', () => {
  it('milestones are announced once even after the log has been trimmed', () => {
    const s = sim.createGame({ scenarioId: 'civilization', seed: 'marks' });
    const civ = civOf(s);
    autopilot(s, 300);
    const title = 'Economy reaches ¤10 billion';
    expect(s.log.filter((e) => e.title === title)).toHaveLength(1);
    expect(civ.ext.marks).toContain(title);
    // Lose the log entirely, then cross the mark again.
    s.log = [];
    civ.population *= 0.4;
    refreshDerived(civ);
    expect(civ.derived.gdp).toBeLessThan(1e10);
    const events = sim.advance(s, 800);
    expect(civ.derived.gdp).toBeGreaterThan(1e10);
    expect(events.filter((e) => e.title === title)).toEqual([]);
    expect(s.log.filter((e) => e.severity !== 'major').length).toBeLessThanOrEqual(LOG_MAX_MINOR + 50);
  });

  it('every new game starts with an empty slot that is saved with the state', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(civOf(s).ext).toEqual({ marks: [], flags: {}, conditions: [], cooldowns: {} });
    const bad = JSON.parse(sim.serialize(s));
    bad.civs['civ:humanity'].ext.conditions = [{ id: 'nope', startedAge: 0, untilAge: 1 }];
    expect(() => sim.deserialize(JSON.stringify(bad))).toThrow(/unknown condition/);
    delete bad.civs['civ:humanity'].ext;
    expect(() => sim.deserialize(JSON.stringify(bad))).toThrow(/ext must be an object/);
  });
});
