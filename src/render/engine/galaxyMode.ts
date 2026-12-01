/**
 * Phase 7: the engine's galaxy-map mode (FrameInput.mode === 'galaxy'). Owns the GALAXY pass (1 unit = 1 ly,
 * camera at the origin, content shifted by the camera position), the lazily created GalaxyView, the galaxy camera,
 * label anchors for notable systems and picking. The system scene is kept (its sky becomes the backdrop near Sol,
 * turned into the galactic frame), so switching back is instant and the system camera is untouched.
 */
import * as THREE from 'three';
import {
  GALAXY_FLAG_CATALOG, GALAXY_FLAG_CIV, GALAXY_FLAG_EVENT, GALAXY_FLAG_HOME, GALAXY_FLAG_LIFE, GALAXY_FLAG_MISSION_TARGET,
  GALAXY_FLAG_PLAYER_COLONY, GALAXY_FLAG_RUINS, type GalaxyMapView, type SystemId,
} from '@/sim/types';
import type { GalaxyFrameInput, GalaxyLabelAnchor } from '../api';
import type { GalaxyView, GalaxyViewFactory, GalaxyViewFrame, RenderContext } from '../internal';
import type { CameraRig } from './camera';
import { GalaxyCamera, distanceForRadius } from './galaxyCamera';
import { ScaledPass } from './pipeline';
import { smoothstep } from './vec';

const MAX_LABELS = 48;
const PICK_PX = 12;
/** Labels closer than this (CSS px) to a more important one are hidden. */
const DECLUTTER_PX = 22;

function priorityOf(flags: number, knowledge: number): number {
  if (flags & GALAXY_FLAG_HOME) return 100;
  if (flags & GALAXY_FLAG_PLAYER_COLONY) return 90;
  if (flags & GALAXY_FLAG_CIV) return 85;
  if (flags & GALAXY_FLAG_EVENT) return 70;
  if (flags & GALAXY_FLAG_RUINS) return 60;
  if (flags & GALAXY_FLAG_LIFE) return 55;
  if (flags & GALAXY_FLAG_MISSION_TARGET) return 45;
  if (flags & GALAXY_FLAG_CATALOG) return 20 + knowledge * 5;
  return 0;
}

interface Candidate {
  index: number;
  priority: number;
}

export class GalaxyMode {
  readonly pass = new ScaledPass('galaxy');
  readonly camera = new GalaxyCamera();
  readonly labels: GalaxyLabelAnchor[] = [];
  private view: GalaxyView | null = null;
  private failed = false;
  private map: GalaxyMapView | null = null;
  private revision = -1;
  private candidates: Candidate[] = [];
  /** Anchor slots for the selected / hovered system when they are not candidates. */
  private readonly extra: GalaxyLabelAnchor[] = [];
  private readonly frame: GalaxyViewFrame;
  private placed = false;
  private pendingFocus: { id: SystemId; instant: boolean; radiusLy?: number } | null = null;
  private readonly tmp = new THREE.Vector3();
  private readonly ray = new THREE.Vector3();
  private readonly screen: Float64Array = new Float64Array(MAX_LABELS * 3 + 6);
  private width = 1;
  private height = 1;
  private focalPx = 1;

  constructor(
    private readonly ctx: RenderContext,
    private readonly factory: GalaxyViewFactory | undefined,
    private readonly opts: { seed: number; glare: boolean },
  ) {
    this.frame = { dtReal: 0, time: 0, map: null as unknown as GalaxyMapView, selectedId: null, hoveredId: null, cameraPosLy: this.camera.position, focusDistLy: 30 };
    this.pass.enabled = true;
  }

  get active(): boolean {
    return this.map !== null;
  }

  /** Release the view (quality change / context restore); it is rebuilt on the next galaxy frame. */
  invalidate(glare: boolean): void {
    this.opts.glare = glare;
    this.disposeView();
    this.map = null;
    this.revision = -1;
  }

  focus(id: SystemId, opts?: { instant?: boolean; radiusLy?: number }): void {
    this.pendingFocus = { id, instant: !!opts?.instant, radiusLy: opts?.radiusLy };
    if (this.map) this.applyFocus();
  }

  private applyFocus(): void {
    const f = this.pendingFocus;
    const m = this.map;
    if (!f || !m) return;
    const i = m.ids.indexOf(f.id);
    if (i < 0) {
      this.pendingFocus = null;
      return;
    }
    this.tmp.set(m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!);
    const dist = f.radiusLy !== undefined ? distanceForRadius(f.radiusLy, this.fovY) : Math.min(this.camera.dist, distanceForRadius(25, this.fovY));
    if (f.instant || !this.placed) this.camera.jumpTo(this.tmp, dist);
    else this.camera.flyTo(this.tmp, dist);
    this.placed = true;
    this.pendingFocus = null;
  }

  private fovY = 0.8;
  private readonly extraIds: (SystemId | null)[] = [null, null];

  /** One galaxy frame: camera, view, labels and the pass projection. Returns false when there is nothing to draw. */
  update(input: GalaxyFrameInput, dt: number, time: number, rig: CameraRig): boolean {
    const m = input.map;
    this.width = rig.width;
    this.height = rig.height;
    this.focalPx = rig.focalPx;
    this.fovY = rig.fovY;
    this.camera.setViewport(rig.height);
    if (!this.view && !this.failed) {
      if (!this.factory) this.failed = true;
      else {
        try {
          this.view = this.factory(this.ctx, { seed: this.opts.seed, glare: this.opts.glare });
          this.pass.root.add(this.view.object);
        } catch (err) {
          this.failed = true;
          console.error('[genesis/render] galaxy view failed', err);
        }
      }
    }
    this.map = m;
    if (m.revision !== this.revision) {
      this.revision = m.revision;
      this.rebuildCandidates(m);
    }
    if (!this.placed && !this.pendingFocus) {
      this.pendingFocus = { id: input.selectedId ?? m.ids[0] ?? 'sol', instant: true, radiusLy: 30 };
    }
    this.applyFocus();
    this.camera.update(dt);

    const cam = this.camera;
    const f = this.frame;
    f.dtReal = dt;
    f.time = time;
    f.map = m;
    f.selectedId = input.selectedId;
    f.hoveredId = input.hoveredId;
    f.focusDistLy = cam.dist;
    if (this.view) {
      try {
        this.view.update(f);
      } catch (err) {
        console.error('[genesis/render] galaxy view update failed', err);
        this.disposeView();
        this.failed = true;
      }
    }
    const fovDeg = (rig.fovY * 180) / Math.PI;
    this.pass.setCamera(cam.quaternion, fovDeg, rig.aspect, Math.max(1e-3, cam.dist * 1e-3), Math.max(cam.dist * 50, 400_000));
    this.updateLabels(m, input);
    return true;
  }

  /** Sky exposure in galaxy mode: Sol's sky is right near the neighbourhood and fades as the galaxy comes in. */
  skyFade(): number {
    // Faint near Sol (its stars would otherwise double the map's own star field as blurred blobs), gone by ~3,000 ly.
    return 0.3 * (1 - smoothstep(300, 3000, this.camera.dist));
  }

  private rebuildCandidates(m: GalaxyMapView): void {
    const list: Candidate[] = [];
    for (let i = 0; i < m.count; i++) {
      const p = priorityOf(m.flags[i]!, m.knowledge[i]!);
      if (p > 0) list.push({ index: i, priority: p });
    }
    list.sort((a, b) => b.priority - a.priority || a.index - b.index);
    this.candidates = list.slice(0, MAX_LABELS);
    this.labels.length = 0;
    for (const c of this.candidates) this.labels.push({ id: m.ids[c.index]!, name: m.names[c.index]!, x: 0, y: 0, visible: false, emphasis: 0 });
    // Two spare anchors for the selection / hover.
    this.extra.length = 0;
    for (let k = 0; k < 2; k++) this.extra.push({ id: '', name: '', x: 0, y: 0, visible: false, emphasis: 0 });
    this.labels.push(...this.extra);
  }

  /** Project a system to the screen; returns view depth (≤ 0 = behind the camera). */
  private project(m: GalaxyMapView, i: number, out: Float64Array, o: number): number {
    const cam = this.camera;
    const x = m.positions[i * 3]! - cam.position.x, y = m.positions[i * 3 + 1]! - cam.position.y, z = m.positions[i * 3 + 2]! - cam.position.z;
    const vz = x * cam.forward.x + y * cam.forward.y + z * cam.forward.z;
    const vx = x * cam.right.x + y * cam.right.y + z * cam.right.z;
    const vy = x * cam.up.x + y * cam.up.y + z * cam.up.z;
    out[o] = this.width / 2 + (vx / vz) * this.focalPx;
    out[o + 1] = this.height / 2 - (vy / vz) * this.focalPx;
    out[o + 2] = vz;
    return vz;
  }

  private updateLabels(m: GalaxyMapView, input: GalaxyFrameInput): void {
    const cam = this.camera;
    const far = smoothstep(2500, 14000, cam.dist);
    const s = this.screen;
    const n = this.candidates.length;
    const ids = m.ids;
    const place = (a: GalaxyLabelAnchor, i: number, slot: number, priority: number): void => {
      const vz = this.project(m, i, s, slot * 3);
      const x = s[slot * 3]!, y = s[slot * 3 + 1]!;
      let vis = vz > 0 && x > -40 && x < this.width + 40 && y > -20 && y < this.height + 20;
      if (far >= 1 && priority < 100) vis = false;
      // Declutter against the labels already placed (they are in priority order).
      if (vis) {
        for (let k = 0; k < slot; k++) {
          const other = k < n ? this.labels[k]! : this.extra[k - n]!;
          if (!other.visible) continue;
          if (Math.abs(s[k * 3]! - x) < DECLUTTER_PX * 3 && Math.abs(s[k * 3 + 1]! - y) < DECLUTTER_PX * 0.6) {
            vis = priority >= 200;
            break;
          }
        }
      }
      a.x = x;
      a.y = y;
      a.visible = vis;
      // Nearer systems read stronger; far ones fade to a hint.
      const dist = Math.max(vz, 1e-3);
      const near = 1 - smoothstep(cam.dist * 0.8, cam.dist * 4, dist);
      a.emphasis = vis ? Math.max(0.35, Math.min(1, (priority >= 85 ? 1 : 0.55 + priority / 200) * (0.45 + 0.55 * near))) * (priority >= 100 ? 1 : 1 - far) : 0;
    };
    const sel = input.selectedId, hov = input.hoveredId;
    // Selection / hover first so they win the declutter.
    const extraIds = this.extraIds;
    extraIds[0] = sel;
    extraIds[1] = hov !== sel ? hov : null;
    let slot = 0;
    for (let k = 0; k < 2; k++) {
      const a = this.extra[k]!;
      const id = extraIds[k];
      const i = id ? ids.indexOf(id) : -1;
      a.visible = false;
      if (i < 0 || this.candidates.some((c) => c.index === i)) continue;
      a.id = id!;
      a.name = m.names[i]!;
    }
    // Order of evaluation: candidates (priority order), then extras.
    for (let k = 0; k < n; k++, slot++) {
      const c = this.candidates[k]!;
      const isSel = ids[c.index] === sel || ids[c.index] === hov;
      place(this.labels[k]!, c.index, slot, isSel ? 200 : c.priority);
    }
    for (let k = 0; k < 2; k++, slot++) {
      const a = this.extra[k]!;
      const id = extraIds[k];
      if (!id || a.id !== id) {
        a.visible = false;
        continue;
      }
      const i = ids.indexOf(id);
      if (i >= 0 && !this.candidates.some((c) => c.index === i)) place(a, i, slot, 200);
      else a.visible = false;
    }
  }

  /** System under a canvas position (CSS px), or null. */
  systemAt(x: number, y: number): SystemId | null {
    const m = this.map;
    const view = this.view;
    if (!m || !view) return null;
    const cam = this.camera;
    this.ray.copy(cam.forward)
      .addScaledVector(cam.right, (x - this.width / 2) / this.focalPx)
      .addScaledVector(cam.up, -(y - this.height / 2) / this.focalPx)
      .normalize();
    const i = view.pick(cam.position, this.ray, this.focalPx, PICK_PX);
    return i >= 0 ? m.ids[i] ?? null : null;
  }

  private disposeView(): void {
    if (!this.view) return;
    this.view.object.removeFromParent();
    try {
      this.view.dispose();
    } catch (err) {
      console.error('[genesis/render] galaxy view dispose failed', err);
    }
    this.view = null;
  }

  dispose(): void {
    this.disposeView();
    this.pass.dispose();
    this.labels.length = 0;
  }
}
