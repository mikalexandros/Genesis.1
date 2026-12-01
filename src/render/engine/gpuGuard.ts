/**
 * Remembers that the GPU lost the WebGL context (a driver reset / GPU process crash, typically from running out of
 * video memory or a frame taking too long). 'auto' quality then starts below the level that crashed, on this page
 * load after the context comes back and on later visits, so the player is not sent back into the same crash.
 */
import type { QualityLevel } from '../api';
import { lowerQuality } from './quality';

const KEY = 'genesis.gpu.cap.v1';
const ORDER: readonly QualityLevel[] = ['low', 'medium', 'high', 'ultra'];

/** Highest level 'auto' may pick after an earlier context loss, or null when none was recorded. */
export function crashCap(): QualityLevel | null {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return v && (ORDER as readonly string[]).includes(v) ? (v as QualityLevel) : null;
  } catch {
    return null;
  }
}

/** Record a context loss while rendering at `level`; returns the new cap (one level below, never above an older cap). */
export function recordContextLoss(level: QualityLevel): QualityLevel {
  const cap = capLevel(lowerQuality(level), crashCap());
  try {
    globalThis.localStorage?.setItem(KEY, cap);
  } catch { /* storage unavailable: the cap still applies to this page load */ }
  return cap;
}

/** `level`, lowered to `cap` when that is lower. */
export function capLevel(level: QualityLevel, cap: QualityLevel | null): QualityLevel {
  return cap && ORDER.indexOf(cap) < ORDER.indexOf(level) ? cap : level;
}
