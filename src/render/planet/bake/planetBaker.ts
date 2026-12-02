/**
 * Orchestrates the bakes of one planet view: placeholder -> coarse set (at once) -> full-size set
 * (time-sliced), swapping each map in as soon as it is complete.
 *
 *   A  colour (sRGB) + vegetation          B  normal offset + emissive mask
 *   C  height, ice margin, inland water, lava field        clouds  coverage gradient + coverage
 */
import * as THREE from 'three';
import type { BodyDescriptor } from '@/sim/types';
import type { PlanetDetail, RenderContext } from '../../internal';
import type { GasRecipe, PlanetLook, SolidRecipe } from '../look';
import { DERIVE_B_FRAG, DERIVE_C_FRAG, EARTH_COLOR_FRAG, EARTH_FIELDS_FRAG } from '../glsl/bakeEarth';
import { FLAT_COLOR_FRAG, GAS_COLOR_FRAG, SOLID_COLOR_FRAG, SOLID_FIELDS_FRAG } from '../glsl/bakeProcedural';
import { CLOUD_FIELD_FRAG, CLOUD_PACK_FRAG } from '../glsl/clouds';
import {
  bakeCubePass, bakeDeviceFor, createBakeMaterial, createCubeTarget, runBake, runBakeNow,
  type BakeDevice, type BakeJob,
} from './baker';
import { acquireEarthAssets, type EarthAssets } from './earthAssets';

export interface BakedMaps {
  a: THREE.Texture;
  b: THREE.Texture;
  c: THREE.Texture;
  clouds: THREE.Texture | null;
}

type MapKey = 'a' | 'b' | 'c' | 'clouds';

interface Sizes {
  maps: number;
  clouds: number;
  /** Supersampling factor of the synthesis passes. */
  ss: number;
}

function sizesFor(ctx: RenderContext, detail: PlanetDetail): { coarse: Sizes | null; full: Sizes } {
  const max = ctx.renderer.capabilities.maxCubemapSize;
  const cap = (n: number) => Math.min(n, max);
  const hw = !!ctx.hardwareGpu;
  if (detail === 'low') {
    const n = hw ? 256 : ctx.quality === 'low' ? 128 : ctx.quality === 'medium' ? 192 : 256;
    return { coarse: null, full: { maps: n, clouds: 128, ss: 1 } };
  }
  // A hardware GPU gets one step sharper maps at every level (same shaders and the same SS define, only larger
  // targets, so nothing new to compile; the full bake stays time-sliced). Software WebGL keeps the small sizes.
  const full: Sizes =
    ctx.quality === 'low' ? (hw ? { maps: 1024, clouds: 1024, ss: 1 } : { maps: 512, clouds: 512, ss: 1 })
    : ctx.quality === 'medium' ? (hw ? { maps: 2048, clouds: 1024, ss: 1 } : { maps: 1024, clouds: 1024, ss: 1 })
    : ctx.quality === 'high' ? (hw ? { maps: 2048, clouds: 2048, ss: 1 } : { maps: 2048, clouds: 1024, ss: 1 })
    : { maps: 2048, clouds: 2048, ss: 2 };
  return { coarse: { maps: 128, clouds: 128, ss: 1 }, full: { maps: cap(full.maps), clouds: cap(full.clouds), ss: full.ss } };
}

/* 8-bit encodings mirrored from glsl/encoding.ts for placeholder clears. */
function encodeHeight(km: number): number {
  return (128 + 127 * Math.sign(km) * (Math.log(1 + Math.min(Math.abs(km), 25) * 10) / 5.5255)) / 255;
}
function encodeMargin(c: number): number {
  return (128 + 127 * Math.sign(c) * (Math.log(1 + Math.min(Math.abs(c), 40) * 0.5) / 3.0445)) / 255;
}

const v3 = (c: readonly [number, number, number]) => new THREE.Vector3(c[0], c[1], c[2]);

export class PlanetBaker {
  readonly maps: BakedMaps;
  /** True once every full-size map is in place. */
  ready = false;
  private readonly dev: BakeDevice;
  private readonly owned = new Map<MapKey, THREE.WebGLCubeRenderTarget>();
  private readonly transient = new Set<{ dispose(): void }>();
  private earth: EarthAssets | null = null;
  private coarseJob: BakeJob | null;
  private fullJob: BakeJob | null;
  private disposed = false;

  constructor(
    private readonly ctx: RenderContext,
    private readonly body: BodyDescriptor,
    private readonly look: PlanetLook,
    private readonly detail: PlanetDetail,
  ) {
    this.dev = bakeDeviceFor(ctx.renderer);
    const sizes = sizesFor(ctx, detail);
    if (look.source === 'earth') this.earth = acquireEarthAssets(ctx);

    // Placeholders: a plain body of the right mean colour until the first bake lands.
    const first = look.source === 'flat' ? { maps: 8, clouds: 8, ss: 1 } : sizes.coarse ?? { maps: 16, clouds: 16, ss: 1 };
    const pa = this.target(first.maps, true);
    const pb = this.target(first.maps, false);
    const pc = this.target(first.maps, false);
    this.owned.set('a', pa).set('b', pb).set('c', pc);
    const [r, g, b] = look.placeholder;
    this.dev.clearCube(pa, new THREE.Color(r, g, b), 0);
    this.dev.clearCube(pb, new THREE.Color(127 / 255, 127 / 255, 127 / 255), 0);
    const sea = look.surface.ocean > 0 && body.surface.waterCoverage > 0.4;
    this.dev.clearCube(pc, new THREE.Color(encodeHeight(sea ? -3 : 1), encodeMargin(-25), 0), 0.2);
    let clouds: THREE.Texture | null = null;
    if (look.clouds) {
      const pcl = this.target(first.clouds, false);
      this.owned.set('clouds', pcl);
      this.dev.clearCube(pcl, new THREE.Color(0.5, 0.5, 0.5), 0.25);
      clouds = pcl.texture;
    }
    this.maps = { a: pa.texture, b: pb.texture, c: pc.texture, clouds };

    if (look.source === 'flat') {
      // Knowledge-limited body: one colour; a single tiny pass (it also builds the mip chain).
      this.coarseJob = this.bakeFlat(first.maps);
      this.fullJob = null;
      return;
    }
    this.coarseJob = sizes.coarse ? this.bakeSet(sizes.coarse) : null;
    this.fullJob = this.bakeSet(sizes.full);
  }

  /** Advance the bake; call once per frame. */
  update(): void {
    if (this.disposed || this.ready) return;
    if (this.coarseJob) {
      // The coarse set is tiny: run it to completion immediately (it only waits for downloads / compiles).
      if (!runBakeNow(this.coarseJob)) return;
      this.coarseJob = null;
    }
    if (!this.fullJob) {
      this.ready = true;
      return;
    }
    if (this.fullJob && runBake(this.fullJob)) {
      this.fullJob = null;
      this.ready = true;
      this.earth?.release();
      this.earth = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.coarseJob = null;
    this.fullJob = null;
    for (const t of this.owned.values()) t.dispose();
    this.owned.clear();
    for (const t of this.transient) t.dispose();
    this.transient.clear();
    this.earth?.release();
    this.earth = null;
  }

  /* ---------------------------------------------------------------- internals */

  private anisotropy(): number {
    return Math.min(this.detail === 'hero' ? 8 : 2, this.ctx.renderer.capabilities.getMaxAnisotropy());
  }

  /** Create a final (mip-mapped RGBA8) cube target; `publish` puts it in service once it is baked. */
  private target(size: number, srgb: boolean): THREE.WebGLCubeRenderTarget {
    const rt = createCubeTarget(size, { srgb, mipmaps: true, anisotropy: this.anisotropy() });
    // Allocate now so placeholder clears and later passes hit an initialised target.
    this.ctx.renderer.initRenderTarget(rt);
    return rt;
  }

  private publish(key: MapKey, rt: THREE.WebGLCubeRenderTarget): void {
    const prev = this.owned.get(key);
    this.owned.set(key, rt);
    if (this.maps) this.maps[key] = rt.texture;
    prev?.dispose();
  }

  private scratch<T extends { dispose(): void }>(x: T): T {
    this.transient.add(x);
    return x;
  }
  private free(x: { dispose(): void }): void {
    x.dispose();
    this.transient.delete(x);
  }

  private *bakeSet(sizes: Sizes): BakeJob {
    let source = this.look.source;
    if (source === 'earth') {
      yield* this.earth!.whenReady();
      if (this.earth!.state !== 'ready') source = this.look.recipe.kind === 'gas' ? 'gas' : 'solid';
    }
    if (source === 'gas') yield* this.bakeGas(sizes, this.look.recipe as GasRecipe);
    else yield* this.bakeSolid(sizes, source === 'earth');
    if (this.look.clouds) yield* this.bakeClouds(sizes);
  }

  /** One colour on every face (knowledge-limited bodies). */
  private *bakeFlat(size: number): BakeJob {
    const [r, g, b] = this.look.placeholder;
    const m = this.scratch(createBakeMaterial(FLAT_COLOR_FRAG, { ...this.faceUniforms(), uColor: { value: new THREE.Vector3(r, g, b) } }));
    yield* this.dev.compile(m);
    const ta = this.target(size, true);
    this.transient.add(ta);
    yield* bakeCubePass(this.dev, ta, m, { weight: 0.1 });
    this.transient.delete(ta);
    this.publish('a', ta);
    this.free(m);
  }

  private faceUniforms(): Record<string, THREE.IUniform> {
    return { uFace: { value: 0 }, uInvSize: { value: 1 } };
  }

  /** Solid bodies (Earth or procedural): fields -> C, A, B. */
  private *bakeSolid(sizes: Sizes, earth: boolean): BakeJob {
    const dev = this.dev;
    const size = sizes.maps;
    const ss = sizes.ss;
    const fields = this.scratch(createCubeTarget(size, { float: true }));
    const recipe = this.look.recipe.kind === 'solid' ? this.look.recipe : null;

    // --- stage 1: fields
    let mFields: THREE.RawShaderMaterial;
    let mColor: THREE.RawShaderMaterial;
    let relief: number;
    if (earth) {
      const maps = this.earth!.maps!;
      mFields = this.scratch(createBakeMaterial(EARTH_FIELDS_FRAG, {
        ...this.faceUniforms(),
        uMasks: { value: maps.masks }, uAux: { value: maps.aux }, uElev: { value: maps.elev },
        uMasksSize: { value: maps.masksSize }, uAuxSize: { value: maps.auxSize },
      }, { SS: ss }));
      mColor = this.scratch(createBakeMaterial(EARTH_COLOR_FRAG, {
        ...this.faceUniforms(),
        uLand: { value: maps.land }, uMasks: { value: maps.masks }, uFields: { value: fields.texture },
        uMasksSize: { value: maps.masksSize },
      }, { SS: ss }));
      relief = 4.0;
    } else {
      const r = recipe as SolidRecipe;
      const terrain = this.solidUniforms(r);
      mFields = this.scratch(createBakeMaterial(SOLID_FIELDS_FRAG, { ...this.faceUniforms(), ...terrain }, { SS: ss }));
      mColor = this.scratch(createBakeMaterial(SOLID_COLOR_FRAG, {
        ...this.faceUniforms(), ...terrain,
        uFields: { value: fields.texture },
        uColorLow: { value: v3(r.colorLow) }, uColorMid: { value: v3(r.colorMid) }, uColorHigh: { value: v3(r.colorHigh) },
        uColorAlt: { value: v3(r.colorAlt) }, uColorVegA: { value: v3(r.colorVegA) }, uColorVegB: { value: v3(r.colorVegB) },
        uVegAmount: { value: r.vegAmount },
        uColorExtra: { value: v3(r.colorExtra) },
      }));
      relief = r.reliefExaggeration;
    }
    yield* dev.compile(mFields);
    yield* bakeCubePass(dev, fields, mFields, { weight: (earth ? 2.5 : 5) * ss * ss, maxTile: 512 });

    // --- stage 2: C (encoded fields)
    const mC = this.scratch(createBakeMaterial(DERIVE_C_FRAG, { ...this.faceUniforms(), uFields: { value: fields.texture } }));
    yield* dev.compile(mC);
    const tc = this.target(size, false);
    this.transient.add(tc);
    yield* bakeCubePass(dev, tc, mC, { weight: 0.3 });
    this.transient.delete(tc);
    this.publish('c', tc);

    // --- A (colour)
    yield* dev.compile(mColor);
    const ta = this.target(size, true);
    this.transient.add(ta);
    yield* bakeCubePass(dev, ta, mColor, { weight: (earth ? 3 : 2.5) * (earth ? ss * ss : 1), maxTile: 512 });
    this.transient.delete(ta);
    this.publish('a', ta);

    // --- B (normals + emissive)
    const bUniforms: Record<string, THREE.IUniform> = {
      ...this.faceUniforms(),
      uFields: { value: fields.texture },
      uRelief: { value: relief / this.body.radiusKm },
      uSeaFloorKm: { value: this.look.surface.ocean > 0 ? -0.03 : -1e3 },
    };
    const bDefines: Record<string, string | number> = {};
    if (earth) {
      const maps = this.earth!.maps!;
      bUniforms.uMasks = { value: maps.masks };
      bUniforms.uMasksSize = { value: maps.masksSize };
      bDefines.EARTH_LIGHTS = 1;
    } else if (this.look.surface.settlements && !this.look.surface.gas) {
      // Phase 5: settlement-potential mask for alien city lights / ruins (see DERIVE_B_FRAG).
      bUniforms.uSeed = { value: ((this.look.recipe as SolidRecipe).seed ?? 0) >>> 0 };
      bUniforms.uRadiusKm = { value: this.body.radiusKm };
      bDefines.PROC_SETTLEMENTS = 1;
    }
    const mB = this.scratch(createBakeMaterial(DERIVE_B_FRAG, bUniforms, bDefines));
    yield* dev.compile(mB);
    const tb = this.target(size, false);
    this.transient.add(tb);
    yield* bakeCubePass(dev, tb, mB, { weight: 1.0 });
    this.transient.delete(tb);
    this.publish('b', tb);

    this.free(mFields);
    this.free(mColor);
    this.free(mC);
    this.free(mB);
    this.free(fields);
  }

  private solidUniforms(r: SolidRecipe): Record<string, THREE.IUniform> {
    return {
      uSeed: { value: r.seed },
      uStyle: { value: r.style },
      uTerrain: { value: new THREE.Vector4(r.continentFreq, r.continentAmpKm, r.mountainAmpKm, r.warp) },
      uTerrain2: { value: new THREE.Vector4(r.seaLevelKm, r.craterDensity, r.craterDepthKm, r.mariaAmount) },
      uClimate: { value: new THREE.Vector4(r.iceEdge, r.tempGradient, r.lapse, r.landmarks) },
      uRadiusKm: { value: this.body.radiusKm },
      uCover: { value: new THREE.Vector4(...r.cover) },
      uBiome: { value: new THREE.Vector4(...r.biome) },
      uFeatures: { value: new THREE.Vector4(...r.features) },
    };
  }

  /** Cloud-deck bodies: colour map only. */
  private *bakeGas(sizes: Sizes, r: GasRecipe): BakeJob {
    const dev = this.dev;
    const m = this.scratch(createBakeMaterial(GAS_COLOR_FRAG, {
      ...this.faceUniforms(),
      uSeed: { value: r.seed },
      uStyle: { value: r.style },
      uPal: { value: r.palette.map(v3) },
      uBands: { value: new THREE.Vector4(r.bands, r.contrast, r.turbulence, r.storms) },
      uSpot: { value: new THREE.Vector4(r.spot[0], r.spot[1], r.spot[2], r.spot[3]) },
      uJovian: { value: r.jovian },
    }, { SS: sizes.ss }));
    yield* dev.compile(m);
    const ta = this.target(sizes.maps, true);
    this.transient.add(ta);
    yield* bakeCubePass(dev, ta, m, { weight: 4 * sizes.ss * sizes.ss, maxTile: 512 });
    this.transient.delete(ta);
    this.publish('a', ta);
    this.free(m);
  }

  private *bakeClouds(sizes: Sizes): BakeJob {
    const dev = this.dev;
    const c = this.look.clouds!;
    const size = sizes.clouds;
    const field = this.scratch(createCubeTarget(size, { float: true }));
    const mField = this.scratch(createBakeMaterial(CLOUD_FIELD_FRAG, {
      ...this.faceUniforms(),
      uSeed: { value: c.seed },
      uCyclones: { value: c.cyclones },
      uZonal: { value: c.zonal },
      uStreak: { value: c.streak },
    }));
    yield* dev.compile(mField);
    yield* bakeCubePass(dev, field, mField, { weight: 5, maxTile: 512 });
    const mPack = this.scratch(createBakeMaterial(CLOUD_PACK_FRAG, {
      ...this.faceUniforms(),
      uField: { value: field.texture },
      uGradScale: { value: 0.045 },
    }));
    yield* dev.compile(mPack);
    const tcl = this.target(size, false);
    this.transient.add(tcl);
    yield* bakeCubePass(dev, tcl, mPack, { weight: 0.8 });
    this.transient.delete(tcl);
    this.publish('clouds', tcl);
    this.free(mField);
    this.free(mPack);
    this.free(field);
  }
}
