/** Map-mode switcher with its legend, and the tooltip for the territory under the pointer. */
import { formatMoney, formatNumber, formatPercent } from '@/core/format';
import { LEGEND_SWATCHES, css, legendGradient, politicalColor, type MapMode } from '@/app/mapOverlay';
import type { GeoMapView } from '@/sim/types';
import { useApp } from '../ctx';

const MODE_LABEL: Record<MapMode, string> = {
  none: 'Off', political: 'Political', economic: 'Economy', population: 'People', resources: 'Resources',
  technology: 'Technology', military: 'Military', environment: 'Environment', relations: 'Relations',
};

/** A legend bound in the unit of the view (the numbers are the view's own min / max). */
function bound(v: GeoMapView, x: number): string {
  if (v.scale === 'diverging') return x < 0 ? `${x} hostile` : `+${x} friendly`;
  if (v.unit.startsWith('¤')) return formatMoney(x);
  if (v.max <= 1) return formatPercent(x, { digits: 2 });
  return formatNumber(x, 'short');
}

function Legend({ view }: { view: GeoMapView }) {
  const app = useApp();
  const gradient = legendGradient(view.mode);
  if (!gradient) {
    // Political: one colour per nation. Name the largest ones on the map.
    const majors = app.state ? app.sim.nationViews(app.state).slice(0, 6) : [];
    return (
      <div class="gx-map__legend" data-legend="political">
        <span class="gx-label">{view.label} — one colour per state; the largest:</span>
        <ul class="gx-map__cats">
          {majors.map((n) => <li key={n.id}><i style={{ background: css(politicalColor(n.hue)) }} />{n.name}</li>)}
        </ul>
      </div>
    );
  }
  const relations = view.mode === 'relations';
  const subject = relations && view.selectedId && app.state ? app.sim.nationView(app.state, view.selectedId)?.name ?? null : null;
  return (
    <div class="gx-map__legend" data-legend={view.mode}>
      <span class="gx-label">{view.label}{view.unit ? ` · ${view.unit}` : ''}{view.scale === 'log' ? ' · log scale' : ''}</span>
      <i class="gx-map__ramp" style={{ background: gradient }} />
      <div class="gx-map__ends"><span>{bound(view, view.min)}</span><span>{bound(view, view.max)}</span></div>
      {relations && (
        subject
          ? <ul class="gx-map__cats"><li><i style={{ background: LEGEND_SWATCHES.self }} />{subject}</li><li><i style={{ background: LEGEND_SWATCHES.war }} />At war with it</li></ul>
          : <p class="gx-dim gx-hint">Click a nation to see how the others stand with it.</p>
      )}
    </div>
  );
}

export function MapBar() {
  const app = useApp();
  const v = app.view.value;
  const mode = app.mapMode.value;
  const view = app.mapView.value;
  // Reading the tick keeps the phase current (cheap: one status query at the UI rate).
  void app.tick.value;
  const s = app.state;
  if (!s || !app.isEarthCiv || app.viewMode.value === 'galaxy' || app.sim.geoStatus(s).phase === 'locked') return null;
  if (app.viewedSystem.value !== s.player.homeSystemId) return null;
  if (v.focusId !== s.player.homeBodyId || (v.level !== 'planet' && v.level !== 'surface')) return null;
  const modes: MapMode[] = ['none', ...app.sim.geoMapModes];
  return (
    <div class="gx-map gx-glass" aria-label="World map">
      <div class="gx-map__modes" role="group" aria-label="Map mode">
        {modes.map((m) => (
          <button key={m} type="button" data-mode={m} aria-pressed={mode === m} onClick={() => app.setMapMode(m)}>{MODE_LABEL[m]}</button>
        ))}
      </div>
      {view && <Legend view={view} />}
    </div>
  );
}

export function MapTooltip() {
  const app = useApp();
  const h = app.mapHover.value;
  if (!h) return null;
  const flip = h.x > (app.renderer.canvas.clientWidth || 1280) - 260;
  return (
    <div class="gx-maptip gx-glass" role="status" style={{ transform: `translate3d(${Math.round(h.x + (flip ? -14 : 14))}px, ${Math.round(h.y + 16)}px, 0)${flip ? ' translateX(-100%)' : ''}` }}>
      <strong>{h.title}</strong>
      <span>{h.text}</span>
    </div>
  );
}
