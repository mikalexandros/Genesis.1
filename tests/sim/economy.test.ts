import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { POLICIES, POLICY_STEP } from '../../src/sim/data/policies';
import { evaluate, refreshDerived } from '../../src/sim/systems/conditions';
import { effectiveShortage } from '../../src/sim/systems/population';
import type { GameState, PolicyId } from '../../src/sim/types';
import { civOf, expectSane } from './helpers';

const CIV = 'civ:humanity';
const setPolicy = (s: GameState, policy: PolicyId, share: number) => sim.applyCommand(s, { type: 'policy.set', civId: CIV, policy, share });
const total = (s: GameState) => Object.values(civOf(s).policies).reduce((a, b) => a + b, 0);

describe('sectors', () => {
  it('sum to GDP in every scenario and after long runs', () => {
    for (const id of ['prehistoric', 'civilization', 'modern', 'future']) {
      const s = sim.createGame({ scenarioId: id });
      for (let i = 0; i < 3; i++) {
        const d = civOf(s).derived;
        expect((d.sectors.agriculture + d.sectors.industry + d.sectors.services) / d.gdp).toBeCloseTo(1, 10);
        const v = sim.economyView(s, CIV)!;
        expect(v.sectors.map((x) => x.id)).toEqual(['agriculture', 'industry', 'services']);
        expect(v.sectors.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 10);
        expect(v.gdp).toBeCloseTo(d.gdp, -3);
        sim.advance(s, id === 'prehistoric' ? 5000 : 100);
      }
    }
  });

  it('foragers live off the land; the modern economy is mostly services', () => {
    const stone = sim.economyView(sim.createGame({ scenarioId: 'prehistoric' }), CIV)!;
    expect(stone.sectors[0].share).toBeGreaterThan(0.65);
    expect(stone.sectors[2].share).toBeLessThan(0.05);
    const dawn = sim.economyView(sim.createGame({ scenarioId: 'civilization' }), CIV)!;
    expect(dawn.sectors[0].share).toBeGreaterThan(0.55);
    const modern = sim.economyView(sim.createGame({ scenarioId: 'modern' }), CIV)!;
    expect(modern.sectors[0].share).toBeLessThan(0.1);
    expect(modern.sectors[2].share).toBeGreaterThan(modern.sectors[1].share);
    expect(modern.sectors[1].share).toBeGreaterThan(0.2);
  });

  it('urbanisation moves weight from agriculture to services; a failed harvest hits agriculture only', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    const before = evaluate(civ).derived.sectors;
    civ.society.urbanisation += 0.2;
    const after = evaluate(civ).derived.sectors;
    expect(after.agriculture).toBeLessThan(before.agriculture * 0.85);
    expect(after.services).toBeGreaterThan(before.services * 2);
    civ.environment.biodiversity = 0.3;
    const poor = evaluate(civ).derived.sectors;
    expect(poor.agriculture / poor.industry).toBeLessThan((after.agriculture / after.industry) * 0.9);
    expect(poor.services / poor.industry).toBeCloseTo(after.services / after.industry, 8);
  });
});

describe('budget policies', () => {
  it('start at their defaults, which sum to 1 and change nothing', () => {
    expect(sim.policies.map((p) => p.id)).toEqual(['research', 'development', 'welfare', 'environment']);
    expect(sim.policies.reduce((a, p) => a + p.defaultShare, 0)).toBeCloseTo(1, 12);
    const s = sim.createGame({ scenarioId: 'modern' });
    for (const p of sim.policies) expect(civOf(s).policies[p.id]).toBe(p.defaultShare);
    const v = sim.economyView(s, CIV)!;
    for (const p of v.policies) {
      expect(p.effects).toEqual([]);
      expect(p.stepEffects.length).toBeGreaterThan(0);
      expect(p.stepShare).toBe(POLICY_STEP);
    }
    expect(v.policies.reduce((a, p) => a + p.share, 0)).toBeCloseTo(1, 12);
    expect(v.budget.netIncome).toBeCloseTo(v.budget.grossIncome - v.budget.upkeep, -3);
    expect(v.budget.treasury).toBe(civOf(s).treasury);
    expect(v.scarcityOnset).toBe(0.5);
  });

  it('validates the command and keeps the shares summing to 1 within their bounds', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const text = sim.serialize(s);
    expect(setPolicy(s, 'nope' as PolicyId, 0.2).error).toMatch(/Unknown policy/);
    expect(setPolicy(s, 'research', NaN).ok).toBe(false);
    expect(setPolicy(s, 'research', 0.9).error).toBe('Research must receive between 2% and 60% of the budget.');
    expect(setPolicy(s, 'welfare', 0).ok).toBe(false);
    expect(sim.applyCommand(s, { type: 'policy.set', civId: 'civ:nobody', policy: 'research', share: 0.2 }).ok).toBe(false);
    expect(sim.serialize(s)).toBe(text);

    expect(setPolicy(s, 'research', 0.35)).toEqual({ ok: true });
    const p = civOf(s).policies;
    expect(p.research).toBe(0.35);
    expect(total(s)).toBeCloseTo(1, 12);
    // The others shrink in proportion.
    expect(p.development / p.welfare).toBeCloseTo(0.4 / 0.3, 10);
    expect(p.welfare / p.environment).toBeCloseTo(0.3 / 0.15, 10);
    // Pushing one line to its maximum pins others at their minimum instead of breaking the budget.
    expect(setPolicy(s, 'development', 0.8)).toEqual({ ok: true });
    expect(total(s)).toBeCloseTo(1, 12);
    for (const spec of POLICIES) {
      expect(civOf(s).policies[spec.id]).toBeGreaterThanOrEqual(spec.minShare - 1e-12);
      expect(civOf(s).policies[spec.id]).toBeLessThanOrEqual(spec.maxShare + 1e-12);
    }
    expectSane(s);
    const copy = sim.deserialize(sim.serialize(s));
    // One command puts everything back, and with it the original numbers.
    const fresh = civOf(sim.createGame({ scenarioId: 'modern' }));
    const back = sim.deserialize(sim.serialize(s));
    expect(sim.applyCommand(back, { type: 'policy.reset', civId: CIV })).toEqual({ ok: true });
    expect(civOf(back).policies).toEqual(fresh.policies);
    expect(civOf(back).derived).toEqual(fresh.derived);
    expect(civOf(copy).policies).toEqual(civOf(s).policies);
    expect(civOf(copy).derived).toEqual(civOf(s).derived);
  });

  it('every line pays off and costs something: the trade-offs are real', () => {
    const base = sim.createGame({ scenarioId: 'modern' });
    const b = civOf(base).derived;

    const science = sim.createGame({ scenarioId: 'modern' });
    setPolicy(science, 'research', 0.3);
    const sc = civOf(science).derived;
    expect(sc.researchRate).toBeGreaterThan(b.researchRate * 1.3);
    expect(sc.income).toBeLessThan(b.income);
    expect(sc.emissions).toBeGreaterThan(b.emissions * 1.02);
    const view = sim.economyView(science, CIV)!;
    const research = view.policies.find((p) => p.def.id === 'research')!;
    // The text shown is the modifier applied: +14% per 5 points, three steps above the default.
    expect(research.effects.map((e) => `${e.label} ${e.valueText}`)).toEqual([`Research output +${(100 * (1.14 ** 3 - 1)).toFixed(1)}%`]);
    expect(sc.researchRate / b.researchRate).toBeCloseTo(1.14 ** 3, 6);
    const welfare = view.policies.find((p) => p.def.id === 'welfare')!;
    expect(welfare.share).toBeLessThan(0.3);
    expect(welfare.effects.every((e) => !e.good)).toBe(true);

    // 25 years on: the science state knows more, but is less healthy and less stable.
    sim.advance(base, 25);
    sim.advance(science, 25);
    expect(civOf(science).research.completed.length).toBeGreaterThan(civOf(base).research.completed.length);
    expect(civOf(science).indices.stability).toBeLessThan(civOf(base).indices.stability - 0.01);
    expect(civOf(science).indices.health).toBeLessThan(civOf(base).indices.health - 0.005);
  });

  it('welfare buys stability and health, environment spending a cleaner world, development a fuller treasury', () => {
    const run = (policy: PolicyId | null, share = 0): ReturnType<typeof civOf> => {
      const s = sim.createGame({ scenarioId: 'modern' });
      if (policy) expect(setPolicy(s, policy, share)).toEqual({ ok: true });
      sim.advance(s, 30);
      return civOf(s);
    };
    const base = run(null);
    const welfare = run('welfare', 0.5);
    expect(welfare.indices.stability).toBeGreaterThan(base.indices.stability + 0.02);
    expect(welfare.indices.health).toBeGreaterThan(base.indices.health + 0.02);
    expect(welfare.indices.qualityOfLife).toBeGreaterThan(base.indices.qualityOfLife + 0.02);
    expect(welfare.research.completed.length).toBeLessThanOrEqual(base.research.completed.length);
    const green = run('environment', 0.4);
    expect(green.environment.pollution).toBeLessThan(base.environment.pollution * 0.8);
    expect(green.environment.co2ppm).toBeLessThan(base.environment.co2ppm - 3);
    expect(green.environment.biodiversity).toBeGreaterThan(base.environment.biodiversity);
    expect(green.treasury).toBeLessThan(base.treasury);
    const builder = run('development', 0.6);
    expect(builder.treasury).toBeGreaterThan(base.treasury * 1.2);
    expect(builder.indices.stability).toBeLessThan(base.indices.stability);
  });
});

describe('resources', () => {
  it('fossil fuels deplete only when they are burnt; minerals with industrial output', () => {
    const early = sim.createGame({ scenarioId: 'civilization' });
    sim.advance(early, 2000);
    expect(civOf(early).resources.fossilDepletion).toBeCloseTo(0.001, 12);
    expect(civOf(early).resources.mineralDepletion).toBeGreaterThan(0.0015);
    const modern = sim.createGame({ scenarioId: 'modern' });
    const v0 = sim.economyView(modern, CIV)!;
    expect(v0.fossil.ratePerYear).toBeGreaterThan(0.002);
    expect(v0.minerals.ratePerYear).toBeGreaterThan(0.002);
    sim.advance(modern, 10);
    const r = civOf(modern).resources;
    expect(r.fossilDepletion).toBeGreaterThan(0.3 + 0.02);
    expect(r.mineralDepletion).toBeGreaterThan(0.3 + 0.02);
    expect(civOf(modern).environment.resourceDepletion).toBeCloseTo(0.5 * (r.fossilDepletion + r.mineralDepletion), 12);
  });

  it('clean energy substitutes for fossil fuels', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    civ.resources.fossilDepletion = 0.95;
    refreshDerived(civ);
    const scarce = sim.economyView(s, CIV)!;
    expect(scarce.fossil.scarcity).toBeGreaterThan(0.9);
    expect(scarce.fossil.supplyPenalty).toBeGreaterThan(0.2);
    expect(scarce.energy.supplyW).toBeLessThan(scarce.energy.demandW);
    expect(scarce.energy.sources.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 10);
    const fossilBefore = scarce.energy.sources.find((x) => x.id === 'fossil')!.share;
    // The same world with the clean-energy technologies of the coming decades.
    for (const id of ['mrna', 'llm', 'ev', 'smart-grid', 'storage', 'smr']) civ.research.completed.push(id);
    refreshDerived(civ);
    const cleaner = sim.economyView(s, CIV)!;
    expect(cleaner.energy.sources.find((x) => x.id === 'fossil')!.share).toBeLessThan(fossilBefore - 0.15);
    expect(cleaner.fossil.supplyPenalty).toBeLessThan(scarce.fossil.supplyPenalty * 0.8);
    expect(cleaner.fossil.ratePerYear).toBeLessThan(scarce.fossil.ratePerYear);
  });

  it('recycling substitutes for minerals: slower depletion and a smaller penalty on industry', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    civ.resources.mineralDepletion = 0.95;
    refreshDerived(civ);
    const scarce = sim.economyView(s, CIV)!;
    const industry = civ.derived.sectors.industry;
    expect(scarce.minerals.industryPenalty).toBeGreaterThan(0.2);
    for (const id of ['mrna', 'llm', 'ev', 'smart-grid', 'storage', 'precision-ag', 'circular']) civ.research.completed.push(id);
    refreshDerived(civ);
    const circular = sim.economyView(s, CIV)!;
    expect(circular.minerals.recycling).toBeGreaterThan(scarce.minerals.recycling + 0.1);
    expect(circular.minerals.industryPenalty).toBeLessThan(scarce.minerals.industryPenalty * 0.9);
    expect(circular.minerals.ratePerYear).toBeLessThan(scarce.minerals.ratePerYear * 0.85);
    expect(civ.derived.sectors.industry).toBeGreaterThan(industry);
  });

  it('food reserves fill from surpluses and cover a deficit until they run out', () => {
    const s = sim.createGame({ scenarioId: 'civilization' });
    const civ = civOf(s);
    const v = sim.economyView(s, CIV)!;
    expect(v.food.reserveYears).toBeCloseTo(v.food.reserveCapacityYears, 10);
    expect(v.food.reserveCapacityYears).toBeGreaterThan(0.5);
    expect(v.food.supply).toBeGreaterThan(v.food.demand);
    expect(v.food.shortage).toBe(0);
    expect(v.food.reserveTrend).toBe(0);
    // A deficit of a fifth: nobody starves while the granaries last…
    civ.population = civ.derived.foodSupply * 1.25;
    refreshDerived(civ);
    const deficit = sim.economyView(s, CIV)!;
    expect(deficit.food.shortage).toBe(0);
    expect(deficit.food.reserveTrend).toBeCloseTo(-0.2, 2);
    expect(civ.derived.foodShortage).toBe(0);
    // …and then they do.
    civ.resources.foodReserve = 0;
    refreshDerived(civ);
    expect(civ.derived.foodShortage).toBeCloseTo(0.2, 2);
    expect(effectiveShortage(80, 100, 0)).toBeCloseTo(0.2, 12);
    expect(effectiveShortage(80, 100, 1)).toBe(0);
    expect(effectiveShortage(120, 100, 0)).toBe(0);
    // Storage technology raises what can be kept.
    const modern = sim.economyView(sim.createGame({ scenarioId: 'modern' }), CIV)!;
    expect(modern.food.reserveCapacityYears).toBeGreaterThan(v.food.reserveCapacityYears * 1.5);
    // An emptied granary refills from the surplus.
    const t = sim.createGame({ scenarioId: 'civilization' });
    civOf(t).resources.foodReserve = 0;
    sim.advance(t, 1);
    expect(civOf(t).resources.foodReserve).toBeGreaterThan(0.2);
  });
});
