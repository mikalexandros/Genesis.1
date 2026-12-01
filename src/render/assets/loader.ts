/**
 * Phase 8: cached, optional GLB loading (three's GLTFLoader). `getModel` never throws and never blocks: it returns a
 * clone of the loaded scene, or null while loading / after a failure / when quality forbids it (→ procedural fallback).
 * Render builder: call `preloadModels(ctx)` once per context, re-query `getModel` when `modelsVersion()` changes.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { RenderContext } from '../internal';
import { MODEL_ASSETS, modelAllowed, type ModelAssetId } from './registry';
import { buildModelData, type ModelData } from './modelData';

type Entry = { status: 'loading' } | { status: 'ready'; scene: THREE.Object3D } | { status: 'failed'; error: string };

const cache = new Map<string, Entry>();
let version = 0;
let loader: GLTFLoader | null = null;

/** Increments whenever a model finished loading (or failed): consumers rebuild their meshes then. */
export const modelsVersion = (): number => version;

function load(url: string): void {
  if (cache.has(url)) return;
  // No DOM (unit tests, workers without fetch): nothing to load from — the procedural fallbacks are used.
  if (typeof document === 'undefined' || typeof fetch !== 'function') {
    cache.set(url, { status: 'failed', error: 'no DOM' });
    return;
  }
  cache.set(url, { status: 'loading' });
  try {
    loader ??= new GLTFLoader();
    loader.load(
      url,
      (gltf) => { cache.set(url, { status: 'ready', scene: gltf.scene }); version++; },
      undefined,
      (err) => { cache.set(url, { status: 'failed', error: String((err as Error)?.message ?? err) }); version++; },
    );
  } catch (err) {
    cache.set(url, { status: 'failed', error: String((err as Error)?.message ?? err) });
    version++;
  }
}

const urlOf = (ctx: RenderContext, id: ModelAssetId): string => `${ctx.assetBase}models/${MODEL_ASSETS[id].file}`;

export function preloadModels(ctx: RenderContext, ids: readonly ModelAssetId[] = Object.keys(MODEL_ASSETS) as ModelAssetId[]): void {
  for (const id of ids) if (modelAllowed(id, ctx.quality)) load(urlOf(ctx, id));
}

/** A fresh clone (shares geometry and materials) or null → use MODEL_ASSETS[id].fallback. */
export function getModel(ctx: RenderContext, id: ModelAssetId): THREE.Object3D | null {
  if (!modelAllowed(id, ctx.quality)) return null;
  const url = urlOf(ctx, id);
  const e = cache.get(url);
  if (!e) {
    load(url);
    return null;
  }
  return e.status === 'ready' ? e.scene.clone(true) : null;
}

export function modelStatus(ctx: RenderContext, id: ModelAssetId): 'unloaded' | Entry['status'] {
  return cache.get(urlOf(ctx, id))?.status ?? 'unloaded';
}

const data = new Map<string, ModelData | null>();

/**
 * The model flattened for the instanced model shader (modelData.ts / modelBatch.ts), or null → procedural fallback
 * (still loading, failed, or quality below the asset's minQuality). Cached for the page; callers never dispose it.
 */
export function getModelData(ctx: RenderContext, id: ModelAssetId): ModelData | null {
  if (!modelAllowed(id, ctx.quality)) return null;
  const url = urlOf(ctx, id);
  const e = cache.get(url);
  if (!e) {
    load(url);
    return null;
  }
  if (e.status !== 'ready') return null;
  if (!data.has(url)) {
    let d: ModelData | null = null;
    try { d = buildModelData(e.scene); } catch { d = null; }
    data.set(url, d);
  }
  return data.get(url) ?? null;
}
