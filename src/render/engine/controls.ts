/**
 * Pointer, wheel and touch input on the canvas → camera rig and pick callbacks.
 *
 *   drag (one pointer)      rotate, with inertia on release
 *   wheel / pinch           zoom (logarithmic)
 *   click / tap             pick a body
 *   double click / tap      fly to it
 */
import type { BodyId } from '@/sim/types';
/** What a drag / zoom drives (CameraRig, or the Phase 7 galaxy camera). */
export interface DragTarget {
  beginDrag(): void;
  dragBy(dx: number, dy: number): void;
  endDrag(vx: number, vy: number): void;
  zoomBy(logDelta: number): void;
}

export interface ControlsHost {
  rig: DragTarget;
  /** Body under a canvas position in CSS pixels. */
  pick(x: number, y: number): BodyId | null;
  onPick(id: BodyId): void;
  onFly(id: BodyId): void;
  /** The pointer rests or moves over the canvas without a button down (null = it left, or a gesture began). */
  onHover?(pos: { x: number; y: number } | null): void;
  /** A click / tap (not a drag) at a canvas position, with the body under it. Called before onPick / onFly. */
  onClickAt?(x: number, y: number, id: BodyId | null): void;
}

/** A press that moves less than this (CSS px) and ends quickly is a click, not a drag. */
const CLICK_SLOP_PX = 5;
const CLICK_MAX_MS = 600;
const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_SLOP_PX = 14;
/** Pointer velocity for inertia is measured over this window before release. */
const VELOCITY_WINDOW_MS = 90;
const WHEEL_ZOOM_PER_PX = 0.0016; // one 100 px notch ≈ ×1.17
const PINCH_WHEEL_ZOOM_PER_PX = 0.012; // trackpad pinch arrives as ctrl+wheel with small deltas
const MAX_ZOOM_PER_EVENT = 0.7;

interface Sample {
  t: number;
  x: number;
  y: number;
}

export class Controls {
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private readonly samples: Sample[] = [];
  private pressX = 0;
  private pressY = 0;
  private pressT = 0;
  /** The current single-pointer press has turned into a drag. */
  private dragging = false;
  /** The current gesture can still end as a click. */
  private clickable = false;
  private pinchDistance = 0;
  private lastClick: { t: number; x: number; y: number; id: BodyId } | null = null;
  private readonly abort = new AbortController();

  constructor(private readonly canvas: HTMLCanvasElement, private readonly host: ControlsHost) {
    // The browser must not scroll, zoom or select on gestures over the 3D view.
    canvas.style.touchAction = 'none';
    const o: AddEventListenerOptions = { signal: this.abort.signal };
    canvas.addEventListener('pointerdown', this.onDown, o);
    canvas.addEventListener('pointermove', this.onMove, o);
    canvas.addEventListener('pointerup', this.onUp, o);
    canvas.addEventListener('pointercancel', this.onCancel, o);
    canvas.addEventListener('lostpointercapture', this.onCancel, o);
    canvas.addEventListener('pointerleave', () => this.host.onHover?.(null), o);
    canvas.addEventListener('wheel', this.onWheel, { ...o, passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    // Stops text selection / native drag when a press starts on the canvas (touch browsers use the events for more).
    canvas.addEventListener('touchstart', (e) => e.preventDefault(), { ...o, passive: false });
  }

  dispose(): void {
    this.abort.abort();
    for (const id of this.pointers.keys()) this.release(id);
    this.pointers.clear();
  }

  private local(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private release(pointerId: number): void {
    try {
      if (this.canvas.hasPointerCapture(pointerId)) this.canvas.releasePointerCapture(pointerId);
    } catch { /* pointer already gone */ }
  }

  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = this.local(e);
    this.host.onHover?.(null);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch { /* synthetic events may not be capturable */ }
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 1) {
      this.pressX = p.x;
      this.pressY = p.y;
      this.pressT = performance.now();
      this.dragging = false;
      this.clickable = true;
      this.samples.length = 0;
      this.samples.push({ t: this.pressT, x: p.x, y: p.y });
      this.host.rig.beginDrag();
    } else {
      // Second finger: this is a pinch, never a click.
      this.clickable = false;
      this.dragging = false;
      this.pinchDistance = this.pinchSpan();
    }
  };

  private pinchSpan(): number {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  private onMove = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === 'mouse' && this.pointers.size === 0) this.host.onHover?.(this.local(e));
      return;
    }
    const p = this.local(e);
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    prev.x = p.x;
    prev.y = p.y;

    if (this.pointers.size >= 2) {
      const span = this.pinchSpan();
      if (this.pinchDistance > 0 && span > 0) this.host.rig.zoomBy(Math.log(this.pinchDistance / span));
      this.pinchDistance = span;
      return;
    }

    if (!this.dragging) {
      if (Math.hypot(p.x - this.pressX, p.y - this.pressY) < CLICK_SLOP_PX) return;
      this.dragging = true;
      this.clickable = false;
    }
    this.host.rig.dragBy(dx, dy);
    const now = performance.now();
    this.samples.push({ t: now, x: p.x, y: p.y });
    while (this.samples.length > 2 && now - this.samples[0].t > VELOCITY_WINDOW_MS) this.samples.shift();
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.local(e);
    this.pointers.delete(e.pointerId);
    this.release(e.pointerId);

    if (this.pointers.size > 0) {
      // One finger of a pinch lifted: the remaining one carries on as a drag without a jump.
      this.pinchDistance = 0;
      this.dragging = true;
      this.samples.length = 0;
      return;
    }

    const now = performance.now();
    if (this.clickable && !this.dragging && now - this.pressT <= CLICK_MAX_MS) {
      this.host.rig.endDrag(0, 0);
      this.click(p.x, p.y, now);
      return;
    }

    // Inertia from the pointer's velocity just before release; a pointer that had come to rest gives none.
    let vx = 0;
    let vy = 0;
    const s = this.samples;
    if (this.dragging && s.length >= 2) {
      const first = s[0];
      const last = s[s.length - 1];
      const dt = (last.t - first.t) / 1000;
      if (now - last.t < VELOCITY_WINDOW_MS && dt > 0.004) {
        vx = (last.x - first.x) / dt;
        vy = (last.y - first.y) / dt;
      }
    }
    this.dragging = false;
    this.host.rig.endDrag(vx, vy);
  };

  private onCancel = (e: PointerEvent): void => {
    if (!this.pointers.delete(e.pointerId)) return;
    this.clickable = false;
    this.pinchDistance = 0;
    if (this.pointers.size === 0) {
      this.dragging = false;
      this.host.rig.endDrag(0, 0);
    }
  };

  private click(x: number, y: number, now: number): void {
    const id = this.host.pick(x, y);
    this.host.onClickAt?.(x, y, id);
    const last = this.lastClick;
    if (id && last && last.id === id && now - last.t <= DOUBLE_CLICK_MS && Math.hypot(x - last.x, y - last.y) <= DOUBLE_CLICK_SLOP_PX) {
      this.lastClick = null;
      this.host.onFly(id);
      return;
    }
    this.lastClick = id ? { t: now, x, y, id } : null;
    if (id) this.host.onPick(id);
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 33; // lines
    else if (e.deltaMode === 2) delta *= this.canvas.clientHeight || 800; // pages
    const zoom = delta * (e.ctrlKey ? PINCH_WHEEL_ZOOM_PER_PX : WHEEL_ZOOM_PER_PX);
    this.host.rig.zoomBy(Math.max(-MAX_ZOOM_PER_EVENT, Math.min(MAX_ZOOM_PER_EVENT, zoom)));
  };
}
