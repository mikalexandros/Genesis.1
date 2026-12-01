/** Statistics: charts of the recorded history and a browsable timeline of events. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { formatCalendar, formatMoney, formatNumber, formatPercent, formatPower, formatSigned, formatTemperature } from '@/core/format';
import type { EventKind, GameEvent } from '@/sim/types';
import { PanelHeader } from '../common';
import { focusEventId, statsTab, useGame } from '../ctx';
import { Icon } from '../icons';
import { LineChart, type ChartSeries } from './LineChart';

interface Metric {
  id: string;
  label: string;
  group: string;
  /** History series keys drawn on one shared axis. */
  series: { key: string; name: string }[];
  format: (v: number) => string;
  /** Line colours when the series have colours of their own elsewhere in the interface. */
  colors?: string[];
  /** Quantities spanning orders of magnitude get a log option. */
  logCapable: boolean;
  note: string;
}

const pct = (v: number): string => formatPercent(v, { digits: 3 });
const METRICS: Metric[] = [
  { id: 'population', label: 'Population', group: 'People', series: [{ key: 'population', name: 'Population' }], format: (v) => formatNumber(v, 'short'), logCapable: true, note: 'People alive.' },
  { id: 'growthRate', label: 'Growth', group: 'People', series: [{ key: 'growthRate', name: 'Growth rate' }], format: (v) => `${formatPercent(v, { signed: true, digits: 2 })}/yr`, logCapable: false, note: 'Population change per year.' },
  { id: 'health', label: 'Health', group: 'People', series: [{ key: 'health', name: 'Health' }], format: pct, logCapable: false, note: 'Health index.' },
  { id: 'education', label: 'Education', group: 'People', series: [{ key: 'education', name: 'Education' }], format: pct, logCapable: false, note: 'Education index.' },
  { id: 'stability', label: 'Stability', group: 'People', series: [{ key: 'stability', name: 'Stability' }], format: pct, logCapable: false, note: 'Social stability index.' },
  { id: 'qualityOfLife', label: 'Quality of life', group: 'People', series: [{ key: 'qualityOfLife', name: 'Quality of life' }], format: pct, logCapable: false, note: 'Quality-of-life index.' },
  { id: 'developmentIndex', label: 'Development', group: 'People', series: [{ key: 'developmentIndex', name: 'Development index' }], format: pct, logCapable: false, note: 'Composite of health, education and income.' },
  { id: 'urbanisation', label: 'Urbanisation', group: 'People', series: [{ key: 'urbanisation', name: 'Living in cities' }], format: pct, logCapable: false, note: 'Share of the population living in cities.' },
  { id: 'unrest', label: 'Unrest', group: 'People', series: [{ key: 'unrest', name: 'Unrest' }, { key: 'migrationPressure', name: 'Migration pressure' }], format: pct, logCapable: false, note: 'Accumulated grievance, and the pressure to move that feeds it.' },
  { id: 'gdp', label: 'GDP', group: 'Economy', series: [{ key: 'gdp', name: 'GDP' }], format: (v) => formatMoney(v), logCapable: true, note: 'Economic output per year.' },
  { id: 'gdpPerCapita', label: 'GDP per person', group: 'Economy', series: [{ key: 'gdpPerCapita', name: 'GDP per person' }], format: (v) => formatMoney(v), logCapable: true, note: 'Output per person per year.' },
  { id: 'treasury', label: 'Treasury', group: 'Economy', series: [{ key: 'treasury', name: 'Treasury' }], format: (v) => formatMoney(v), logCapable: true, note: 'Credits available to invest.' },
  { id: 'researchRate', label: 'Research', group: 'Economy', series: [{ key: 'researchRate', name: 'Research output' }], format: (v) => formatNumber(v, 'short'), logCapable: true, note: 'Research points per year.' },
  { id: 'energy', label: 'Energy', group: 'Economy', series: [{ key: 'energySupplyW', name: 'Supply' }, { key: 'energyDemandW', name: 'Demand' }], format: (v) => formatPower(v), logCapable: true, note: 'Energy supply against demand.' },
  { id: 'sectors', label: 'Sectors', group: 'Economy', series: [{ key: 'sectorAgriculture', name: 'Food & agriculture' }, { key: 'sectorIndustry', name: 'Industry & construction' }, { key: 'sectorServices', name: 'Trade & services' }], colors: ['#5fe3a1', '#e0905c', '#5b9bf0'], format: (v) => formatMoney(v), logCapable: true, note: 'Output per year by sector.' },
  { id: 'foodReserve', label: 'Food reserves', group: 'Economy', series: [{ key: 'foodReserve', name: 'Stored food' }], format: (v) => `${formatNumber(v * 12, 'long', 3)} months`, logCapable: false, note: 'Stored food, in months of consumption.' },
  { id: 'pollution', label: 'Pollution', group: 'Planet', series: [{ key: 'pollution', name: 'Pollution' }], format: pct, logCapable: false, note: 'Planetary pollution load.' },
  { id: 'climateAnomalyC', label: 'Climate', group: 'Planet', series: [{ key: 'climateAnomalyC', name: 'Climate anomaly' }], format: (v) => formatTemperature(v, { signed: true, decimals: 2 }), logCapable: false, note: 'Warming relative to the pre-industrial baseline.' },
  { id: 'co2ppm', label: 'CO₂', group: 'Planet', series: [{ key: 'co2ppm', name: 'Atmospheric CO₂' }], format: (v) => `${formatNumber(v, 'long', 4)} ppm`, logCapable: false, note: 'The carbon stock in the air; the temperature follows it with a lag.' },
  { id: 'seaLevelM', label: 'Sea level', group: 'Planet', series: [{ key: 'seaLevelM', name: 'Sea level' }], format: (v) => `${formatSigned(v, 3)} m`, logCapable: false, note: 'Relative to the pre-industrial sea; follows the temperature over centuries.' },
  { id: 'biodiversity', label: 'Biodiversity', group: 'Planet', series: [{ key: 'biodiversity', name: 'Biodiversity' }], format: pct, logCapable: false, note: 'Share of the biosphere intact.' },
  { id: 'resourceDepletion', label: 'Depletion', group: 'Planet', series: [{ key: 'fossilDepletion', name: 'Fossil fuels consumed' }, { key: 'mineralDepletion', name: 'Minerals consumed' }], format: pct, logCapable: false, note: 'Share of each non-renewable reserve consumed.' },
];
const GROUPS = ['People', 'Economy', 'Planet'];
const COLORS = ['var(--series-1)', 'var(--series-2)', '#5fe3a1'];

function Charts() {
  const g = useGame();
  const [metricId, setMetricId] = useState('population');
  const [scale, setScale] = useState<'auto' | 'log' | 'linear'>('auto');
  const [table, setTable] = useState(false);
  if (!g) return null;
  const h = g.state.history;
  const metric = METRICS.find((m) => m.id === metricId && m.series.every((s) => h.series[s.key])) ?? METRICS[0];
  const available = METRICS.filter((m) => m.series.every((s) => h.series[s.key]));
  const series: ChartSeries[] = metric.series.map((s, i) => ({ name: s.name, color: metric.colors?.[i] ?? COLORS[i], values: h.series[s.key] ?? [] }));
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) for (const v of s.values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const canLog = metric.logCapable && lo > 0;
  const log = canLog && (scale === 'log' || (scale === 'auto' && hi / lo > 50));
  const n = h.ages.length;
  const span = n > 1 ? h.ages[n - 1] - h.ages[0] : 0;
  const res = span > 20000 ? 100 : span > 2000 ? 10 : 1;
  const fx = (age: number): string => formatCalendar(age, res);
  const rows = table ? Array.from({ length: Math.min(n, 40) }, (_, i) => n - 1 - Math.round((i * (n - 1)) / Math.max(1, Math.min(n, 40) - 1))) : [];

  return (
    <div class="gx-stats">
      {GROUPS.map((grp) => (
        <div key={grp} class="gx-stats__group">
          <span class="gx-label">{grp}</span>
          <div class="gx-stats__chips">
            {available.filter((m) => m.group === grp).map((m) => (
              <button key={m.id} type="button" class="gx-chip" aria-pressed={m.id === metric.id} onClick={() => setMetricId(m.id)}>{m.label}</button>
            ))}
          </div>
        </div>
      ))}

      <div class="gx-stats__card">
        <div class="gx-stats__head">
          <div>
            <h3>{metric.label}</h3>
            <p class="gx-dim">{metric.note} {n > 1 ? `${fx(h.ages[0])} – ${fx(h.ages[n - 1])} · ${n} samples` : ''}</p>
          </div>
          <div class="gx-stats__tools">
            {canLog && (
              <div class="gx-seg" role="group" aria-label="Scale">
                <button type="button" aria-pressed={!log} onClick={() => setScale('linear')}>Linear</button>
                <button type="button" aria-pressed={log} onClick={() => setScale('log')}>Log</button>
              </div>
            )}
            <button type="button" class="gx-chip" aria-pressed={table} onClick={() => setTable(!table)}>Table</button>
          </div>
        </div>
        {series.length > 1 && (
          <ul class="gx-legend">
            {series.map((s) => <li key={s.name}><i style={{ background: s.color }} />{s.name}<strong>{s.values.length ? metric.format(s.values[s.values.length - 1]) : ''}</strong></li>)}
          </ul>
        )}
        {table ? (
          <div class="gx-table gx-scroll">
            <table>
              <thead><tr><th>When</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}</tr></thead>
              <tbody>
                {rows.map((i) => <tr key={i}><td>{fx(h.ages[i])}</td>{series.map((s) => <td key={s.name}>{metric.format(s.values[i])}</td>)}</tr>)}
              </tbody>
            </table>
            {n === 0 && <p class="gx-empty">No samples yet.</p>}
          </div>
        ) : (
          <LineChart xs={h.ages} series={series} log={log} formatY={metric.format} formatX={fx} />
        )}
      </div>
    </div>
  );
}

const KIND_NAME: Record<EventKind, string> = {
  era: 'Eras', tech: 'Technology', upgrade: 'Development', milestone: 'Milestones', population: 'Population', economy: 'Economy',
  environment: 'Environment', disaster: 'Disasters', discovery: 'Discoveries', society: 'Society', system: 'System', space: 'Space', galaxy: 'Galaxy',
};
const TIMELINE_MAX = 150;

function Timeline() {
  const g = useGame();
  const [kind, setKind] = useState<EventKind | 'all'>('all');
  const [openId, setOpenId] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const target = focusEventId.value;

  useEffect(() => {
    if (target === null) return;
    setKind('all');
    setOpenId(target);
    focusEventId.value = null;
    requestAnimationFrame(() => list.current?.querySelector(`[data-event="${target}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [target]);

  if (!g) return null;
  const { app, state } = g;
  const log = state.log;
  const kinds = Array.from(new Set(log.map((e) => e.kind)));
  const filtered: GameEvent[] = [];
  for (let i = log.length - 1; i >= 0 && filtered.length < TIMELINE_MAX; i--) {
    if (kind === 'all' || log[i].kind === kind) filtered.push(log[i]);
  }
  const system = app.sim.system(state, state.player.homeSystemId);
  const bodyName = (id: string): string => system.bodies.find((b) => b.id === id)?.name ?? (id === system.star.id ? system.star.name : id);

  const open = (e: GameEvent): void => {
    const closing = openId === e.id;
    setOpenId(closing ? null : e.id);
    if (!closing && e.ref?.bodyId) app.focusBody(e.ref.bodyId);
  };

  return (
    <div class="gx-tl">
      <div class="gx-tl__filters" role="group" aria-label="Filter events by kind">
        <button type="button" class="gx-chip" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>All · {log.length}</button>
        {kinds.map((k) => <button key={k} type="button" class="gx-chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_NAME[k] ?? k}</button>)}
      </div>
      {filtered.length === 0 ? (
        <p class="gx-empty">{log.length === 0 ? 'Nothing has happened yet. Events appear here as history unfolds.' : 'No events of this kind.'}</p>
      ) : (
        <ol class="gx-tl__list" ref={list}>
          {filtered.map((e) => (
            <li key={e.id} data-event={e.id} class={`gx-ev is-${e.severity}${openId === e.id ? ' is-open' : ''}`}>
              <button type="button" class="gx-ev__head" aria-expanded={openId === e.id} onClick={() => open(e)}>
                <span class="gx-ev__icon"><Icon id={e.icon} size={15} /></span>
                <span class="gx-ev__title">{e.title}</span>
                <span class="gx-ev__when">{formatCalendar(e.age)}</span>
              </button>
              {openId === e.id && (
                <div class="gx-ev__body">
                  <p>{e.text}</p>
                  {e.consequences && e.consequences.length > 0 && <ul>{e.consequences.map((c, i) => <li key={i}>{c}</li>)}</ul>}
                  {e.ref?.bodyId && <span class="gx-dim"><Icon id="focus" size={12} />Camera focused on {bodyName(e.ref.bodyId)}</span>}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {filtered.length >= TIMELINE_MAX && <p class="gx-dim gx-tl__more">Showing the latest {TIMELINE_MAX} matching events.</p>}
    </div>
  );
}

export function StatisticsPanel({ onClose }: { onClose: () => void }) {
  const tab = statsTab.value;
  return (
    <>
      <PanelHeader icon="stats" kicker="History" title="Statistics" onClose={onClose} />
      <div class="gx-tabs" role="tablist" aria-label="Statistics views">
        <button type="button" role="tab" aria-selected={tab === 'charts'} class={tab === 'charts' ? 'is-active' : ''} onClick={() => (statsTab.value = 'charts')}>Charts</button>
        <button type="button" role="tab" aria-selected={tab === 'timeline'} class={tab === 'timeline' ? 'is-active' : ''} onClick={() => (statsTab.value = 'timeline')}>Timeline</button>
      </div>
      <div class="gx-panel__body gx-scroll">{tab === 'charts' ? <Charts /> : <Timeline />}</div>
    </>
  );
}
