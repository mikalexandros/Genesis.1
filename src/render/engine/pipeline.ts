/**
 * The frame: WebGL renderer, HDR scene target, the scaled-space passes, bloom and output.
 *
 *   BACKGROUND → clear depth → SYSTEM → clear depth → LOCAL      (one half-float target, MSAA)
 *   → bloom (thresholded, from the resolved HDR image) → ACES tone map + sRGB onto the canvas
 */
import * as THREE from 'three';
import { createWebGL2Context } from './context';
import { DEFAULT_BLOOM, HdrBloom, OutputStage } from './post';
import type { QualitySettings } from './quality';

/**
 * three resolves a multisampled target at the end of EVERY render() call into it. With three
 * scaled-space passes per frame that would be three full-screen MSAA blits where one is needed.
 * A gate is an (empty, last-drawn) mesh in each pass scene; while armed, its render hook reports
 * the target as single-sampled just before three checks whether to resolve, so intermediate passes
 * skip the blit. Only the read of `samples` is affected — the multisampled framebuffer stays bound,
 * and because the hook runs after every other draw of the pass, nested renders done by other
 * objects' hooks still see the real sample count.
 */
class ResolveGate {
  readonly object = new THREE.Group();
  private readonly mesh: THREE.Mesh;
  private target: THREE.WebGLRenderTarget | null = null;
  private samples = 0;

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, colorWrite: false }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.onBeforeRender = (renderer) => {
      const t = this.target;
      if (t && renderer.getRenderTarget() === t) t.samples = 0;
    };
    // Group render order outranks everything inside ordinary groups: the gate is the last thing drawn.
    this.object.renderOrder = Number.MAX_SAFE_INTEGER;
    this.object.add(this.mesh);
    this.object.visible = false;
  }

  /** Suppress the resolve of the next render() into `target`. */
  arm(target: THREE.WebGLRenderTarget): void {
    this.target = target;
    this.samples = target.samples;
    this.object.visible = true;
  }

  /** Must follow the render() call the gate was armed for. */
  disarm(): void {
    if (this.target) this.target.samples = this.samples;
    this.target = null;
    this.object.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** One scaled-space pass: its own scene and projection, sharing orientation and FOV with the others. */
export class ScaledPass {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  /** Everything the pass draws hangs below this group. */
  readonly root = new THREE.Group();
  /** Passes without visible content are skipped entirely. */
  enabled = true;
  readonly gate = new ResolveGate();

  constructor(readonly name: string) {
    this.scene.name = name;
    this.scene.matrixWorldAutoUpdate = true;
    this.scene.add(this.root, this.gate.object);
    this.camera.matrixAutoUpdate = true;
  }

  /** Apply the shared orientation / FOV and this pass's own depth range. */
  setCamera(quaternion: THREE.Quaternion, fovYDeg: number, aspect: number, near: number, far: number): void {
    const c = this.camera;
    c.quaternion.copy(quaternion);
    if (c.fov !== fovYDeg || c.aspect !== aspect || c.near !== near || c.far !== far) {
      c.fov = fovYDeg;
      c.aspect = aspect;
      c.near = near;
      c.far = far;
      c.updateProjectionMatrix();
    }
  }

  dispose(): void {
    this.gate.dispose();
  }
}

export interface FrameCounters {
  drawCalls: number;
  triangles: number;
}

export class FramePipeline {
  readonly renderer: THREE.WebGLRenderer;
  /** Canvas size in CSS pixels and the pixel ratio currently rendered at. */
  cssWidth = 0;
  cssHeight = 0;
  pixelRatio = 1;
  /** False when the GPU cannot render to float targets; the frame is then clamped LDR. */
  readonly hdr: boolean;
  /** Scene exposure applied at tone mapping. Modules tune their output against 1. */
  exposure = 1;

  private settings: QualitySettings;
  private target: THREE.WebGLRenderTarget;
  private bloom: HdrBloom | null = null;
  private readonly output = new OutputStage();
  private readonly canvas: HTMLCanvasElement;
  private lastDpr = 0;

  constructor(canvas: HTMLCanvasElement, settings: QualitySettings) {
    this.canvas = canvas;
    this.settings = settings;
    const attrs = {
      antialias: false, // anti-aliasing happens in the multisampled HDR target
      depth: false, // the canvas itself only ever receives the output triangle
      stencil: false,
    };
    // The context keeps the attributes three itself would request (it always asks for an alpha
    // channel; an RGB-only backbuffer is emulated on some platforms). The canvas stays opaque: the
    // clear alpha is set to 1 below and the output stage writes alpha 1.
    const context = createWebGL2Context(canvas, { ...attrs, alpha: true });
    const r = new THREE.WebGLRenderer({ canvas, context, ...attrs, alpha: false });
    this.renderer = r;
    r.autoClear = false;
    r.toneMapping = THREE.NoToneMapping; // done once, in the output stage
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.info.autoReset = false; // counters accumulate over all render() calls of a frame
    r.setClearColor(0x000000, 1);
    this.hdr = r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float');
    this.target = this.createTarget(4, 4);
    this.resize(true);
  }

  private createTarget(width: number, height: number): THREE.WebGLRenderTarget {
    const samples = Math.max(0, Math.min(this.settings.msaaSamples, this.renderer.capabilities.maxSamples));
    const target = new THREE.WebGLRenderTarget(width, height, {
      type: this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
      samples,
      resolveDepthBuffer: false, // nothing samples scene depth
    });
    target.texture.name = 'genesis.hdr';
    return target;
  }

  get msaaSamples(): number {
    return this.target.samples;
  }

  get quality(): QualitySettings {
    return this.settings;
  }

  /** Drawing-buffer size in physical pixels. */
  get bufferWidth(): number {
    return this.target.width;
  }

  get bufferHeight(): number {
    return this.target.height;
  }

  setQuality(settings: QualitySettings): void {
    const prev = this.settings;
    this.settings = settings;
    if (settings.msaaSamples !== prev.msaaSamples) {
      const { width, height } = this.target;
      this.target.dispose();
      this.target = this.createTarget(width, height);
    }
    if (!settings.bloom && this.bloom) {
      this.bloom.dispose();
      this.bloom = null;
    }
    this.resize(true);
  }

  /**
   * Re-read the canvas CSS size and devicePixelRatio. Returns true when something changed.
   * Cheap when nothing did: three property reads and a few comparisons.
   */
  resize(force = false): boolean {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpr = globalThis.devicePixelRatio || 1;
    if (!force && w === this.cssWidth && h === this.cssHeight && dpr === this.lastDpr) return false;
    this.cssWidth = w;
    this.cssHeight = h;
    this.lastDpr = dpr;
    if (w <= 0 || h <= 0) return true; // hidden canvas: keep the old buffers, frames are skipped

    const s = this.settings;
    this.pixelRatio = Math.min(dpr, s.pixelRatioCap) * s.renderScale;
    const r = this.renderer;
    r.setPixelRatio(this.pixelRatio);
    r.setSize(w, h, false); // never touch the canvas CSS size
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    this.target.setSize(Math.max(1, size.x), Math.max(1, size.y));

    if (s.bloom) {
      // Bloom size follows CSS pixels, not physical ones, so the glow looks the same on any display.
      const bw = Math.max(2, Math.round(Math.min(w, size.x) * s.bloomScale));
      const bh = Math.max(2, Math.round(Math.min(h, size.y) * s.bloomScale));
      if (!this.bloom) this.bloom = new HdrBloom(bw, bh, DEFAULT_BLOOM);
      else this.bloom.setSize(bw, bh);
    }
    return true;
  }

  /** True when there is a drawable surface. */
  get drawable(): boolean {
    return this.cssWidth > 0 && this.cssHeight > 0;
  }

  /**
   * Draw the passes back to front into the HDR target, then bloom and output.
   * Returns the draw-call / triangle totals of the whole frame.
   */
  render(passes: readonly ScaledPass[], out: FrameCounters): void {
    const r = this.renderer;
    const target = this.target;
    r.info.reset();

    let last = -1;
    for (let i = 0; i < passes.length; i++) if (passes[i].enabled) last = i;

    r.setRenderTarget(target);
    r.clear(true, true, false);
    let first = true;
    for (let i = 0; i <= last; i++) {
      const pass = passes[i];
      if (!pass.enabled) continue;
      if (!first) r.clearDepth();
      first = false;
      // Only the last pass of the frame resolves the multisampled target.
      const defer = i !== last && target.samples > 0;
      if (defer) pass.gate.arm(target);
      try {
        r.render(pass.scene, pass.camera);
      } finally {
        if (defer) pass.gate.disarm();
      }
    }

    const bloomTexture = this.bloom && this.hdr ? this.bloom.renderBloom(r, target.texture) : null;
    this.output.render(r, target.texture, bloomTexture, this.exposure, this.settings.toneMapping);

    out.drawCalls = r.info.render.calls;
    out.triangles = r.info.render.triangles;
  }

  dispose(): void {
    this.target.dispose();
    this.bloom?.dispose();
    this.bloom = null;
    this.output.dispose();
    this.renderer.dispose();
  }
}
