import { describe, expect, it } from 'vitest';
import { sim } from '@/sim';
import type { GameState } from '@/sim/types';
import { livable } from '@/sim/empire';

const DAY = 1 / 365.25;

function newEmpire(seed = 'people-test'): GameState {
  return sim.createGame({ scenarioId: 'modern', seed, mode: 'empire' });
}

function days(s: GameState, n: number): void {
  for (let i = 0; i < n; i++) sim.advance(s, DAY);
}

function ownMoon(s: GameState): void {
  const e = s.empire!;
  e.planets['sol:earth:moon'].owner = 'player';
  e.planets['sol:earth:moon'].ownedDay = e.day;
}

describe('Empire inhabitants', () => {
  it('shows Earth per country with real 2026 shares', () => {
    const s = newEmpire();
    const v = sim.empire.peopleView(s)!;
    expect(v.earth).toBeCloseTo(8100, 0);
    const sum = v.countries.reduce((a, c) => a + c.people, 0);
    expect(sum).toBeCloseTo(v.earth, 3);
    expect(['IND', 'CHN']).toContain(v.countries[0].iso3);
    const nl = v.countries.find((c) => c.iso3 === 'NLD')!;
    expect(nl.people).toBeGreaterThan(15);
    expect(nl.people).toBeLessThan(20);
  });

  it('only rocky, mild worlds are livable: the Moon and Mars, not Venus or the giants', () => {
    const s = newEmpire();
    const info = (id: string) => sim.empire.planetInfo(s.seed, id)!;
    expect(livable(info('sol:earth:moon'))).toBe(true);
    expect(livable(info('sol:mars'))).toBe(true);
    expect(livable(info('sol:venus'))).toBe(false);
    expect(livable(info('sol:jupiter'))).toBe(false);
    expect(livable(info('sol:mercury'))).toBe(false);
  });

  it('people pay to fly to a colony; one ship at a time until a Spaceport is built', () => {
    const s = newEmpire();
    const e = s.empire!;
    expect(sim.empire.emigrate(s, 'sol:earth:moon').ok).toBe(false); // not ours yet
    ownMoon(s);
    const money0 = e.money;
    const pop0 = e.population;
    const r = sim.empire.emigrate(s, 'sol:earth:moon');
    expect(r.ok).toBe(true);
    expect(e.money).toBeGreaterThan(money0); // tickets pay more than the flight
    expect(e.population).toBeLessThan(pop0);
    expect(sim.empire.emigrate(s, 'sol:earth:moon').ok).toBe(false); // the only ship is flying
    let v = sim.empire.peopleView(s)!;
    expect(v.flights).toHaveLength(1);
    expect(v.shipSlots).toBe(1);
    e.buildings.spaceport = 1;
    expect(sim.empire.emigrate(s, 'sol:earth:moon').ok).toBe(true);
    days(s, 10);
    v = sim.empire.peopleView(s)!;
    expect(v.flights).toHaveLength(0);
    const moon = v.worlds.find((w) => w.info.id === 'sol:earth:moon')!;
    expect(moon.people).toBeGreaterThan(0.1);
    expect(moon.people).toBeLessThanOrEqual(moon.capacity);
  });

  it('old saves without colonists still load', () => {
    const s = newEmpire();
    delete (s.empire as unknown as Record<string, unknown>).colonists;
    const back = sim.deserialize(sim.serialize(s));
    expect(back.empire!.colonists).toEqual({});
    expect(sim.empire.peopleView(back)!.earth).toBeGreaterThan(8000);
  });
});
