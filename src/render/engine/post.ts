/**
 * Post-processing: HDR bloom and the final tone-map / sRGB output stage.
 *
 * Bloom reuses three's UnrealBloomPass (its mip chain, separable blurs and composite) but is driven
 * directly instead of through EffectComposer: the stock pass ends by blending its result back into
 * the scene buffer, which for a multisampled HDR target costs an extra full-screen draw and an extra
 * MSAA resolve. Here the bloom texture is simply added in the output shader.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const FULLSCREEN_VERT = /* glsl */ `
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * Bright pass. A soft-knee threshold keeps everything at or below display white out of the bloom,
 * so only genuinely bright things (the star, glints, the brightest sky stars) glow. Values are
 * sanitised first: one NaN or runaway texel would otherwise be smeared over the whole screen.
 */
const BRIGHT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform vec2 uDstTexel;
uniform float uThreshold;
uniform float uKnee;
uniform float uMax;
in vec2 vUv;
out vec4 outColor;

vec3 sane(vec3 c) {
  // NaN fails every comparison, including with itself.
  c = vec3(c.r == c.r ? c.r : 0.0, c.g == c.g ? c.g : 0.0, c.b == c.b ? c.b : 0.0);
  return clamp(c, 0.0, uMax);
}

void main() {
  // Four bilinear taps cover the source texels under this (lower resolution) texel: a box filter
  // that keeps small bright features from flickering in the bloom as they move.
  vec2 o = uDstTexel * 0.25;
  vec3 c = sane(texture(tDiffuse, vUv + vec2(-o.x, -o.y)).rgb)
         + sane(texture(tDiffuse, vUv + vec2( o.x, -o.y)).rgb)
         + sane(texture(tDiffuse, vUv + vec2(-o.x,  o.y)).rgb)
         + sane(texture(tDiffuse, vUv + vec2( o.x,  o.y)).rgb);
  c *= 0.25;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-5);
  float gain = max(soft, l - uThreshold) / max(l, 1e-5);
  outColor = vec4(c * gain, 1.0);
}`;

const OUTPUT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform int uTone;
uniform float uAspect;
uniform float uVignette;
in vec2 vUv;
out vec4 outColor;

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>

void main() {
  vec3 c = texture(tScene, vUv).rgb;
  c = vec3(c.r == c.r ? c.r : 0.0, c.g == c.g ? c.g : 0.0, c.b == c.b ? c.b : 0.0);
  c = max(c, 0.0);
  c += texture(tBloom, vUv).rgb * uBloom;
  // Gentle optical vignette (natural lens falloff), applied in linear light before tone mapping so
  // highlights keep their colour. Zero over the central ~45 % of the half-diagonal, where the
  // subject sits; about 12 % darker in the corners.
  vec2 cv = (vUv - 0.5) * vec2(uAspect, 1.0);
  float d = length(cv) / length(vec2(uAspect, 1.0) * 0.5);
  float v = smoothstep(0.45, 1.05, d);
  c *= 1.0 - uVignette * v * v;
  c = uTone == 1 ? AgXToneMapping(c) : ACESFilmicToneMapping(c);
  c = sRGBTransferOETF(vec4(c, 1.0)).rgb;
  // Half an 8-bit step of ordered noise: removes banding in glows and atmosphere gradients.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  outColor = vec4(c + (n - 0.5) / 255.0, 1.0);
}`;

const DIR_X = new THREE.Vector2(1, 0);
const DIR_Y = new THREE.Vector2(0, 1);

export interface BloomParams {
  /** Linear luminance at which bloom starts. 1 = display white. */
  threshold: number;
  /** Width of the soft transition around the threshold. */
  knee: number;
  strength: number;
  /** 0..1 — weight shifts from the tight mips to the wide ones. */
  radius: number;
  /**
   * Extra weight per mip, tightest first. The widest mips blur across most of the screen; left at
   * full weight, anything large and bright (a star in close-up) would veil the whole frame.
   */
  mipWeights: [number, number, number, number, number];
}

export const DEFAULT_BLOOM: BloomParams = {
  threshold: 1.0,
  knee: 0.5,
  strength: 0.06,
  radius: 0.2,
  mipWeights: [1, 0.9, 0.6, 0.28, 0.1],
};

export class HdrBloom extends UnrealBloomPass {
  private readonly quad = new FullScreenQuad();
  private readonly bright: THREE.RawShaderMaterial;

  constructor(width: number, height: number, params: BloomParams = DEFAULT_BLOOM) {
    super(new THREE.Vector2(width, height), params.strength, params.radius, params.threshold);
    this.bright = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        uDstTexel: { value: new THREE.Vector2(1, 1) },
        uThreshold: { value: params.threshold },
        uKnee: { value: params.knee },
        uMax: { value: 64 },
      },
      depthTest: false,
      depthWrite: false,
    });
    params.mipWeights.forEach((w, i) => this.bloomTintColors[i]?.setScalar(w));
    this.setSize(width, height);
  }

  override setSize(width: number, height: number): void {
    super.setSize(Math.max(2, width), Math.max(2, height));
    // `bright` does not exist yet while the base constructor runs.
    if (this.bright) {
      const rt = this.renderTargetBright;
      (this.bright.uniforms.uDstTexel.value as THREE.Vector2).set(1 / rt.width, 1 / rt.height);
    }
  }

  /** Compute the bloom of `source` (a linear HDR texture) and return it as a texture to add on top. */
  renderBloom(renderer: THREE.WebGLRenderer, source: THREE.Texture): THREE.Texture {
    const quad = this.quad;

    this.bright.uniforms.tDiffuse.value = source;
    this.bright.uniforms.uThreshold.value = this.threshold;
    quad.material = this.bright;
    renderer.setRenderTarget(this.renderTargetBright);
    quad.render(renderer);

    // Every draw below is an opaque full-screen triangle, so the targets need no clearing.
    let input = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
      const blur = this.separableBlurMaterials[i];
      quad.material = blur;
      blur.uniforms.colorTexture.value = input.texture;
      blur.uniforms.direction.value = DIR_X;
      renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
      quad.render(renderer);

      blur.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture;
      blur.uniforms.direction.value = DIR_Y;
      renderer.setRenderTarget(this.renderTargetsVertical[i]);
      quad.render(renderer);
      input = this.renderTargetsVertical[i];
    }

    const composite = this.compositeMaterial;
    composite.uniforms.bloomStrength.value = this.strength;
    composite.uniforms.bloomRadius.value = this.radius;
    composite.uniforms.bloomTintColors.value = this.bloomTintColors;
    quad.material = composite;
    renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
    quad.render(renderer);
    return this.renderTargetsHorizontal[0].texture;
  }

  override dispose(): void {
    super.dispose();
    this.bright.dispose();
    this.quad.dispose();
  }
}

/** Adds bloom, tone-maps (ACES filmic or AgX, QualitySettings.toneMapping) and converts to sRGB, straight onto the canvas. */
export class OutputStage {
  private readonly quad: FullScreenQuad;
  private readonly material: THREE.RawShaderMaterial;
  private readonly black: THREE.DataTexture;
  private readonly size = new THREE.Vector2();

  constructor() {
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: OUTPUT_FRAG,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: this.black },
        uBloom: { value: 0 },
        uTone: { value: 0 },
        uAspect: { value: 1 },
        uVignette: { value: 0.12 },
        toneMappingExposure: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Texture, bloom: THREE.Texture | null, exposure: number, toneMapping: 'aces' | 'agx' = 'aces'): void {
    const u = this.material.uniforms;
    u.uTone.value = toneMapping === 'agx' ? 1 : 0;
    u.tScene.value = scene;
    u.tBloom.value = bloom ?? this.black;
    u.uBloom.value = bloom ? 1 : 0;
    u.toneMappingExposure.value = exposure;
    renderer.getDrawingBufferSize(this.size);
    u.uAspect.value = this.size.y > 0 ? this.size.x / this.size.y : 1;
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.material.dispose();
    this.black.dispose();
    this.quad.dispose();
  }
}
