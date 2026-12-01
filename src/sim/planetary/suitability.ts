/**
 * Suitability of a body for a species: score = clamp(100 − Σ factor penalties, 0, 100).
 * Each factor compares one present condition with the species' tolerance (comfortable band →
 * no penalty, survivable limit → the factor's maximum), then the civilization's adaptation
 * technologies remove a share of it (AdaptationStat effects, summed, capped at 1).
 */
import { speciesDescriptor } from '../life/model';
import { clamp, clamp01 } from '../../core/math';
import { formatPercent, formatTemperature } from '../../core/format';
import { TECHS, type TechSpec } from '../data/techs';
import { civStats } from '../stats/modifiers';
import type {
  AdaptationStat, BodyDescriptor, BodyId, CivState, Gas, GameState, KnowledgeLevel, ResourceKind, SpeciesId, SpeciesProfile,
  SuitabilityFactorId, SuitabilityFactorView, SuitabilityOptions, SuitabilityView, TechId, Tolerance,
} from '../types';
import { getBody } from '../universe';
import { knowledgeLevel } from './knowledge';
import { isGiant, partialPressure, type ClimateModel, type HazardModel } from './model';
import { bodyDerived, presentAnomaly, presentClimate } from './derived';

export const HUMAN_SPECIES_ID: SpeciesId = 'species:human';

/** Humans: comfortable bands and survivable limits around Earth's own conditions (physiological approximations). */
export function humanProfile(state: GameState): SpeciesProfile {
  return humanProfileFor(state.seed, state.player.homeBodyId ?? 'sol:earth');
}

function humanProfileFor(seed: string, homeId: BodyId): SpeciesProfile {
  const earth = getBody(seed, homeId);
  const t = earth.surface.meanTempC, g = earth.gravityG, p = earth.atmosphere?.pressureBar ?? 1;
  const o2 = partialPressure(earth.atmosphere, 'O2') || 0.21;
  return {
    id: HUMAN_SPECIES_ID,
    name: 'Humans',
    homeBodyId: homeId,
    temperatureC: { ideal: [t - 10, t + 10], limit: [t - 115, t + 65] },
    gravityG: { ideal: [0.8 * g, 1.2 * g], limit: [0.05 * g, 2.5 * g] },
    pressureBar: { ideal: [0.7 * p, 1.5 * p], limit: [0.06, 10 * p] },
    breathes: { gas: 'O2', partialPressureBar: { ideal: [0.75 * o2, 2.4 * o2], limit: [0.5 * o2, 7.6 * o2] } },
    toxicGases: { CO2: 0.005, SO2: 1e-6, H2S: 2e-5, CO: 5e-5, NH3: 5e-5, CH4: 0.05 },
    radiationMSvYr: { ideal: [0, 5], limit: [0, 1000] },
    waterCoverage: { ideal: [0.3, 0.8], limit: [0, 1] },
    needs: ['water', 'metals', 'silicates', 'organics'],
    biochemistry: 'carbon-water',
  };
}

/* ---- factor definitions ---- */

interface FactorDef { id: SuitabilityFactorId; name: string; unit: string; maxPenalty: number; level: KnowledgeLevel }
const FACTORS: readonly FactorDef[] = [
  { id: 'temperature', name: 'Temperature', unit: '°C', maxPenalty: 35, level: 2 },
  { id: 'atmosphere', name: 'Breathable air', unit: 'bar', maxPenalty: 15, level: 2 },
  { id: 'pressure', name: 'Air pressure', unit: 'bar', maxPenalty: 25, level: 2 },
  { id: 'gravity', name: 'Gravity', unit: 'g', maxPenalty: 30, level: 2 },
  { id: 'radiation', name: 'Radiation', unit: 'mSv/yr', maxPenalty: 20, level: 2 },
  { id: 'water', name: 'Water', unit: '', maxPenalty: 15, level: 2 },
  { id: 'resources', name: 'Resources', unit: '', maxPenalty: 10, level: 3 },
  { id: 'hazards', name: 'Hazards', unit: '', maxPenalty: 15, level: 3 },
  { id: 'biology', name: 'Biological compatibility', unit: '', maxPenalty: 10, level: 3 },
];

/** Hazards counted by their own factor are not counted again under "hazards". */
const OWN_FACTOR_HAZARDS = new Set(['vacuum', 'crushingPressure', 'toxicAir', 'extremeHeat', 'extremeCold', 'radiation']);

/** Deviation outside the comfortable band as 0..1 of the way to the survivable limit (linear or logarithmic). */
function deviation(v: number, tol: Tolerance, log: boolean): { t: number; side: 'low' | 'high' | 'ok' } {
  const [a, b] = tol.ideal, [lo, hi] = tol.limit;
  if (v >= a && v <= b) return { t: 0, side: 'ok' };
  if (v < a) {
    const t = log ? Math.log(a / Math.max(v, 1e-9)) / Math.log(a / Math.max(lo, 1e-9)) : (a - v) / Math.max(1e-9, a - lo);
    return { t: clamp01(Number.isFinite(t) ? t : 1), side: 'low' };
  }
  const t = log ? Math.log(v / Math.max(b, 1e-9)) / Math.log(Math.max(hi, b * 1.0001) / Math.max(b, 1e-9)) : (v - b) / Math.max(1e-9, hi - b);
  return { t: clamp01(Number.isFinite(t) ? t : 1), side: 'high' };
}

interface RawFactor { def: FactorDef; value: number | null; valueText: string; idealText: string; raw: number; stats: AdaptationStat[]; explanation: string; lethal: boolean; max: number }

const fmt = (x: number, digits = 3) => {
  if (!Number.isFinite(x)) return '—';
  if (x === 0) return '0';
  if (Math.abs(x) >= 10_000) return Math.round(x).toLocaleString('en-US');
  return String(Number(x.toPrecision(digits)));
};
const range = (r: [number, number], unit: string, digits = 2) => `${fmt(r[0], digits)} – ${fmt(r[1], digits)}${unit ? ' ' + unit : ''}`;

/** What the factors read besides the descriptor: the seed, the present anomaly and the climate at it. */
interface FactorEnv { seed: string; anomaly: number; climate: ClimateModel }
const envOf = (state: GameState, body: BodyDescriptor): FactorEnv => ({ seed: state.seed, anomaly: presentAnomaly(state, body.id), climate: presentClimate(state, body).climate });

function rawFactors(env: FactorEnv, body: BodyDescriptor, p: SpeciesProfile, level: KnowledgeLevel): RawFactor[] {
  const d = bodyDerived(env.seed, body);
  const anomaly = env.anomaly;
  const meanC = body.surface.meanTempC + anomaly;
  const atm = body.atmosphere;
  const P = atm?.pressureBar ?? 0;
  const out: RawFactor[] = [];
  for (const def of FACTORS) {
    if (level < def.level) {
      out.push({ def, value: null, valueText: 'Unknown', idealText: idealTextOf(def.id, p), raw: 0, stats: [], lethal: false, max: def.maxPenalty, explanation: `Not known yet: needs a ${def.level === 2 ? 'survey' : 'surface exploration'} of this world.` });
      continue;
    }
    let value = 0, t = 0, stats: AdaptationStat[] = [], explanation = '', valueText = '', max = def.maxPenalty;
    switch (def.id) {
      case 'temperature': {
        // The global mean hides bimodal climates (a locked world's furnace day side and frozen night
        // side can average to a mild number), so the climate zones count too: the best zone, and the
        // area-weighted deviation of all zones unless enough of the surface is near the comfortable band.
        value = meanC;
        const dv = deviation(value, p.temperatureC, false);
        const zones = env.climate.zones.filter((z) => z.share > 0);
        let best = 1, weighted = 0, comfy = 0, hot = 0, cold = 0, area = 0;
        for (const z of zones) {
          const zd = deviation(z.meanTempC, p.temperatureC, false);
          best = Math.min(best, zd.t);
          weighted += zd.t * z.share;
          area += z.share;
          if (zd.t <= 0.15) comfy += z.share;
          if (zd.side === 'high') hot += zd.t * z.share; else if (zd.side === 'low') cold += zd.t * z.share;
        }
        if (area > 0) { weighted /= area; comfy /= area; } else best = dv.t;
        const spread = weighted * clamp01(1 - comfy / 0.4);
        const tz = Math.max(dv.t, best, spread);
        t = Math.pow(tz, 2);
        const side = tz > dv.t + 1e-9 ? (hot >= cold ? 'high' : 'low') : dv.side;
        stats = t > 0 ? (side === 'high' ? ['adaptHeat'] : side === 'low' ? ['adaptCold'] : []) : [];
        valueText = formatTemperature(value);
        const lim = formatTemperature(side === 'high' ? p.temperatureC.limit[1] : p.temperatureC.limit[0]);
        const zoneNote = tz > dv.t + 0.02 && zones.length
          ? ` Only ${formatPercent(comfy, { digits: 2 })} of the surface is near that range (zones from ${formatTemperature(Math.min(...zones.map((z) => z.meanTempC)))} to ${formatTemperature(Math.max(...zones.map((z) => z.meanTempC)))}).`
          : '';
        explanation = `${valueText} mean; ${p.name} are comfortable at ${range(p.temperatureC.ideal, '°C')}${tz >= 1 ? ' and cannot survive beyond ' + lim : ''}.${zoneNote}`;
        break;
      }
      case 'atmosphere': {
        let breath = 0;
        if (p.breathes) {
          value = partialPressure(atm, p.breathes.gas);
          breath = deviation(value, p.breathes.partialPressureBar, false).t;
        }
        let worst: { gas: Gas; ratio: number } | null = null;
        for (const [gas, limit] of Object.entries(p.toxicGases) as [Gas, number][]) {
          const ratio = partialPressure(atm, gas) / limit;
          if (ratio > 1 && (!worst || ratio > worst.ratio)) worst = { gas, ratio };
        }
        const tox = worst ? clamp01(Math.log10(worst.ratio) / 2) : 0;
        t = Math.max(breath, tox);
        stats = t > 0 ? ['adaptAtmosphere'] : [];
        valueText = p.breathes ? `${fmt(value)} bar ${p.breathes.gas}` : 'n/a';
        const parts: string[] = [];
        if (p.breathes) parts.push(value <= 0 ? `No ${p.breathes.gas} to breathe` : `${fmt(value)} bar of ${p.breathes.gas} (comfortable: ${range(p.breathes.partialPressureBar.ideal, 'bar')})`);
        if (worst) parts.push(`${worst.gas} at ${fmt(worst.ratio, 2)}× the tolerable level`);
        explanation = parts.join('; ') + '.';
        break;
      }
      case 'pressure': {
        value = P;
        const dv = deviation(value, p.pressureBar, true);
        t = dv.t;
        stats = t > 0 ? ['adaptPressure'] : [];
        valueText = `${fmt(value)} bar`;
        explanation = `Surface pressure ${valueText}; ${p.name} are comfortable at ${range(p.pressureBar.ideal, 'bar')}.`;
        if (isGiant(body)) {
          // No solid surface at all: nothing to stand or build on, whatever the technology.
          max = 100; t = 1; stats = [];
          explanation = 'No solid surface: the atmosphere deepens into crushing fluid. Nothing can be built on it.';
        }
        break;
      }
      case 'gravity': {
        value = body.gravityG;
        const dv = deviation(value, p.gravityG, false);
        t = Math.pow(dv.t, 1.5);
        stats = dv.side === 'high' ? ['adaptHighGravity'] : dv.side === 'low' ? ['adaptLowGravity'] : [];
        valueText = `${fmt(value)} g`;
        explanation = `${valueText}; ${p.name} are comfortable at ${range(p.gravityG.ideal, 'g')}${dv.side === 'low' && t > 0 ? ': bones and muscles waste away' : dv.side === 'high' && t > 0 ? ': hearts and joints are overloaded' : ''}.`;
        break;
      }
      case 'radiation': {
        value = body.surface.radiationMSvYr;
        const dv = deviation(value, p.radiationMSvYr, true);
        t = Math.pow(dv.t, 1.5);
        stats = t > 0 ? ['adaptRadiation'] : [];
        valueText = `${fmt(value)} mSv/yr`;
        explanation = `Surface dose ${valueText}; ${p.name} are comfortable below ${fmt(p.radiationMSvYr.ideal[1])} mSv/yr.`;
        break;
      }
      case 'water': {
        const liquid = body.recipe.oceanLiquid === 'water' ? body.surface.waterCoverage : 0;
        value = clamp01(liquid + 0.4 * body.surface.iceCoverage);
        const dv = deviation(value, p.waterCoverage, false);
        t = Math.pow(dv.t, 2);
        stats = t > 0 ? ['adaptWater'] : [];
        valueText = formatPercent(value, { digits: 2 });
        explanation = dv.side === 'high'
          ? `Water covers almost everything (${valueText} usable water): little dry land to live on.`
          : `${formatPercent(liquid, { digits: 2 })} open water, ${formatPercent(body.surface.iceCoverage, { digits: 2 })} ice; ${p.name} need liquid water nearby.`;
        break;
      }
      case 'resources': {
        const need = p.needs;
        const shares = need.map((k) => Math.min(1, (body.resources[k] ?? 0) / 0.6));
        value = need.length ? shares.reduce((s, x) => s + x, 0) / need.length : 1;
        const dv = deviation(value, { ideal: [0.7, 1], limit: [0, 1] }, false);
        t = dv.t;
        stats = t > 0 ? ['adaptResources'] : [];
        valueText = formatPercent(value, { digits: 2 });
        const missing = need.filter((k, i) => shares[i] < 0.5).map(resourceName);
        explanation = `${valueText} of what ${p.name} depend on is at hand${missing.length ? `; scarce: ${missing.join(', ')}` : ''}.`;
        break;
      }
      case 'hazards': {
        const list = d.hazards.filter((h: HazardModel) => !OWN_FACTOR_HAZARDS.has(h.id));
        value = list.reduce((s, h) => s + h.severity, 0);
        const dv = deviation(value, { ideal: [0, 1], limit: [0, 3] }, false);
        t = dv.t;
        stats = t > 0 ? ['adaptHazards'] : [];
        valueText = fmt(value, 2);
        explanation = list.length ? `Hazards: ${list.slice(0, 4).map((h) => `${hazardName(h.id)} ${Math.round(h.severity * 100)}%`).join(', ')}.` : 'No notable natural hazards.';
        break;
      }
      case 'biology': {
        const home = p.homeBodyId === body.id;
        const same = p.biochemistry === 'carbon-water';
        value = home ? 1 : body.life === 'none' ? 0.5 : body.life === 'microbial' ? (same ? 0.6 : 0.4) : same ? 0.75 : 0.35;
        const dv = deviation(value, { ideal: [0.9, 1], limit: [0, 1] }, false);
        t = dv.t;
        stats = t > 0 ? ['adaptBiology'] : [];
        valueText = formatPercent(value, { digits: 2 });
        explanation = home ? `${p.name} evolved here.`
          : body.life === 'none' ? 'Lifeless: no soil, no food chain, everything must be brought or grown from scratch.'
            : body.life === 'microbial' ? 'Native microbes: unknown pathogens and soil chemistry, but a living world to build on.'
              : 'A native biosphere with its own chemistry: breathable niches, but strange proteins and possible pathogens.';
        break;
      }
    }
    out.push({ def, value, valueText, idealText: idealTextOf(def.id, p), raw: max * clamp01(t), stats, explanation, lethal: t >= 0.999, max });
  }
  return out;
}

function idealTextOf(id: SuitabilityFactorId, p: SpeciesProfile): string {
  switch (id) {
    case 'temperature': return range(p.temperatureC.ideal, '°C');
    case 'atmosphere': return p.breathes ? range(p.breathes.partialPressureBar.ideal, `bar ${p.breathes.gas}`) : 'No toxic gases';
    case 'pressure': return range(p.pressureBar.ideal, 'bar');
    case 'gravity': return range(p.gravityG.ideal, 'g');
    case 'radiation': return `below ${fmt(p.radiationMSvYr.ideal[1])} mSv/yr`;
    case 'water': return `${formatPercent(p.waterCoverage.ideal[0])} – ${formatPercent(p.waterCoverage.ideal[1])} of the surface`;
    case 'resources': return 'at least 70% of needs';
    case 'hazards': return 'mild';
    case 'biology': return 'compatible life';
  }
}

const RESOURCE_NAMES: Partial<Record<ResourceKind, string>> = { water: 'water', metals: 'metals', silicates: 'silicates', organics: 'organics', rareElements: 'rare elements', hydrocarbons: 'hydrocarbons', fissiles: 'fissiles', volatiles: 'volatiles', helium3: 'helium-3', exotics: 'exotic matter' };
const resourceName = (k: ResourceKind) => RESOURCE_NAMES[k] ?? k;
const HAZARD_NAMES: Record<string, string> = { stellarFlares: 'stellar flares', volcanism: 'volcanism', quakes: 'quakes', storms: 'storms', dustStorms: 'dust storms', acidRain: 'acid rain', impacts: 'impacts', tidalStress: 'tidal stress' };
const hazardName = (id: string) => HAZARD_NAMES[id] ?? id;

/* ---- adaptation ---- */

export const ADAPT_STATS: readonly AdaptationStat[] = ['adaptCold', 'adaptHeat', 'adaptAtmosphere', 'adaptPressure', 'adaptHighGravity', 'adaptLowGravity', 'adaptRadiation', 'adaptWater', 'adaptResources', 'adaptHazards', 'adaptBiology'];

type Shares = Record<AdaptationStat, number>;

function sharesOf(civ: CivState | null): Shares {
  const out = {} as Shares;
  const s = civ ? civStats(civ) : null;
  for (const id of ADAPT_STATS) out[id] = s ? clamp01(s[id]) : 0;
  return out;
}

function adaptValue(t: TechSpec, stat: AdaptationStat): number {
  let v = 0;
  for (const e of t.effects) if (e.stat === stat && e.op === 'add') v += e.value;
  return v;
}

const ADAPTATION_TECHS: readonly TechSpec[] = TECHS.filter((t) => ADAPT_STATS.some((s) => adaptValue(t, s) > 0));

/**
 * Share of a factor's penalty removed. Conditions at or beyond the survivable limit are only
 * partly tamed by adaptation (30% efficiency): technology makes them survivable, not benign.
 */
export const LETHAL_EFFICIENCY = 0.3;
const removedShare = (f: RawFactor, shares: Shares) => clamp01(f.stats.reduce((s, id) => s + shares[id], 0)) * (f.lethal ? LETHAL_EFFICIENCY : 1);
const mitigated = (f: RawFactor, shares: Shares) => f.raw * (1 - removedShare(f, shares));

function scoreOf(factors: RawFactor[], shares: Shares): number {
  let pen = 0;
  for (const f of factors) pen += mitigated(f, shares);
  return clamp(100 - pen, 0, 100);
}

/* ---- settlements (the gameplay consequence of suitability) ---- */

/** Share of its nominal yield a settlement delivers at a suitability score: 15% at 0, full from 70. */
export function settlementEfficiencyOfScore(score: number): number {
  return clamp01(0.15 + (0.85 * score) / 70);
}

/**
 * How well a crewed settlement on a home-system body works for a civilization: its suitability for
 * the species from `homeBodyId` with the given adaptation shares (fully explored, no anomaly), mapped
 * by settlementEfficiencyOfScore. Used by the modifier pipeline, so a species from a warm, 1 g world
 * gets less from a cold, low-g outpost until it researches the adaptations. Pure: home-system bodies
 * are authored (seed-independent).
 */
const SETTLEMENT_RAW = new Map<string, RawFactor[]>();
export function settlementEfficiency(homeBodyId: BodyId, bodyId: BodyId, shares: Partial<Record<AdaptationStat, number>>): number {
  // The raw factors do not depend on the shares (and the bodies are authored): computed once per pair.
  const key = `${homeBodyId}|${bodyId}`;
  let raw = SETTLEMENT_RAW.get(key);
  if (!raw) {
    const seed = 'settlement';
    const body = getBody(seed, bodyId);
    raw = rawFactors({ seed, anomaly: 0, climate: bodyDerived(seed, body).climate }, body, humanProfileFor(seed, homeBodyId), 3);
    SETTLEMENT_RAW.set(key, raw);
  }
  const sh = {} as Shares;
  for (const id of ADAPT_STATS) sh[id] = clamp01(shares[id] ?? 0);
  return settlementEfficiencyOfScore(scoreOf(raw, sh));
}

/* ---- view ---- */

const GRADES: SuitabilityView['grade'][] = ['Uninhabitable', 'Hostile', 'Marginal', 'Good', 'Ideal'];
/** Grade from the score, capped by how people could live there (one verdict, not two). */
function gradeOf(score: number | null, settlement: SuitabilityView['settlement']): SuitabilityView['grade'] {
  if (score === null) return 'Unknown';
  if (settlement === 'impossible') return 'Uninhabitable';
  let i = score >= 85 ? 4 : score >= 65 ? 3 : score >= 40 ? 2 : score >= 15 ? 1 : 0;
  // 'Uninhabitable' is reserved for worlds where no settlement can survive.
  i = Math.max(1, i);
  if (settlement === 'sealed-habitats') i = Math.min(i, 2);
  else if (settlement === 'protective-gear') i = Math.min(i, 3);
  return GRADES[i];
}

function severityOf(penalty: number, max: number): SuitabilityFactorView['severity'] {
  const r = max > 0 ? penalty / max : 0;
  return r <= 0.001 ? 'none' : r < 0.25 ? 'minor' : r < 0.6 ? 'major' : r < 0.999 ? 'severe' : 'lethal';
}

export function speciesProfileOf(state: GameState, speciesId?: SpeciesId): SpeciesProfile {
  if (speciesId && speciesId !== HUMAN_SPECIES_ID) {
    const alien = speciesDescriptor(state.seed, speciesId);
    if (!alien) throw new Error(`Unknown species "${speciesId}".`);
    return alien.profile;
  }
  return humanProfile(state);
}

export function suitability(state: GameState, bodyId: BodyId, opts?: SuitabilityOptions): SuitabilityView {
  const body = getBody(state.seed, bodyId);
  const p = opts?.profile ?? speciesProfileOf(state);
  const civId = opts?.civId === undefined ? state.player.civId : opts.civId;
  const civ = (civId && state.civs[civId]) || null;
  const level = knowledgeLevel(state, bodyId);
  const raw = rawFactors(envOf(state, body), body, p, level);
  const shares = sharesOf(civ);
  const done = new Set<TechId>(civ?.research.completed ?? []);
  const known = level >= 2;

  const factors: SuitabilityFactorView[] = raw.map((f) => {
    const penalty = mitigated(f, shares);
    const totalShare = f.stats.reduce((s, id) => s + shares[id], 0);
    const mitigatedBy: SuitabilityFactorView['mitigatedBy'] = [];
    for (const t of ADAPTATION_TECHS) {
      const v = f.stats.reduce((s, id) => s + adaptValue(t, id), 0);
      if (v <= 0) continue;
      const researched = done.has(t.id);
      const eff = f.lethal ? LETHAL_EFFICIENCY : 1;
      const reduction = eff * (researched ? f.raw * v * Math.min(1, 1 / Math.max(totalShare, 1)) : f.raw * Math.min(v, Math.max(0, 1 - totalShare)));
      mitigatedBy.push({ techId: t.id, name: t.name, researched, reduction: Math.round(reduction * 10) / 10 });
    }
    mitigatedBy.sort((a, b) => Number(b.researched) - Number(a.researched) || b.reduction - a.reduction);
    const removed = f.raw > 0 ? 1 - penalty / f.raw : 0;
    return {
      id: f.def.id, name: f.def.name, value: f.value, unit: f.def.unit, valueText: f.valueText, idealText: f.idealText,
      known: f.value !== null, rawPenalty: round1(f.raw), penalty: round1(penalty), maxPenalty: f.max,
      severity: severityOf(penalty, f.max),
      explanation: f.explanation + (f.raw > 0 && removed > 0.005 ? ` Adaptations remove ${formatPercent(removed, { digits: 2 })} of this penalty.` : ''),
      mitigatedBy,
    };
  });

  if (!known) {
    return {
      bodyId, speciesId: p.id, speciesName: p.name, score: null, baseScore: null, minScore: null, grade: 'Unknown',
      summary: level === 0 ? 'Nothing is known about this world.' : 'Only its orbit and size are known: a survey is needed to judge it.',
      settlement: null, confidence: 'none', factors, improvements: [],
    };
  }
  const score = round1(scoreOf(raw, shares));
  const baseScore = round1(scoreOf(raw, sharesOf(null)));
  const improvements: SuitabilityView['improvements'] = [];
  for (const t of ADAPTATION_TECHS) {
    if (done.has(t.id)) continue;
    const next = { ...shares };
    const ids: SuitabilityFactorId[] = [];
    for (const s of ADAPT_STATS) { const v = adaptValue(t, s); if (v > 0) next[s] = clamp01(next[s] + v); }
    for (const f of raw) if (f.raw > 0 && f.stats.some((s) => adaptValue(t, s) > 0)) ids.push(f.def.id);
    const gain = round1(scoreOf(raw, next) - score);
    if (gain > 0) improvements.push({ techId: t.id, name: t.name, gain, factorIds: ids });
  }
  improvements.sort((a, b) => b.gain - a.gain);
  const settlement = settlementOf(factors);
  // Unknown factors count nothing in `score` (the best case); `minScore` charges them in full.
  const unknownPenalty = raw.reduce((sum, f) => sum + (f.value === null ? f.max : 0), 0);
  return {
    bodyId, speciesId: p.id, speciesName: p.name, score, baseScore, minScore: round1(clamp(score - unknownPenalty, 0, 100)),
    grade: gradeOf(score, settlement),
    summary: summaryOf(factors, p, score), settlement,
    confidence: factors.every((f) => f.known) ? 'full' : 'partial', factors, improvements,
  };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/*
 * Score summaries for lists (systemView runs on every UI refresh). A score depends only on the
 * descriptor, the knowledge level, the civilization's adaptation stats (they change with its
 * technologies and era, as civStats' own cache does), the home world's anomaly and the profile
 * (derived from the home world): that tuple is the cache key.
 */
const SCORE_CACHE = new WeakMap<object, Map<string, { score: number | null; min: number | null }>>();
const NO_CIV = {};
export function suitabilityScore(state: GameState, bodyId: BodyId): { score: number | null; min: number | null } {
  const civ = (state.player.civId && state.civs[state.player.civId]) || null;
  const owner: object = civ ?? NO_CIV;
  let m = SCORE_CACHE.get(owner);
  if (!m) { m = new Map(); SCORE_CACHE.set(owner, m); }
  const key = `${state.seed}|${state.player.homeBodyId}|${civ ? `${civ.research.completed.length}|${civ.era}` : '-'}|${bodyId}|${knowledgeLevel(state, bodyId)}|${Math.round(presentAnomaly(state, bodyId) * 100)}`;
  let hit = m.get(key);
  if (!hit) {
    const v = suitability(state, bodyId);
    hit = { score: v.score, min: v.minScore };
    if (m.size > 5000) m.clear();
    m.set(key, hit);
  }
  return hit;
}

function settlementOf(f: SuitabilityFactorView[]): SuitabilityView['settlement'] {
  const r = (id: SuitabilityFactorId) => { const x = f.find((y) => y.id === id)!; return x.maxPenalty ? x.penalty / x.maxPenalty : 0; };
  const temp = f.find((x) => x.id === 'temperature')!;
  const press = f.find((x) => x.id === 'pressure')!;
  const lethalHeat = temp.severity === 'lethal' && (temp.value ?? 0) > 0;
  const lethalPressure = press.severity === 'lethal' && (press.value ?? 0) > 1;
  if (lethalHeat || lethalPressure || r('gravity') >= 0.999) return 'impossible';
  const life = ['atmosphere', 'pressure', 'temperature', 'radiation'] as SuitabilityFactorId[];
  if (life.some((id) => r(id) >= 0.6)) return 'sealed-habitats';
  if (life.some((id) => r(id) >= 0.15) || r('gravity') >= 0.4) return 'protective-gear';
  return 'open-air';
}

const PROBLEMS: Record<SuitabilityFactorId, [string, string]> = {
  temperature: ['too cold', 'too hot'],
  atmosphere: ['the air is unbreathable', 'the air is unbreathable'],
  pressure: ['the air is too thin', 'the pressure is crushing'],
  gravity: ['gravity is too weak', 'gravity is too strong'],
  radiation: ['radiation is dangerous', 'radiation is dangerous'],
  water: ['water is scarce', 'there is almost no dry land'],
  resources: ['key resources are scarce', 'key resources are scarce'],
  hazards: ['natural hazards are severe', 'natural hazards are severe'],
  biology: ['the biology is alien', 'the biology is alien'],
};

function summaryOf(f: SuitabilityFactorView[], p: SpeciesProfile, score: number): string {
  const bad = f.filter((x) => x.penalty >= 0.25 * x.maxPenalty && x.penalty >= 2).sort((a, b) => b.penalty - a.penalty);
  if (!bad.length) return score >= 85 ? `Comfortable for ${p.name}.` : `Liveable for ${p.name}, with minor drawbacks.`;
  const words = bad.slice(0, 3).map((x) => {
    const [lo, hi] = PROBLEMS[x.id];
    const ideal = x.id === 'temperature' ? p.temperatureC.ideal : x.id === 'pressure' ? p.pressureBar.ideal : x.id === 'gravity' ? p.gravityG.ideal : x.id === 'water' ? p.waterCoverage.ideal : null;
    return ideal && x.value !== null && x.value > ideal[1] ? hi : lo;
  });
  const uniq = [...new Set(words)];
  const s = uniq.length === 1 ? uniq[0] : `${uniq.slice(0, -1).join(', ')} and ${uniq[uniq.length - 1]}`;
  const st = settlementOf(f);
  const tail = st === 'impossible' ? '; no settlement can survive on the surface.' : st === 'sealed-habitats' ? '; sealed habitats needed.' : st === 'protective-gear' ? '; protective gear needed outdoors.' : '.';
  return s.charAt(0).toUpperCase() + s.slice(1) + tail;
}
