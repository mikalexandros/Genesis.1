import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { CANCEL_REFUND } from '../../src/sim/data/balance';
import type { GameState, UpgradeView } from '../../src/sim/types';
import { civOf } from './helpers';

const CIV = 'civ:humanity';

function view(state: GameState, id: string): UpgradeView {
  const v = sim.upgradeViews(state, CIV).find((x) => x.def.id === id);
  if (!v) throw new Error(`no view for ${id}`);
  return v;
}

function start(state: GameState, id: string) {
  return sim.applyCommand(state, { type: 'upgrade.start', civId: CIV, upgradeId: id });
}

/** Give the civilization enough credits for anything (test set-up only). */
function fund(state: GameState): void {
  civOf(state).treasury = civOf(state).derived.gdp * 10;
}

describe('upgrade lifecycle', () => {
  it('deducts the cost, completes on time and applies the effects', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    fund(s);
    const before = view(s, 'research-funding');
    expect(before.canStart).toBe(true);
    expect(before.lockedReason).toBeNull();
    expect(before.nextCost).toBeGreaterThan(0);
    expect(before.nextBenefits.map((e) => `${e.label} ${e.valueText}`)).toEqual(['Research output +10%']);
    const treasury = civ.treasury;
    const research = civ.derived.researchRate;

    expect(start(s, 'research-funding')).toEqual({ ok: true });
    expect(civ.treasury).toBeCloseTo(treasury - before.nextCost!, 0);
    const building = view(s, 'research-funding');
    expect(building.building).not.toBeNull();
    expect(building.building!.progress).toBe(0);
    expect(building.building!.remainingYears).toBeCloseTo(before.nextDurationYears!, 5);
    expect(building.canStart).toBe(false);
    expect(building.lockedReason).toBe('Already under development');
    expect(building.level).toBe(before.level);

    // Not finished a moment before the completion time…
    sim.advance(s, before.nextDurationYears! * 0.5);
    expect(view(s, 'research-funding').building!.progress).toBeCloseTo(0.5, 2);
    sim.advance(s, before.nextDurationYears! * 0.49);
    expect(view(s, 'research-funding').level).toBe(before.level);
    // …and finished right after it, with an event.
    const events = sim.advance(s, before.nextDurationYears! * 0.02);
    const after = view(s, 'research-funding');
    expect(after.level).toBe(before.level + 1);
    expect(after.building).toBeNull();
    const done = events.find((e) => e.kind === 'upgrade');
    expect(done).toMatchObject({ severity: 'info', ref: { civId: CIV, upgradeId: 'research-funding' } });
    expect(done!.consequences).toEqual(['Research output +10%']);
    expect(done!.age).toBeCloseTo(building.building!.completeAge, 4);
    expect(s.log).toContain(done);
    // +10 % research output (GDP and education barely move in two years).
    expect(civ.derived.researchRate / research).toBeGreaterThan(1.07);
    expect(civ.derived.researchRate / research).toBeLessThan(1.16);
    expect(after.upkeep).toBeGreaterThan(before.upkeep);
  });

  it('completion lands on the same date for any step size', () => {
    const run = (step: number): number => {
      const s = sim.createGame({ scenarioId: 'modern' });
      fund(s);
      start(s, 'healthcare');
      for (let t = 0; t < 12; t += step) {
        const e = sim.advance(s, step).find((x) => x.kind === 'upgrade');
        if (e) return e.age;
      }
      throw new Error('never completed');
    };
    expect(run(12)).toBeCloseTo(run(0.01), 4);
  });

  it('different lines develop at the same time, the same line only once', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    fund(s);
    expect(start(s, 'education').ok).toBe(true);
    expect(start(s, 'healthcare').ok).toBe(true);
    const again = start(s, 'education');
    expect(again.ok).toBe(false);
    expect(again.error).toMatch(/Already under development/);
    sim.advance(s, 20);
    expect(view(s, 'education').building).toBeNull();
    expect(view(s, 'healthcare').building).toBeNull();
  });

  it('cancel refunds most of the unspent budget', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    fund(s);
    const v = view(s, 'infrastructure');
    const treasury = civ.treasury;
    start(s, 'infrastructure');
    expect(sim.applyCommand(s, { type: 'upgrade.cancel', civId: CIV, upgradeId: 'infrastructure' })).toEqual({ ok: true });
    expect(civ.treasury).toBeCloseTo(treasury - v.nextCost! * (1 - CANCEL_REFUND), 0);
    expect(view(s, 'infrastructure').building).toBeNull();
    expect(view(s, 'infrastructure').level).toBe(v.level);

    // Half-way through, about half of the refundable part comes back (income keeps flowing meanwhile).
    civ.treasury = civ.derived.gdp * 10;
    start(s, 'infrastructure');
    const cost = civ.upgrades.infrastructure.building!.cost;
    const duration = civ.upgrades.infrastructure.building!.completeAge - s.age;
    sim.advance(s, duration / 2);
    const mid = civ.treasury;
    sim.applyCommand(s, { type: 'upgrade.cancel', civId: CIV, upgradeId: 'infrastructure' });
    expect((civ.treasury - mid) / cost).toBeCloseTo(0.5 * CANCEL_REFUND, 2);
    sim.advance(s, duration);
    expect(view(s, 'infrastructure').level).toBe(v.level);
  });

  it('costs scale with the economy and with the level; durations with the era pace', () => {
    const modern = sim.createGame({ scenarioId: 'modern' });
    const ancient = sim.createGame({ scenarioId: 'civilization' });
    const m = view(modern, 'agriculture');
    const a = view(ancient, 'agriculture');
    expect(m.nextCost! / civOf(modern).derived.gdp).toBeGreaterThan(a.nextCost! / civOf(ancient).derived.gdp);
    expect(a.nextCost! / civOf(ancient).derived.gdp).toBeGreaterThan(0.01);
    expect(m.nextCost! / civOf(modern).derived.gdp).toBeLessThan(0.2);
    expect(a.nextDurationYears! / m.nextDurationYears!).toBeGreaterThan(20);
  });
});

describe('upgrade requirements', () => {
  it('validates commands', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const text = sim.serialize(s);
    const cases: [any, RegExp][] = [
      [{ type: 'upgrade.start', civId: 'civ:nobody', upgradeId: 'education' }, /Unknown civilization/],
      [{ type: 'upgrade.start', civId: CIV, upgradeId: 'warp-drive' }, /Unknown upgrade/],
      [{ type: 'upgrade.cancel', civId: CIV, upgradeId: 'warp-drive' }, /Unknown upgrade/],
      [{ type: 'upgrade.cancel', civId: CIV, upgradeId: 'education' }, /not under development/],
      [{ type: 'upgrade.start', civId: CIV, upgradeId: 'computing' }, /Requires Digital Computing/],
      [{ type: 'upgrade.start', civId: CIV, upgradeId: 'scientific-research' }, /Requires Writing/],
      [{ type: 'research.select', civId: CIV, techId: 'warp' }, /Unknown technology/],
      [{ type: 'research.select', civId: CIV, techId: 'cities' }, /already been discovered/],
      [{ type: 'research.select', civId: CIV, techId: 'iron' }, /requires Bronze Working/],
      [{ type: 'nonsense', civId: CIV }, /Unknown command/],
    ];
    for (const [cmd, pattern] of cases) {
      const r = sim.applyCommand(s, cmd);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(pattern);
    }
    expect(sim.serialize(s)).toBe(text);
  });

  it('refuses what cannot be afforded and says what is needed', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    civOf(s).treasury = 0;
    const v = view(s, 'education');
    expect(v.affordable).toBe(false);
    expect(v.canStart).toBe(false);
    expect(v.lockedReason).toMatch(/^Not enough credits \(needs ¤/);
    const r = start(s, 'education');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Not enough credits/);
    expect(civOf(s).treasury).toBe(0);
  });

  it('era caps, technology locks and gates produce truthful locked reasons', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    fund(s);
    expect(view(s, 'manufacturing')).toMatchObject({ levelCap: 0, canStart: false, lockedReason: 'Requires the Ancient Era' });
    expect(view(s, 'automation')).toMatchObject({ levelCap: 0, lockedReason: 'Requires Steam Power' });
    expect(view(s, 'artificial-intelligence').lockedReason).toBe('Requires Machine Learning');
    expect(view(s, 'education')).toMatchObject({ level: 0, levelCap: 1, canStart: true });
    start(s, 'education');
    sim.advance(s, 4000);
    expect(view(s, 'education')).toMatchObject({ level: 1, levelCap: 1, canStart: false, lockedReason: 'Requires the Ancient Era' });

    const m = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(m);
    fund(m);
    civ.upgrades['energy-technology'].level = 8;
    expect(view(m, 'energy-technology')).toMatchObject({ levelCap: 8, lockedReason: 'Requires the Intelligence Era' });
    const f = sim.createGame({ scenarioId: 'future' });
    for (const v of sim.upgradeViews(f, CIV)) {
      expect(v.level).toBeLessThanOrEqual(v.levelCap);
      expect(v.levelCap).toBeLessThanOrEqual(v.def.maxLevel);
    }
  });

  it('reports the maximum level', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(s);
    const spec = sim.upgrades.find((u) => u.id === 'education')!;
    civ.upgrades.education.level = spec.maxLevel;
    const v = view(s, 'education');
    expect(v).toMatchObject({ nextCost: null, nextDurationYears: null, canStart: false, lockedReason: 'Maximum level reached', nextBenefits: [], nextConsequences: [] });
    expect(start(s, 'education').error).toMatch(/Maximum level reached/);
  });

  it('views separate benefits from consequences and total owned effects', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const m = view(s, 'manufacturing');
    expect(m.nextBenefits.map((e) => e.stat)).toEqual(['industry']);
    expect(m.nextConsequences.map((e) => e.stat).sort()).toEqual(['emissions', 'energyIntensity']);
    expect(m.nextConsequences.every((e) => !e.good)).toBe(true);
    expect(m.currentEffects.find((e) => e.stat === 'industry')!.valueText).toBe('+80.1%');
    const p = view(s, 'pollution-management');
    expect(p.nextBenefits.map((e) => `${e.label} ${e.valueText}`)).toEqual(['Pollution emissions −7%']);
    expect(p.nextConsequences.map((e) => `${e.label} ${e.valueText}`)).toEqual(['Industrial output −0.5%']);
    const a = view(s, 'automation');
    expect(a.nextConsequences.map((e) => `${e.label} ${e.valueText}`)).toContain('Social stability −1 pts');
    for (const v of sim.upgradeViews(s, 'civ:humanity')) {
      expect(v.def.description.length).toBeGreaterThan(10);
      expect(v.upkeep).toBeGreaterThanOrEqual(0);
    }
    expect(sim.upgradeViews(s, 'civ:nobody')).toEqual([]);
  });
});

/** Develop one line `levels` times in a row with unlimited funds, then return the state. */
function developed(scenarioId: string, lines: string[], years: number): GameState {
  const s = sim.createGame({ scenarioId });
  const end = s.age + years;
  while (s.age < end - 1e-6) {
    if (lines.length) {
      fund(s);
      for (const id of lines) start(s, id);
    }
    sim.advance(s, Math.min(0.5, end - s.age));
  }
  return s;
}

describe('trade-offs are real', () => {
  it('more industry: more output and more pollution', () => {
    const base = civOf(developed('modern', [], 12));
    const more = civOf(developed('modern', ['manufacturing'], 12));
    expect(more.upgrades.manufacturing.level).toBeGreaterThan(base.upgrades.manufacturing.level);
    expect(more.derived.gdp).toBeGreaterThan(base.derived.gdp * 1.005);
    expect(more.environment.pollution).toBeGreaterThan(base.environment.pollution * 1.01);
    expect(more.derived.energyDemandW).toBeGreaterThan(base.derived.energyDemandW);
  });

  it('intensive agriculture: more food and less biodiversity', () => {
    const base = civOf(developed('civilization', [], 600));
    const more = civOf(developed('civilization', ['agriculture'], 600));
    expect(more.derived.foodSupply).toBeGreaterThan(base.derived.foodSupply * 1.2);
    expect(more.population).toBeGreaterThan(base.population * 1.1);
    expect(more.environment.biodiversity).toBeLessThan(base.environment.biodiversity);
  });

  it('environmental protection: cleaner, with upkeep and slightly less output per person', () => {
    const base = civOf(developed('modern', [], 12));
    const more = civOf(developed('modern', ['environmental-protection', 'pollution-management'], 12));
    expect(more.environment.pollution).toBeLessThan(base.environment.pollution * 0.9);
    expect(more.environment.biodiversity).toBeGreaterThan(base.environment.biodiversity);
    expect(more.derived.upkeep / more.derived.gdp).toBeGreaterThan(base.derived.upkeep / base.derived.gdp);
  });

  it('automation: productivity and stability pressure', () => {
    const base = civOf(developed('modern', [], 6));
    const more = civOf(developed('modern', ['automation'], 6));
    expect(more.derived.gdpPerCapita).toBeGreaterThan(base.derived.gdpPerCapita * 1.01);
    expect(more.indices.stability).toBeLessThan(base.indices.stability - 0.003);
  });

  it('an unmanaged modern world drifts visibly worse within decades', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const e0 = { ...civOf(s).environment };
    sim.advance(s, 40);
    const e = civOf(s).environment;
    expect(e.climateAnomalyC).toBeGreaterThan(e0.climateAnomalyC + 0.5);
    expect(e.biodiversity).toBeLessThan(e0.biodiversity - 0.05);
    expect(e.resourceDepletion).toBeGreaterThan(e0.resourceDepletion + 0.1);
    expect(s.log.some((x) => x.title === 'Warming passes +1.5 °C')).toBe(true);
    expect(s.log.some((x) => x.title === 'Warming passes +2 °C')).toBe(true);
  });

  it('sensible investment shows clear improvement within 10–30 years', () => {
    const lines = ['energy-technology', 'pollution-management', 'environmental-protection', 'resource-conservation', 'healthcare', 'education'];
    const idle = civOf(developed('modern', [], 25));
    const managed = civOf(developed('modern', lines, 25));
    expect(managed.environment.pollution).toBeLessThan(idle.environment.pollution * 0.75);
    expect(managed.environment.climateAnomalyC).toBeLessThan(idle.environment.climateAnomalyC - 0.05);
    expect(managed.environment.biodiversity).toBeGreaterThan(idle.environment.biodiversity + 0.02);
    expect(managed.environment.resourceDepletion).toBeLessThan(idle.environment.resourceDepletion - 0.01);
    expect(managed.indices.health).toBeGreaterThan(idle.indices.health + 0.03);
    expect(managed.indices.education).toBeGreaterThan(idle.indices.education + 0.02);
  });
});
