/**
 * Threshold events. Each is detected as a crossing between two consecutive evaluations of the
 * state, with separate onset / recovery levels so a value hovering at a threshold does not spam.
 * One-off milestones are remembered in the civilization's private slot (`ext.marks`). Famines,
 * golden ages and the other events with consequences live in systems/historic.ts.
 */
import { formatMoney, formatNumber } from '../../core/format';
import type { CivState, GameEvent, GameState, IconId, EventKind } from '../types';
import { emit } from './events';
import { markOnce } from './ext';

/** Fields of a Snapshot (a Float64Array: no allocation per field on the hot path). */
const SNAP_KEYS = ['population', 'gdp', 'climate', 'pollution', 'biodiversity', 'depletion', 'fossil', 'minerals', 'co2', 'sea', 'urban', 'energyStress'] as const;
type SnapshotKey = (typeof SNAP_KEYS)[number];
const AT = Object.fromEntries(SNAP_KEYS.map((k, i) => [k, i])) as Record<SnapshotKey, number>;

/**
 * The values whose crossings are events: population, gdp, climate anomaly, pollution, biodiversity,
 * resource depletion, fossil and mineral depletion, CO₂, sea level, urbanisation and the energy stress
 * (demand / supply), in that order.
 */
export type Snapshot = Float64Array;

export function snapshot(civ: CivState, into?: Snapshot): Snapshot {
  const d = civ.derived;
  const s = into ?? new Float64Array(SNAP_KEYS.length);
  s[0] = civ.population;
  s[1] = d.gdp;
  s[2] = civ.environment.climateAnomalyC;
  s[3] = civ.environment.pollution;
  s[4] = civ.environment.biodiversity;
  s[5] = civ.environment.resourceDepletion;
  s[6] = civ.resources.fossilDepletion;
  s[7] = civ.resources.mineralDepletion;
  s[8] = civ.environment.co2ppm;
  s[9] = civ.environment.seaLevelM;
  s[10] = civ.society.urbanisation;
  s[11] = d.energySupplyW > 0 ? d.energyDemandW / d.energySupplyW : 9;
  return s;
}

const POPULATION_MARKS = [1e6, 1e7, 1e8, 5e8, 1e9, 2e9, 4e9, 8e9, 1e10, 2e10, 5e10, 1e11];
const GDP_MARKS = [1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18];

interface Crossing {
  key: SnapshotKey;
  level: number;
  dir: 'up' | 'down';
  kind: EventKind;
  severity: GameEvent['severity'];
  icon: IconId;
  title: string;
  text: string;
}

const CROSSINGS: Crossing[] = [
  { key: 'climate', level: 1.5, dir: 'up', kind: 'environment', severity: 'notable', icon: 'climate', title: 'Warming passes +1.5 °C', text: 'The climate is now 1.5 °C warmer than before industry. Harvests and coasts begin to feel it.' },
  { key: 'climate', level: 2, dir: 'up', kind: 'environment', severity: 'notable', icon: 'climate', title: 'Warming passes +2 °C', text: 'Two degrees of warming: damage to food production and the economy accelerates.' },
  { key: 'climate', level: 3, dir: 'up', kind: 'environment', severity: 'notable', icon: 'climate', title: 'Warming passes +3 °C', text: 'Three degrees of warming reshape coasts, harvests and where people can live.' },
  { key: 'climate', level: 1.3, dir: 'down', kind: 'environment', severity: 'notable', icon: 'climate', title: 'The climate cools below +1.3 °C', text: 'Carbon drawdown is outpacing emissions; the anomaly is falling.' },
  { key: 'pollution', level: 0.7, dir: 'up', kind: 'environment', severity: 'notable', icon: 'pollution', title: 'Pollution crisis', text: 'Air, water and soil pollution reach levels that damage health and harvests everywhere.' },
  { key: 'pollution', level: 0.5, dir: 'down', kind: 'environment', severity: 'info', icon: 'pollution', title: 'Pollution recedes', text: 'Pollution has fallen back below crisis levels.' },
  { key: 'biodiversity', level: 0.5, dir: 'down', kind: 'environment', severity: 'notable', icon: 'leaf', title: 'Half of the living world is lost', text: 'Biodiversity has fallen to half of its natural level; harvests suffer with it.' },
  { key: 'biodiversity', level: 0.3, dir: 'down', kind: 'environment', severity: 'notable', icon: 'leaf', title: 'Ecological collapse', text: 'Less than a third of the natural biosphere remains.' },
  { key: 'biodiversity', level: 0.6, dir: 'up', kind: 'environment', severity: 'info', icon: 'leaf', title: 'The biosphere recovers', text: 'Biodiversity is climbing back above 60 % of its natural level.' },
  { key: 'depletion', level: 0.5, dir: 'up', kind: 'environment', severity: 'notable', icon: 'mining', title: 'Half of all reserves consumed', text: 'Half of the non-renewable resources are gone. Scarcity will begin to weigh on industry and fossil energy.' },
  { key: 'depletion', level: 0.8, dir: 'up', kind: 'environment', severity: 'notable', icon: 'mining', title: 'Resources nearly exhausted', text: 'Four fifths of the non-renewable resources have been consumed.' },
  { key: 'fossil', level: 0.5, dir: 'up', kind: 'economy', severity: 'notable', icon: 'energy', title: 'Peak fossil fuels', text: 'Half of the fossil fuels have been burnt. From here on every year of fossil energy is harder to extract; only clean energy escapes the squeeze.' },
  { key: 'minerals', level: 0.5, dir: 'up', kind: 'economy', severity: 'notable', icon: 'mining', title: 'Rich ores exhausted', text: 'Half of the accessible minerals have been mined. Industry will pay for it unless materials are recycled or substituted.' },
  { key: 'co2', level: 350, dir: 'up', kind: 'environment', severity: 'info', icon: 'climate', title: 'CO₂ passes 350 ppm', text: 'Carbon dioxide in the air is a quarter above its natural level. The warming it commits the planet to arrives over the following decades.' },
  { key: 'co2', level: 560, dir: 'up', kind: 'environment', severity: 'notable', icon: 'climate', title: 'CO₂ doubles', text: 'There is now twice as much carbon dioxide in the air as before industry.' },
  { key: 'co2', level: 350, dir: 'down', kind: 'environment', severity: 'notable', icon: 'climate', title: 'CO₂ falls below 350 ppm', text: 'Drawdown has removed most of the industrial carbon from the air; the temperature follows with a lag.' },
  { key: 'sea', level: 0.5, dir: 'up', kind: 'environment', severity: 'notable', icon: 'water', title: 'The sea rises half a metre', text: 'Low coasts and deltas are being lost. Settlement capacity shrinks and people are on the move.' },
  { key: 'sea', level: 1, dir: 'up', kind: 'environment', severity: 'notable', icon: 'water', title: 'The sea rises one metre', text: 'A metre of sea-level rise redraws the coastlines; the ice will keep melting for centuries.' },
  { key: 'urban', level: 0.5, dir: 'up', kind: 'society', severity: 'notable', icon: 'home', title: 'An urban civilization', text: 'For the first time more people live in cities than on the land.' },
  { key: 'energyStress', level: 1.15, dir: 'up', kind: 'economy', severity: 'notable', icon: 'energy', title: 'Energy shortage', text: 'Demand for energy outruns supply. Industry, research and daily life are throttled.' },
  { key: 'energyStress', level: 1, dir: 'down', kind: 'economy', severity: 'info', icon: 'energy', title: 'The energy shortage ends', text: 'Energy supply covers demand again.' },
];

const CROSSING_AT = CROSSINGS.map((c) => AT[c.key]);

function crossed(prev: number, cur: number, level: number, dir: 'up' | 'down'): boolean {
  return dir === 'up' ? prev < level && cur >= level : prev > level && cur <= level;
}

export function checkThresholds(state: GameState, civ: CivState, prev: Snapshot, cur: Snapshot, out: GameEvent[]): void {
  // One reference object shared by the events of this call (made only when there is one: the common case is none).
  let shared: GameEvent['ref'] | null = null;
  const refOf = () => (shared ??= { civId: civ.id, bodyId: civ.homeBodyId });
  for (let k = 0; k < CROSSINGS.length; k++) {
    const c = CROSSINGS[k], at = CROSSING_AT[k];
    if (!crossed(prev[at], cur[at], c.level, c.dir)) continue;
    emit(state, out, { kind: c.kind, severity: c.severity, icon: c.icon, title: c.title, text: c.text, ref: refOf() });
  }
  const pop0 = prev[AT.population], pop1 = cur[AT.population], gdp0 = prev[AT.gdp], gdp1 = cur[AT.gdp];
  for (const mark of POPULATION_MARKS) {
    if (!crossed(pop0, pop1, mark, 'up')) continue;
    const title = `Population reaches ${formatNumber(mark, 'long', 2)}`;
    if (!markOnce(civ, title)) continue;
    emit(state, out, {
      kind: 'population', severity: 'notable', icon: 'population', title,
      text: `${civ.name} now numbers ${formatNumber(mark, 'long', 2)} people.`, ref: refOf(),
    });
  }
  for (const mark of GDP_MARKS) {
    if (!crossed(gdp0, gdp1, mark, 'up')) continue;
    const title = `Economy reaches ${formatMoney(mark, 'long', 2)}`;
    if (!markOnce(civ, title)) continue;
    emit(state, out, {
      kind: 'economy', severity: 'info', icon: 'chart', title,
      text: `The yearly output of ${civ.name} passes ${formatMoney(mark, 'long', 2)}.`, ref: refOf(),
    });
  }
}
