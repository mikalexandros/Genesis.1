/**
 * GPU bake plumbing: full-screen passes rendered into cube faces / 2D targets / 3D slices,
 * cut into tiles so a bake can be spread over many frames, plus a global frame budget.
 *
 * A bake is a generator that renders one tile per step and yields the step's cost in
 * "weighted pixels" (pixels x shader weight). `runBake` advances generators while budget remains.
 */
import * as THREE from 'three';
import { BAKE_VERTEX, GLSL_PRECISION } from '../glsl/common';

/** Yield this from a bake generator to give up the rest of the frame (e.g. while images download). */
export const BAKE_WAIT = -1;

export type BakeJob = Generator<number, void, void>;

/* ------------------------------------------------------------------ frame budget */

const budget = {
  /** Weighted pixels per 60 Hz frame, shared by every planet view. */
  perFrame: 1.4e6,
  tokens: 0,
  last: -1,
};

/**
 * Change the global bake budget (weighted pixels per 60 Hz frame). Tools and tests pass a large
 * number to finish bakes quickly; the game keeps the default so baking never stalls a frame for long.
 */
export function setPlanetBakeBudget(weightedPixelsPerFrame: number): void {
  budget.perFrame = Math.max(1, weightedPixelsPerFrame);
  budget.tokens = Math.min(budget.tokens, budget.perFrame);
}

/** Advance a bake while the shared budget lasts. Returns true when the job has finished. */
export function runBake(job: BakeJob): boolean {
  const now = performance.now();
  if (budget.last < 0) budget.tokens = budget.perFrame;
  else budget.tokens = Math.min(budget.perFrame, budget.tokens + ((now - budget.last) / 16.67) * budget.perFrame);
  budget.last = now;
  while (budget.tokens > 0) {
    const r = job.next();
    if (r.done) return true;
    if (r.value < 0) return false;
    budget.tokens -= r.value;
  }
  return false;
}

/** Run a job to completion (or until it has to wait) ignoring the budget - for tiny coarse passes. */
export function runBakeNow(job: BakeJob): boolean {
  for (;;) {
    const r = job.next();
    if (r.done) return true;
    if (r.value < 0) return false;
  }
}

/* ------------------------------------------------------------------ render targets */

export interface CubeTargetOptions {
  /** Half-float RGBA (intermediate fields) instead of RGBA8. */
  float?: boolean;
  /** Store RGB sRGB-encoded (8-bit colour without banding in the darks). Alpha stays linear. */
  srgb?: boolean;
  mipmaps?: boolean;
  anisotropy?: number;
}

export function createCubeTarget(size: number, o: CubeTargetOptions = {}): THREE.WebGLCubeRenderTarget {
  const rt = new THREE.WebGLCubeRenderTarget(size, {
    format: THREE.RGBAFormat,
    type: o.float ? THREE.HalfFloatType : THREE.UnsignedByteType,
    colorSpace: o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    generateMipmaps: !!o.mipmaps,
    minFilter: o.mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    anisotropy: o.anisotropy ?? 1,
    depthBuffer: false,
    stencilBuffer: false,
  });
  // Mipmaps are generated once, after the last tile (see BakeDevice.draw), not after every tile.
  rt.texture.mipmapsAutoUpdate = false;
  return rt;
}

export function create2DTarget(width: number, height: number, o: { srgb?: boolean; mipmaps?: boolean; wrapS?: THREE.Wrapping } = {}): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    colorSpace: o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    generateMipmaps: !!o.mipmaps,
    minFilter: o.mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: o.wrapS ?? THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
  });
  rt.texture.mipmapsAutoUpdate = false;
  return rt;
}

/* ------------------------------------------------------------------ materials */

export function createBakeMaterial(fragment: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string | number> = {}): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: GLSL_PRECISION + BAKE_VERTEX,
    fragmentShader: fragment,
    uniforms,
    defines,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
}

/* ------------------------------------------------------------------ device */

export interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function tilesOf(width: number, height: number, maxTile: number): Tile[] {
  const out: Tile[] = [];
  for (let y = 0; y < height; y += maxTile) {
    for (let x = 0; x < width; x += maxTile) {
      out.push({ x, y, w: Math.min(maxTile, width - x), h: Math.min(maxTile, height - y) });
    }
  }
  return out;
}

/**
 * Draws full-screen passes into render targets without disturbing the caller's renderer state
 * (bakes run from PlanetView.update(), i.e. in the middle of the engine's frame).
 */
export class BakeDevice {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();

  constructor(readonly renderer: THREE.WebGLRenderer) {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(this.geometry);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.scene.matrixAutoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;
  }

  /**
   * Render `material` into `target` (cube face / 3D layer `index`, or a plain 2D target),
   * restricted to `tile`. `last` = this is the final draw into the target: mipmaps are generated.
   */
  draw(material: THREE.Material, target: THREE.WebGLRenderTarget, index: number, tile: Tile | null, last: boolean): void {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevMip = r.getActiveMipmapLevel();
    const prevAutoClear = r.autoClear;
    const prevXr = r.xr.enabled;

    const tex = target.texture;
    const prevMipAuto = tex.mipmapsAutoUpdate;
    tex.mipmapsAutoUpdate = last && tex.generateMipmaps;
    target.viewport.set(0, 0, target.width, target.height);
    if (tile) {
      target.scissor.set(tile.x, tile.y, tile.w, tile.h);
      target.scissorTest = true;
    } else {
      target.scissor.set(0, 0, target.width, target.height);
      target.scissorTest = false;
    }

    r.autoClear = false;
    r.xr.enabled = false;
    this.mesh.material = material;
    r.setRenderTarget(target, index);
    r.render(this.scene, this.camera);

    tex.mipmapsAutoUpdate = prevMipAuto;
    target.scissorTest = false;
    r.setRenderTarget(prevTarget, prevFace, prevMip);
    r.autoClear = prevAutoClear;
    r.xr.enabled = prevXr;
  }

  /**
   * Compile a bake material without blocking the frame (KHR_parallel_shader_compile where available).
   * Bake materials are RawShaderMaterials, so the program does not depend on the bound target.
   */
  *compile(material: THREE.Material): BakeJob {
    let done = false;
    this.mesh.material = material;
    this.renderer.compileAsync(this.scene, this.camera).then(
      () => { done = true; },
      () => { done = true; },
    );
    while (!done) yield BAKE_WAIT;
  }

  /** Fill every face of a cube target with one colour (neutral placeholder before the first bake). */
  clearCube(target: THREE.WebGLCubeRenderTarget, color: THREE.ColorRepresentation, alpha: number): void {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevMip = r.getActiveMipmapLevel();
    const prevColor = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    target.scissorTest = false;
    target.viewport.set(0, 0, target.width, target.height);
    r.setClearColor(color, alpha);
    for (let face = 0; face < 6; face++) {
      r.setRenderTarget(target, face);
      r.clear(true, false, false);
    }
    r.setClearColor(prevColor, prevAlpha);
    r.setRenderTarget(prevTarget, prevFace, prevMip);
  }

  dispose(): void {
    this.geometry.dispose();
  }
}

const devices = new WeakMap<THREE.WebGLRenderer, BakeDevice>();

/** One shared BakeDevice per renderer (it only holds a triangle). */
export function bakeDeviceFor(renderer: THREE.WebGLRenderer): BakeDevice {
  let d = devices.get(renderer);
  if (!d) {
    d = new BakeDevice(renderer);
    devices.set(renderer, d);
  }
  return d;
}

/* ------------------------------------------------------------------ pass helpers */

export interface CubePassOptions {
  /** Relative shader cost (1 = trivial, ~4 = heavy fractal synthesis). Multiplies the pixel count. */
  weight: number;
  /** Largest tile edge in pixels. */
  maxTile?: number;
}

/**
 * Bake `material` into all six faces of `target`. The material must expose `uFace` (int) and
 * `uInvSize` (float) uniforms. Yields the weighted pixel cost after each tile.
 */
export function* bakeCubePass(dev: BakeDevice, target: THREE.WebGLCubeRenderTarget, material: THREE.RawShaderMaterial, o: CubePassOptions): BakeJob {
  const size = target.width;
  const tiles = tilesOf(size, size, o.maxTile ?? 1024);
  material.uniforms.uInvSize!.value = 1 / size;
  for (let face = 0; face < 6; face++) {
    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[t]!;
      material.uniforms.uFace!.value = face;
      material.uniforms.uInvSize!.value = 1 / size;
      dev.draw(material, target, face, tiles.length > 1 ? tile : null, face === 5 && t === tiles.length - 1);
      yield tile.w * tile.h * o.weight;
    }
  }
}

/** Bake `material` into a 2D target in tiles. */
export function* bake2DPass(dev: BakeDevice, target: THREE.WebGLRenderTarget, material: THREE.RawShaderMaterial, o: CubePassOptions): BakeJob {
  const tiles = tilesOf(target.width, target.height, o.maxTile ?? 1024);
  for (let t = 0; t < tiles.length; t++) {
    const tile = tiles[t]!;
    dev.draw(material, target, 0, tiles.length > 1 ? tile : null, t === tiles.length - 1);
    yield tile.w * tile.h * o.weight;
  }
}
