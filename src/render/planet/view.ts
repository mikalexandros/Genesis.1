/**
 * PlanetView implementation: owns the object graph, the bake and the per-frame uniform updates.
 *
 *   object (Group, engine places it)            renderOrder = back-to-front order between bodies
 *     └ frame (Group)   scale = radius in scene units, rotation = axial tilt
 *         └ spin (Group)  rotation about +Y = PlanetFrame.rotation     <- body-fixed frame
 *             ├ surface   ├ clouds   ├ atmosphere (outer / inner)   └ rings
 *
 * Shaders work in the body-fixed frame with the planet radius as unit, so the same code serves the
 * LOCAL (1 unit = 1,000 km) and SYSTEM (1 unit = 1,000,000 km) passes without precision trouble.
 */
import * as THREE from 'three';
import type { BodyDescriptor, BodyId } from '@/sim/types';
import type { PlanetFrame, PlanetView, PlanetViewOptions, RenderContext } from '../internal';
import { PlanetBaker } from './bake/planetBaker';
import { derivePlanetLook, limitLook, type PlanetLook } from './look';
import {
  createAtmosphereLayer, createCloudLayer, createRingLayer, createSharedUniforms, createSurfaceLayer,
  type AtmosphereLayer, type Layer, type SharedUniforms, type SurfaceLayer,
} from './layers';
import { acquireNoiseTexture, releaseNoiseTexture } from './noiseTexture';
import type { MapLayer } from './mapLayer';
import { bodyTilt } from './orientation';
import { createRingTexture } from './ringProfile';
import { OrbitalLayer } from './orbitals';
import { ColonyLayer } from './colonies';
import { HUMAN_LIGHT_TONE } from './layers';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const warmCamera = new THREE.PerspectiveCamera();

export class PlanetViewImpl implements PlanetView {
  readonly bodyId: BodyId;
  readonly object = new THREE.Group();

  /** Appearance derived from the descriptor (exposed for tools; treat as read-only). */
  readonly look: PlanetLook;

  private readonly frameGroup = new THREE.Group();
  private readonly spinGroup = new THREE.Group();
  private readonly shared: SharedUniforms;
  private readonly baker: PlanetBaker;
  private readonly surface: SurfaceLayer;
  private readonly atmosphere: AtmosphereLayer | null = null;
  private readonly layers: Layer[] = [];
  private readonly ringTexture: THREE.Texture | null = null;
  private readonly tilt = new THREE.Quaternion();
  private readonly qBody = new THREE.Quaternion();
  private readonly qSpin = new THREE.Quaternion();
  private readonly radiusUnits: number;
  private readonly usesNoise: boolean;
  /** The world-map layer, when this view carries it. */
  private readonly map: MapLayer | null;
  /** Phase 5 satellites / stations / orbital ring (hero only, built on first need). */
  private orbitals: OrbitalLayer | null = null;
  /** Phase 6 the player's settlements on the surface (hero only, built on first need). */
  private colonies: ColonyLayer | null = null;
  private tinted = false;
  private compiled = false;
  private disposed = false;

  constructor(private readonly ctx: RenderContext, private readonly body: BodyDescriptor, private readonly opts: PlanetViewOptions) {
    this.bodyId = body.id;
    this.object.name = `planet:${body.id}`;
    this.look = limitLook(derivePlanetLook(body), body, opts.knowledge ?? 3);
    this.radiusUnits = body.radiusKm / opts.kmPerUnit;

    bodyTilt(body, this.tilt);
    this.frameGroup.quaternion.copy(this.tilt);
    this.frameGroup.scale.setScalar(this.radiusUnits);
    this.object.add(this.frameGroup);
    this.frameGroup.add(this.spinGroup);

    const renderer = ctx.renderer;
    const hero = opts.detail === 'hero';
    this.shared = createSharedUniforms(this.look);
    this.usesNoise = hero;
    if (hero) this.shared.uNoise.value = acquireNoiseTexture(renderer);
    if (this.look.rings) {
      this.ringTexture = createRingTexture(this.look.rings);
      this.shared.uRingTex.value = this.ringTexture;
    }

    this.baker = new PlanetBaker(ctx, body, this.look, opts.detail);

    this.map = hero && ctx.map && ctx.map.bodyId === body.id ? ctx.map : null;
    this.surface = createSurfaceLayer(renderer, this.look, opts.detail, this.shared, this.map?.uniforms ?? null);
    this.layers.push(this.surface);
    if (hero && this.look.clouds) this.layers.push(createCloudLayer(renderer, this.look, this.look.clouds, this.shared));
    if (hero && this.look.atmosphere) {
      this.atmosphere = createAtmosphereLayer(renderer, this.look, this.look.atmosphere, ctx.quality, this.shared);
      this.layers.push(this.atmosphere);
    }
    if (this.look.rings) this.layers.push(createRingLayer(renderer, this.look.rings, opts.detail, this.shared));
    for (const l of this.layers) for (const m of l.meshes) this.spinGroup.add(m);
    this.syncTextures();

    // Compile the layer programs off the critical path; the body appears once they are usable,
    // instead of freezing the frame in which it is first drawn.
    this.spinGroup.visible = false;
    renderer.compileAsync(this.object, warmCamera).then(
      () => this.onCompiled(),
      () => this.onCompiled(),
    );
  }

  get ready(): boolean {
    return this.compiled && this.baker.ready;
  }

  update(frame: PlanetFrame): void {
    if (this.disposed) return;
    this.baker.update();
    this.syncTextures();

    // --- orientation: tilt (fixed) x spin
    this.spinGroup.rotation.y = frame.rotation;
    this.qSpin.setFromAxisAngle(Y_AXIS, frame.rotation);
    this.qBody.copy(this.tilt).multiply(this.qSpin).invert();   // parent -> body-fixed

    const u = this.shared;
    u.uSunDir.value.copy(frame.sunDir).applyQuaternion(this.qBody).normalize();
    u.uCamPos.value.copy(frame.cameraPos).divideScalar(this.radiusUnits).applyQuaternion(this.qBody);
    u.uSunColor.value.set(frame.sunColor.r, frame.sunColor.g, frame.sunColor.b).multiplyScalar(frame.sunIntensity);

    // --- dynamic appearance
    const v = frame.visual;
    u.uVisualA.value.set(clamp01(v.vegetation), v.tempAnomalyC, v.seaLevelM * 0.001, clamp01(v.cityLights));
    u.uVisualB.value.set(clamp01(v.haze), clamp01(v.molten), Math.max(v.cloudiness, 0), frame.time);
    this.updateCivilization(v, frame.time);

    const atm = this.look.atmosphere;
    if (atm) {
      const h = clamp01(v.haze);
      u.uAtmBetaM.value.set(atm.betaM[0] + h * atm.hazeM[0], atm.betaM[1] + h * atm.hazeM[1], atm.betaM[2] + h * atm.hazeM[2]);
      u.uAtmBetaMExt.value.set(atm.betaMExt[0] + h * atm.hazeMExt[0], atm.betaMExt[1] + h * atm.hazeMExt[1], atm.betaMExt[2] + h * atm.hazeMExt[2]);
      // Smog dims and browns the light that reaches the ground.
      u.uSkyColor.value.set(atm.skyColor[0] * (1 - 0.15 * h) + 0.03 * h, atm.skyColor[1] * (1 - 0.3 * h) + 0.022 * h, atm.skyColor[2] * (1 - 0.5 * h) + 0.012 * h);
    }

    const c = this.look.clouds;
    if (c) {
      const cloudiness = Math.max(v.cloudiness, 0);
      const drift = (frame.time * c.driftRate) % (Math.PI * 2);
      u.uCloudParams.value.set(c.threshold + (1 - cloudiness) * 0.5, c.softness, c.altitude, drift);
      // A map overlay is read through the clouds: thin them (and their shadows) while it is shown.
      const mapFade = this.map ? 1 - 0.96 * this.map.strength : 1;
      u.uCloudParams2.value.set(c.opacity * smoothstep(0, 0.08, cloudiness) * mapFade, c.detail, frame.time, 0);
    }

    const camR = u.uCamPos.value.length();
    this.atmosphere?.setCameraRadius(camR);

    // Bodies are composited back to front: three sorts by the nearest Group's renderOrder first.
    this.object.renderOrder = -Math.log2(1 + camR * this.body.radiusKm);
  }

  /** Phase 5: alien light tint, ruins, orbital traffic and ring (no allocation in the steady state). */
  private updateCivilization(v: PlanetFrame['visual'], time: number): void {
    const s = this.surface.uniforms;
    const tint = v.cityLightsTint;
    if (tint) {
      // Same luminance as the look's light colour, the alien hue; no sodium fringe.
      const e = this.look.surface.emissive;
      const lum = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
      const k = lum(e) / Math.max(lum(tint), 1e-4);
      s.uEmissiveColor.value.set(tint[0] * k, tint[1] * k, tint[2] * k);
      s.uLightTone.value.set(1, 1, 1);
      this.tinted = true;
    } else if (this.tinted) {
      const e = this.look.surface.emissive;
      s.uEmissiveColor.value.set(e[0], e[1], e[2]);
      s.uLightTone.value.set(HUMAN_LIGHT_TONE[0], HUMAN_LIGHT_TONE[1], HUMAN_LIGHT_TONE[2]);
      this.tinted = false;
    }
    s.uCivA.value.x = clamp01(v.ruins ?? 0);

    if (this.opts.detail !== 'hero') return;
    if (!this.orbitals && OrbitalLayer.wanted(v)) {
      this.orbitals = new OrbitalLayer(this.ctx.renderer, this.shared, this.body.seed >>> 0, this.ctx.quality, this.ctx);
      this.spinGroup.add(this.orbitals.object);
    }
    this.orbitals?.update(v, time);
    // Settlements need a resolved surface (knowledge 3); a gas giant has none to stand on.
    if (!this.colonies && ColonyLayer.wanted(v) && (this.opts.knowledge ?? 3) >= 3 && !this.look.surface.gas) {
      this.colonies = new ColonyLayer(this.ctx.renderer, this.shared, this.body, this.ctx.quality, this.ctx);
      this.spinGroup.add(this.colonies.object);
    }
    this.colonies?.update(v, time);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.orbitals?.dispose();
    this.colonies?.dispose();
    this.object.removeFromParent();
    for (const l of this.layers) l.dispose();
    this.baker.dispose();
    this.ringTexture?.dispose();
    if (this.usesNoise) releaseNoiseTexture(this.ctx.renderer);
  }

  /** Currently bound baked textures (for debugging tools). */
  debugMaps(): Readonly<{ a: THREE.Texture; b: THREE.Texture; c: THREE.Texture; clouds: THREE.Texture | null }> {
    return this.baker.maps;
  }

  private onCompiled(): void {
    this.compiled = true;
    if (!this.disposed) this.spinGroup.visible = true;
  }

  private syncTextures(): void {
    const m = this.baker.maps;
    const s = this.surface.uniforms;
    s.uMapA.value = m.a;
    s.uMapB.value = m.b;
    s.uMapC.value = m.c;
    this.shared.uCloudMap.value = m.clouds;
  }
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
