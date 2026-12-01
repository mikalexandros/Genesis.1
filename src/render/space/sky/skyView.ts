/**
 * The background sky: a baked HDR cube map (Milky Way, dust, nebulae, galaxies, faint-star carpet)
 * drawn as a sky box, plus the bright stars as crisp points on top.
 *
 * The bake is progressive and time-sliced: a tiny cube is baked at creation so the sky is there on
 * the first frame, then the full-size cube is filled one tile per update() and cross-faded in.
 */
import * as THREE from 'three';
import type { QualityLevel } from '../../api';
import type { RenderContext, SkyView } from '../../internal';
import { BAKE_FRAG, BAKE_VERT } from './bakeGlsl';
import { type SkyFrame, makeSkyFrame, makeSkyObjects } from './frame';
import { createStarPoints } from './starPoints';

const CUBE_SIZE: Record<QualityLevel, number> = { low: 512, medium: 1024, high: 2048, ultra: 2048 };
const STAR_COUNT: Record<QualityLevel, number> = { low: 3500, medium: 5500, high: 8000, ultra: 9500 };
const COARSE_SIZE = 128;
/** Largest region baked in one update(), in texels per side — bounds the cost of a single frame. */
const TILE = 512;
const FADE_SECONDS = 0.7;

const BOX_VERT = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
  // Depth-independent: the sky is valid for any near/far the engine picks for this pass.
  gl_Position = vec4(p.xy, 0.0, p.w);
}`;

const BOX_FRAG = /* glsl */ `
precision highp float;
uniform samplerCube uCoarse;
uniform samplerCube uFull;
uniform float uBlend;
uniform float uExposure;
in vec3 vDir;
layout(location = 0) out highp vec4 outColor;

void main() {
  vec3 c = texture(uCoarse, vDir).rgb;
  if (uBlend > 0.0) c = mix(c, texture(uFull, vDir).rgb, uBlend);
  outColor = vec4(c * uExposure, 1.0);
}`;

function makeCubeTarget(renderer: THREE.WebGLRenderer, size: number, mipmaps: boolean): THREE.WebGLCubeRenderTarget {
  // Packed 11/11/10-bit floats: HDR at a third of the memory of half floats (a 2048 cube is ~130 MB
  // with mips instead of ~400 MB). Needs the float colour-buffer extension, as half floats do.
  const packed = renderer.extensions.has('EXT_color_buffer_float');
  const target = new THREE.WebGLCubeRenderTarget(size, {
    format: packed ? THREE.RGBFormat : THREE.RGBAFormat,
    type: packed ? THREE.UnsignedInt101111Type : THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: false,
    generateMipmaps: false, // switched on for the last tile only, so mips are built once
    minFilter: mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.name = `sky:${size}`;
  return target;
}

class SkyBaker {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.RawShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly viewport = new THREE.Vector4();

  constructor(private readonly renderer: THREE.WebGLRenderer, frame: SkyFrame, seed: number) {
    const objects = makeSkyObjects(seed, frame);
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BAKE_VERT,
      fragmentShader: BAKE_FRAG,
      uniforms: {
        uFace: { value: 0 },
        uGalFromSky: { value: frame.galFromSky },
        uObserver: { value: frame.observerKly },
        uSeed: { value: ((seed >>> 0) % 4096) / 64 },
        uTexSize: { value: 1 },
        uNebulaPos: { value: objects.nebulaPos },
        uNebulaColor: { value: objects.nebulaColor },
        uGalaxyPos: { value: objects.galaxyPos },
        uGalaxyShape: { value: objects.galaxyShape },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  tilesPerFace(size: number): number {
    return Math.ceil(size / TILE);
  }

  /** Bake one tile of one face. `last` builds the mip chain afterwards. */
  bakeTile(target: THREE.WebGLCubeRenderTarget, face: number, tile: number, last: boolean): void {
    const r = this.renderer;
    const size = target.width;
    const n = this.tilesPerFace(size);
    const tx = tile % n, ty = Math.floor(tile / n);
    const x = tx * TILE, y = ty * TILE;

    const prevTarget = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevMip = r.getActiveMipmapLevel();
    const prevAutoClear = r.autoClear;
    const prevXr = r.xr.enabled;
    r.getViewport(this.viewport);

    this.material.uniforms.uFace.value = face;
    this.material.uniforms.uTexSize.value = size;
    target.viewport.set(0, 0, size, size);
    target.scissor.set(x, y, Math.min(TILE, size - x), Math.min(TILE, size - y));
    target.scissorTest = true;
    if (last) target.texture.generateMipmaps = target.texture.minFilter === THREE.LinearMipmapLinearFilter;
    r.autoClear = false;
    r.xr.enabled = false;
    r.setRenderTarget(target, face);
    r.render(this.scene, this.camera);
    r.setRenderTarget(prevTarget, prevFace, prevMip);
    r.setViewport(this.viewport);
    r.autoClear = prevAutoClear;
    r.xr.enabled = prevXr;
    target.texture.generateMipmaps = false;
  }

  bakeAll(target: THREE.WebGLCubeRenderTarget): void {
    const n = this.tilesPerFace(target.width);
    for (let face = 0; face < 6; face++) {
      for (let t = 0; t < n * n; t++) this.bakeTile(target, face, t, face === 5 && t === n * n - 1);
    }
  }

  dispose(): void {
    this.quad.geometry.dispose();
    this.material.dispose();
  }
}

export interface SkyViewExtras {
  /** Sky-frame unit vectors, for harnesses and tests. */
  readonly coreDirection: THREE.Vector3;
  readonly galacticNorth: THREE.Vector3;
  /** Phase 7: rotates sky-frame directions into the galactic frame (galaxy map backdrop). */
  readonly galFromSky: THREE.Matrix3;
  /** True once the full-resolution cube is in use. */
  readonly ready: boolean;
}

export function createSkyViewImpl(
  ctx: RenderContext,
  opts: { seed: number; galacticPositionLy: [number, number, number] },
): SkyView & SkyViewExtras {
  const renderer = ctx.renderer;
  const frame = makeSkyFrame(opts.seed, opts.galacticPositionLy);
  const fullSize = Math.min(CUBE_SIZE[ctx.quality] ?? 1024, renderer.capabilities.maxCubemapSize);

  let baker: SkyBaker | null = new SkyBaker(renderer, frame, opts.seed);
  let coarse: THREE.WebGLCubeRenderTarget | null = makeCubeTarget(renderer, COARSE_SIZE, false);
  baker.bakeAll(coarse);
  const full = makeCubeTarget(renderer, fullSize, true);

  const object = new THREE.Group();
  object.name = 'sky';

  const boxMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: BOX_VERT,
    fragmentShader: BOX_FRAG,
    uniforms: {
      uCoarse: { value: coarse.texture },
      uFull: { value: coarse.texture },
      uBlend: { value: 0 },
      uExposure: { value: 1 },
    },
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), boxMaterial);
  box.frustumCulled = false;
  box.renderOrder = -2;
  object.add(box);

  const stars = createStarPoints(frame, opts.seed, STAR_COUNT[ctx.quality] ?? 5500);
  stars.points.renderOrder = -1;
  object.add(stars.points);

  // Bake progress.
  const tilesPerFace = baker.tilesPerFace(fullSize);
  const totalTiles = 6 * tilesPerFace * tilesPerFace;
  let nextTile = 0;
  let blend = 0;
  let ready = false;
  let disposed = false;

  return {
    object,
    coreDirection: frame.coreDir,
    galacticNorth: frame.northDir,
    galFromSky: frame.galFromSky,
    get ready() {
      return ready;
    },
    update(p) {
      if (disposed) return;
      const exposure = Math.min(1, Math.max(0, p.exposure));
      boxMaterial.uniforms.uExposure.value = exposure;
      stars.setExposure(exposure);

      if (baker && nextTile < totalTiles) {
        if (renderer.getContext().isContextLost()) return;
        const face = Math.floor(nextTile / (tilesPerFace * tilesPerFace));
        baker.bakeTile(full, face, nextTile % (tilesPerFace * tilesPerFace), nextTile === totalTiles - 1);
        nextTile++;
        if (nextTile === totalTiles) {
          boxMaterial.uniforms.uFull.value = full.texture;
          baker.dispose();
          baker = null;
        }
      } else if (!ready) {
        blend = Math.min(1, blend + Math.max(0, p.dtReal) / FADE_SECONDS);
        // Smoothstep so the refinement eases in.
        boxMaterial.uniforms.uBlend.value = blend * blend * (3 - 2 * blend);
        if (blend >= 1) {
          ready = true;
          boxMaterial.uniforms.uCoarse.value = full.texture;
          boxMaterial.uniforms.uBlend.value = 0;
          coarse?.dispose();
          coarse = null;
        }
      }
    },
    dispose() {
      disposed = true;
      baker?.dispose();
      baker = null;
      coarse?.dispose();
      coarse = null;
      full.dispose();
      box.geometry.dispose();
      boxMaterial.dispose();
      stars.dispose();
    },
  };
}
