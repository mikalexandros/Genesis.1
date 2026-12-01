/**
 * Shared tileable 3D detail-noise texture (RGBA8, mip-mapped), generated once on the GPU.
 *
 *   rgb = gradient of the noise field (0.5 = zero)      -> detail normals
 *   a   = noise value (0.5 = zero)                      -> coast / ice-edge / cloud-edge breakup, sparkle
 *
 * Runtime shaders sample it with body-fixed directions (`dir * frequency`), which gives seamless
 * sub-texel detail on a sphere with no UV distortion; the mip chain band-limits it for free,
 * so the detail fades out instead of aliasing when the planet is far away.
 */
import * as THREE from 'three';
import { GLSL_MATH, GLSL_NOISE, GLSL_PRECISION } from './glsl/common';
import { bakeDeviceFor, createBakeMaterial } from './bake/baker';

const SIZE = 64;

const FRAGMENT = /* glsl */ `
${GLSL_PRECISION}
${GLSL_MATH}
${GLSL_NOISE}
uniform float uLayer;
uniform float uInvSize;
out vec4 outColor;
void main() {
  vec3 p = vec3(gl_FragCoord.xy * uInvSize, (uLayer + 0.5) * uInvSize);
  vec4 n1 = gNoiseD(p * 4.0, 11u, 4);
  vec4 n2 = gNoiseD(p * 8.0 + 0.37, 23u, 8);
  vec4 n3 = gNoiseD(p * 16.0 + 0.71, 37u, 16);
  float v = n1.x * 0.5 + n2.x * 0.32 + n3.x * 0.18;
  vec3 g = n1.yzw * (0.5 * 4.0) + n2.yzw * (0.32 * 8.0) + n3.yzw * (0.18 * 16.0);
  outColor = vec4(clamp(g * (1.0 / 9.0) * 0.5 + 0.5, 0.0, 1.0), clamp(v * 0.85 + 0.5, 0.0, 1.0));
}
`;

interface Entry {
  target: THREE.WebGL3DRenderTarget;
  refs: number;
}

const cache = new WeakMap<THREE.WebGLRenderer, Entry>();

function build(renderer: THREE.WebGLRenderer): THREE.WebGL3DRenderTarget {
  const target = new THREE.WebGL3DRenderTarget(SIZE, SIZE, SIZE, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    depthBuffer: false,
  });
  // wrapR is not a render-target option: set it on the texture itself.
  target.texture.wrapR = THREE.RepeatWrapping;
  target.texture.mipmapsAutoUpdate = false;
  const material = createBakeMaterial(FRAGMENT, { uLayer: { value: 0 }, uInvSize: { value: 1 / SIZE } });
  const dev = bakeDeviceFor(renderer);
  for (let layer = 0; layer < SIZE; layer++) {
    material.uniforms.uLayer!.value = layer;
    dev.draw(material, target, layer, null, layer === SIZE - 1);
  }
  material.dispose();
  return target;
}

/** Acquire the shared detail-noise texture (creates it on first use). Pair with `releaseNoiseTexture`. */
export function acquireNoiseTexture(renderer: THREE.WebGLRenderer): THREE.Data3DTexture {
  let e = cache.get(renderer);
  if (!e) {
    e = { target: build(renderer), refs: 0 };
    cache.set(renderer, e);
  }
  e.refs++;
  return e.target.texture as unknown as THREE.Data3DTexture;
}

export function releaseNoiseTexture(renderer: THREE.WebGLRenderer): void {
  const e = cache.get(renderer);
  if (!e) return;
  if (--e.refs <= 0) {
    e.target.dispose();
    cache.delete(renderer);
  }
}
