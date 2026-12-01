/**
 * Marker dots: bodies too small to resolve (apparent radius under a few pixels) are drawn as soft
 * points of constant screen size, tinted to the body, so planets stay visible and pickable at
 * system scale. One draw call per layer, whatever the number of bodies.
 */
import * as THREE from 'three';

const VERT = /* glsl */ `
in float aSize;
in float aAlpha;
in vec3 aColor;
uniform float uPixelRatio;
out vec4 vColor;
void main() {
  vColor = vec4(aColor, aAlpha);
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // Markers stand in for bodies that may lie beyond the pass's depth range; pin them just inside it.
  clip.z = clamp(clip.z, -clip.w * 0.99999, clip.w * 0.99999);
  gl_Position = aAlpha > 0.003 ? clip : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = aSize * uPixelRatio;
}`;

const FRAG = /* glsl */ `
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  // Bright core with a soft skirt; the whole sprite fades to nothing at its edge.
  float core = smoothstep(0.55, 0.0, d);
  float skirt = smoothstep(1.0, 0.15, d);
  float a = (core * 0.8 + skirt * skirt * 0.35) * vColor.a;
  outColor = vec4(vColor.rgb * a, a);
}`;

export class MarkerLayer {
  readonly object: THREE.Points;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;

  constructor(readonly capacity: number) {
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
    const dynamic = (array: Float32Array, itemSize: number): THREE.BufferAttribute => {
      const attribute = new THREE.BufferAttribute(array, itemSize);
      attribute.setUsage(THREE.DynamicDrawUsage);
      return attribute;
    };
    this.geometry.setAttribute('position', dynamic(this.positions, 3));
    this.geometry.setAttribute('aColor', dynamic(this.colors, 3));
    this.geometry.setAttribute('aSize', dynamic(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', dynamic(this.alphas, 1));
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uPixelRatio: { value: 1 } },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      // Additive over premultiplied colour: order independent, never darkens what is behind.
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    this.object = new THREE.Points(this.geometry, this.material);
    this.object.frustumCulled = false; // positions change every frame; culling is done per marker in the shader
    this.object.renderOrder = 10;
    this.object.name = 'markers';
  }

  /**
   * Set marker `i`. `x, y, z` are in the units and space of the layer's parent; `alpha` 0 hides it.
   * Colours are linear HDR — values above 1 bloom.
   */
  set(i: number, x: number, y: number, z: number, r: number, g: number, b: number, sizePx: number, alpha: number): void {
    const p = i * 3;
    this.positions[p] = x; this.positions[p + 1] = y; this.positions[p + 2] = z;
    this.colors[p] = r; this.colors[p + 1] = g; this.colors[p + 2] = b;
    this.sizes[i] = sizePx;
    this.alphas[i] = alpha;
  }

  hide(i: number): void {
    this.alphas[i] = 0;
  }

  /** Upload this frame's values. Returns whether any marker is visible. */
  commit(pixelRatio: number): boolean {
    let any = false;
    for (let i = 0; i < this.capacity; i++) {
      if (this.alphas[i] > 0.003) { any = true; break; }
    }
    this.object.visible = any;
    if (!any) return false;
    this.material.uniforms.uPixelRatio.value = pixelRatio;
    const a = this.geometry.attributes;
    a.position.needsUpdate = true;
    a.aColor.needsUpdate = true;
    a.aSize.needsUpdate = true;
    a.aAlpha.needsUpdate = true;
    return true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
