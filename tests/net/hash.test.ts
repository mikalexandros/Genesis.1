import { describe, expect, it } from 'vitest';
import { quantizeForHash, stateHash } from '@/net/hash';
import { sim } from '@/sim';

describe('state hash (cross-engine tolerant)', () => {
  it('ignores last-bit float differences, including integer-vs-fraction printing', () => {
    expect(quantizeForHash('{"gdp":116735629683156,"x":0.30000000000000004,"tiny":1e-17}'))
      .toBe(quantizeForHash('{"gdp":116735629683156.03,"x":0.3,"tiny":0}'));
  });
  it('still sees real differences', () => {
    expect(quantizeForHash('{"pop":8200000000}')).not.toBe(quantizeForHash('{"pop":8200100000}'));
    expect(quantizeForHash('{"id":"civ:p2"}')).not.toBe(quantizeForHash('{"id":"civ:p3"}'));
  });
  it('is the same for a deserialized replica and changes when the state does', () => {
    const s = sim.createMultiplayerGame({ scenarioId: 'modern', seed: 'hash' }, sim.defaultRules('shared'));
    const replica = sim.deserialize(sim.serialize(s));
    expect(stateHash(replica)).toBe(stateHash(s));
    sim.advance(s, 1);
    expect(stateHash(replica)).not.toBe(stateHash(s));
    sim.advance(replica, 1);
    expect(stateHash(replica)).toBe(stateHash(s));
  });
});
