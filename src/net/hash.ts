/**
 * Phase 8: state hash for desync detection. Same function on server and client, over `sim.serialize(state)` (the
 * canonical text: JSON.stringify of plain data in insertion order, identical when the histories are identical).
 * Two independent 32-bit FNV-1a lanes → 16 hex chars. ~1 ms per 300 KB; computed every HASH_EVERY_TICKS ticks only.
 *
 * Fractional numbers are compared at HASH_SIGNIFICANT_DIGITS significant digits (`quantizeForHash`): the server (Node)
 * and the browsers run different JavaScript engines whose Math.pow / exp / log may differ in the last bit, so a replica
 * that replays the same commands is equal in every decision but not always bit-identical. The hash detects real
 * divergence (anything beyond that precision); the server snapshot then replaces the replica. Strings are
 * compared exactly; the rng streams (32-bit integers) are compared at that precision, which still catches any divergence of
 * a stream (its next draws differ completely).
 */
import { serialize } from '../sim/serialize';
import type { GameState } from '../sim/types';

export const HASH_SIGNIFICANT_DIGITS = 9;

export function hashText(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * Every number literal of a JSON text at HASH_SIGNIFICANT_DIGITS significant digits (|x| < 1e-9 → 0). All literals,
 * integers included: a last-bit difference can print one value as "116735629683156" and the other as
 * "116735629683156.03". Digits inside strings are rewritten the same way on both sides, so equality is unaffected.
 */
export function quantizeForHash(text: string): string {
  return text.replace(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (m) => {
    const v = Number(m);
    return Math.abs(v) < 1e-9 ? '0' : v.toPrecision(HASH_SIGNIFICANT_DIGITS);
  });
}

export const stateHash = (state: GameState): string => hashText(quantizeForHash(serialize(state)));
