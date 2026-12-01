/**
 * Time-series chart for history data: one shared y-axis, thin lines, recessive grid, and a
 * crosshair with a readout that snaps to the nearest recorded sample.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

export interface ChartSeries {
  name: string;
  color: string;
  values: readonly number[];
}

interface Props {
  xs: readonly number[];
  series: readonly ChartSeries[];
  log: boolean;
  formatY: (v: number) => string;
  formatX: (x: number) => string;
  height?: number;
}

const PAD = { l: 58, r: 14, t: 12, b: 26 };

function niceTicks(lo: number, hi: number, count: number): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

function logTicks(lo: number, hi: number): number[] {
  const out: number[] = [];
  const a = Math.floor(Math.log10(lo));
  const b = Math.ceil(Math.log10(hi));
  const every = Math.max(1, Math.ceil((b - a) / 5));
  for (let e = a; e <= b; e += every) out.push(Math.pow(10, e));
  return out;
}

export function LineChart({ xs, series, log, formatY, formatX, height = 230 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { const w = Math.round(el.clientWidth); if (w > 0) setWidth(w); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = xs.length;
  const lastX = n ? xs[n - 1] : 0;
  const model = useMemo(() => {
    if (n < 2) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) for (const v of s.values) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    const useLog = log && lo > 0;
    if (useLog) {
      if (hi / lo < 1.02) { lo /= 1.5; hi *= 1.5; }
    } else {
      const padY = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
      // Keep a zero baseline when the data sits close to it; otherwise frame the data.
      lo = lo >= 0 && lo < (hi - lo) * 1.5 ? 0 : lo - padY;
      hi += padY;
    }
    const x0 = xs[0];
    const x1 = xs[n - 1];
    const iw = Math.max(40, width - PAD.l - PAD.r);
    const ih = height - PAD.t - PAD.b;
    const tl = useLog ? Math.log10(lo) : lo;
    const th = useLog ? Math.log10(hi) : hi;
    const X = (x: number): number => PAD.l + ((x - x0) / (x1 - x0 || 1)) * iw;
    const Y = (v: number): number => PAD.t + ih - (((useLog ? Math.log10(Math.max(v, lo)) : v) - tl) / (th - tl || 1)) * ih;
    const paths = series.map((s) => {
      let d = '';
      for (let i = 0; i < n; i++) d += `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)} ${Y(s.values[i]).toFixed(1)}`;
      return d;
    });
    const yTicks = (useLog ? logTicks(lo, hi) : niceTicks(lo, hi, 4)).filter((v) => v >= lo && v <= hi * (1 + 1e-9));
    const xTicks = [x0, x0 + (x1 - x0) / 2, x1];
    return { X, Y, paths, yTicks, xTicks, iw, ih, x0, x1 };
    // History arrays are mutated in place, so the dependency is their length and newest age.
  }, [n, lastX, width, height, log, series.map((s) => s.name).join('|')]);

  if (!model) {
    return <div ref={wrap} class="gx-chart is-empty" style={{ height: `${height}px` }}><p>History is still being recorded — let some time pass.</p></div>;
  }

  const onMove = (e: PointerEvent): void => {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const scale = width / (rect.width || width);
    const px = (e.clientX - rect.left) * scale;
    const x = model.x0 + ((px - PAD.l) / model.iw) * (model.x1 - model.x0);
    // Binary search for the nearest sample.
    let a = 0;
    let b = n - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (xs[m] < x) a = m; else b = m; }
    setHover(Math.abs(xs[a] - x) <= Math.abs(xs[b] - x) ? a : b);
  };

  const hi = hover !== null && hover < n ? hover : null;
  const hx = hi !== null ? model.X(xs[hi]) : 0;
  const tipLeft = hi !== null ? Math.min(Math.max(hx, 90), width - 90) : 0;

  return (
    <div ref={wrap} class="gx-chart" style={{ height: `${height}px` }}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`${series.map((s) => s.name).join(' and ')} over time`}>
        {model.yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={width - PAD.r} y1={model.Y(v)} y2={model.Y(v)} class="gx-chart__grid" />
            <text x={PAD.l - 8} y={model.Y(v) + 3.5} text-anchor="end" class="gx-chart__tick">{formatY(v)}</text>
          </g>
        ))}
        {model.xTicks.map((x, i) => (
          <text key={i} x={model.X(x)} y={height - 7} text-anchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} class="gx-chart__tick">{formatX(x)}</text>
        ))}
        {model.paths.map((d, i) => <path key={series[i].name} d={d} fill="none" stroke={series[i].color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />)}
        {hi !== null && (
          <g pointer-events="none">
            <line x1={hx} x2={hx} y1={PAD.t} y2={height - PAD.b} class="gx-chart__cross" />
            {series.map((s) => <circle key={s.name} cx={hx} cy={model.Y(s.values[hi])} r="4" fill={s.color} stroke="#0a0e22" stroke-width="2" />)}
          </g>
        )}
      </svg>
      {hi !== null && (
        <div class="gx-chart__tip" style={{ left: `${tipLeft}px` }}>
          <span class="gx-chart__tipx">{formatX(xs[hi])}</span>
          {series.map((s) => (
            <span key={s.name} class="gx-chart__tiprow"><i style={{ background: s.color }} />{series.length > 1 && <span>{s.name}</span>}<strong>{formatY(s.values[hi])}</strong></span>
          ))}
        </div>
      )}
    </div>
  );
}
