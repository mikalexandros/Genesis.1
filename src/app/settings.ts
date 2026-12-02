import type { QualityPreference } from '@/render/api';

export interface Settings {
  /** Phase 7: 'auto' allowed (renderer picks the level; see RenderHost.qualityInfo). */
  quality: QualityPreference;
  /** Phase 7: final tone-mapping operator of the 3D view. */
  toneMapping: 'aces' | 'agx';
  /** Pause automatically when a major discovery / event is shown. */
  pauseOnMajorEvent: boolean;
  /** Real seconds between autosaves; 0 disables autosave. */
  autosaveSec: number;
  /** 0..1 */
  masterVolume: number;
  /** UI scale multiplier (0.85 .. 1.3). */
  uiScale: number;
  showLabels: boolean;
}

const KEY = 'genesis.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto',
  toneMapping: 'aces',
  pauseOnMajorEvent: true,
  autosaveSec: 90,
  masterVolume: 0.6,
  uiScale: 1,
  showLabels: true,
};

/** URL overrides (used by tests and for troubleshooting): ?quality=low */
function urlOverrides(): Partial<Settings> {
  const out: Partial<Settings> = {};
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '').get('quality');
    if (q === 'auto' || q === 'low' || q === 'medium' || q === 'high' || q === 'ultra') out.quality = q;
    const t = new URLSearchParams(globalThis.location?.search ?? '').get('tone');
    if (t === 'aces' || t === 'agx') out.toneMapping = t;
  } catch { /* ignore */ }
  return out;
}

export function loadSettings(): Settings {
  let stored: Partial<Settings> = {};
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) stored = JSON.parse(raw) as Partial<Settings>;
  } catch { /* storage unavailable */ }
  return { ...DEFAULT_SETTINGS, ...stored, ...urlOverrides() };
}

/**
 * After the GPU was reset under the game: drop a quality level picked by hand back to 'auto' (which then stays on
 * low, see noteGpuReset), so the next start does not crash at the same level again.
 */
export function resetStoredQuality(): void {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as Partial<Settings>;
    if (stored.quality && stored.quality !== 'auto' && stored.quality !== 'low') {
      stored.quality = 'auto';
      globalThis.localStorage?.setItem(KEY, JSON.stringify(stored));
    }
  } catch { /* storage unavailable */ }
}

export function storeSettings(s: Settings): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
  } catch { /* storage unavailable */ }
}
