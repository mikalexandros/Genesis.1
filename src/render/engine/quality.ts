import type { PostFxInfo, QualityLevel, QualityPreference } from '../api';

/** What a quality level means for the frame itself (planet/sky modules read `RenderContext.quality`). */
export interface QualitySettings {
  /** Upper bound on the device pixel ratio the 3D view is rendered at. */
  pixelRatioCap: number;
  /** Extra multiplier on the pixel ratio; below 1 renders under native resolution. */
  renderScale: number;
  /** MSAA samples of the HDR scene target; 0 disables multisampling. */
  msaaSamples: number;
  bloom: boolean;
  /** Bloom buffer size relative to the canvas size in CSS pixels (the bloom chain starts at half of that). */
  bloomScale: number;
  /** Phase 7: final tone-mapping operator. */
  toneMapping: 'aces' | 'agx';
  /** Phase 7: star diffraction / glare sprites (galaxy map; the star view keeps its own spikes). */
  glare: boolean;
}

export const QUALITY: Record<QualityLevel, QualitySettings> = {
  // 'low' keeps the HDR chain but blooms at quarter size and draws no glare sprites (software WebGL / e2e).
  low:    { pixelRatioCap: 1,    renderScale: 0.85, msaaSamples: 0, bloom: true, bloomScale: 0.25, toneMapping: 'aces', glare: false },
  medium: { pixelRatioCap: 1.25, renderScale: 1,    msaaSamples: 2, bloom: true, bloomScale: 0.75, toneMapping: 'aces', glare: true },
  high:   { pixelRatioCap: 2,    renderScale: 1,    msaaSamples: 4, bloom: true, bloomScale: 1, toneMapping: 'aces', glare: true },
  ultra:  { pixelRatioCap: 3,    renderScale: 1,    msaaSamples: 8, bloom: true, bloomScale: 1, toneMapping: 'aces', glare: true },
};

/**
 * hardwareGpu: a real (non-software) GPU. 'low' then renders at full resolution: its 0.85 render scale is for
 * software WebGL, and on a hardware GPU (e.g. 'low' after a driver reset) it only made planets look blurry.
 */
export function resolveQuality(level: QualityLevel, overrides?: Partial<QualitySettings>, hardwareGpu = false): QualitySettings {
  const hw: Partial<QualitySettings> = hardwareGpu && level === 'low' ? { renderScale: 1 } : {};
  return { ...QUALITY[level], ...hw, ...overrides };
}

/** True for a hardware GPU (not a software rasteriser, normal texture limits): planets may bake sharper maps. */
export function isHardwareGpu(probe?: DeviceProbe | null): boolean {
  return !!probe && probe.renderer !== '' && !SOFTWARE_GPU.test(probe.renderer) && probe.maxTextureSize >= 8192;
}

/** What 'auto' looks at (engine/engine.ts fills it from the WebGL context and the window). */
export interface DeviceProbe {
  /** UNMASKED_RENDERER_WEBGL (or RENDERER) string. */
  renderer: string;
  maxTextureSize: number;
  /** Canvas size in physical pixels at a pixel ratio of 1 × devicePixelRatio. */
  physicalPixels: number;
  /** Touch-first device (coarse pointer). */
  coarsePointer: boolean;
  hardwareConcurrency: number;
  /** The GPU was reset under this game recently (see noteGpuReset): start light. */
  recentGpuReset?: boolean;
}

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;
/** GPUs built into the processor (shared memory, a fraction of a discrete GPU's throughput). */
const INTEGRATED_GPU = /intel|\bradeon(\(tm\))? graphics|\bvega \d+ graphics|adreno|mali|powervr/i;
/** Names that mark a discrete GPU even when an integrated one is also named in the string. */
const DISCRETE_GPU = /nvidia|geforce|quadro|\brtx\b|\bgtx\b|radeon (rx|pro)|\barc a\d/i;

/**
 * Phase 7: the level 'auto' resolves to. Software rasterisers ⇒ 'low'; small GPUs / phones / very large screens on
 * modest machines ⇒ 'medium'; otherwise 'high' ('ultra' is never chosen automatically). The engine may step it down
 * later while frames stay slow (see Engine.adaptQuality).
 */
export function resolveAutoQuality(probe?: DeviceProbe | null): { level: QualityLevel; reason: string } {
  if (!probe) return { level: 'medium', reason: 'No GPU information yet: medium until the device is probed.' };
  if (SOFTWARE_GPU.test(probe.renderer)) return { level: 'low', reason: `Software rendering (${probe.renderer.slice(0, 48)}): low keeps it responsive.` };
  if (probe.recentGpuReset) return { level: 'low', reason: 'The graphics driver was reset while GENESIS ran recently: low keeps the GPU load small.' };
  if (probe.maxTextureSize < 8192) return { level: 'low', reason: `Small GPU (textures up to ${probe.maxTextureSize}px): low.` };
  if (probe.coarsePointer) return { level: 'medium', reason: 'Touch device: medium balances detail and battery.' };
  if (INTEGRATED_GPU.test(probe.renderer) && !DISCRETE_GPU.test(probe.renderer)) {
    return { level: 'medium', reason: `Integrated GPU (${probe.renderer.slice(0, 48)}): medium.` };
  }
  if (probe.physicalPixels > 6e6 && probe.hardwareConcurrency <= 4) return { level: 'medium', reason: 'Very large screen on a modest machine: medium.' };
  return { level: 'high', reason: `Hardware GPU (${probe.renderer.slice(0, 48)}): high.` };
}

/** One level below (auto step-down on slow frames). */
export function lowerQuality(level: QualityLevel): QualityLevel {
  return level === 'ultra' ? 'high' : level === 'high' ? 'medium' : 'low';
}

export function resolvePreference(q: QualityPreference, probe?: DeviceProbe | null): { level: QualityLevel; reason: string | null } {
  return q === 'auto' ? resolveAutoQuality(probe) : { level: q, reason: null };
}

/** Post-processing in use at a level (Phase 7 contract). */
export function postFxOf(s: QualitySettings, exposure = 1): PostFxInfo {
  return { toneMapping: s.toneMapping, exposure, bloom: s.bloom, glare: s.glare };
}

/* ------------------------------------------------------------------ GPU resets */

const RESET_KEY = 'genesis.gpuReset.v1';
/** How long a GPU reset keeps 'auto' on low. */
const RESET_MEMORY_MS = 24 * 3600 * 1000;

/** Remember that the WebGL context was lost (driver reset / GPU overload) so the next start is light. */
export function noteGpuReset(now = Date.now()): void {
  try {
    globalThis.localStorage?.setItem(RESET_KEY, String(now));
  } catch { /* storage unavailable */ }
}

/** True when a GPU reset was noted within the last week. */
export function recentGpuReset(now = Date.now()): boolean {
  try {
    const at = Number(globalThis.localStorage?.getItem(RESET_KEY) ?? NaN);
    return Number.isFinite(at) && now - at >= 0 && now - at < RESET_MEMORY_MS;
  } catch {
    return false;
  }
}
