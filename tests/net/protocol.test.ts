/** Phase 8: protocol validation (shared by server and client). */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import {
  MAX_CLIENT_MESSAGE, PROTOCOL_VERSION, TokenBucket, checkCommandAuthority, describeRules, hashText, parseClientMessage,
  stateHash, validateCommand,
} from '../../src/net';

describe('network protocol', () => {
  it('parses a hello and sanitises the name', () => {
    const r = parseClientMessage(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: '  Ada\u0000 Lovelace  ', token: null, role: 'player' }));
    expect(r).toEqual({ ok: true, value: { t: 'hello', v: PROTOCOL_VERSION, name: 'Ada Lovelace', token: null, role: 'player' } });
    expect(parseClientMessage(JSON.stringify({ t: 'hello', v: 999, name: 'x', token: null }))).toMatchObject({ ok: false, code: 'version' });
  });

  it('refuses garbage, oversized frames and unknown types', () => {
    expect(parseClientMessage('{')).toMatchObject({ ok: false, code: 'malformed' });
    expect(parseClientMessage('x'.repeat(MAX_CLIENT_MESSAGE + 1))).toMatchObject({ ok: false });
    expect(parseClientMessage(JSON.stringify({ t: 'teleport' }))).toMatchObject({ ok: false });
    expect(parseClientMessage(JSON.stringify({ t: 'cmd', seq: 0, cmd: { type: 'policy.reset', civId: 'c' } }))).toMatchObject({ ok: false });
  });

  it('validates command fields and strips unknown keys', () => {
    const ok = validateCommand({ type: 'policy.set', civId: 'c', policy: 'research', share: 0.3, evil: { __proto__: 1 } });
    expect(ok).toEqual({ ok: true, value: { type: 'policy.set', civId: 'c', policy: 'research', share: 0.3 } });
    expect(validateCommand({ type: 'policy.set', civId: 'c', policy: 'research', share: 7 }).ok).toBe(false);
    expect(validateCommand({ type: 'mission.launch', civId: 'c', mission: 'probe-flyby', target: { systemId: 'sol', bodyId: 'mars' } }).ok).toBe(true);
    expect(validateCommand({ type: 'mp.propose', civId: 'c', to: 'd', terms: { kind: 'trade', give: { credits: -5, research: 0, techs: [] }, get: { credits: 0, research: 0, techs: [] } } }).ok).toBe(false);
    expect(validateCommand({ type: 'toString', civId: 'c' }).ok).toBe(false);
  });

  it('authority: own civ only, server-only commands refused, spectators cannot command', () => {
    const cmd = { type: 'policy.reset', civId: 'a' } as const;
    expect(checkCommandAuthority(cmd, 'a')).toBeNull();
    expect(checkCommandAuthority(cmd, 'b')?.code).toBe('not-your-civ');
    expect(checkCommandAuthority(cmd, null)?.code).toBe('spectator');
    expect(checkCommandAuthority({ type: 'mp.admin.control', civId: 'a', slotId: 'p1', controller: 'human' }, 'a')?.code).toBe('server-only');
  });

  it('token bucket allows a burst, then the per-minute rate', () => {
    const b = new TokenBucket(60, 3, 0);
    expect([b.take(0), b.take(0), b.take(0), b.take(0)]).toEqual([true, true, true, false]);
    expect(b.take(1000)).toBe(true);
  });

  it('state hash is stable and sensitive', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(stateHash(s)).toBe(stateHash(sim.deserialize(sim.serialize(s))));
    expect(hashText('a')).not.toBe(hashText('b'));
    expect(hashText('x')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('rules are described from the rule values', () => {
    const text = describeRules(sim.defaultRules('competitive')).join(' ');
    expect(text).toContain('25 %');
    expect(text).toContain('year 2200');
  });
});
