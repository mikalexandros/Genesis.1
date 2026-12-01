/** Phase 8 contract invariants (hold for the stubs and must keep holding for the real models). */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import { STATE_VERSION, type Command, type GameState } from '../../src/sim/types';
import { MULTIPLAYER_MODES, PLAYER_TREATY_DEFS } from '../../src/sim/data/multiplayer';
import { playerPairKey } from '../../src/sim/multiplayer';

const mpGame = (mode: 'shared' | 'competitive' | 'cooperative' | 'persistent' = 'shared'): GameState =>
  sim.createMultiplayerGame({ scenarioId: 'modern', seed: 'mp' }, sim.defaultRules(mode));

describe('multiplayer contracts', () => {
  it('singleplayer games have no multiplayer state and v6 saves load as singleplayer', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    expect(s.version).toBe(STATE_VERSION);
    expect(s.multiplayer).toBeNull();
    const raw = JSON.parse(sim.serialize(s));
    raw.version = 6;
    delete raw.multiplayer;
    const loaded = sim.deserialize(JSON.stringify(raw));
    expect(loaded.multiplayer).toBeNull();
    expect(sim.serialize(loaded)).toBe(sim.serialize(s));
  });

  it('presets exist for every mode; cooperative forbids war between players', () => {
    for (const m of MULTIPLAYER_MODES) expect(sim.defaultRules(m).mode).toBe(m);
    expect(sim.defaultRules('cooperative').pvpConflict).toBe(false);
    expect(sim.defaultRules('persistent').speed.pauseWhenEmpty).toBe(false);
    const ids = new Set(PLAYER_TREATY_DEFS.map((t) => t.id));
    for (const t of PLAYER_TREATY_DEFS) t.requires.forEach((r) => expect(ids.has(r), r).toBe(true));
  });

  it('a multiplayer game: slot p1 is the Earth civilization, the state survives a save round trip', () => {
    const s = mpGame('competitive');
    const mp = s.multiplayer!;
    expect(mp.slots[0]).toMatchObject({ id: 'p1', civId: s.player.civId, controller: 'ai' });
    expect(mp.slots.length).toBe(mp.rules.maxPlayers);
    expect(sim.deserialize(sim.serialize(s)).multiplayer).toEqual(mp);
    expect(sim.leaderboard(s)!.entries[0].civId).toBe(s.player.civId);
  });

  it('a multiplayer game is deterministic (same seed + rules ⇒ same state)', () => {
    const a = mpGame();
    const b = mpGame();
    sim.advance(a, 2);
    sim.advance(b, 2);
    expect(sim.serialize(a)).toBe(sim.serialize(b));
  });

  it('mp commands are refused in singleplayer; presence changes need a claimed slot', () => {
    const single = sim.createGame({ scenarioId: 'modern' });
    const civId = single.player.civId!;
    expect(sim.applyCommand(single, { type: 'mp.war.declare', civId, target: 'x' }).ok).toBe(false);
    const s = mpGame();
    const ctl: Command = { type: 'mp.admin.control', civId, slotId: 'p1', controller: 'human' };
    expect(sim.applyCommand(s, ctl).ok).toBe(false);
    expect(sim.applyCommand(s, { type: 'mp.admin.claim', civId, slotId: 'p1', playerName: 'Ada' }).ok).toBe(true);
    expect(sim.applyCommand(s, ctl).ok).toBe(true);
    expect(s.multiplayer!.slots[0].controller).toBe('human');
  });

  it('viewerState reads through and only swaps the player', () => {
    const s = mpGame();
    const v = sim.viewerState(s, s.player.civId!);
    expect(v).toBe(s);
    expect(playerPairKey('b', 'a')).toBe(playerPairKey('a', 'b'));
  });

  // The behaviour behind these contracts (founding, proposals, treaties, war, catch-up, caretaker, victory, determinism,
  // fairness) is tested in multiplayer.test.ts; the server in tests/net/server.test.ts.
});
