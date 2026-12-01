/** Phase 7 UI facade: `sim.colonyCharterBlock` answers exactly what 'colony.charter' would do (the Worlds panel disables by it). */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { ColonyCharter } from '../../src/sim/types';
import { techsThrough } from '../../src/sim/data/techs';
import { invalidateStats } from '../../src/sim/stats/modifiers';
import { refreshDerived } from '../../src/sim/systems/conditions';
import { foundSettlement } from '../../src/sim/space/model';
import { civOf } from './helpers';

describe('colony charter query', () => {
  it('matches the command for every charter, before and after an order is on its way', () => {
    const s = sim.createGame({ scenarioId: 'future' });
    const civ = civOf(s);
    for (const id of techsThrough('interstellar-colonization')) if (!civ.research.completed.includes(id)) civ.research.completed.push(id);
    invalidateStats(civ);
    refreshDerived(civ);
    const body = sim.system(s, 'tau-ceti').bodies.find((b) => b.class !== 'gasGiant' && b.class !== 'iceGiant')!;
    const colony = foundSettlement(s, civ, body.id, 'colony', { missionId: 0 }, 5000, s.age);
    const moon = s.space.settlements.find((x) => x.bodyId.startsWith('sol:'))!;
    const charters = sim.colonyCharters.map((c) => c.id) as ColonyCharter[];
    const agree = (settlementId: number) => {
      for (const ch of charters) {
        const why = sim.colonyCharterBlock(s, civ.id, settlementId, ch);
        const copy = sim.deserialize(sim.serialize(s));
        const r = sim.applyCommand(copy, { type: 'colony.charter', civId: civ.id, settlementId, charter: ch });
        expect(r.ok, `${settlementId} ${ch}: ${why}`).toBe(why === null);
        if (why) expect(r.error).toBe(why);
      }
    };
    agree(moon.id);
    expect(sim.colonyCharterBlock(s, civ.id, moon.id, 'directed')).toMatch(/home system/);
    agree(colony.id);
    expect(sim.colonyCharterBlock(s, civ.id, colony.id, 'directed')).toMatch(/already has/);
    const free = charters.find((c) => sim.colonyCharterBlock(s, civ.id, colony.id, c) === null)!;
    expect(sim.applyCommand(s, { type: 'colony.charter', civId: civ.id, settlementId: colony.id, charter: free }).ok).toBe(true);
    expect(sim.colonyCharterBlock(s, civ.id, colony.id, free)).toMatch(/on its way/);
    agree(colony.id);
  });
});
