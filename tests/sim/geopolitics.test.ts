import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { TERRITORIES } from '../../src/sim/geo/catalog';
import {
  blankTerms, blocMasks, contextOf, infoOf, opennessGap, opinionTarget, relationTargets, relationTerms, tensionTarget,
} from '../../src/sim/geo/model';
import { WAR_FACTORS, warBalance } from '../../src/sim/geo/war';
import { PRESENT_BLOCS, REGIONS } from '../../src/sim/data/geo';
import { STATE_VERSION, type GameEvent, type GameState, type GeoCommand, type GeoMapMode, type GeoState } from '../../src/sim/types';
import { autopilot, civOf, expectSane } from './helpers';

const CIV = 'civ:humanity';
const geoOf = (s: GameState): GeoState => {
  if (!s.geo) throw new Error('no geopolitics in this game');
  return s.geo;
};
const nation = (s: GameState, id: string) => {
  const n = geoOf(s).nations.find((x) => x.id === id);
  if (!n) throw new Error(`no nation ${id}`);
  return n;
};
const pairOf = (s: GameState, a: string, b: string) => {
  const g = geoOf(s);
  const i = g.nations.findIndex((n) => n.id === a), j = g.nations.findIndex((n) => n.id === b);
  const p = g.pairs.find((x) => x.a === Math.min(i, j) && x.b === Math.max(i, j));
  if (!p) throw new Error(`no pair ${a}-${b}`);
  return p;
};
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
/** A modern game with a full treasury, so that the cost of actions is never what a test is about. */
function rich(seed = 'geo'): GameState {
  const s = sim.createGame({ scenarioId: 'modern', seed });
  civOf(s).treasury = civOf(s).derived.gdp;
  return s;
}
const act = (s: GameState, cmd: Record<string, unknown>) => sim.applyCommand(s, { civId: CIV, ...cmd } as unknown as GeoCommand);
/** Advance until a war is in progress (bounded). */
function untilWar(s: GameState, maxYears = 400): void {
  const end = s.age + maxYears;
  while (!geoOf(s).wars.length && s.age < end) sim.advance(s, 4);
  if (!geoOf(s).wars.length) throw new Error('no war broke out');
}
function walkNumbers(value: unknown, path: string, bad: string[]): void {
  if (typeof value === 'number') { if (!Number.isFinite(value)) bad.push(path); } else if (Array.isArray(value)) value.forEach((v, i) => walkNumbers(v, `${path}[${i}]`, bad));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walkNumbers(v, `${path}.${k}`, bad);
}

describe('territory catalog', () => {
  const topo = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/assets/world/${name}`, import.meta.url)), 'utf8'));

  it('covers every feature of the 1:110m map, keyed the way the map keys them', () => {
    const features = topo('countries-110m.json').objects.countries.geometries as { id?: string; properties: { name: string } }[];
    expect(features.length).toBe(177);
    for (const f of features) {
      const t = TERRITORIES.find((x) => x.featureName === f.properties.name);
      expect(t, f.properties.name).toBeDefined();
      expect(t!.featureId, f.properties.name).toBe(f.id ?? null);
      expect(t!.smallOnly).toBe(false);
    }
    // The few extra small states exist on the 1:50m map.
    const names50 = new Set((topo('countries-50m.json').objects.countries.geometries as { properties: { name: string } }[]).map((f) => f.properties.name));
    for (const t of TERRITORIES.filter((x) => x.smallOnly)) expect(names50.has(t.featureName), t.id).toBe(true);
  });

  it('is internally consistent and reconciles with the global model', () => {
    const ids = new Set(TERRITORIES.map((t) => t.id));
    expect(ids.size).toBe(TERRITORIES.length);
    const regions = new Set(REGIONS.map((r) => r.id));
    for (const t of TERRITORIES) {
      expect(regions.has(t.region), t.id).toBe(true);
      expect(t.areaKm2).toBeGreaterThan(0);
      expect(Math.abs(t.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(t.lon)).toBeLessThanOrEqual(180);
      for (const nb of t.neighbours) {
        expect(ids.has(nb), `${t.id}→${nb}`).toBe(true);
        expect(TERRITORIES.find((x) => x.id === nb)!.neighbours, `${nb}→${t.id}`).toContain(t.id);
      }
      if (t.owner) expect(ids.has(t.owner), t.id).toBe(true);
      for (const v of [t.energy, t.minerals, t.arable, t.water, t.terrain]) expect(v >= 0 && v <= 1).toBe(true);
    }
    // Approximate present-day totals: within a few percent of the modern scenario of the global model.
    const modern = civOf(sim.createGame({ scenarioId: 'modern' }));
    expect(Math.abs(sum(TERRITORIES.map((t) => t.population)) / modern.population - 1)).toBeLessThan(0.03);
    expect(Math.abs(sum(TERRITORIES.map((t) => t.gdp)) / modern.derived.gdp - 1)).toBeLessThan(0.1);
    expect(TERRITORIES.find((t) => t.id === 'FRA')!.neighbours).toEqual(expect.arrayContaining(['DEU', 'ESP', 'ITA']));
    expect(TERRITORIES.filter((t) => t.landlocked).map((t) => t.id)).toEqual(expect.arrayContaining(['CHE', 'BOL', 'MNG', 'ETH']));
    for (const bloc of PRESENT_BLOCS) for (const id of bloc.members.split(' ')) expect(ids.has(id), `${bloc.name}: ${id}`).toBe(true);
  });
});

describe('nations as parts of humanity', () => {
  it('the modern world starts from the catalog and adds up to the global model exactly', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = civOf(s);
    const views = sim.nationViews(s);
    expect(views.length).toBeGreaterThanOrEqual(170);
    expect(sum(views.map((v) => v.population)) / civ.population).toBeCloseTo(1, 9);
    expect(sum(views.map((v) => v.gdp)) / civ.derived.gdp).toBeCloseTo(1, 9);
    expect(views.slice(0, 3).map((v) => v.id)).toEqual(['USA', 'CHN', 'DEU']);
    expect(views.find((v) => v.id === 'IND')!.population).toBeGreaterThan(1.3e9);
    // GDP per person in the catalog's proportions: the United States several times the world mean, India well below it.
    const mean = civ.derived.gdpPerCapita;
    expect(views.find((v) => v.id === 'USA')!.gdpPerCapita / mean).toBeGreaterThan(4);
    expect(views.find((v) => v.id === 'IND')!.gdpPerCapita / mean).toBeLessThan(0.4);
    // Dependencies are territories of their sovereign, and every claimed territory has exactly one owner.
    expect(nation(s, 'DNK').cells).toContain('GRL');
    const owned = geoOf(s).nations.flatMap((n) => n.cells);
    expect(new Set(owned).size).toBe(owned.length);
    expect(sim.territories(s).find((t) => t.id === 'ATA')!.nationId).toBeNull();
    expect(sim.territories(s).filter((t) => t.nationId === null).map((t) => t.id)).toEqual(['ATA']);
  });

  it('still adds up after decades of independent development, wars included', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'sum' });
    const before = Object.fromEntries(sim.nationViews(s).map((v) => [v.id, v.gdpPerCapita / civOf(s).derived.gdpPerCapita]));
    sim.advance(s, 120);
    const civ = civOf(s);
    const views = sim.nationViews(s);
    expect(sum(views.map((v) => v.population)) / civ.population).toBeCloseTo(1, 9);
    expect(sum(views.map((v) => v.gdp)) / civ.derived.gdp).toBeCloseTo(1, 9);
    expect(sum(views.map((v) => v.militaryShare))).toBeCloseTo(1, 9);
    // Nations moved relative to each other: they did not just scale with the world.
    const moved = views.filter((v) => Math.abs(v.gdpPerCapita / civ.derived.gdpPerCapita / before[v.id] - 1) > 0.05);
    expect(moved.length).toBeGreaterThan(40);
    for (const n of geoOf(s).nations) {
      expect(n.popShare).toBeGreaterThan(0);
      expect(n.gdpShare).toBeGreaterThan(0);
      for (const v of [n.tech, n.stability, n.infrastructure, n.readiness, n.exhaustion, n.devastation, n.sanctions]) expect(v >= 0 && v <= 1).toBe(true);
    }
    expectSane(s);
  });

  it('follows the global model: what the player does to humanity reaches every nation', () => {
    const a = sim.createGame({ scenarioId: 'modern', seed: 'policy' });
    const b = sim.createGame({ scenarioId: 'modern', seed: 'policy' });
    autopilot(b, 30);
    sim.advance(a, 30);
    // Same nations, different world: the shares are held by the nations, the totals by the civilization.
    expect(civOf(b).derived.gdp).not.toBe(civOf(a).derived.gdp);
    const brazilA = sim.nationView(a, 'BRA')!, brazilB = sim.nationView(b, 'BRA')!;
    expect(brazilB.gdp / brazilA.gdp).toBeCloseTo((civOf(b).derived.gdp * brazilB.gdpShare) / (civOf(a).derived.gdp * brazilA.gdpShare), 9);
  });

  it('a nation develops from its own conditions', () => {
    // Two identical worlds; in one, a mid-sized nation is put under embargo.
    const free = rich('conditions'), closed = rich('conditions');
    expect(act(closed, { type: 'geo.sanction', nationId: 'VNM', on: true }).ok).toBe(true);
    sim.advance(free, 40);
    sim.advance(closed, 40);
    const a = sim.nationView(free, 'VNM')!, b = sim.nationView(closed, 'VNM')!;
    expect(b.sanctions).toBeGreaterThan(0.4);
    expect(b.gdpShare).toBeLessThan(a.gdpShare * 0.95);
    expect(b.stability).toBeLessThan(a.stability - 0.03);
    // The view explains it with the same factors the simulation multiplies.
    expect(b.economyDrivers.find((d) => d.id === 'pressure')!.value).toBeLessThan(-10);
    expect(b.stabilityDrivers.find((d) => d.id === 'sanctions')!.value).toBeLessThan(0);
    // Geography matters: a landlocked nation has no sea trade bonus, an oil state lives on rents while oil is in demand.
    expect(sim.nationView(free, 'BOL')!.landlocked).toBe(true);
    expect(sim.nationView(free, 'KWT')!.economyDrivers.find((d) => d.id === 'resources')!.value).toBeGreaterThan(
      sim.nationView(free, 'JPN')!.economyDrivers.find((d) => d.id === 'resources')!.value);
  });

  it('the future scenario extrapolates the present instead of repeating it', () => {
    const now = sim.createGame({ scenarioId: 'modern' }), later = sim.createGame({ scenarioId: 'future' });
    expect(geoOf(later).phase).toBe('nations');
    expect(geoOf(later).nations.map((n) => n.id)).toEqual(geoOf(now).nations.map((n) => n.id));
    // The demographic transition has run its course and incomes have converged.
    expect(nation(later, 'NGA').popShare).toBeGreaterThan(nation(now, 'NGA').popShare * 1.5);
    const ratio = (s: GameState) => (nation(s, 'USA').gdpShare / nation(s, 'USA').popShare) / (nation(s, 'IND').gdpShare / nation(s, 'IND').popShare);
    expect(ratio(later)).toBeLessThan(ratio(now) * 0.5);
    expect(pairOf(later, 'IND', 'PAK').dispute).toBeLessThan(pairOf(now, 'IND', 'PAK').dispute);
    expect(sum(geoOf(later).nations.map((n) => n.popShare))).toBeCloseTo(1, 12);
  });
});

describe('before the modern nations', () => {
  it('prehistory has no states, and says so', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric' });
    expect(s.geo).toBeNull();
    const status = sim.geoStatus(s);
    expect(status.phase).toBe('locked');
    expect(status.unlockTech).toEqual({ id: 'cities', name: sim.techs.find((t) => t.id === 'cities')!.name });
    expect(status.text).toMatch(/no states/);
    expect(sim.nationViews(s)).toEqual([]);
    expect(sim.nationView(s, 'USA')).toBeNull();
    expect(sim.warViews(s)).toEqual([]);
    expect(sim.geoNews(s)).toEqual([]);
    expect(sim.geoMap(s, 'population').cells.every((c) => c.value === null && c.territory.nationId === null)).toBe(true);
    const r = act(s, { type: 'geo.trade', a: 'USA', b: 'CAN' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/no states yet/);
    sim.advance(s, 3000);
    expect(s.geo).toBeNull();
  });

  it('the first cities bring regional cultures — never modern countries', () => {
    const s = sim.createGame({ scenarioId: 'prehistoric', seed: 'dawn' });
    const events: GameEvent[] = [];
    while (!s.geo && s.age < s.startAge + 60_000) {
      for (const v of sim.upgradeViews(s, CIV)) if (v.canStart) sim.applyCommand(s, { type: 'upgrade.start', civId: CIV, upgradeId: v.def.id });
      events.push(...sim.advance(s, 500));
    }
    expect(civOf(s).research.completed).toContain('cities');
    const g = geoOf(s);
    expect(g.phase).toBe('cultures');
    expect(g.global).toBe(false);
    expect(events.find((e) => e.title === 'The first states')?.severity).toBe('major');
    expect(g.nations.length).toBe(REGIONS.length);
    for (const n of g.nations) {
      expect(n.id).toMatch(/^culture:/);
      expect(['chiefdoms', 'city-states']).toContain(n.government);
    }
    const modernNames = new Set(TERRITORIES.map((t) => t.name));
    for (const v of sim.nationViews(s)) {
      expect(modernNames.has(v.name), v.name).toBe(false);
      expect(v.capital.name).toMatch(/^present-day /);
    }
    // The river valleys hold most of the world's people, and every territory belongs to its region's culture.
    const views = sim.nationViews(s);
    expect(views.slice().sort((a, b) => b.population - a.population).slice(0, 2).map((v) => v.id).sort()).toEqual(['culture:CHN', 'culture:IND']);
    expect(sum(views.map((v) => v.population)) / civOf(s).population).toBeCloseTo(1, 9);
    expect(sim.territories(s).find((t) => t.id === 'EGY')!.nationId).toBe('culture:NIL');
  });

  it('cultures know only their neighbours until ocean navigation, then the world is one', () => {
    const s = sim.createGame({ scenarioId: 'civilization', seed: 'contact' });
    const g = geoOf(s);
    expect(g.phase).toBe('cultures');
    expect(g.global).toBe(false);
    const index = (id: string) => g.nations.findIndex((n) => n.id === id);
    const linked = (a: string, b: string) => g.pairs.some((p) => p.a === Math.min(index(a), index(b)) && p.b === Math.max(index(a), index(b)));
    expect(linked('culture:NIL', 'culture:LEV')).toBe(true);
    // The Old World and the New have no dealings yet.
    expect(linked('culture:WEU', 'culture:MES')).toBe(false);
    expect(sim.relationView(s, 'culture:WEU', 'culture:MES')!.tracked).toBe(false);
    expect(sim.geoStatus(s).text).toMatch(/only its neighbours/);
    const before = g.pairs.length;
    const news: GameEvent[] = [];
    autopilot(s, 7000, () => { news.push(...sim.geoNews(s).filter((e) => e.title === 'One world' && !news.includes(e))); return geoOf(s).global; });
    expect(civOf(s).research.completed).toContain('navigation');
    expect(geoOf(s).global).toBe(true);
    expect(geoOf(s).pairs.length).toBeGreaterThan(before);
    expect(sim.geoNews(s).some((e) => e.title === 'One world')).toBe(true);
  });

  it('cultures fight, take land from each other and grow into kingdoms', () => {
    const s = sim.createGame({ scenarioId: 'civilization', seed: 'ages' });
    const cells = Object.fromEntries(geoOf(s).nations.map((n) => [n.id, n.cells.length]));
    const seen: GameEvent[] = [];
    const end = s.age + 4500;
    while (s.age < end) { autopilot(s, 100); for (const e of sim.geoNews(s)) if (!seen.some((x) => x.id === e.id)) seen.push(e); }
    expect(seen.some((e) => e.topic === 'war')).toBe(true);
    expect(seen.some((e) => e.topic === 'peace')).toBe(true);
    expect(seen.some((e) => e.topic === 'dispute')).toBe(true);
    const g = geoOf(s);
    expect(g.nations.some((n) => n.cells.length !== cells[n.id])).toBe(true);
    expect(sum(g.nations.map((n) => n.cells.length))).toBe(sum(Object.values(cells)));
    expect(g.nations.some((n) => n.government === 'kingdom' || n.government === 'empire')).toBe(true);
    // Every territory still has exactly one owner and every polity a seat.
    const owned = g.nations.flatMap((n) => n.cells);
    expect(new Set(owned).size).toBe(owned.length);
    for (const n of g.nations) expect(n.cells.length).toBeGreaterThan(0);
    expectSane(s);
  });
});

describe('relations', () => {
  it('tracks neighbours, great powers and trade partners, starting from the present-day world', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const g = geoOf(s);
    expect(g.pairs.length).toBeGreaterThan(400);
    expect(g.pairs.length).toBeLessThan(900);
    for (const p of g.pairs) expect(p.a).toBeLessThan(p.b);
    expect(pairOf(s, 'USA', 'CHN').kind & 2).toBe(2);
    expect(pairOf(s, 'FRA', 'DEU').kind & 1).toBe(1);
    const ukr = sim.relationView(s, 'RUS', 'UKR')!;
    expect(ukr.dispute?.name).toMatch(/Crimea/);
    expect(['hostile', 'war']).toContain(ukr.status);
    expect(ukr.tension).toBeGreaterThan(0.8);
    const allies = sim.relationView(s, 'USA', 'CAN')!;
    expect(allies.allied).toBe(true);
    expect(allies.status).toBe('allied');
    expect(allies.trade).toBe(true);
    expect(allies.warRiskPerYear).toBe(0);
    expect(allies.tradeVolume).toBeGreaterThan(sim.relationView(s, 'USA', 'NZL')!.tradeVolume);
    expect(sim.blocViews(s).find((b) => b.name === 'NATO')!.members.length).toBeGreaterThan(25);
    expect(sim.geoStatus(s).agreements.trade).toBeGreaterThan(100);
  });

  it('the breakdown shown to the player is the number the simulation relaxes toward', () => {
    for (const id of ['modern', 'civilization']) {
      const s = sim.createGame({ scenarioId: id, seed: 'terms' });
      sim.advance(s, id === 'modern' ? 60 : 1500);
      const g = geoOf(s);
      const info = infoOf(g);
      const ctx = contextOf(g, civOf(s));
      const [mil, eco] = blocMasks(g, info.n);
      const out = new Float64Array(2);
      for (const p of g.pairs) {
        const A = g.nations[p.a], B = g.nations[p.b];
        const allied = (mil[p.a] & mil[p.b]) !== 0, market = (eco[p.a] & eco[p.b]) !== 0;
        const terms = relationTerms(p, A, B, info, opennessGap(A, B), ctx.friction, allied, market, blankTerms());
        relationTargets(p, A, B, info, opennessGap(A, B), ctx.friction, allied, market, out);
        expect(out[0]).toBeCloseTo(opinionTarget(terms), 12);
        expect(out[1]).toBeCloseTo(tensionTarget(terms), 12);
      }
      const view = sim.relationView(s, g.nations[g.pairs[0].a].id, g.nations[g.pairs[0].b].id)!;
      const drivers = view.opinionDrivers.filter((d) => d.id !== 'target');
      expect(Math.max(-1, Math.min(1, sum(drivers.map((d) => d.value))))).toBeCloseTo(view.opinionDrivers.find((d) => d.id === 'target')!.value, 12);
    }
  });

  it('agreements, disputes and alliances move opinion and tension', () => {
    const base = rich('relations'), eased = rich('relations');
    // A dispute weighs on a pair; settling it lets the relation recover.
    const before = pairOf(eased, 'GRC', 'TUR').dispute;
    expect(before).toBeGreaterThan(0);
    expect(act(eased, { type: 'geo.negotiate', a: 'GRC', b: 'TUR' }).ok).toBe(true);
    expect(pairOf(eased, 'GRC', 'TUR').dispute).toBe(0);
    // The relation responds at once, part of the way…
    expect(pairOf(eased, 'GRC', 'TUR').opinion).toBeGreaterThan(pairOf(base, 'GRC', 'TUR').opinion + 0.03);
    expect(pairOf(eased, 'GRC', 'TUR').tension).toBeLessThanOrEqual(pairOf(base, 'GRC', 'TUR').tension);
    // …and the rest follows with time.
    sim.advance(base, 48);
    sim.advance(eased, 48);
    expect(pairOf(eased, 'GRC', 'TUR').opinion).toBeGreaterThan(pairOf(base, 'GRC', 'TUR').opinion + 0.05);
    expect(pairOf(eased, 'GRC', 'TUR').tension).toBeLessThanOrEqual(pairOf(base, 'GRC', 'TUR').tension);
    // An alliance is the strongest tie of all.
    const tie = rich('relations');
    const fresh = pairOf(tie, 'IND', 'JPN');
    const was = fresh.opinion;
    fresh.opinion = 0.3;
    expect(act(tie, { type: 'geo.alliance.form', a: 'IND', b: 'JPN' }).ok).toBe(true);
    sim.advance(tie, 40);
    expect(pairOf(tie, 'IND', 'JPN').opinion).toBeGreaterThan(Math.max(was, 0.3) + 0.1);
  });

  it('nations make and break agreements on their own', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'ai' });
    const g = geoOf(s);
    const key = (p: { a: number; b: number }) => `${p.a}-${p.b}`;
    const trade = new Set(g.pairs.filter((p) => p.trade).map(key)), science = new Set(g.pairs.filter((p) => p.science).map(key));
    const disputes = new Set(g.pairs.filter((p) => p.dispute > 0).map(key));
    const blocs = JSON.stringify(g.blocs.map((b) => b.members));
    sim.advance(s, 300);
    const after = geoOf(s);
    expect(after.pairs.some((p) => p.trade && !trade.has(key(p))), 'new trade').toBe(true);
    expect(after.pairs.some((p) => !p.trade && trade.has(key(p))), 'trade lost').toBe(true);
    expect(after.pairs.some((p) => p.science !== science.has(key(p))), 'science').toBe(true);
    expect(after.pairs.some((p) => p.dispute > 0 && !disputes.has(key(p))), 'new dispute').toBe(true);
    expect(after.pairs.some((p) => p.dispute === 0 && disputes.has(key(p))), 'dispute settled').toBe(true);
    expect(JSON.stringify(after.blocs.map((b) => b.members)), 'blocs').not.toBe(blocs);
    const topics = new Set(sim.geoNews(s).map((e) => e.topic));
    for (const t of ['war', 'peace']) expect(topics.has(t as never), t).toBe(true);
  });
});

describe('war', () => {
  it('arises from tension, is fought on many factors, costs both sides and ends with terms', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'war' });
    const popBefore = civOf(s).population;
    const events: GameEvent[] = [];
    let sawActive = false;
    for (let i = 0; i < 60 && geoOf(s).pastWars.length < 6; i++) {
      events.push(...sim.advance(s, 4));
      for (const w of sim.warViews(s).filter((x) => x.active)) {
        sawActive = true;
        expect(w.factors.map((f) => f.id)).toEqual(WAR_FACTORS.map((f) => f.id));
        expect(w.factors.length).toBe(10);
        for (const f of w.factors) expect(f.attacker + f.defender).toBeCloseTo(1, 9);
        expect(sum(w.factors.map((f) => f.contribution))).toBeCloseTo(w.advantage, 9);
        // No single number decides: several factors pull, and not all the same way.
        expect(w.factors.filter((f) => Math.abs(f.contribution) > 0.01).length).toBeGreaterThan(4);
        expect(w.actions.map((a) => a.id)).toEqual(['mediate', 'support.attacker', 'support.defender']);
      }
    }
    expect(sawActive).toBe(true);
    const ended = sim.warViews(s).filter((w) => !w.active);
    expect(ended.length).toBeGreaterThanOrEqual(3);
    for (const w of ended) {
      expect(['stalemate', 'concessions', 'territory', 'regime-change']).toContain(w.outcome!.kind);
      expect(w.outcome!.terms.length).toBeGreaterThan(0);
      expect((w.outcome!.winner === null) === (w.outcome!.kind === 'stalemate')).toBe(true);
      expect(w.attacker.casualties).toBeGreaterThan(0);
      expect(w.defender.casualties).toBeGreaterThan(0);
      expect(w.attacker.costGdpYears).toBeGreaterThan(0);
      expect(w.defender.costGdpYears).toBeGreaterThan(0);
      expect(w.battles.length).toBeGreaterThan(0);
      for (const b of w.battles) {
        expect(b.title).toMatch(/^Campaign of /);
        expect(b.text).toMatch(/Losses: about/);
        expect(b.text).not.toMatch(/NaN|undefined|Infinity/);
        expect(b.age).toBeGreaterThan(w.startedAge);
      }
      expect(w.summary).toMatch(/went to war with/);
      expect(w.summary).not.toMatch(/NaN|undefined/);
      expect(w.endedAge!).toBeGreaterThan(w.startedAge);
    }
    // Both the beginning and the end of every war are events tied to the nations and the war.
    for (const w of ended) {
      const start = events.find((e) => e.topic === 'war' && e.ref?.warId === w.id && e.title.startsWith('War:'));
      const end = events.find((e) => e.topic === 'peace' && e.ref?.warId === w.id);
      expect(start, w.name).toBeDefined();
      expect(end, w.name).toBeDefined();
      expect(start!.ref!.nationIds).toEqual(expect.arrayContaining([w.attacker.leader.id, w.defender.leader.id]));
      expect(start!.consequences![0]).toMatch(/^Cause: /);
      expect(end!.consequences!.join(' ')).toMatch(/Lives lost/);
    }
    // The dead are gone from the world, not only from the nations' books.
    const lost = sum(sim.warViews(s).map((w) => w.attacker.casualties + w.defender.casualties));
    expect(lost).toBeGreaterThan(1000);
    expect(civOf(s).population).toBeLessThan(popBefore * 1.5);
    // A defeated or exhausted nation carries the marks.
    expect(geoOf(s).nations.some((n) => n.devastation > 0.02)).toBe(true);
    expect(geoOf(s).pairs.some((p) => p.grievance > 0.1 && p.truceUntil > s.age)).toBe(true);
  });

  it('each factor matters on its own', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'factors' });
    untilWar(s);
    const g = geoOf(s);
    const war = g.wars[0];
    const info = infoOf(g);
    const ctx = contextOf(g, civOf(s));
    const base = warBalance(g, info, ctx, war).advantage;
    const A = g.nations[war.attacker.leader], D = g.nations[war.defender.leader];
    const probe = (change: () => void, restore: () => void): number => {
      change();
      const v = warBalance(g, info, ctx, war).advantage;
      restore();
      return v - base;
    };
    const keep = { ...A }, keepD = { ...D };
    const back = () => { Object.assign(A, keep); Object.assign(D, keepD); };
    // [what changes, the direction in which it must move the attackers' advantage]
    const moves: [string, number, number][] = [
      ['technology', probe(() => { A.tech = Math.min(1, A.tech + 0.2); D.tech = Math.max(0, D.tech - 0.2); }, back), 1],
      ['economy', probe(() => { D.gdpShare *= 3; }, back), -1],
      ['population', probe(() => { D.popShare *= 3; }, back), -1],
      ['infrastructure', probe(() => { D.infrastructure = Math.min(1, D.infrastructure + 0.3); A.infrastructure = Math.max(0, A.infrastructure - 0.3); }, back), -1],
      ['training', probe(() => { A.readiness = Math.min(1, A.readiness + 0.3); D.readiness = Math.max(0, D.readiness - 0.3); }, back), 1],
      ['morale', probe(() => { A.exhaustion = 0.9; }, back), -1],
      ['supply', probe(() => { A.sanctions = 0.8; }, back), -1],
      ['support', probe(() => { war.attacker.support = 1; }, () => { war.attacker.support = 0; }), 1],
    ];
    // Every factor pushes the way it should; a factor already at its bound (a hopeless mismatch) may not move further.
    for (const [name, delta, sign] of moves) expect(delta * sign, name).toBeGreaterThanOrEqual(0);
    expect(moves.filter(([, delta]) => Math.abs(delta) > 1e-6).length).toBeGreaterThanOrEqual(6);
    // Terrain and distance favour the defender: both factors are at or below even for the attacker.
    const view = sim.warView(s, war.id)!;
    expect(view.factors.find((f) => f.id === 'terrain')!.contribution).toBeLessThanOrEqual(0);
    expect(view.factors.find((f) => f.id === 'logistics')!.contribution).toBeLessThanOrEqual(0);
    expect(warBalance(g, info, ctx, war).advantage).toBeCloseTo(base, 12);
  });

  it('allies are drawn into a defensive war', () => {
    // Every war in which the defender had mutual-defence partners lists them, and they are members of a shared bloc at the time.
    const s = sim.createGame({ scenarioId: 'modern', seed: 'allies' });
    let found = false;
    for (let i = 0; i < 150 && !found; i++) {
      const events = sim.advance(s, 4);
      for (const e of events) {
        if (e.topic !== 'war' || !e.title.startsWith('War:')) continue;
        const war = sim.warView(s, e.ref!.warId!)!;
        if (war.defender.allies.length) {
          found = true;
          expect(e.consequences!.join(' ')).toMatch(/to the defence of/);
          expect(war.factors.find((f) => f.id === 'allies')!.defender).toBeGreaterThan(0.5);
          expect(war.attacker.allies).toEqual([]);
        }
      }
    }
    expect(found).toBe(true);
  });
});

describe('player actions', () => {
  it('a brokered trade agreement costs money, takes effect, and is described by the same rules', () => {
    const s = rich('trade');
    const pair = pairOf(s, 'IND', 'USA');
    if (pair.trade) expect(act(s, { type: 'geo.end', what: 'trade', a: 'IND', b: 'USA' }).ok).toBe(true);
    pair.opinion = 0.2;
    const view = sim.relationView(s, 'IND', 'USA')!.actions.find((a) => a.id === 'trade')!;
    expect(view.available).toBe(true);
    expect(view.cost).toBeGreaterThan(0);
    expect(view.effects.join(' ')).toMatch(/productivity \+/);
    expect(view.tradeOffs.length).toBeGreaterThan(0);
    const treasury = civOf(s).treasury, integration = geoOf(s).world.integration;
    expect(sim.applyCommand(s, view.command).ok).toBe(true);
    expect(civOf(s).treasury).toBeCloseTo(treasury - view.cost, 3);
    expect(pair.trade).toBe(true);
    expect(geoOf(s).world.integration).toBeGreaterThan(integration);
    const news = sim.geoNews(s, 'IND')[0];
    expect(news.topic).toBe('trade');
    expect(news.ref!.nationIds).toEqual(['IND', 'USA']);
    // The relation responds at once, part of the way, and the rest follows.
    expect(pair.opinion).toBeGreaterThan(0.2);
    // Doing it twice is refused, with the reason the view gives.
    const again = sim.relationView(s, 'IND', 'USA')!.actions.find((a) => a.id === 'trade.end')!;
    expect(again.command.type).toBe('geo.end');
    const refused = act(s, { type: 'geo.trade', a: 'IND', b: 'USA' });
    expect(refused).toEqual({ ok: false, error: 'India and United States already have a trade agreement.' });
  });

  it('refuses what the nations would not accept, and what the treasury cannot pay', () => {
    const s = rich('refuse');
    const hostile = act(s, { type: 'geo.trade', a: 'RUS', b: 'UKR' });
    expect(hostile.ok).toBe(false);
    expect(hostile.error).toMatch(/too poor terms|at war/);
    expect(sim.relationView(s, 'RUS', 'UKR')!.actions.find((a) => a.id === 'trade')!.reason).toBe(hostile.error);
    expect(act(s, { type: 'geo.alliance.form', a: 'IND', b: 'PAK' }).error).toMatch(/not close enough/);
    expect(act(s, { type: 'geo.science', a: 'USA', b: 'PRK' }).error).toMatch(/do not trust/);
    expect(act(s, { type: 'geo.negotiate', a: 'USA', b: 'CAN' }).error).toMatch(/no territorial dispute/);
    expect(act(s, { type: 'geo.trade', a: 'USA', b: 'XXX' }).error).toMatch(/Unknown nation "XXX"/);
    expect(act(s, { type: 'geo.trade', a: 'BOL', b: 'MNG' }).error).toMatch(/no direct dealings/);
    expect(act(s, { type: 'geo.support', warId: 999, side: 'attacker' }).error).toMatch(/war is over/);
    expect(act(s, { type: 'geo.alliance.join', nationId: 'CHE', blocId: 12345 }).error).toMatch(/no longer exists/);
    const text = sim.serialize(s);
    civOf(s).treasury = 0;
    const poor = act(s, { type: 'geo.invest', nationId: 'ETH' });
    expect(poor.ok).toBe(false);
    expect(poor.error).toMatch(/costs .* the treasury holds/);
    civOf(s).treasury = JSON.parse(text).civs[CIV].treasury;
    // Refused commands change nothing.
    expect(sim.serialize(s)).toBe(text);
  });

  it('sanctions hurt the target and cost the world some of its trade', () => {
    const s = rich('embargo');
    const before = sim.geoStatus(s);
    const view = sim.nationView(s, 'IRN')!.actions.find((a) => a.id === 'sanction')!;
    expect(view.tradeOffs.join(' ')).toMatch(/productivity −/);
    expect(sim.applyCommand(s, view.command).ok).toBe(true);
    expect(nation(s, 'IRN').embargo).toBe(true);
    expect(sim.geoStatus(s).integration).toBeLessThan(before.integration);
    expect(act(s, { type: 'geo.sanction', nationId: 'IRN', on: true }).error).toMatch(/already under embargo/);
    expect(act(s, { type: 'geo.trade', a: 'IRN', b: 'IRQ' }).error).toMatch(/embargo|already/);
    sim.advance(s, 24);
    expect(nation(s, 'IRN').sanctions).toBeGreaterThan(0.4);
    // Lifting it is free and lets the sanctions fade.
    const lift = sim.nationView(s, 'IRN')!.actions.find((a) => a.id === 'sanction')!;
    expect(lift.cost).toBe(0);
    expect(sim.applyCommand(s, lift.command).ok).toBe(true);
    sim.advance(s, 40);
    expect(nation(s, 'IRN').sanctions).toBeLessThan(0.1);
  });

  it('a large embargo is felt by the whole civilization', () => {
    const s = rich('embargo-world');
    const gdp = civOf(s).derived.gdp;
    expect(act(s, { type: 'geo.sanction', nationId: 'CHN', on: true }).ok).toBe(true);
    const effects = sim.geoStatus(s).worldEffects;
    expect(effects.find((e) => e.stat === 'productivity')!.good).toBe(false);
    expect(civOf(s).ext.world!.find((e) => e.stat === 'productivity')!.value).toBeLessThan(0);
    expect(civOf(s).derived.gdp).toBeLessThan(gdp);
  });

  it('mediation lowers tension, and brings a war closer to peace', () => {
    const calm = rich('mediate'), left = rich('mediate');
    expect(act(calm, { type: 'geo.mediate', a: 'IND', b: 'CHN' }).ok).toBe(true);
    expect(act(calm, { type: 'geo.mediate', a: 'IND', b: 'CHN' }).error).toMatch(/already under way/);
    sim.advance(calm, 8);
    sim.advance(left, 8);
    expect(pairOf(calm, 'IND', 'CHN').tension).toBeLessThan(pairOf(left, 'IND', 'CHN').tension - 0.02);
    const s = rich('mediate-war');
    untilWar(s);
    sim.advance(s, 4);
    if (!geoOf(s).wars.length) untilWar(s);
    const war = sim.warViews(s).find((w) => w.active && w.battles.length > 0) ?? sim.warViews(s).find((w) => w.active)!;
    if (war.battles.length === 0) sim.advance(s, 4);
    const fresh = sim.warView(s, war.id)!;
    if (fresh.active) {
      const action = fresh.actions.find((a) => a.id === 'mediate')!;
      civOf(s).treasury = civOf(s).derived.gdp;
      expect(sim.applyCommand(s, action.command)).toEqual({ ok: true });
      expect(sim.warView(s, war.id)!.peaceChance).toBeGreaterThan(fresh.peaceChance);
    }
  });

  it('support shifts the balance of a war', () => {
    const s = rich('support');
    untilWar(s);
    civOf(s).treasury = civOf(s).derived.gdp;
    const war = sim.warViews(s).find((w) => w.active)!;
    const action = war.actions.find((a) => a.id === 'support.defender')!;
    expect(action.effects[0]).toMatch(/Net advantage/);
    expect(sim.applyCommand(s, action.command).ok).toBe(true);
    const after = sim.warView(s, war.id)!;
    expect(after.defender.support).toBeGreaterThan(0);
    expect(after.advantage).toBeLessThan(war.advantage);
    expect(after.factors.find((f) => f.id === 'supply')!.defender).toBeGreaterThan(war.factors.find((f) => f.id === 'supply')!.defender);
  });

  it('alliances can be founded, joined and left', () => {
    const s = rich('alliance');
    pairOf(s, 'BRA', 'ARG').opinion = 0.6;
    const blocs = sim.blocViews(s).length;
    expect(act(s, { type: 'geo.alliance.form', a: 'BRA', b: 'ARG' }).ok).toBe(true);
    const pact = sim.blocViews(s).find((b) => b.name === 'Brazil–Argentina Pact')!;
    expect(sim.blocViews(s).length).toBe(blocs + 1);
    expect(pact.kind).toBe('military');
    const rel = sim.relationView(s, 'BRA', 'ARG')!;
    expect(rel.allied).toBe(true);
    expect(rel.sharedBlocs).toContain(pact.id);
    expect(rel.warRiskPerYear).toBe(0);
    expect(act(s, { type: 'geo.alliance.form', a: 'BRA', b: 'ARG' }).error).toMatch(/already allies/);
    pairOf(s, 'URY', 'BRA').opinion = 0.5;
    pairOf(s, 'URY', 'ARG').opinion = 0.5;
    expect(act(s, { type: 'geo.alliance.join', nationId: 'URY', blocId: pact.id }).ok).toBe(true);
    expect(sim.nationView(s, 'URY')!.blocIds).toContain(pact.id);
    const leave = sim.nationView(s, 'URY')!.actions.find((a) => a.id === `leave:${pact.id}`)!;
    expect(sim.applyCommand(s, leave.command).ok).toBe(true);
    expect(sim.nationView(s, 'URY')!.blocIds).not.toContain(pact.id);
    expect(act(s, { type: 'geo.alliance.leave', nationId: 'ARG', blocId: pact.id }).ok).toBe(true);
    // A pact of one is no pact.
    expect(sim.blocViews(s).length).toBe(blocs);
    expect(sim.relationView(s, 'BRA', 'ARG')!.allied).toBe(false);
  });

  it('investment develops a nation; a home nation is a point of view', () => {
    const helped = rich('invest'), alone = rich('invest');
    expect(act(helped, { type: 'geo.invest', nationId: 'ETH' }).ok).toBe(true);
    expect(nation(helped, 'ETH').aid).toBe(0.5);
    // Long enough for both worlds to have brought Ethiopia up to date (quiet nations are advanced in rotation).
    sim.advance(helped, 160);
    sim.advance(alone, 160);
    expect(nation(helped, 'ETH').capital).toBeGreaterThan(nation(alone, 'ETH').capital * 1.05);
    expect(nation(helped, 'ETH').aid).toBeLessThan(0.01);
    const s = rich('home');
    expect(sim.geoStatus(s).homeId).toBeNull();
    const before = sim.serialize(s);
    expect(act(s, { type: 'geo.home', nationId: 'KEN' }).ok).toBe(true);
    expect(sim.geoStatus(s).homeId).toBe('KEN');
    expect(sim.nationViews(s).filter((v) => v.isHome).map((v) => v.id)).toEqual(['KEN']);
    expect(sim.geoMap(s, 'relations').selectedId).toBe('KEN');
    expect(civOf(s).treasury).toBe(JSON.parse(before).civs[CIV].treasury);
    expect(act(s, { type: 'geo.home', nationId: null }).ok).toBe(true);
    expect(sim.geoStatus(s).homeId).toBeNull();
    expect(act(s, { type: 'geo.home', nationId: 'Atlantis' }).ok).toBe(false);
  });
});

describe('events and news', () => {
  it('every geopolitical event is caused by state and names its nations', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'news' });
    const all: GameEvent[] = [];
    for (let i = 0; i < 60; i++) all.push(...sim.advance(s, 5));
    const geoEvents = all.filter((e) => e.topic);
    expect(geoEvents.length).toBeGreaterThan(20);
    const ids = new Set(geoOf(s).nations.map((n) => n.id));
    for (const e of geoEvents) {
      expect(['society', 'economy']).toContain(e.kind);
      expect(e.title.length).toBeGreaterThan(4);
      expect(e.text.length).toBeGreaterThan(15);
      expect(`${e.title} ${e.text} ${(e.consequences ?? []).join(' ')}`).not.toMatch(/NaN|undefined|Infinity/);
      expect(e.ref?.nationIds).toBeDefined();
      for (const id of e.ref!.nationIds!) expect(ids.has(id), id).toBe(true);
      if (e.topic === 'war' || e.topic === 'peace') expect(typeof e.ref!.warId).toBe('number');
    }
    // The news list is bounded, ordered, and only major events enter the civilization's own log.
    const news = sim.geoNews(s);
    expect(news.length).toBeLessThanOrEqual(200);
    for (let i = 1; i < news.length; i++) expect(news[i].id).toBeLessThan(news[i - 1].id);
    for (const e of s.log.filter((x) => x.topic)) expect(e.severity).toBe('major');
    const usa = sim.geoNews(s, 'USA');
    for (const e of usa) expect(e.ref!.nationIds).toContain('USA');
  });
});

describe('map data', () => {
  it('gives a value per territory for every mode', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'map' });
    sim.advance(s, 20);
    expect([...sim.geoMapModes].sort()).toEqual(['economic', 'environment', 'military', 'political', 'population', 'relations', 'resources', 'technology'].sort());
    for (const mode of sim.geoMapModes) {
      const map = sim.geoMap(s, mode as GeoMapMode, 'CHN');
      expect(map.cells.length).toBe(TERRITORIES.length);
      expect(map.label.length).toBeGreaterThan(3);
      const bad: string[] = [];
      walkNumbers(map, mode, bad);
      expect(bad).toEqual([]);
      for (const c of map.cells) {
        expect(c.t).toBeGreaterThanOrEqual(0);
        expect(c.t).toBeLessThanOrEqual(1);
        if (c.territory.id === 'ATA') expect(c.value).toBeNull();
        else if (mode !== 'relations' || c.territory.nationId !== 'CHN') expect(c.value, `${mode} ${c.territory.id}`).not.toBeNull();
        if (c.value !== null && map.scale !== 'categorical') {
          expect(c.value).toBeGreaterThanOrEqual(Math.min(map.min, c.value));
          expect(c.text.length).toBeGreaterThan(3);
        }
      }
    }
    const value = (mode: GeoMapMode, id: string) => sim.geoMap(s, mode, 'CHN').cells.find((c) => c.territory.id === id)!;
    expect(value('economic', 'CHE').value!).toBeGreaterThan(value('economic', 'NER').value! * 20);
    expect(value('economic', 'CHE').t).toBeGreaterThan(value('economic', 'NER').t);
    expect(value('population', 'IND').value!).toBeGreaterThan(1e9);
    expect(value('military', 'USA').value!).toBeGreaterThan(value('military', 'CAN').value!);
    expect(value('technology', 'JPN').value!).toBeGreaterThan(value('technology', 'TCD').value!);
    expect(value('resources', 'RUS').value!).toBeGreaterThan(value('resources', 'JPN').value!);
    expect(value('environment', 'NOR').value!).toBeGreaterThan(value('environment', 'BGD').value!);
    // A dependency is drawn with its sovereign's value; relations are relative to the selected nation.
    expect(value('economic', 'GRL').value).toBe(value('economic', 'DNK').value);
    expect(value('relations', 'CHN').text).toBe('Selected nation');
    expect(value('relations', 'PRK').category).toBe('allied');
    expect(['hostile', 'tense', 'war']).toContain(value('relations', 'TWN').category);
    expect(sim.geoMap(s, 'relations').selectedId).toBeNull();
    expect(value('political', 'FRA').category).toBe('NATO');
  });

  it('is cheap enough to call several times per second', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    for (const mode of sim.geoMapModes) sim.geoMap(s, mode, 'USA');
    const t = performance.now();
    for (let i = 0; i < 40; i++) for (const mode of sim.geoMapModes) sim.geoMap(s, mode, 'USA');
    expect((performance.now() - t) / (40 * sim.geoMapModes.length)).toBeLessThan(3);
  });
});

describe('determinism, step size and saves', () => {
  const script = (s: GameState): void => {
    civOf(s).treasury = civOf(s).derived.gdp;
    sim.advance(s, 13);
    act(s, { type: 'geo.mediate', a: 'IND', b: 'PAK' });
    act(s, { type: 'geo.invest', nationId: 'NGA' });
    sim.advance(s, 37.5);
    act(s, { type: 'geo.sanction', nationId: 'PRK', on: true });
    act(s, { type: 'geo.home', nationId: 'JPN' });
    for (let i = 0; i < 30; i++) sim.advance(s, 1 + (i % 4) * 0.7);
  };

  it('the same seed and commands give the same world; another seed another history', () => {
    const a = sim.createGame({ scenarioId: 'modern', seed: 'one' }), b = sim.createGame({ scenarioId: 'modern', seed: 'one' });
    script(a);
    script(b);
    expect(sim.serialize(a)).toBe(sim.serialize(b));
    const c = sim.createGame({ scenarioId: 'modern', seed: 'two' });
    script(c);
    expect(sim.geoNews(c).map((e) => e.title)).not.toEqual(sim.geoNews(a).map((e) => e.title));
  });

  it('a save in the middle of a war continues exactly', () => {
    const a = sim.createGame({ scenarioId: 'modern', seed: 'save-war' });
    untilWar(a);
    const text = sim.serialize(a);
    const b = sim.deserialize(text);
    expect(b).toEqual(a);
    expect(sim.serialize(b)).toBe(text);
    script(a);
    script(b);
    expect(sim.serialize(b)).toBe(sim.serialize(a));
    const cultures = sim.createGame({ scenarioId: 'civilization', seed: 'save-cultures' });
    autopilot(cultures, 2500);
    const copy = sim.deserialize(sim.serialize(cultures));
    autopilot(cultures, 1500);
    autopilot(copy, 1500);
    expect(sim.serialize(copy)).toBe(sim.serialize(cultures));
  });

  it('does not depend on how time is sliced', () => {
    const big = sim.createGame({ scenarioId: 'modern', seed: 'slices' }), small = sim.createGame({ scenarioId: 'modern', seed: 'slices' });
    sim.advance(big, 80);
    for (let i = 0; i < 800; i++) sim.advance(small, 0.1);
    const A = geoOf(big), B = geoOf(small);
    expect(B.tick).toBe(A.tick);
    expect(B.wars.map((w) => w.name)).toEqual(A.wars.map((w) => w.name));
    expect(B.pastWars.map((w) => `${w.name}:${w.outcome!.kind}`)).toEqual(A.pastWars.map((w) => `${w.name}:${w.outcome!.kind}`));
    expect(B.pairs.filter((p) => p.trade).length).toBe(A.pairs.filter((p) => p.trade).length);
    for (let i = 0; i < A.nations.length; i++) {
      expect(Math.abs(B.nations[i].gdpShare / A.nations[i].gdpShare - 1)).toBeLessThan(0.01);
      expect(Math.abs(B.nations[i].popShare / A.nations[i].popShare - 1)).toBeLessThan(0.01);
      expect(Math.abs(B.nations[i].stability - A.nations[i].stability)).toBeLessThan(0.01);
    }
  });

  it('a version-2 save gains its nations on load', () => {
    for (const [id, years, phase] of [['modern', 12, 'nations'], ['future', 30, 'nations'], ['civilization', 600, 'cultures'], ['prehistoric', 2000, null]] as const) {
      const s = sim.createGame({ scenarioId: id, seed: 'v2' });
      sim.advance(s, years);
      const raw = JSON.parse(sim.serialize(s));
      raw.version = 2;
      delete raw.geo;
      for (const civ of Object.values(raw.civs) as { ext: { world?: unknown } }[]) delete civ.ext.world;
      const loaded = sim.deserialize(JSON.stringify(raw));
      expect(loaded.version).toBe(STATE_VERSION);
      if (phase === null) expect(loaded.geo).toBeNull();
      else {
        expect(loaded.geo!.phase).toBe(phase);
        expect(sum(loaded.geo!.nations.map((n) => n.popShare))).toBeCloseTo(1, 12);
        expect(sim.nationViews(loaded).length).toBe(loaded.geo!.nations.length);
      }
      expect(civOf(loaded).population).toBe(civOf(s).population);
      sim.advance(loaded, years);
      expectSane(loaded);
      expect(sim.deserialize(sim.serialize(loaded))).toEqual(loaded);
    }
  });

  it('rejects a save whose nations are broken', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const mutate = (f: (raw: any) => void): string => { const raw = JSON.parse(sim.serialize(s)); f(raw); return JSON.stringify(raw); };
    expect(() => sim.deserialize(mutate((r) => { delete r.geo; }))).toThrow(/state\.geo is missing/);
    expect(() => sim.deserialize(mutate((r) => { r.geo.nations[3].cells.push('FRA'); }))).toThrow(/two owners/);
    expect(() => sim.deserialize(mutate((r) => { r.geo.nations[0].government = 'anarchy'; }))).toThrow(/form of government/);
    expect(() => sim.deserialize(mutate((r) => { r.geo.pairs[0].b = 9999; }))).toThrow(/out of range/);
    expect(() => sim.deserialize(mutate((r) => { r.geo.pairs[5].opinion = 3; }))).toThrow(/out of range/);
    expect(() => sim.deserialize(mutate((r) => { r.geo.homeId = 'Atlantis'; }))).toThrow(/homeId/);
    expect(() => sim.deserialize(mutate((r) => { r.geo.blocs[0].members = [0, 'x']; }))).toThrow(/nation indices/);
    expect(() => sim.deserialize(mutate((r) => { r.civs[CIV].ext.world = [{ stat: 'nope', op: 'mul', value: 0.1 }]; }))).toThrow(/malformed effect/);
    expect(sim.deserialize(mutate(() => undefined))).toEqual(s);
  });
});

describe('long runs', () => {
  it('the modern world stays sane and plausible for a thousand years', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'millennium' });
    sim.advance(s, 1000);
    expectSane(s);
    const bad: string[] = [];
    walkNumbers(s.geo, 'geo', bad);
    expect(bad).toEqual([]);
    const g = geoOf(s);
    expect(sum(g.nations.map((n) => n.popShare))).toBeCloseTo(1, 9);
    expect(sum(g.nations.map((n) => n.gdpShare))).toBeCloseTo(1, 9);
    const ys = g.nations.map((n) => n.gdpShare / n.popShare);
    // No runaway: the richest nation is within two orders of magnitude of the world mean, the frontier within one.
    expect(Math.max(...ys)).toBeLessThan(100);
    expect(g.world.frontier).toBeGreaterThan(1);
    expect(g.world.frontier).toBeLessThan(10);
    for (const n of g.nations) expect(n.capital).toBeLessThan(100);
    // Incomes have converged since 2026, and technology has spread.
    expect(g.world.frontier).toBeLessThan(geoOf(sim.createGame({ scenarioId: 'modern' })).world.frontier);
    expect(sum(g.nations.map((n) => n.tech)) / g.nations.length).toBeGreaterThan(0.6);
    expect(g.pastWars.length).toBeLessThanOrEqual(16);
    expect(g.news.length).toBeLessThanOrEqual(200);
    expect(g.blocs.length).toBeLessThan(60);
  });
});
