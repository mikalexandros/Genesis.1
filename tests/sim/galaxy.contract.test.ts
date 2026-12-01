/** Phase 7 contract invariants (hold for the stubs and must keep holding for the real models). */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { STATE_VERSION, type Command } from '../../src/sim/types';
import { findTech } from '../../src/sim/data/techs';

describe('galactic civilizations contracts', () => {
  it('catalogs reference real technologies and treaties', () => {
    expect(sim.driveTiers[0].id).toBe('none');
    for (let i = 1; i < sim.driveTiers.length; i++) {
      const t = sim.driveTiers[i];
      t.requires.forEach((id) => expect(findTech(id), id).toBeDefined());
      expect(t.speedC).toBeGreaterThan(sim.driveTiers[i - 1].speedC);
      if (!t.speculative) expect(t.speedC).toBeLessThan(1);
    }
    const treaties = new Set(sim.treatyDefs.map((t) => t.id));
    for (const t of sim.treatyDefs) t.requires.forEach((r) => expect(treaties.has(r), r).toBe(true));
    expect(new Set(sim.colonyCharters.map((c) => c.id))).toEqual(new Set(['directed', 'chartered', 'self-governing']));
    expect(new Set(sim.galacticEventDefs.map((e) => e.kind)).size).toBe(sim.galacticEventDefs.length);
  });

  it('a new game has a galaxy state that survives a save round trip', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(s.version).toBe(STATE_VERSION);
    expect(sim.deserialize(sim.serialize(s)).galaxy).toEqual(s.galaxy);
  });

  it('a version-5 save gains the galaxy state on load (as a new game builds it)', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const raw = JSON.parse(sim.serialize(s));
    raw.version = 5;
    delete raw.galaxy;
    const loaded = sim.deserialize(JSON.stringify(raw));
    expect(loaded.version).toBe(STATE_VERSION);
    expect(loaded.galaxy).toEqual(s.galaxy);
  });

  it('the galaxy map has consistent parallel arrays, home first', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const m = sim.galaxyMap(s);
    expect(m.ids.length).toBe(m.count);
    expect(m.names.length).toBe(m.count);
    expect(m.positions.length).toBe(m.count * 3);
    expect(m.colors.length).toBe(m.count * 3);
    expect(m.absMag.length).toBe(m.count);
    expect(m.knowledge.length).toBe(m.count);
    expect(m.flags.length).toBe(m.count);
    expect(m.ids[0]).toBe(s.player.homeSystemId);
    expect(m.info.systemCount).toBeGreaterThanOrEqual(m.count);
    expect(new Set(m.ids).size).toBe(m.count);
    for (const id of m.ids.slice(0, 5)) expect(sim.galaxySystem(s, id)?.descriptor.id).toBe(id);
    expect(sim.galaxySystem(s, 'no-such-system')).toBeNull();
  });

  it('queries answer for any state and commands are routed', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = s.player.civId!;
    const p = sim.spaceProgress(s, civ);
    expect(p.drive.tier.id).toBe('none');
    expect(p.galaxy.contactedCivs).toBe(0);
    expect(sim.worldsView(s, civ).worlds.length).toBeGreaterThanOrEqual(0);
    expect(sim.alienDiplomacyViews(s)).toEqual(expect.any(Array));
    expect(sim.alienDiplomacyView(s, 'alien:nowhere')).toBeNull();
    expect(sim.galacticEventViews(s)).toEqual(expect.any(Array));
    const cmd: Command = { type: 'alien.message', civId: civ, alienCivId: 'alien:nowhere' };
    const r = sim.applyCommand(s, cmd);
    expect(r.ok).toBe(false);
    expect(r.error).not.toMatch(/Unknown command/);
  });

  // The sim obligations of the Phase 7 contracts are tested in tests/sim/galaxy.test.ts.
});
