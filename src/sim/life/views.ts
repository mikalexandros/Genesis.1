/**
 * Phase 5 observed views. Everything here is what the player can know: bodies are seen as they
 * were `distanceLy` years ago, stages and traits only as far as knowledge and detections reveal them,
 * unknown = null. Ground truth comes from ./model.ts (pure histories) and `state.life` (civilizations).
 */
import { clamp01 } from '../../core/math';
import type {
  AlienCivId, AlienCivState, AlienCivView, AlienMilestone, AlienMilestoneView, BodyId, BodyVisualState, DiscoveryView, GameState,
  LifeDiscovery, LifeStage, LifeStatsOptions, LifeStatsView, LifeView, SignatureKind, SignatureStat, SignatureView, SpeciesId, SpeciesView, TechId,
} from '../types';
import { LIFE_STAGES, LIFE_TARGET_REACH, lifeStageDef, signatureDef } from '../data/life';
import { eraById } from '../data/eras';
import { TECHS } from '../data/techs';
import { bodyVisual } from '../queries';
import { bodyKnowledgeView } from '../planetary/knowledge';
import { getBody, getSystem } from '../universe';
import { defaultBodyVisual } from '../universe/defaults';
import { EARTH_ID } from '../universe/sol';
import { biosphere, civTraits, speciesOfBody, vegetationAt } from './model';
import { fullHistory, fullHistoryOf, stageOf } from './history';
import { hasSubsurfaceOcean } from './prehistory';
import { civIdOf, civStageIndex, megastructureOf, ruinsUntil, sampleAt } from './civ';
import { civDiscovered, detectCtx, distanceOf, knowledgeOf, reachToward } from './detect';

/* ------------------------------------------------------------------ helpers */

const isTechno = (k: SignatureKind) => signatureDef(k).category === 'technosignature';
const playerCiv = (state: GameState) => (state.player.civId && state.civs[state.player.civId]) || null;

function discoveriesOf(state: GameState, bodyId: BodyId): LifeDiscovery[] {
  return state.life.discoveries.filter((d) => d.bodyId === bodyId);
}

function sigView(d: LifeDiscovery): SignatureView {
  return { kind: d.kind, category: d.category, name: signatureDef(d.kind).name, detectedAt: d.age, emittedAge: d.emittedAge };
}

/** Stage index (5..9) of the player civilization, from its era. */
export function playerStageIndex(state: GameState): number | null {
  const civ = playerCiv(state);
  if (!civ) return null;
  const i = eraById(civ.era).index;
  return i === 0 ? 5 : i <= 4 ? 6 : i <= 7 ? 7 : i <= 9 ? 8 : 9;
}

const stageFields = (stage: LifeStage | null) => {
  if (stage === null) return { stage: null, stageIndex: null, stageName: null };
  const def = lifeStageDef(stage);
  return { stage, stageIndex: def.index, stageName: def.name };
};

const fmtLy = (x: number) => `${x >= 100 ? Math.round(x) : Math.round(x * 10) / 10} ly`;

/** Unresearched technologies (catalog order) whose reach would make `stat` cover `need` light-years. */
function techsToReach(state: GameState, stat: string, current: number, need: number): TechId[] {
  const done = new Set(playerCiv(state)?.research.completed ?? []);
  const out: TechId[] = [];
  let sum = current;
  for (const t of TECHS) {
    if (sum >= need) break;
    if (done.has(t.id)) continue;
    const v = t.effects.reduce((s, e) => s + (e.stat === stat && e.op === 'add' ? e.value : 0), 0);
    if (v > 0) { out.push(t.id); sum += v; }
  }
  return sum >= need ? out : [];
}

/** Living (stage 5..9) civilization of a body as observed now, or the dead one's remains; null when none is known. */
function knownCiv(state: GameState, bodyId: BodyId): AlienCivState | null {
  const civ = state.life.civs[civIdOf(bodyId)];
  return civ && civDiscovered(state, civ.id) ? civ : null;
}

/* ------------------------------------------------------------------ life view */

const HIDDEN_SOLVENTS = new Set(['subsurface', 'hydrocarbon']);
const REACH_TEXT: Record<SignatureStat, string> = {
  detectRadioLy: 'Radio leakage of a civilization there would be heard',
  detectOpticalLy: 'Night-side city lights there would be imaged',
  detectSpectraLy: 'Industrial gases in its air would be measured',
  detectInfraredLy: 'Waste heat of megastructures there would show',
};

export function lifeView(state: GameState, bodyId: BodyId): LifeView {
  const body = getBody(state.seed, bodyId);
  const sysId = bodyId.split(':')[0];
  const ctx = detectCtx(state);
  const knowledge = knowledgeOf(state, ctx, bodyId);
  const home = sysId === state.player.homeSystemId;
  const d = home ? 0 : distanceOf(state, ctx, sysId);
  const observedAge = state.age - d;
  const base = { bodyId, knowledge, distanceLy: d, lightDelayYears: d, observedAge };
  if (home) {
    // The home system: only what is known about it; Earth is the player's own world.
    if (bodyId === EARTH_ID || bodyId === state.player.homeBodyId) {
      const idx = playerStageIndex(state);
      const st = idx !== null ? (['intelligent', 'early-civ', 'industrial', 'advanced', 'spacefaring'] as const)[idx - 5] : stageOf(fullHistory(state.seed, bodyId), state.age);
      return { ...base, ...stageFields(st), stageIsMinimum: false, biosphere: biosphere(state.seed, bodyId, state.age), signatures: [], speciesIds: [], civId: null, ruins: false, next: [] };
    }
    // An ocean under an ice shell cannot be seen into from outside: its life stays unknown.
    const st = knowledge >= 3 && !hasSubsurfaceOcean(body) ? stageOf(fullHistory(state.seed, bodyId), state.age) : null;
    return { ...base, ...stageFields(st), stageIsMinimum: false, biosphere: null, signatures: [], speciesIds: [], civId: null, ruins: false, next: [] };
  }
  const f = fullHistoryOf(state.seed, body);
  const found = discoveriesOf(state, bodyId);
  const signatures = found.map(sigView);
  const civ = knownCiv(state, bodyId);
  const hidden = !!f.basis && HIDDEN_SOLVENTS.has(f.basis.solvent);
  // Stage, as far as it can be told.
  let stage: LifeStage | null = null;
  let minimum = false;
  const truth = stageOf(f, observedAge);
  const bioTruth: LifeStage = civStageIndex(truth) >= 5 || truth === 'extinct' || truth === 'abandoned' ? 'land' : truth === 'collapsed' ? 'land' : truth;
  if (civ && found.some((x) => isTechno(x.kind))) stage = sampleAt(civ, observedAge)?.stage ?? null;
  else if (knowledge >= 3 && !hidden) stage = bioTruth;
  else if (found.some((x) => x.kind === 'red-edge')) { stage = 'land'; minimum = true; }
  else if (found.some((x) => x.kind === 'disequilibrium')) { stage = 'aquatic'; minimum = true; }
  const bio = knowledge >= 3 && !hidden ? biosphere(state.seed, bodyId, observedAge) : null;
  // What would reveal more.
  const next: LifeView['next'] = [];
  if (knowledge < 2) {
    const k = bodyKnowledgeView(state, bodyId).next;
    if (k && k.techIds.length) next.push({ techIds: k.techIds, text: `Spectroscopy of its atmosphere would show biosignatures. ${k.text}` });
  } else if (knowledge < 3 && !hidden) {
    const k = bodyKnowledgeView(state, bodyId).next;
    if (k && k.techIds.length) next.push({ techIds: k.techIds, text: `A mapped surface would show its biosphere, settlements or ruins. ${k.text}` });
  }
  for (const stat of ['detectRadioLy', 'detectInfraredLy', 'detectOpticalLy', 'detectSpectraLy'] as SignatureStat[]) {
    const kind: SignatureKind = stat === 'detectRadioLy' ? 'radio-leakage' : stat === 'detectInfraredLy' ? 'megastructure' : stat === 'detectOpticalLy' ? 'city-lights' : 'industrial-pollutants';
    const reach = reachToward(state, ctx, kind, sysId);
    if (reach >= d) continue;
    const factor = signatureDef(kind).reachScale * (state.life.programme?.systemId === sysId ? LIFE_TARGET_REACH : 1);
    const techIds = techsToReach(state, stat, ctx.reach[stat], d / factor);
    if (techIds.length) next.push({ techIds, text: `${REACH_TEXT[stat]} with a reach of ${fmtLy(d)} (now ${fmtLy(reach)}).` });
    if (next.length >= 3) break;
  }
  return {
    ...base, ...stageFields(stage), stageIsMinimum: minimum, biosphere: bio, signatures,
    speciesIds: civ ? [civ.speciesId] : [], civId: civ?.id ?? null, ruins: found.some((x) => x.kind === 'ruins'), next,
  };
}

/* ------------------------------------------------------------------ species */

/** Discovered civilizations in order of their first detection. */
function discoveredCivs(state: GameState): AlienCivState[] {
  const out: AlienCivState[] = [];
  const seen = new Set<string>();
  for (const d of state.life.discoveries) {
    if (!d.civId || seen.has(d.civId)) continue;
    seen.add(d.civId);
    const civ = state.life.civs[d.civId];
    if (civ) out.push(civ);
  }
  return out;
}

export function speciesView(state: GameState, id: SpeciesId): SpeciesView | null {
  if (!id.startsWith('species:')) return null;
  const bodyId = id.slice('species:'.length);
  const civ = state.life.civs[civIdOf(bodyId)];
  if (!civ || !civDiscovered(state, civ.id)) return null;
  const sp = speciesOfBody(state.seed, bodyId);
  if (!sp) return null;
  const body = getBody(state.seed, bodyId);
  // Phase 6: a probe that reached them (first contact) reveals at least what decoding does.
  const contacted = !!state.space?.contacted[civ.id];
  const decoded = contacted || state.life.decoded[civ.id] !== undefined;
  const surveyed = knowledgeOf(state, detectCtx(state), bodyId) >= 2;
  const dec = <T>(v: T): T | null => (decoded ? v : null);
  return {
    id, designation: `${body.name} species`, insight: contacted ? 'contacted' : decoded ? 'decoded' : 'detected', homeBodyId: bodyId, homeSystemId: sp.homeSystemId,
    name: dec(sp.name), profile: surveyed ? (decoded ? sp.profile : { ...sp.profile, name: `${body.name} species` }) : null, habitat: dec(sp.habitat), extremes: surveyed ? sp.extremes : null,
    bodyPlan: dec(sp.bodyPlan), massKg: dec(sp.massKg), sizeM: dec(sp.sizeM), intelligence: dec(sp.intelligence), lifespanYears: dec(sp.lifespanYears),
    reproduction: dec(sp.reproduction), social: dec(sp.social), communication: dec(sp.communication), adaptability: dec(sp.adaptability),
    techPotential: dec(sp.techPotential), generationYears: dec(sp.generationYears), offspring: dec(sp.offspring),
    temperament: dec({ ...sp.temperament }), portrait: dec(sp.portrait), civId: civ.id,
  };
}

export function speciesViews(state: GameState): SpeciesView[] {
  return discoveredCivs(state).map((c) => speciesView(state, c.speciesId)).filter((v): v is SpeciesView => v !== null);
}

/* ------------------------------------------------------------------ civilizations */

const POLITY: Record<string, string> = {
  solitary: 'Scattering', 'family-bands': 'Kindreds', tribal: 'Clans', hierarchical: 'Dominion', egalitarian: 'Commonwealth', hive: 'Hive', 'collective-mind': 'Chorus',
};

function milestoneTitle(state: GameState, m: AlienMilestone): string {
  switch (m.kind) {
    case 'stage': return `Became a${/^[aeiou]/i.test(lifeStageDef(m.stage!).name) ? 'n' : ''} ${lifeStageDef(m.stage!).name.toLowerCase()}`;
    case 'settlement': return `Settled ${m.bodyId ? getBody(state.seed, m.bodyId).name : 'another world'}`;
    case 'megastructure': return 'Began an orbital megastructure';
    case 'beacon': return 'Began transmitting a beacon';
    case 'collapse': return 'The civilization collapsed';
    case 'recovery': return `Recovered as a${m.stage && /^[aeiou]/i.test(lifeStageDef(m.stage).name) ? 'n' : ''} ${m.stage ? lifeStageDef(m.stage).name.toLowerCase() : 'civilization'}`;
    case 'extinction': return 'The species died out';
    case 'emigration': return 'It left its home world';
  }
}

export function alienCivView(state: GameState, id: AlienCivId): AlienCivView | null {
  const civ = state.life.civs[id];
  if (!civ || !civDiscovered(state, id)) return null;
  const ctx = detectCtx(state);
  const d = distanceOf(state, ctx, civ.systemId);
  // Phase 6: while a probe of the player is on station there, its report is the PRESENT state (no light delay).
  const contact = contactOf(state, id);
  const observedAge = contact?.probeOnStation ? state.age : state.age - d;
  const found = state.life.discoveries.filter((x) => x.civId === id || x.bodyId === civ.homeBodyId);
  const kinds = new Set(found.map((x) => x.kind));
  const decoded = !!contact || state.life.decoded[id] !== undefined;
  const s = sampleAt(civ, observedAge);
  const stage: LifeStage = s?.stage ?? 'land';
  const idx = civStageIndex(stage);
  const sp = speciesOfBody(state.seed, civ.homeBodyId)!;
  const body = getBody(state.seed, civ.homeBodyId);
  const lights = kinds.has('city-lights');
  const firstDetectedAt = Math.min(...found.filter((x) => x.civId === id).map((x) => x.age));
  const player = playerStageIndex(state);
  const milestones: AlienMilestoneView[] = civ.milestones
    .map((m) => ({ m, observedAt: m.age + (contact?.probeOnStation ? 0 : d) }))
    .filter(({ m, observedAt }) => observedAt <= state.age + 1e-9 && m.age <= observedAge + 1e-9 && (decoded || observedAt >= firstDetectedAt))
    .map(({ m, observedAt }) => ({ age: m.age, observedAt, kind: m.kind, ...(m.stage ? { stage: m.stage } : {}), title: milestoneTitle(state, m) }));
  // Worlds settled at the observed age (the settlement order's prefix of that sample; a collapse empties it).
  const settled = s ? civTraits(state.seed, civ).order.slice(0, s.settled) : [];
  const alive = idx >= 5;
  return {
    id, speciesId: civ.speciesId, designation: `${body.name} civilization`, name: decoded ? `${sp.name} ${POLITY[sp.social]}` : null,
    homeBodyId: civ.homeBodyId, systemId: civ.systemId, distanceLy: d, lightDelayYears: d, observedAge,
    stage, stageIndex: lifeStageDef(stage).index, stageName: lifeStageDef(stage).name,
    progress: decoded && s && alive ? s.progress : null,
    status: decoded && s ? s.status : null,
    population: s && (decoded || (lights && alive)) ? s.population : null,
    energyW: s && (decoded || lights || kinds.has('megastructure') || kinds.has('industrial-pollutants')) ? s.energyW : null,
    stability: decoded && s ? s.stability : null,
    settledBodyIds: alive ? [civ.homeBodyId, ...(decoded || lights ? settled.filter((b) => b !== civ.homeBodyId) : [])] : [],
    ageYears: decoded ? Math.max(0, observedAge - civ.emergedAt) : null,
    comparedToPlayer: alive && player !== null ? idx - player : null,
    milestones, signatures: found.map(sigView), firstDetectedAt, contact,
  };
}

/** First contact by probe (SpaceState.contacted) and whether that probe is still on station. */
function contactOf(state: GameState, id: AlienCivId): AlienCivView['contact'] {
  const c = state.space?.contacted[id];
  if (!c) return null;
  const m = state.space.missions.find((x) => x.id === c.missionId);
  return { age: c.age, missionId: c.missionId, probeOnStation: m?.status === 'arrived' };
}

export function alienCivViews(state: GameState): AlienCivView[] {
  return discoveredCivs(state).map((c) => alienCivView(state, c.id)).filter((v): v is AlienCivView => v !== null);
}

/* ------------------------------------------------------------------ discoveries */

export function discoveries(state: GameState): DiscoveryView[] {
  const out: DiscoveryView[] = [];
  for (let i = state.life.discoveries.length - 1; i >= 0; i--) {
    const d = state.life.discoveries[i];
    const body = getBody(state.seed, d.bodyId);
    const sys = getSystem(state.seed, d.systemId);
    const dist = d.age - d.emittedAge;
    const def = signatureDef(d.kind);
    const tech = d.techId ? TECHS.find((t) => t.id === d.techId)?.name : null;
    out.push({
      id: d.id, category: d.category, kind: d.kind, name: def.name, bodyId: d.bodyId, bodyName: body.name, systemId: d.systemId, systemName: sys.name,
      distanceLy: dist, civId: d.civId, speciesId: d.speciesId, detectedAt: d.age, emittedAge: d.emittedAge, techId: d.techId,
      text: `${def.name} on ${body.name}, ${fmtLy(dist)} away: what we see left it ${Math.round(dist * 10) / 10} years before we saw it${tech ? `; detected with ${tech}` : ''}.`,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ galaxy statistics */

const DEFAULT_SAMPLE = 200;
const STATS = new Map<string, LifeStatsView>();

export function lifeStats(state: GameState, opts?: LifeStatsOptions): LifeStatsView {
  const n = Math.max(1, Math.min(5000, Math.round(opts?.sampleSize ?? DEFAULT_SAMPLE)));
  const key = `${state.seed}|${n}|${Math.floor(state.age / 1e4)}`;
  const hit = STATS.get(key);
  if (hit) return hit;
  const counts = new Map<LifeStage, number>(LIFE_STAGES.map((d) => [d.id, 0]));
  let bodies = 0, life = 0, complex = 0, intel = 0, ruins = 0;
  for (let i = 0; i < n; i++) {
    const sys = getSystem(state.seed, `gx-${i}`);
    let l = false, c = false, it = false, r = false;
    for (const b of sys.bodies) {
      bodies++;
      const st = stageOf(fullHistoryOf(state.seed, b), state.age);
      counts.set(st, (counts.get(st) ?? 0) + 1);
      const idx = lifeStageDef(st).index;
      if (st !== 'none') l = true;
      if (idx === null || idx >= 3) c = c || st !== 'none';
      if (idx !== null && idx >= 5) it = true;
      if (st === 'extinct' || st === 'abandoned' || st === 'collapsed') r = true;
    }
    if (l) life++;
    if (c) complex++;
    if (it) intel++;
    if (r) ruins++;
  }
  const view: LifeStatsView = {
    age: state.age, sampleSystems: n, sampleBodies: bodies,
    byStage: LIFE_STAGES.map((d) => ({ stage: d.id, count: counts.get(d.id) ?? 0, share: bodies ? (counts.get(d.id) ?? 0) / bodies : 0 })),
    systemsWithLife: life, systemsWithComplexLife: complex, systemsWithIntelligence: intel, systemsWithRuins: ruins,
    note: `Model prediction from ${n} generated systems — a sample, not a census.`,
  };
  if (STATS.size > 20) STATS.clear();
  STATS.set(key, view);
  return view;
}

/* ------------------------------------------------------------------ observed visual */

interface VisualHit { key: string; visual: BodyVisualState }
const VISUALS = new WeakMap<GameState, Map<BodyId, VisualHit>>();

/** Night-light tint of a species: its eyes are tuned to its star (cool red suns → ruddy light). */
function lightsTint(starTempK: number): [number, number, number] {
  if (starTempK < 3800) return [1, 0.45, 0.22];
  if (starTempK < 5300) return [1, 0.72, 0.45];
  if (starTempK < 6500) return [1, 0.86, 0.7];
  return [0.8, 0.9, 1];
}

export function observedVisual(state: GameState, bodyId: BodyId): BodyVisualState {
  const sysId = bodyId.split(':')[0];
  if (sysId === state.player.homeSystemId) return bodyVisual(state, bodyId);
  const ctx = detectCtx(state);
  const d = distanceOf(state, ctx, sysId);
  const observedAge = state.age - d;
  // The civilization living on this body as observed (home, or a world settled at the observed age —
  // never the present settlements, whose light has not arrived yet), if any is known.
  let civ: AlienCivState | null = state.life.civs[civIdOf(bodyId)] ?? null;
  let settledThen = !!civ;
  if (!civ) {
    for (const id in state.life.civs) {
      const c = state.life.civs[id];
      if (c.systemId !== sysId) continue;
      const i = civTraits(state.seed, c).order.indexOf(bodyId);
      if (i < 0) continue;
      civ = c;
      settledThen = i < (sampleAt(c, observedAge)?.settled ?? 0);
      if (settledThen) break;
    }
  }
  if (civ && !civDiscovered(state, civ.id)) civ = null;
  const found = civ ? state.life.discoveries.filter((x) => x.bodyId === civ!.homeBodyId) : [];
  const veg = vegetationAt(state.seed, bodyId, observedAge);
  const key = `${ctx.key}|${state.life.discoveries.length}|${civ ? Math.floor(observedAge) : veg}`;
  let per = VISUALS.get(state);
  if (!per) VISUALS.set(state, (per = new Map()));
  const hit = per.get(bodyId);
  if (hit && hit.key === key) return hit.visual;
  const visual: BodyVisualState = defaultBodyVisual(getBody(state.seed, bodyId), veg);
  if (civ) {
    const s = sampleAt(civ, observedAge);
    const kinds = new Set(found.map((x) => x.kind));
    const idx = s ? civStageIndex(s.stage) : -1;
    const home = bodyId === civ.homeBodyId;
    if (s && idx >= 7 && settledThen && kinds.has('city-lights')) {
      const power = clamp01(Math.log10(Math.max(1, s.energyW / 2e11)) / 3);
      const people = Math.pow(clamp01(s.population / 1e9), 0.3);
      visual.cityLights = clamp01(power * people) * (home ? 1 : 0.4);
      visual.cityLightsTint = lightsTint(getSystem(state.seed, sysId).star.temperatureK);
    }
    if (s && home && (idx === 7 || idx === 8) && kinds.has('industrial-pollutants')) visual.haze = idx === 7 ? 0.3 : 0.12;
    if (s && idx >= 8 && settledThen && (kinds.has('city-lights') || kinds.has('megastructure'))) visual.orbitalActivity = idx === 8 ? 0.3 : clamp01(0.6 + 0.4 * s.progress) * (home ? 1 : 0.5);
    if (s && home && kinds.has('megastructure')) {
      const had = civ.milestones.some((m) => m.kind === 'megastructure' && m.age <= observedAge);
      visual.megastructure = idx >= 5 ? megastructureOf(s.stage, s.progress, had) : had ? 'statite-swarm' : null;
    }
    if (s && home && kinds.has('ruins') && (s.stage === 'extinct' || s.stage === 'abandoned' || s.stage === 'collapsed')) {
      const end = civ.milestones.findLast((m) => m.kind === 'extinction' || m.kind === 'emigration' || m.kind === 'collapse')?.age ?? observedAge;
      const until = ruinsUntil(civ);
      const fade = Number.isFinite(until) && until > end ? clamp01(1 - (observedAge - end) / (until - end)) : 1;
      visual.ruins = (s.stage === 'collapsed' ? 0.35 : s.stage === 'abandoned' ? 0.5 : 0.6) * (0.3 + 0.7 * fade);
    }
  }
  per.set(bodyId, { key, visual });
  return visual;
}
