/**
 * Map modes → colours. Turns a simulation GeoMapView (per-territory values already placed on the
 * legend's 0..1 scale) into the overlay the renderer draws, and describes the same colours for
 * the legend. Presentation only: every number comes from the view.
 */
import type { MapOverlay } from '@/render/api';
import type { GeoMapCell, GeoMapMode, GeoMapView, NationId, TerritoryId, TerritoryView } from '@/sim/types';

export type MapMode = 'none' | GeoMapMode;

export type RGB = [number, number, number];

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** Sequential ramps (low → high) and the diverging ramp for relations (hostile → neutral → friendly). */
const RAMPS: Record<Exclude<GeoMapMode, 'political'>, RGB[]> = {
  economic: ['#f7fbd5', '#b9e3b0', '#4bb8c0', '#2a6fb0', '#16246b'].map(hex),
  population: ['#fff6c4', '#fdd06e', '#fb8b3c', '#de2b22', '#7d0a2a'].map(hex),
  resources: ['#fbf3d8', '#f6d67f', '#f09a2f', '#c2540d', '#6a2a08'].map(hex),
  technology: ['#eef4fb', '#b9cdea', '#8f93cf', '#8a48a8', '#4f0c58'].map(hex),
  military: ['#fbeee6', '#f6b99d', '#ef6f52', '#c41f25', '#650812'].map(hex),
  environment: ['#a8182e', '#ef7a4a', '#fbe191', '#74c16b', '#0b6b3c'].map(hex),
  relations: ['#b01f2e', '#ee8d68', '#e3e4e8', '#6fb0d8', '#1f63ad'].map(hex),
};
const WAR_COLOR: RGB = [112, 8, 20];
const SELF_COLOR: RGB = [255, 214, 102];
const NO_DATA: RGB = [128, 134, 150];

export function rampColor(stops: readonly RGB[], t: number): RGB {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)];
}

/** A categorical colour that is stable for a hue: neighbouring hues differ in lightness and saturation too. */
export function politicalColor(hue: number): RGB {
  const frac = (v: number): number => v - Math.floor(v);
  const h = frac(hue) * 6;
  const s = 0.5 + 0.3 * frac(hue * 37.31);
  const l = 0.45 + 0.2 * frac(hue * 91.7);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** Colour and opacity (0..255) of one map cell. */
export function cellColor(mode: GeoMapMode, cell: GeoMapCell, selectedId: NationId | null): [number, number, number, number] {
  if (cell.territory.nationId === null) return [NO_DATA[0], NO_DATA[1], NO_DATA[2], 0];
  if (mode === 'political') return [...politicalColor(cell.t), 215];
  if (mode === 'relations') {
    if (cell.territory.nationId === selectedId) return [...SELF_COLOR, 215];
    if (cell.value === null) return [...NO_DATA, 120];
    if (cell.category === 'war') return [...WAR_COLOR, 225];
    return [...rampColor(RAMPS.relations, cell.t), 225];
  }
  if (cell.value === null) return [...NO_DATA, 120];
  return [...rampColor(RAMPS[mode], cell.t), 228];
}

/** CSS gradient of a mode's ramp for the legend (null for the categorical political mode). */
export function legendGradient(mode: GeoMapMode): string | null {
  if (mode === 'political') return null;
  const stops = RAMPS[mode];
  return `linear-gradient(90deg, ${stops.map((c, i) => `rgb(${c[0]},${c[1]},${c[2]}) ${(i / (stops.length - 1)) * 100}%`).join(', ')})`;
}

export const css = (c: readonly number[]): string => `rgb(${c[0]},${c[1]},${c[2]})`;
export const LEGEND_SWATCHES = { war: css(WAR_COLOR), self: css(SELF_COLOR), noData: css(NO_DATA) };

/**
 * Build the renderer overlay. `index` maps a territory id to its position in the list given to
 * `RenderHost.setMap`; `view` is null for the 'none' mode (only selection / hover are marked then).
 */
export function buildMapOverlay(
  territories: readonly TerritoryView[],
  index: ReadonlyMap<TerritoryId, number>,
  count: number,
  view: GeoMapView | null,
  selectedId: NationId | null,
  hoveredId: NationId | null,
): MapOverlay {
  const colors = new Uint8Array(count * 4);
  const owners = new Uint8Array(count);
  const selected = new Uint8Array(count);
  const hovered = new Uint8Array(count);
  const ownerIndex = new Map<NationId, number>();
  for (const t of territories) {
    const i = index.get(t.id);
    if (i === undefined || t.nationId === null) continue;
    let o = ownerIndex.get(t.nationId);
    if (o === undefined) {
      // 1..255; in the (impossible today) case of more owners the indices wrap, which only costs a border.
      o = (ownerIndex.size % 255) + 1;
      ownerIndex.set(t.nationId, o);
    }
    owners[i] = o;
    if (t.nationId === selectedId) selected[i] = 1;
    if (t.nationId === hoveredId) hovered[i] = 1;
  }
  if (view) {
    for (const cell of view.cells) {
      const i = index.get(cell.territory.id);
      if (i === undefined) continue;
      const c = cellColor(view.mode, cell, view.selectedId ?? selectedId);
      colors.set(c, i * 4);
    }
  }
  return { colors, owners, selected, hovered, borders: view ? 1 : 0, cloudFade: view ? 1 : 0.35, interactive: view !== null };
}
