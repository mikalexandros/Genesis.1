/**
 * Earth source maps: loading (off the main thread), and the one-off "prep" passes that turn them
 * into mip-mapped equirect pyramids the cube bakes sample from (see glsl/bakeEarth.ts).
 *
 * Shared and reference-counted per renderer: a hero view and a low-detail view of Earth use the
 * same prepared data, and it is freed when the last bake that needs it has finished.
 */
import * as THREE from 'three';
import type { RenderContext } from '../../internal';
import { EARTH_PREP_AUX_FRAG, EARTH_PREP_LAND_FRAG, EARTH_PREP_MASKS_FRAG } from '../glsl/bakeEarth';
import { BAKE_WAIT, bake2DPass, bakeDeviceFor, create2DTarget, createBakeMaterial, type BakeJob } from './baker';

export interface EarthMaps {
  /** r water, g snow, b ocean brightness * water, a city lights. Mip-mapped, repeats in longitude. */
  masks: THREE.Texture;
  /** Premultiplied ice-free land colour pyramid (sRGB storage). */
  land: THREE.Texture;
  /** r lake, g rivers, b roughness. */
  aux: THREE.Texture;
  /** Elevation, 0..1 = 0..6375 m. */
  elev: THREE.Texture;
  masksSize: THREE.Vector2;
  auxSize: THREE.Vector2;
}

export type EarthAssetState = 'loading' | 'preparing' | 'ready' | 'failed';

const FILES = { albedo: 'albedo.jpg', elevation: 'elevation.png', water: 'water.png', night: 'night.jpg' } as const;

type Loaded = ImageBitmap | HTMLImageElement;

async function loadImage(url: string): Promise<Loaded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const loader = new THREE.ImageBitmapLoader();
      loader.setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      return await loader.loadAsync(url);
    } catch {
      /* fall through to <img> decoding */
    }
  }
  return new THREE.ImageLoader().loadAsync(url);
}

function makeTexture(image: Loaded, srgb: boolean, mipmaps: boolean): THREE.Texture {
  const t = new THREE.Texture(image as unknown as HTMLImageElement);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.flipY = false;                       // rows stay in file order: v = 0 is the north edge
  t.premultiplyAlpha = false;
  t.wrapS = THREE.RepeatWrapping;        // seamless across the +-180 degree meridian
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = mipmaps;
  t.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

function disposeTexture(t: THREE.Texture | null): void {
  if (!t) return;
  const img = t.image as { close?: () => void } | null;
  t.dispose();
  img?.close?.();
}

export class EarthAssets {
  state: EarthAssetState = 'loading';
  maps: EarthMaps | null = null;
  private refs = 0;
  private job: BakeJob | null = null;
  private raw: THREE.Texture[] = [];
  private targets: THREE.WebGLRenderTarget[] = [];
  private disposed = false;

  constructor(private readonly renderer: THREE.WebGLRenderer, base: string, private readonly onGone: () => void) {
    const dir = `${base}assets/earth/`;
    Promise.all([loadImage(dir + FILES.albedo), loadImage(dir + FILES.night), loadImage(dir + FILES.water), loadImage(dir + FILES.elevation)])
      .then(([albedo, night, water, elev]) => {
        if (this.disposed) {
          for (const i of [albedo, night, water, elev]) (i as { close?: () => void }).close?.();
          return;
        }
        const sources = {
          albedo: makeTexture(albedo, true, false),
          night: makeTexture(night, false, false),
          water: makeTexture(water, false, false),
          elev: makeTexture(elev, false, true),
        };
        this.raw = Object.values(sources);
        this.job = this.prepare(sources);
        this.state = 'preparing';
      })
      .catch((err: unknown) => {
        console.warn('[planet] Earth source maps could not be loaded - falling back to a procedural surface.', err);
        this.state = 'failed';
      });
  }

  retain(): this {
    this.refs++;
    return this;
  }

  release(): void {
    if (--this.refs > 0) return;
    this.disposed = true;
    for (const t of this.raw) disposeTexture(t);
    for (const t of this.targets) t.dispose();
    this.raw = [];
    this.targets = [];
    this.maps = null;
    this.onGone();
  }

  /**
   * Bake-job fragment: yields until the prepared maps are usable. Several bakes may drive it at
   * once; each call advances the shared prep job by one step.
   */
  *whenReady(): BakeJob {
    while (this.state === 'loading' || this.state === 'preparing') {
      if (this.state === 'loading' || !this.job) {
        yield BAKE_WAIT;
        continue;
      }
      const r = this.job.next();
      if (r.done) break;
      yield r.value;
    }
  }

  private *prepare(raw: { albedo: THREE.Texture; night: THREE.Texture; water: THREE.Texture; elev: THREE.Texture }): BakeJob {
    const r = this.renderer;
    const dev = bakeDeviceFor(r);
    // Upload one source per step so no single frame pays for all the texture uploads.
    for (const t of [raw.albedo, raw.night, raw.water, raw.elev]) {
      r.initTexture(t);
      yield 2.0e6;
    }
    const size = (t: THREE.Texture) => {
      const i = t.image as { width: number; height: number };
      return new THREE.Vector2(i.width, i.height);
    };
    const full = size(raw.albedo);
    const elevSize = size(raw.elev);
    const waterSize = size(raw.water);
    const invFull = new THREE.Vector2(1 / full.x, 1 / full.y);

    const masks = create2DTarget(full.x, full.y, { mipmaps: true, wrapS: THREE.RepeatWrapping });
    const land = create2DTarget(full.x, full.y, { mipmaps: true, srgb: true, wrapS: THREE.RepeatWrapping });
    const aux = create2DTarget(elevSize.x, elevSize.y, { mipmaps: true, wrapS: THREE.RepeatWrapping });
    this.targets.push(masks, land, aux);

    const mMasks = createBakeMaterial(EARTH_PREP_MASKS_FRAG, {
      uAlbedo: { value: raw.albedo }, uWater: { value: raw.water }, uElev: { value: raw.elev }, uNight: { value: raw.night },
      uInvRes: { value: invFull }, uWaterSize: { value: waterSize },
    });
    yield* dev.compile(mMasks);
    yield* bake2DPass(dev, masks, mMasks, { weight: 1.0 });

    const mLand = createBakeMaterial(EARTH_PREP_LAND_FRAG, {
      uAlbedo: { value: raw.albedo }, uMasks: { value: masks.texture }, uInvRes: { value: invFull },
    });
    yield* dev.compile(mLand);
    yield* bake2DPass(dev, land, mLand, { weight: 0.5 });

    const mAux = createBakeMaterial(EARTH_PREP_AUX_FRAG, {
      uMasks: { value: masks.texture }, uWater: { value: raw.water }, uElev: { value: raw.elev },
      uInvRes: { value: new THREE.Vector2(1 / elevSize.x, 1 / elevSize.y) }, uWaterSize: { value: waterSize },
    });
    yield* dev.compile(mAux);
    yield* bake2DPass(dev, aux, mAux, { weight: 1.0 });

    mMasks.dispose();
    mLand.dispose();
    mAux.dispose();
    // The colour, night and water sources are now folded into the pyramids.
    disposeTexture(raw.albedo);
    disposeTexture(raw.night);
    disposeTexture(raw.water);
    this.raw = [raw.elev];

    this.maps = { masks: masks.texture, land: land.texture, aux: aux.texture, elev: raw.elev, masksSize: full, auxSize: elevSize };
    this.state = 'ready';
    this.job = null;
  }
}

const cache = new WeakMap<THREE.WebGLRenderer, EarthAssets>();

/** Acquire the shared Earth assets for this renderer (starts loading on first use). Call `release()` when done. */
export function acquireEarthAssets(ctx: RenderContext): EarthAssets {
  let a = cache.get(ctx.renderer);
  if (!a) {
    const renderer = ctx.renderer;
    a = new EarthAssets(renderer, ctx.assetBase, () => cache.delete(renderer));
    cache.set(renderer, a);
  }
  return a.retain();
}
