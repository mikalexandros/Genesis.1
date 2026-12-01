/**
 * Procedural species names from a seeded syllable grammar. Every species gets its own phoneme
 * inventory (a subset of consonants and vowels, chosen by how it communicates), then words of 2–3
 * syllables built from onset + vowel (+ coda) patterns. Clusters are limited so names stay pronounceable.
 */
import { nextFloat, nextInt, type RngState } from '../../core/rng';
import type { CommunicationMode } from '../types';

const ONSETS_SOFT = ['l', 'm', 'n', 'r', 'v', 's', 'sh', 'th', 'y', 'h', 'f', 'w'];
const ONSETS_HARD = ['k', 't', 'd', 'g', 'b', 'p', 'z', 'kr', 'tr', 'dr', 'gr', 'br', 'q', 'x'];
const ONSETS_CLICK = ['k\'', 't\'', 'q\'', 'tl', 'ts', 'ch'];
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'ae', 'ai', 'ei', 'ou', 'ia', 'y'];
const CODAS = ['n', 'r', 'l', 's', 'th', 'k', 'm', 'sh', 'x', 'nd', 'rn'];

function pickSome<T>(rng: RngState, list: readonly T[], n: number): T[] {
  const pool = [...list];
  const out: T[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(nextInt(rng, pool.length), 1)[0]);
  return out;
}

/** A pronounceable name (capitalised), 2–3 syllables. */
export function speciesName(rng: RngState, communication: CommunicationMode): string {
  const hard = communication === 'vibration' || communication === 'electric' || communication === 'chemical';
  const clicks = communication === 'sound' && nextFloat(rng) < 0.25;
  const onsets = [
    ...pickSome(rng, ONSETS_SOFT, hard ? 3 : 6),
    ...pickSome(rng, ONSETS_HARD, hard ? 6 : 3),
    ...(clicks ? pickSome(rng, ONSETS_CLICK, 2) : []),
  ];
  const vowels = pickSome(rng, VOWELS, 3 + nextInt(rng, 3));
  const codas = pickSome(rng, CODAS, 2 + nextInt(rng, 3));
  const syllables = 2 + (nextFloat(rng) < 0.4 ? 1 : 0);
  let word = '';
  for (let i = 0; i < syllables; i++) {
    const withOnset = i === 0 ? nextFloat(rng) < 0.85 : true;
    if (withOnset) word += onsets[nextInt(rng, onsets.length)];
    word += vowels[nextInt(rng, vowels.length)];
    // A coda only on the last syllable or before a soft onset, so consonant clusters stay short.
    if ((i === syllables - 1 && nextFloat(rng) < 0.6) || (i < syllables - 1 && nextFloat(rng) < 0.2)) word += codas[nextInt(rng, codas.length)];
  }
  // Avoid tripled letters.
  word = word.replace(/(.)\1\1+/g, '$1$1');
  return word.charAt(0).toUpperCase() + word.slice(1);
}
