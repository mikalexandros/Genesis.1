/**
 * Procedural species portrait: an SVG drawn only from `SpeciesPortrait` (sim data) and the species'
 * body plan. Each body plan has its own anatomy (not one template recoloured); the portrait's
 * parameters set segments, limbs, manipulators, eyes, covering, pattern, colour and proportions.
 */
import type { JSX } from 'preact';
import type { BodyPlan, SpeciesPortrait } from '@/sim/types';

/** Small deterministic PRNG (mulberry32) for the portrait's minor jitter — drawn from the portrait seed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n: number): string => n.toFixed(1);
const hsl = (h: number, s: number, l: number, a = 1): string =>
  `hsla(${Math.round(((h % 360) + 360) % 360)}, ${Math.round(Math.max(0, Math.min(1, s)) * 100)}%, ${Math.round(Math.max(0, Math.min(1, l)) * 100)}%, ${a})`;

interface Paint {
  base: string; dark: string; light: string; accent: string; glow: string;
  /** Fill used for body parts: base colour + covering / pattern overlay. */
  body: string; overlays: string[];
  stroke: string; strokeW: number; dash?: string;
  opacity: number;
}

function Eye({ x, y, r, p, glow }: { x: number; y: number; r: number; p: Paint; glow: boolean }) {
  return (
    <g class="gx-portrait__eye">
      <circle cx={f(x)} cy={f(y)} r={f(r)} fill={glow ? p.glow : '#f4f1e8'} stroke={p.dark} stroke-width="0.8" />
      <circle cx={f(x + r * 0.15)} cy={f(y + r * 0.1)} r={f(r * 0.5)} fill={glow ? '#ffffff' : '#10121c'} />
      {!glow && <circle cx={f(x - r * 0.15)} cy={f(y - r * 0.25)} r={f(r * 0.18)} fill="#ffffff" opacity="0.85" />}
    </g>
  );
}

/** Eyes spread on an arc around (cx, cy). */
function eyesAround(cx: number, cy: number, spread: number, n: number, r: number, p: Paint, glow: boolean, arc = Math.PI * 0.6): JSX.Element[] {
  const out: JSX.Element[] = [];
  if (n <= 0) return out;
  if (n === 1) return [<Eye key="e0" x={cx} y={cy} r={r * 1.25} p={p} glow={glow} />];
  for (let i = 0; i < n; i++) {
    const t = -arc / 2 + (arc * i) / (n - 1);
    out.push(<Eye key={`e${i}`} x={cx + Math.sin(t) * spread} y={cy - Math.cos(t) * spread * 0.35 + spread * 0.25} r={r} p={p} glow={glow} />);
  }
  return out;
}

/** A tapered limb from (x0,y0) via a bend to (x1,y1). */
function limb(key: string, x0: number, y0: number, bx: number, by: number, x1: number, y1: number, w: number, p: Paint): JSX.Element {
  return (
    <path key={key} d={`M${f(x0)} ${f(y0)} Q${f(bx)} ${f(by)} ${f(x1)} ${f(y1)}`} fill="none" stroke={p.dark} stroke-width={f(w)} stroke-linecap="round"
      stroke-dasharray={p.dash} />
  );
}

/** Body shape filled with the base colour, then the covering / pattern overlay on top. */
function Shape({ el, p }: { el: (props: Record<string, string | number | undefined>) => JSX.Element; p: Paint }) {
  return (
    <>
      {el({ fill: p.body, stroke: p.stroke, 'stroke-width': p.strokeW, 'stroke-dasharray': p.dash, opacity: p.opacity })}
      {p.overlays.map((o) => el({ key: o, fill: o, stroke: 'none', opacity: p.opacity }))}
    </>
  );
}

const ell = (cx: number, cy: number, rx: number, ry: number, rot = 0) => (a: Record<string, string | number | undefined>) =>
  <ellipse cx={f(cx)} cy={f(cy)} rx={f(rx)} ry={f(ry)} transform={rot ? `rotate(${f(rot)} ${f(cx)} ${f(cy)})` : undefined} {...a} />;
const pathEl = (d: string) => (a: Record<string, string | number | undefined>) => <path d={d} {...a} />;

/** Crystal coverings are faceted: a polygon approximating an ellipse. */
function facetEll(cx: number, cy: number, rx: number, ry: number, r: () => number): string {
  const n = 7;
  let d = '';
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2 + 0.3;
    const k = 0.85 + r() * 0.25;
    d += `${i ? 'L' : 'M'}${f(cx + Math.cos(t) * rx * k)} ${f(cy + Math.sin(t) * ry * k)}`;
  }
  return d + 'Z';
}

function bodyEll(cx: number, cy: number, rx: number, ry: number, crystal: boolean, r: () => number, rot = 0) {
  return crystal ? pathEl(facetEll(cx, cy, rx, ry, r)) : ell(cx, cy, rx, ry, rot);
}

/* ---- body plans (viewBox 0 0 120 120, ground at y ≈ 108) ---- */

function biped(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) {
  const h = 34 + pt.elongation * 20, w = 15 + (1 - pt.elongation) * 9;
  const cy = 74 - h * 0.25, headR = 9 + pt.headSize * 10;
  const legs = Math.max(2, pt.limbs);
  const out: JSX.Element[] = [];
  for (let i = 0; i < legs; i++) {
    const x = 60 + (i - (legs - 1) / 2) * (w * 1.1 / Math.max(1, legs - 1));
    out.push(limb(`l${i}`, x, cy + h * 0.38, x + (x < 60 ? -5 : 5), 96, x + (x < 60 ? -3 : 3), 108, 5, p));
  }
  const arms = Math.max(0, pt.manipulators);
  for (let i = 0; i < arms; i++) {
    const side = i % 2 ? 1 : -1, row = Math.floor(i / 2);
    const y0 = cy - h * 0.25 + row * 9;
    out.push(limb(`a${i}`, 60 + side * w * 0.8, y0, 60 + side * (w + 14), y0 + 8 + r() * 6, 60 + side * (w + 8), y0 + 26, 3.5, p));
  }
  return (
    <g>
      {out}
      <Shape p={p} el={bodyEll(60, cy, w, h * 0.5, crystal, r)} />
      <Shape p={p} el={bodyEll(60, cy - h * 0.5 - headR * 0.75, headR * 0.95, headR, crystal, r)} />
      {eyesAround(60, cy - h * 0.5 - headR * 0.9, headR * 0.55, pt.eyes, 2.4 + pt.headSize * 1.6, p, glow)}
    </g>
  );
}

function quadruped(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) {
  const len = 22 + pt.elongation * 12, ht = 13 + (1 - pt.elongation) * 6, cy = 70, cx = 50;
  const headR = 7 + pt.headSize * 6;
  const legs = Math.max(4, pt.limbs);
  const out: JSX.Element[] = [];
  for (let i = 0; i < legs; i++) {
    const x = cx - len * 0.75 + (len * 1.5 * i) / Math.max(1, legs - 1);
    const back = i % 2 === 1;
    out.push(limb(`l${i}`, x, cy + ht * 0.5, x + (back ? 4 : -4), 92, x + (back ? 1 : -1), 108, back ? 4 : 5, p));
  }
  const tail = limb('tail', cx - len, cy - 2, cx - len - 10, cy - 18 - r() * 8, cx - len - 16, cy - 4, 3, p);
  const hx = cx + len + headR * 0.6, hy = cy - ht - headR * 0.5;
  const arms: JSX.Element[] = [];
  for (let i = 0; i < pt.manipulators; i++) {
    const a = -0.6 + (i / Math.max(1, pt.manipulators - 1)) * 1.2;
    arms.push(limb(`m${i}`, hx + headR * 0.6, hy + headR * 0.5, hx + headR + 8, hy + headR + 6 + a * 6, hx + headR + 4 + a * 4, hy + headR + 16, 2.2, p));
  }
  return (
    <g>
      {tail}{out}
      <path d={`M${f(cx + len * 0.6)} ${f(cy - ht * 0.4)} Q${f(hx - headR * 0.6)} ${f(cy - ht * 0.6)} ${f(hx - headR * 0.3)} ${f(hy + headR * 0.4)}`} fill="none" stroke={p.base} stroke-width={f(Math.max(6, headR * 0.9))} stroke-linecap="round" opacity={p.opacity} />
      <Shape p={p} el={bodyEll(cx, cy, len, ht, crystal, r)} />
      {arms}
      <Shape p={p} el={bodyEll(hx, hy, headR * 1.15, headR * 0.9, crystal, r, -12)} />
      {eyesAround(hx + headR * 0.2, hy - headR * 0.15, headR * 0.5, pt.eyes, 2 + pt.headSize * 1.5, p, glow, Math.PI * 0.5)}
    </g>
  );
}

function hexapod(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) {
  const segs = Math.max(3, Math.min(8, pt.segments));
  const total = 50 + pt.elongation * 22, seg = total / segs, cy = 66;
  const x0 = 52 - total / 2 + seg / 2;
  const legs = Math.max(6, pt.limbs);
  const out: JSX.Element[] = [];
  for (let i = 0; i < legs; i++) {
    const s = i % 2 ? 1 : -1, k = Math.floor(i / 2), pairs = Math.ceil(legs / 2);
    const x = x0 + seg * 0.6 + ((total - seg * 1.6) * k) / Math.max(1, pairs - 1);
    out.push(limb(`l${i}`, x, cy + 4, x + s * 3, cy - 14, x + s * 10 + (k - pairs / 2) * 3, 106 - (s > 0 ? 4 : 0), 2.6, p));
  }
  const segEls: JSX.Element[] = [];
  for (let i = 0; i < segs; i++) {
    const rx = seg * 0.62, ry = 9 + (i === segs - 1 ? 3 : 0) + Math.sin((i / segs) * Math.PI) * 4;
    segEls.push(<Shape key={`s${i}`} p={p} el={bodyEll(x0 + i * seg, cy, rx, ry, crystal, r)} />);
  }
  const headR = 7 + pt.headSize * 7, hx = x0 + segs * seg - seg * 0.2 + headR * 0.6, hy = cy - 6;
  const man: JSX.Element[] = [];
  for (let i = 0; i < pt.manipulators; i++) {
    const s = i % 2 ? 1 : -1, row = Math.floor(i / 2);
    man.push(limb(`m${i}`, hx, hy + 4 + row * 3, hx + 10 + row * 4, hy + s * 8 + 8, hx + 16 + row * 3, hy + 18 + s * 3, 2, p));
  }
  return (
    <g>
      {out}{segEls}{man}
      <path d={`M${f(hx)} ${f(hy - headR)} Q${f(hx + 6)} ${f(hy - headR - 16)} ${f(hx + 16)} ${f(hy - headR - 20)}`} fill="none" stroke={p.dark} stroke-width="1.6" />
      <path d={`M${f(hx - 2)} ${f(hy - headR)} Q${f(hx - 4)} ${f(hy - headR - 18)} ${f(hx + 4)} ${f(hy - headR - 26)}`} fill="none" stroke={p.dark} stroke-width="1.6" />
      <Shape p={p} el={bodyEll(hx, hy, headR, headR * 0.85, crystal, r)} />
      {eyesAround(hx + 1, hy - 2, headR * 0.55, pt.eyes, 1.8 + pt.headSize * 1.2, p, glow)}
    </g>
  );
}

function radial(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) {
  const arms = Math.max(5, Math.min(12, pt.limbs + pt.manipulators));
  const R = 20 + pt.headSize * 10, L = 22 + pt.elongation * 16, cx = 60, cy = 62;
  const out: JSX.Element[] = [];
  for (let i = 0; i < arms; i++) {
    const t = (i / arms) * Math.PI * 2 - Math.PI / 2 + r() * 0.08;
    const tip = R + L * (0.8 + r() * 0.3);
    const bx = cx + Math.cos(t + 0.25) * (R + L * 0.55), by = cy + Math.sin(t + 0.25) * (R + L * 0.55);
    out.push(
      <path key={`a${i}`} d={`M${f(cx + Math.cos(t - 0.22) * R * 0.8)} ${f(cy + Math.sin(t - 0.22) * R * 0.8)} Q${f(bx)} ${f(by)} ${f(cx + Math.cos(t) * tip)} ${f(cy + Math.sin(t) * tip)} Q${f(bx - Math.cos(t) * 4)} ${f(by - Math.sin(t) * 4)} ${f(cx + Math.cos(t + 0.22) * R * 0.8)} ${f(cy + Math.sin(t + 0.22) * R * 0.8)}Z`}
        fill={p.dark} stroke={p.stroke} stroke-width="0.8" opacity={p.opacity} />,
    );
  }
  const eyes: JSX.Element[] = [];
  for (let i = 0; i < pt.eyes; i++) {
    const t = (i / Math.max(1, pt.eyes)) * Math.PI * 2 - Math.PI / 2;
    eyes.push(<Eye key={`e${i}`} x={cx + Math.cos(t) * R * 0.55} y={cy + Math.sin(t) * R * 0.55} r={2.2 + pt.headSize} p={p} glow={glow} />);
  }
  return (
    <g>
      {out}
      <Shape p={p} el={bodyEll(cx, cy, R, R, crystal, r)} />
      <circle cx={cx} cy={cy} r={f(R * 0.25)} fill={p.dark} opacity="0.7" />
      {eyes}
    </g>
  );
}

function cephalopod(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) {
  const mw = 18 + pt.headSize * 8, mh = 24 + pt.elongation * 16, cx = 60, cy = 30 + mh * 0.5;
  const arms = Math.max(4, Math.min(12, pt.manipulators + pt.limbs));
  const out: JSX.Element[] = [];
  for (let i = 0; i < arms; i++) {
    const u = arms === 1 ? 0 : (i / (arms - 1)) * 2 - 1;
    const x0 = cx + u * mw * 0.7, y0 = cy + mh * 0.45;
    const x1 = cx + u * (mw + 26) + (r() - 0.5) * 8, y1 = 104 + (r() - 0.5) * 8;
    const bx = cx + u * mw * 0.4 + (r() - 0.5) * 20, by = y0 + 26;
    out.push(<path key={`t${i}`} d={`M${f(x0)} ${f(y0)} Q${f(bx)} ${f(by)} ${f(x1)} ${f(y1)}`} fill="none" stroke={p.dark} stroke-width={f(5 - Math.abs(u) * 1.8)} stroke-linecap="round" opacity={p.opacity} />);
    if (i % 2 === 0) out.push(<circle key={`s${i}`} cx={f((bx + x1) / 2)} cy={f((by + y1) / 2)} r="1.3" fill={p.light} />);
  }
  return (
    <g>
      {out}
      <Shape p={p} el={crystal ? pathEl(facetEll(cx, cy, mw, mh * 0.55, r)) : pathEl(`M${f(cx - mw)} ${f(cy + mh * 0.4)} C${f(cx - mw * 1.2)} ${f(cy - mh * 0.6)} ${f(cx - mw * 0.4)} ${f(cy - mh)} ${f(cx)} ${f(cy - mh)} C${f(cx + mw * 0.4)} ${f(cy - mh)} ${f(cx + mw * 1.2)} ${f(cy - mh * 0.6)} ${f(cx + mw)} ${f(cy + mh * 0.4)} Q${f(cx)} ${f(cy + mh * 0.65)} ${f(cx - mw)} ${f(cy + mh * 0.4)}Z`)} />
      {eyesAround(cx, cy + mh * 0.12, mw * 0.65, pt.eyes, 3 + pt.headSize * 2.5, p, glow, Math.PI * 0.8)}
    </g>
  );
}

function serpentine(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, _crystal: boolean) {
  const segs = Math.max(4, pt.segments + 3), amp = 12 + r() * 8, w = 9 + (1 - pt.elongation) * 6;
  const pts: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    pts.push([12 + u * 86, 72 + Math.sin(u * Math.PI * (1.6 + pt.elongation)) * amp - u * 22]);
  }
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    d += ` Q${f(x0 + (x1 - x0) * 0.5)} ${f(y0)} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)}`;
  }
  const [hx, hy] = pts[pts.length - 1];
  const headR = 7 + pt.headSize * 7;
  const bands: JSX.Element[] = [];
  for (let i = 1; i < pts.length - 1; i++) bands.push(<circle key={`b${i}`} cx={f(pts[i][0])} cy={f(pts[i][1])} r={f(w * 0.28)} fill={p.light} opacity="0.35" />);
  const man: JSX.Element[] = [];
  for (let i = 0; i < pt.manipulators; i++) {
    const s = i % 2 ? 1 : -1;
    man.push(limb(`m${i}`, hx - 8, hy + 3, hx - 2 + s * 4, hy + 14, hx + 6 + s * 6, hy + 18, 2, p));
  }
  return (
    <g>
      <path d={d} fill="none" stroke={p.dark} stroke-width={f(w + 2)} stroke-linecap="round" opacity={p.opacity} />
      <path d={d} fill="none" stroke={p.base} stroke-width={f(w)} stroke-linecap="round" stroke-dasharray={p.dash} opacity={p.opacity} />
      {bands}{man}
      <Shape p={p} el={ell(hx + 2, hy - 2, headR * 1.2, headR * 0.85, -20)} />
      {eyesAround(hx + 4, hy - 5, headR * 0.5, pt.eyes, 1.8 + pt.headSize * 1.4, p, glow, Math.PI * 0.5)}
    </g>
  );
}

function colonial(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) {
  const n = Math.max(7, Math.min(22, pt.segments * 3 + 4));
  const nodes: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i * 2.399 + r() * 0.3, rad = 6 + Math.sqrt(i / n) * (32 + pt.elongation * 10);
    nodes.push([60 + Math.cos(t) * rad, 62 + Math.sin(t) * rad * 0.8, 4 + r() * 5 + (i === 0 ? 5 + pt.headSize * 6 : 0)]);
  }
  const links: JSX.Element[] = [];
  for (let i = 1; i < n; i++) {
    let best = 0, bd = Infinity;
    for (let j = 0; j < i; j++) {
      const d = (nodes[i][0] - nodes[j][0]) ** 2 + (nodes[i][1] - nodes[j][1]) ** 2;
      if (d < bd) { bd = d; best = j; }
    }
    links.push(<line key={`k${i}`} x1={f(nodes[i][0])} y1={f(nodes[i][1])} x2={f(nodes[best][0])} y2={f(nodes[best][1])} stroke={p.dark} stroke-width="2.2" />);
  }
  const eyes: JSX.Element[] = [];
  for (let i = 0; i < Math.min(pt.eyes, n); i++) {
    const [x, y, rr] = nodes[(i * 3) % n];
    eyes.push(<Eye key={`e${i}`} x={x} y={y} r={Math.min(rr * 0.55, 3.2)} p={p} glow={glow} />);
  }
  return (
    <g>
      {links}
      {nodes.map(([x, y, rr], i) => <Shape key={`n${i}`} p={p} el={bodyEll(x, y, rr, rr, crystal, r)} />)}
      {eyes}
    </g>
  );
}

function floater(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) {
  const bw = 26 + pt.headSize * 10, bh = 20 + (1 - pt.elongation) * 10, cx = 60, top = 18, base = top + bh * 2;
  const n = Math.max(5, Math.min(14, pt.limbs + pt.manipulators + 4));
  const fil: JSX.Element[] = [];
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * 2 - 1, x = cx + u * bw * 0.85, len = 30 + pt.elongation * 30 + r() * 16;
    fil.push(<path key={`f${i}`} d={`M${f(x)} ${f(base - 2)} q${f(6 * Math.sin(i))} ${f(len * 0.35)} 0 ${f(len * 0.6)} t0 ${f(len * 0.4)}`} fill="none" stroke={p.light} stroke-width={i % 3 === 0 ? '2.2' : '1.1'} opacity="0.75" />);
  }
  const bell = `M${f(cx - bw)} ${f(base)} C${f(cx - bw * 1.1)} ${f(top)} ${f(cx + bw * 1.1)} ${f(top)} ${f(cx + bw)} ${f(base)} Q${f(cx + bw * 0.5)} ${f(base - 6)} ${f(cx)} ${f(base)} Q${f(cx - bw * 0.5)} ${f(base - 6)} ${f(cx - bw)} ${f(base)}Z`;
  return (
    <g>
      {fil}
      <Shape p={p} el={crystal ? pathEl(facetEll(cx, top + bh, bw, bh, r)) : pathEl(bell)} />
      <ellipse cx={cx} cy={f(top + bh * 0.9)} rx={f(bw * 0.45)} ry={f(bh * 0.35)} fill={p.light} opacity="0.3" />
      {eyesAround(cx, base - bh * 0.45, bw * 0.7, pt.eyes, 2 + pt.headSize * 1.5, p, glow, Math.PI * 0.9)}
    </g>
  );
}

function sessile(pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, _crystal: boolean) {
  const out: JSX.Element[] = [];
  const nodes: [number, number][] = [];
  const grow = (x: number, y: number, ang: number, len: number, w: number, depth: number, key: string): void => {
    const x1 = x + Math.cos(ang) * len, y1 = y + Math.sin(ang) * len;
    out.push(<path key={key} d={`M${f(x)} ${f(y)} Q${f((x + x1) / 2 + (r() - 0.5) * 8)} ${f((y + y1) / 2)} ${f(x1)} ${f(y1)}`} fill="none" stroke={p.dark} stroke-width={f(w)} stroke-linecap="round" />);
    if (depth <= 0) { nodes.push([x1, y1]); return; }
    const k = 2 + (r() < 0.35 ? 1 : 0);
    for (let i = 0; i < k; i++) grow(x1, y1, ang + (i - (k - 1) / 2) * (0.55 + r() * 0.3), len * (0.68 + pt.elongation * 0.12), w * 0.65, depth - 1, `${key}.${i}`);
  };
  const depth = Math.max(2, Math.min(4, Math.round(pt.segments / 2)));
  grow(60, 108, -Math.PI / 2, 26 + pt.elongation * 8, 7, depth, 'b');
  for (let i = 0; i < 3; i++) out.push(limb(`r${i}`, 60, 106, 52 + i * 8, 112, 40 + i * 20, 114, 2.4, p));
  return (
    <g>
      {out}
      {nodes.map(([x, y], i) => <Shape key={`n${i}`} p={p} el={ell(x, y, 3.2 + pt.headSize * 2.5, 3.2 + pt.headSize * 2.5)} />)}
      {nodes.slice(0, pt.eyes).map(([x, y], i) => <Eye key={`e${i}`} x={x} y={y} r={1.8} p={p} glow={glow} />)}
    </g>
  );
}

const PLANS: Record<BodyPlan, (pt: SpeciesPortrait, p: Paint, r: () => number, glow: boolean, crystal: boolean) => JSX.Element> = {
  'bilateral-biped': biped, 'bilateral-quadruped': quadruped, hexapod, radial, cephalopod, serpentine, colonial, floater, 'sessile-network': sessile,
};

/** Overlay pattern defs for covering and skin pattern. */
function Defs({ id, pt, p }: { id: string; pt: SpeciesPortrait; p: Paint }) {
  const r = rng(pt.seed ^ 0x9e3779b9);
  const spots: JSX.Element[] = [];
  if (pt.pattern === 'spotted' || pt.pattern === 'mottled' || pt.pattern === 'bioluminescent') {
    const n = pt.pattern === 'mottled' ? 7 : 5;
    for (let i = 0; i < n; i++) {
      const rr = pt.pattern === 'mottled' ? 2.5 + r() * 3 : 1 + r() * 1.4;
      spots.push(<circle key={i} cx={f(r() * 12)} cy={f(r() * 12)} r={f(rr)} fill={pt.pattern === 'bioluminescent' ? p.glow : p.dark} opacity={pt.pattern === 'mottled' ? 0.35 : 0.7} />);
    }
  }
  const cov: Record<SpeciesPortrait['covering'], JSX.Element | null> = {
    skin: null,
    scales: <path d="M0 4 q2 -3 4 0 q2 -3 4 0 M-2 8 q2 -3 4 0 q2 -3 4 0 q2 -3 4 0" fill="none" stroke={p.dark} stroke-width="0.5" opacity="0.6" />,
    fur: <path d="M1 0 l1 3 M5 1 l-1 3 M3 5 l1 3 M7 5 l-1 3" stroke={p.dark} stroke-width="0.6" opacity="0.5" />,
    feathers: <path d="M0 0 q4 4 8 0 M0 4 q4 4 8 0" fill="none" stroke={p.light} stroke-width="0.7" opacity="0.7" />,
    shell: <path d="M0 0 H8 M0 0 V8" stroke={p.dark} stroke-width="0.9" opacity="0.55" />,
    gel: <circle cx="4" cy="4" r="1.3" fill={p.light} opacity="0.35" />,
    crystal: <path d="M0 8 L4 0 L8 8" fill="none" stroke={p.light} stroke-width="0.6" opacity="0.6" />,
  };
  return (
    <defs>
      <pattern id={`${id}-cov`} width="8" height="8" patternUnits="userSpaceOnUse">{cov[pt.covering]}</pattern>
      <pattern id={`${id}-pat`} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform={`rotate(${Math.round(r() * 60 - 30)})`}>
        {pt.pattern === 'striped' && <rect x="0" y="0" width="12" height="4" fill={p.dark} opacity="0.45" />}
        {spots}
      </pattern>
      <radialGradient id={`${id}-sky`} cx="0.5" cy="0.35" r="0.75">
        <stop offset="0" stop-color={hsl(pt.hue + 180, 0.35, 0.22)} />
        <stop offset="1" stop-color={hsl(pt.hue + 200, 0.3, 0.07)} />
      </radialGradient>
      {pt.pattern === 'bioluminescent' && (
        <filter id={`${id}-glow`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      )}
    </defs>
  );
}

export function SpeciesPortraitSvg({ portrait: pt, bodyPlan, size = 132, title }: { portrait: SpeciesPortrait; bodyPlan: BodyPlan; size?: number; title: string }) {
  const id = `gxp${(pt.seed >>> 0).toString(36)}`;
  const gel = pt.covering === 'gel';
  const glow = pt.pattern === 'bioluminescent';
  const p: Paint = {
    base: hsl(pt.hue, pt.saturation, pt.lightness),
    dark: hsl(pt.hue, pt.saturation * 0.9, pt.lightness * 0.55),
    light: hsl(pt.hue + 15, pt.saturation * 0.7, Math.min(0.92, pt.lightness + 0.22)),
    accent: hsl(pt.hue + 40, pt.saturation, pt.lightness),
    glow: hsl(pt.hue + 150, 0.95, 0.7),
    body: hsl(pt.hue, pt.saturation, pt.lightness),
    overlays: [],
    stroke: hsl(pt.hue, pt.saturation, pt.lightness * 0.45),
    strokeW: pt.covering === 'shell' ? 1.8 : 1,
    dash: pt.covering === 'fur' ? '1.2 0.8' : undefined,
    opacity: gel ? 0.72 : 1,
  };
  if (pt.covering !== 'skin') p.overlays.push(`url(#${id}-cov)`);
  if (pt.pattern !== 'plain') p.overlays.push(`url(#${id}-pat)`);
  const draw = PLANS[bodyPlan] ?? biped;
  return (
    <svg class="gx-portrait" data-plan={bodyPlan} data-seed={pt.seed} width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={title}>
      <title>{title}</title>
      <Defs id={id} pt={pt} p={p} />
      <rect x="0" y="0" width="120" height="120" rx="10" fill={`url(#${id}-sky)`} />
      <ellipse cx="60" cy="110" rx="46" ry="5" fill="#000" opacity="0.35" />
      <g filter={glow ? `url(#${id}-glow)` : undefined}>{draw(pt, p, rng(pt.seed), glow, pt.covering === 'crystal')}</g>
    </svg>
  );
}
