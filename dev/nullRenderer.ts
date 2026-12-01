/**
 * Stand-in RenderHost for developing the interface: paints a static space backdrop with a 2D
 * canvas and keeps just enough camera state (focus, level, labels, picking) for the UI to drive.
 */
import type { CameraState, GalaxyLabelAnchor, LabelAnchor, QualityPreference, RenderHost, RendererOptions, ViewInfo, ViewLevel } from '@/render/api';
import type { BodyId, SystemDescriptor } from '@/sim/types';

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeNullRenderer(opts: RendererOptions): RenderHost {
  const canvas = opts.canvas;
  const ctx = canvas.getContext('2d');
  let quality: QualityPreference = opts.quality;
  const galaxyLabels: GalaxyLabelAnchor[] = [];
  let focusId: BodyId = 'sol:earth';
  let level: ViewLevel = 'planet';
  let system: SystemDescriptor | null = null;
  let dirty = true;
  let w = 0;
  let h = 0;
  let busyUntil = 0;
  const labels: LabelAnchor[] = [];
  const picks = new Set<(id: BodyId) => void>();
  const cam = { distanceKm: 28000, yaw: 0.6, pitch: 0.2 };

  const radiusOf = (id: BodyId): number => {
    if (!system) return 6371;
    if (id === system.star.id) return system.star.radiusKm;
    return system.bodies.find((b) => b.id === id)?.radiusKm ?? 6371;
  };
  const disc = (): { x: number; y: number; r: number } => ({ x: w * 0.64, y: h * 0.56, r: Math.min(w, h) * (level === 'planet' ? 0.3 : 0.035) });

  function paint(): void {
    if (!ctx) return;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#03040a');
    g.addColorStop(0.55, '#070a1f');
    g.addColorStop(1, '#0b1030');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const rnd = mulberry(7);
    for (let i = 0; i < 420; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const s = rnd();
      ctx.fillStyle = `rgba(${200 + Math.floor(rnd() * 55)}, ${205 + Math.floor(rnd() * 40)}, 255, ${0.15 + s * 0.6})`;
      ctx.fillRect(x, y, s > 0.94 ? 1.6 : 1, s > 0.94 ? 1.6 : 1);
    }
    const d = disc();
    if (level !== 'planet') {
      // System view: orbits around a small star.
      ctx.strokeStyle = 'rgba(150,175,255,0.16)';
      ctx.lineWidth = 1;
      for (let i = 1; i <= 6; i++) {
        ctx.beginPath();
        ctx.ellipse(d.x, d.y, i * d.r * 2.6, i * d.r * 1.0, -0.2, 0, Math.PI * 2);
        ctx.stroke();
      }
      const sg = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r * 4);
      sg.addColorStop(0, '#fff6dc');
      sg.addColorStop(0.25, 'rgba(255,214,150,0.85)');
      sg.addColorStop(1, 'rgba(255,190,120,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r * 4, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const halo = ctx.createRadialGradient(d.x, d.y, d.r * 0.96, d.x, d.y, d.r * 1.12);
    halo.addColorStop(0, 'rgba(110,170,255,0.5)');
    halo.addColorStop(1, 'rgba(110,170,255,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r * 1.12, 0, Math.PI * 2);
    ctx.fill();
    const pg = ctx.createRadialGradient(d.x - d.r * 0.45, d.y - d.r * 0.4, d.r * 0.05, d.x - d.r * 0.2, d.y - d.r * 0.15, d.r * 1.25);
    pg.addColorStop(0, '#8fc4ff');
    pg.addColorStop(0.3, '#3d79c9');
    pg.addColorStop(0.62, '#173a78');
    pg.addColorStop(0.86, '#060d24');
    pg.addColorStop(1, '#02030a');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }

  function updateLabels(): void {
    labels.length = 0;
    if (!system) return;
    const d = disc();
    const nameOf = (id: BodyId): string => (id === system!.star.id ? system!.star.name : system!.bodies.find((b) => b.id === id)?.name ?? id);
    if (level === 'planet') {
      labels.push({ id: focusId, name: nameOf(focusId), kind: focusId === system.star.id ? 'star' : 'planet', x: d.x, y: d.y, visible: true, emphasis: 1, screenRadius: d.r });
      const moon = system.bodies.find((b) => b.parentId === focusId);
      if (moon) labels.push({ id: moon.id, name: moon.name, kind: 'moon', x: w * 0.3, y: h * 0.32, visible: true, emphasis: 0.7, screenRadius: 3 });
    } else {
      labels.push({ id: system.star.id, name: system.star.name, kind: 'star', x: d.x, y: d.y, visible: true, emphasis: 1, screenRadius: d.r });
      system.bodies.filter((b) => b.kind === 'planet').slice(0, 6).forEach((b, i) => {
        const a = 0.7 + i * 1.3;
        labels.push({ id: b.id, name: b.name, kind: 'planet', x: d.x + Math.cos(a) * (i + 1) * d.r * 2.6, y: d.y + Math.sin(a) * (i + 1) * d.r, visible: true, emphasis: b.id === focusId ? 1 : 0.7, screenRadius: 3 });
      });
    }
  }

  const onClick = (e: MouseEvent): void => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    for (const l of labels) {
      if (Math.hypot(x - l.x, y - l.y) <= Math.max(l.screenRadius, 10)) {
        for (const cb of picks) cb(l.id);
        return;
      }
    }
  };
  canvas.addEventListener('click', onClick);
  let tone: 'aces' | 'agx' = 'aces';

  return {
    canvas,
    setQuality(q) { quality = q; busyUntil = performance.now() + 900; },
    setToneMapping(op) { tone = op; },
    qualityInfo() {
      const level = quality === 'auto' ? 'low' : quality;
      return { preference: quality, level, postFx: { toneMapping: tone, exposure: 1, bloom: false, glare: false }, reason: quality === 'auto' ? 'Null renderer.' : null };
    },
    getGalaxyLabels() { return galaxyLabels; },
    galaxySystemAt() { return null; },
    onGalaxyPick() { return () => {}; },
    focusGalaxy() {},
    resize() {
      const cw = Math.max(1, Math.round(canvas.clientWidth));
      const ch = Math.max(1, Math.round(canvas.clientHeight));
      if (cw !== w || ch !== h) {
        w = cw;
        h = ch;
        canvas.width = cw;
        canvas.height = ch;
        dirty = true;
      }
    },
    frame(input) {
      system = input.system;
      if (dirty) { dirty = false; paint(); }
      updateLabels();
    },
    focus(bodyId, o) {
      if (bodyId !== focusId) { focusId = bodyId; if (!o?.instant) busyUntil = performance.now() + 500; }
      level = 'planet';
      cam.distanceKm = radiusOf(bodyId) * (o?.distanceRadii ?? 4.4);
      dirty = true;
    },
    zoomToLevel(l) { level = l; cam.distanceKm = l === 'planet' ? radiusOf(focusId) * 4.4 : 9e9; dirty = true; },
    getView(): ViewInfo {
      return { level, focusId, distanceKm: cam.distanceKm, altitudeKm: Math.max(0, cam.distanceKm - radiusOf(focusId)), transitioning: false };
    },
    getCameraState(): CameraState { return { focusId, distanceKm: cam.distanceKm, yaw: cam.yaw, pitch: cam.pitch }; },
    setCameraState(s) { focusId = s.focusId; cam.distanceKm = s.distanceKm; cam.yaw = s.yaw; cam.pitch = s.pitch; level = s.distanceKm > radiusOf(s.focusId) * 200 ? 'system' : 'planet'; dirty = true; },
    getLabels: () => labels,
    onPick(cb) { picks.add(cb); return () => picks.delete(cb); },
    // The stand-in has no globe to draw a map on.
    setMap() {},
    setMapOverlay() {},
    territoryAt: () => -1,
    onMapPointer: () => () => {},
    isBusy: () => performance.now() < busyUntil,
    stats: () => ({ fps: 60, frameMs: 16, drawCalls: quality === 'low' ? 1 : 2, triangles: 0 }),
    dispose() { canvas.removeEventListener('click', onClick); picks.clear(); },
  };
}
