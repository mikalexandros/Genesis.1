/**
 * The world-map layer of the home world: which territory every point of the globe belongs to,
 * and how each territory is drawn right now.
 *
 *   id texture     equirectangular, R8, nearest. Territory index + 1 per texel (0 = none). Rasterised
 *                  ONCE from the Natural Earth map when the territories are set (core/worldMap.ts);
 *                  the CPU copy answers picking.
 *   data texture   256 × 2 RGBA8, one texel per territory, re-uploaded when the overlay changes:
 *                  row 0  rgb fill colour (sRGB), a fill opacity
 *                  row 1  r selected, g hovered, b owner index (borders are drawn between owners)
 *
 * The surface shader of the map body's hero view samples both (glsl/surface.ts, HAS_GEO). Nothing is
 * re-rasterised when the map mode or the data change.
 */
import * as THREE from 'three';
import type { BodyId } from '@/sim/types';
import { decodeTopology, rasterizeTerritories, territoryAt, type TerritoryKey, type TerritoryRaster } from '@/core/worldMap';
import type { MapOverlay } from '../api';

const DATA_WIDTH = 256;
const ID_WIDTH = 4096;
const ID_HEIGHT = 2048;
const MAP_URL = 'assets/world/countries-50m.json';

type U<T> = { value: T };

export interface MapUniforms {
  uGeoIds: U<THREE.Texture>;
  uGeoData: U<THREE.Texture>;
  /** x fill strength 0..1 (0 = layer off), y border strength, z / w id texture size. */
  uGeoParams: U<THREE.Vector4>;
}

function idTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

export class MapLayer {
  /** The body that carries the map (the home world), or null. */
  bodyId: BodyId | null = null;
  /** CPU copy of the id texture, once baked. */
  raster: TerritoryRaster | null = null;
  /** True while the map is being fetched / rasterised. */
  loading = false;
  /** Milliseconds the last decode + rasterisation took (for tools). */
  bakeMs = 0;
  /** True when territories may be picked. */
  interactive = false;
  /** 0..1 how strongly the overlay is shown; the planet view thins its clouds by it. */
  strength = 0;

  readonly uniforms: MapUniforms;
  private readonly data = new Uint8Array(DATA_WIDTH * 2 * 4);
  private readonly dataTexture: THREE.DataTexture;
  private readonly blank: THREE.DataTexture;
  private ids: THREE.DataTexture | null = null;
  private keySignature = '';
  private count = 0;
  private overlay: MapOverlay | null = null;
  private generation = 0;
  private disposed = false;

  constructor(private readonly assetBase: string) {
    this.blank = idTexture(new Uint8Array(1), 1, 1);
    this.dataTexture = new THREE.DataTexture(this.data, DATA_WIDTH, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.dataTexture.magFilter = this.dataTexture.minFilter = THREE.NearestFilter;
    this.dataTexture.generateMipmaps = false;
    this.dataTexture.colorSpace = THREE.NoColorSpace;
    this.dataTexture.needsUpdate = true;
    this.uniforms = {
      uGeoIds: { value: this.blank },
      uGeoData: { value: this.dataTexture },
      uGeoParams: { value: new THREE.Vector4(0, 0, 1, 1) },
    };
  }

  /**
   * Declare which body carries the map and its territories (index = position in `keys`).
   * Returns true when the body changed (hero views must be rebuilt to pick the layer up).
   * The map is fetched and rasterised only when the list of territories actually differs.
   */
  setTerritories(bodyId: BodyId | null, keys: readonly TerritoryKey[]): boolean {
    const bodyChanged = bodyId !== this.bodyId;
    this.bodyId = bodyId;
    const signature = bodyId === null ? '' : keys.map((k) => `${k.featureId ?? ''}|${k.featureName}`).join(';');
    if (signature === this.keySignature) return bodyChanged;
    this.keySignature = signature;
    this.count = keys.length;
    this.generation++;
    this.raster = null;
    this.uniforms.uGeoIds.value = this.blank;
    this.ids?.dispose();
    this.ids = null;
    this.apply();
    if (bodyId !== null && keys.length > 0) void this.load(keys.map((k) => ({ featureId: k.featureId, featureName: k.featureName })), this.generation);
    return bodyChanged;
  }

  private async load(keys: TerritoryKey[], generation: number): Promise<void> {
    this.loading = true;
    try {
      const res = await fetch(`${this.assetBase}${MAP_URL}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const topology: unknown = await res.json();
      // Let the frame that delivered the file finish before the synchronous part.
      await new Promise((r) => setTimeout(r, 0));
      if (generation !== this.generation || this.disposed) return;
      const t0 = performance.now();
      const raster = rasterizeTerritories(decodeTopology(topology), keys, ID_WIDTH, ID_HEIGHT);
      this.bakeMs = performance.now() - t0;
      this.raster = raster;
      this.ids = idTexture(raster.ids, raster.width, raster.height);
      this.uniforms.uGeoIds.value = this.ids;
      this.apply();
    } catch (err) {
      console.warn('[genesis/render] the world map could not be loaded; map modes are unavailable', err);
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  /** Replace what the layer shows (null = nothing). One small texture upload. */
  setOverlay(overlay: MapOverlay | null): void {
    this.overlay = overlay;
    this.apply();
  }

  private apply(): void {
    const o = this.overlay;
    const d = this.data;
    const n = Math.min(this.count, DATA_WIDTH - 1);
    d.fill(0);
    let any = false;
    if (o && this.raster) {
      for (let i = 0; i < n; i++) {
        // Texel i + 1: texel 0 is "no territory".
        const p = (i + 1) * 4;
        const q = p + DATA_WIDTH * 4;
        d[p] = o.colors[i * 4] ?? 0;
        d[p + 1] = o.colors[i * 4 + 1] ?? 0;
        d[p + 2] = o.colors[i * 4 + 2] ?? 0;
        d[p + 3] = o.colors[i * 4 + 3] ?? 0;
        d[q] = o.selected[i] ? 255 : 0;
        d[q + 1] = o.hovered[i] ? 255 : 0;
        d[q + 2] = o.owners[i] ?? 0;
        if (d[p + 3] > 0 || d[q] > 0 || d[q + 1] > 0) any = true;
      }
    }
    this.dataTexture.needsUpdate = true;
    const on = any && o !== null;
    this.interactive = on && o.interactive;
    this.strength = on ? o.cloudFade : 0;
    this.uniforms.uGeoParams.value.set(on ? 1 : 0, on ? o.borders : 0, this.raster?.width ?? 1, this.raster?.height ?? 1);
  }

  /** Territory index at a latitude / longitude, or -1 (also while the map is not baked). */
  territoryAt(latDeg: number, lonDeg: number): number {
    return this.raster ? territoryAt(this.raster, latDeg, lonDeg) : -1;
  }

  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.ids?.dispose();
    this.blank.dispose();
    this.dataTexture.dispose();
  }
}
