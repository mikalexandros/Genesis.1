/**
 * Detection of life by the player: biosignatures need spectroscopy-level knowledge of the body;
 * technosignatures need the matching reach stat (radio, optical, spectra, infrared) to cover the
 * distance, and are evaluated on the civilization AS IT WAS `distanceLy` years ago (its trail).
 * Each (body, signature) is recorded once, with a 'major' event. Decoding of a civilization's radio
 * signals progresses while the targeted search programme ('life.observe') points at its system.
 */
import type { AlienCivState, BodyId, GameEvent, GameState, KnowledgeLevel, LifeDiscovery, SignatureKind, SignatureStat, SystemId, TechId, Years } from '../types';
import * as lifeData from '../data/life';
import { TECHS, findTech } from '../data/techs';
import { civStats } from '../stats/modifiers';
import * as knowledgeLib from '../planetary/knowledge';
import { getBody, getSystem } from '../universe';
import { emit } from '../systems/events';
import { greensLand } from './prehistory';
import { fullHistory, type FullHistory } from './history';
import { atmosphereModified, bioStageIndex } from './biosphere';
import { LIFE_TICK_YEARS, civStageIndex, ruinsUntil, sampleAt } from './civ';
import { lifeBodies } from './registry';

// Bindings read once at load (step path; see advance.ts): under the test runner every access to an imported name is a getter call.
const { LIFE_TARGET_REACH, SIGNATURE_DEFS, signatureDef } = lifeData;
const { knowledgeLevel, knowledgeRevision, systemDistanceLy } = knowledgeLib;

const SIGNATURE_STATS: readonly SignatureStat[] = ['detectRadioLy', 'detectOpticalLy', 'detectSpectraLy', 'detectInfraredLy'];

export interface DetectCtx {
  key: string;
  reach: Record<SignatureStat, number>;
  /** Last researched technology adding to each reach stat (and to the survey / mapping reach). */
  decisive: Record<string, TechId | null> | null;
  knowledge: Map<BodyId, KnowledgeLevel>;
  distance: Map<SystemId, number>;
  /** Per civilization: whether any of its signatures could be seen with this context (knowledge + reach). */
  visible: Map<string, boolean>;
  /** Bodies outside the home system known well enough (≥ 2) for biosignatures; built on first use. */
  bioBodies: BioEntry[] | null;
  /** Whether the biosignatures were checked with this context yet. */
  bioChecked: boolean;
}

/** A body checked for biosignatures: its history, distance, and the stage index last examined. */
interface BioEntry { bodyId: BodyId; f: FullHistory; d: number; lastK: number }

/** Technologies whose effects touch a KEY_STATS stat (built on first use from the catalog). */
let KEY_TECHS: Set<TechId> | null = null;
function keyTechs(): Set<TechId> {
  if (!KEY_TECHS) {
    const keys = new Set<string>(KEY_STATS);
    KEY_TECHS = new Set(TECHS.filter((t) => t.effects.some((e) => keys.has(e.stat))).map((t) => t.id));
  }
  return KEY_TECHS;
}


function playerCiv(state: GameState) {
  return (state.player.civId && state.civs[state.player.civId]) || null;
}

/**
 * What the context depends on: the observation and detection reach (from researched technologies) and
 * the programme. Stored knowledge of other systems is set only at game start today; Phase 6 surveys
 * that store knowledge must add a counter here.
 */
const KEY_STATS = ['detectRadioLy', 'detectOpticalLy', 'detectSpectraLy', 'detectInfraredLy', 'observeDetectLy', 'observeSurveyLy', 'observeExploreLy'] as const;

const STAMP = new WeakMap<GameState, { values: number[]; programme: string; techs: number; era: string; known: number; ctx: DetectCtx }>();

export function detectCtx(state: GameState): DetectCtx {
  const civ = playerCiv(state);
  const programme = state.life.programme?.systemId ?? '';
  const stamp = STAMP.get(state);
  // Fast path: the KEY_STATS are changed only by technologies and era bases (tests/sim/life.ui.test.ts checks
  // that no upgrade, policy or world effect touches them), so an unchanged tech count + era + programme
  // needs no stats lookup (which recomputes the modifier pipeline whenever the world state changed).
  const techs = civ ? civ.research.completed.length : -1, era = civ ? civ.era : '';
  // Stored knowledge of bodies (missions, star maps) changes what can be seen: a new context then.
  const known = knowledgeRevision(state);
  if (stamp && stamp.programme === programme && stamp.era === era && stamp.known === known) {
    if (stamp.techs === techs) return stamp.ctx;
    // New technologies that touch none of the KEY_STATS leave the context as it is (no stats lookup).
    if (civ && techs > stamp.techs) {
      const key = keyTechs(), done = civ.research.completed;
      let touched = false;
      for (let i = stamp.techs; i < techs && !touched; i++) touched = key.has(done[i]);
      if (!touched) { stamp.techs = techs; return stamp.ctx; }
    }
  }
  const stats = civ ? civStats(civ) : null;
  if (stamp && stamp.programme === programme && stamp.known === known) {
    let same = true;
    for (let i = 0; i < KEY_STATS.length && same; i++) same = stamp.values[i] === (stats ? stats[KEY_STATS[i]] : 0);
    if (same) { stamp.techs = techs; stamp.era = era; return stamp.ctx; }
  }
  const values = KEY_STATS.map((id) => (stats ? stats[id] : 0));
  const key = `${values.join('|')}|${programme}`;
  const reach = { detectRadioLy: 0, detectOpticalLy: 0, detectSpectraLy: 0, detectInfraredLy: 0 } as Record<SignatureStat, number>;
  if (civ && stats) for (const id of SIGNATURE_STATS) reach[id] = stats[id];
  const ctx: DetectCtx = { key, reach, decisive: null, knowledge: new Map(), distance: new Map(), visible: new Map(), bioBodies: null, bioChecked: false };
  STAMP.set(state, { values, programme, techs, era, known, ctx });
  return ctx;
}

/** Last researched technology adding to each stat (built when a discovery needs it; the context's techs). */
function decisiveOf(state: GameState, ctx: DetectCtx): Record<string, TechId | null> {
  if (!ctx.decisive) {
    const decisive: Record<string, TechId | null> = {};
    const civ = playerCiv(state);
    for (const id of civ ? civ.research.completed : []) {
      const t = findTech(id);
      if (!t) continue;
      for (const e of t.effects) if (e.op === 'add' && e.value > 0) decisive[e.stat] = id;
    }
    ctx.decisive = decisive;
  }
  return ctx.decisive;
}

export function knowledgeOf(state: GameState, ctx: DetectCtx, bodyId: BodyId): KnowledgeLevel {
  let k = ctx.knowledge.get(bodyId);
  if (k === undefined) { k = knowledgeLevel(state, bodyId); ctx.knowledge.set(bodyId, k); }
  return k;
}

export function distanceOf(state: GameState, ctx: DetectCtx, systemId: SystemId): number {
  let d = ctx.distance.get(systemId);
  if (d === undefined) { d = systemDistanceLy(state.seed, state.player.homeSystemId, systemId); ctx.distance.set(systemId, d); }
  return d;
}

/** Reach of a signature toward a system (the targeted programme multiplies it). */
export function reachToward(state: GameState, ctx: DetectCtx, kind: SignatureKind, systemId: SystemId): number {
  const def = signatureDef(kind);
  if (!def.reachStat) return Infinity;
  const mult = state.life.programme?.systemId === systemId ? LIFE_TARGET_REACH : 1;
  return ctx.reach[def.reachStat] * def.reachScale * mult;
}

/** Technosignatures a civilization shows at the observed age (before reach / knowledge gating). */
export function civSignaturesAt(civ: AlienCivState, observedAge: Years): SignatureKind[] {
  const s = sampleAt(civ, observedAge);
  if (!s) return [];
  const out: SignatureKind[] = [];
  const idx = civStageIndex(s.stage);
  const hadMega = civ.milestones.some((m) => m.kind === 'megastructure' && m.age <= observedAge);
  if (idx >= 7) out.push('radio-leakage', 'city-lights');
  if (idx === 7 || idx === 8) out.push('industrial-pollutants'); // a spacefaring industry works in space
  if (idx >= 8 && civ.milestones.some((m) => m.kind === 'beacon' && m.age <= observedAge)) out.push('beacon');
  if (idx >= 6) out.push('settlements');
  if (hadMega && (idx >= 9 || observedAge < ruinsUntil(civ))) out.push('megastructure');
  if (s.stage === 'collapsed' || ((s.stage === 'extinct' || s.stage === 'abandoned') && observedAge < ruinsUntil(civ))) out.push('ruins');
  return out;
}

/** Whether the player can see this signature of a body now (knowledge + reach). */
export function canSee(state: GameState, ctx: DetectCtx, kind: SignatureKind, bodyId: BodyId, systemId: SystemId): boolean {
  const def = signatureDef(kind);
  if (def.minKnowledge !== null && knowledgeOf(state, ctx, bodyId) < def.minKnowledge) return false;
  return distanceOf(state, ctx, systemId) <= reachToward(state, ctx, kind, systemId);
}

/** Biosignatures a body shows at an age. */
export function bioSignaturesAt(seed: string, bodyId: BodyId, age: Years): SignatureKind[] {
  const f = fullHistory(seed, bodyId);
  return bioSignaturesOf(f, bioStageIndex(f, age));
}

/** Biosignatures of a body whose biosphere is at stage index k (they depend on nothing else). */
function bioSignaturesOf(f: FullHistory, k: number): SignatureKind[] {
  if (k === 0 || !f.basis) return [];
  const out: SignatureKind[] = [];
  if (atmosphereModified(f, k)) out.push('disequilibrium');
  if (k >= 4 && greensLand(f.basis)) out.push('red-edge');
  return out;
}

/* ------------------------------------------------------------------ records + events */

const KEYS = new WeakMap<LifeDiscovery[], Set<string>>();
function discovered(state: GameState): Set<string> {
  const list = state.life.discoveries;
  let set = KEYS.get(list);
  if (!set || set.size !== list.length) {
    set = new Set(list.map((d) => `${d.bodyId}|${d.kind}`));
    KEYS.set(list, set);
  }
  return set;
}

export function isDiscovered(state: GameState, bodyId: BodyId, kind: SignatureKind): boolean {
  return discovered(state).has(`${bodyId}|${kind}`);
}

const TITLES: Record<SignatureKind, (body: string) => string> = {
  disequilibrium: (b) => `Biosignature detected on ${b}`,
  'red-edge': (b) => `Vegetation detected on ${b}`,
  'radio-leakage': (b) => `Artificial signal from ${b}`,
  beacon: (b) => `A beacon calls from ${b}`,
  'city-lights': (b) => `City lights on ${b}`,
  'industrial-pollutants': (b) => `Industrial gases in the air of ${b}`,
  megastructure: (b) => `Megastructure around ${b}`,
  settlements: (b) => `Settlements mapped on ${b}`,
  ruins: (b) => `Ruins found on ${b}`,
};

const ICONS: Record<SignatureKind, GameEvent['icon']> = {
  disequilibrium: 'flask', 'red-edge': 'leaf', 'radio-leakage': 'satellite', beacon: 'satellite', 'city-lights': 'eye',
  'industrial-pollutants': 'industry', megastructure: 'star', settlements: 'home', ruins: 'clock',
};

const fmtYears = (y: number) => (y >= 10 ? String(Math.round(y)) : String(Math.round(y * 10) / 10));

function record(state: GameState, out: GameEvent[], ctx: DetectCtx, age: Years, kind: SignatureKind, bodyId: BodyId, civ: AlienCivState | null): void {
  const def = signatureDef(kind);
  const systemId = bodyId.split(':')[0];
  const d = distanceOf(state, ctx, systemId);
  const knownCiv = civ ?? null;
  const dec = decisiveOf(state, ctx);
  const techId = def.reachStat ? dec[def.reachStat] ?? null
    : def.minKnowledge === 3 ? dec.observeExploreLy ?? null : dec.observeSurveyLy ?? null;
  const rec: LifeDiscovery = {
    id: state.life.nextDiscoveryId++, category: def.category, kind, bodyId, systemId,
    civId: knownCiv?.id ?? null, speciesId: knownCiv?.speciesId ?? null, age, emittedAge: age - d, techId,
  };
  state.life.discoveries.push(rec);
  discovered(state).add(`${bodyId}|${kind}`);
  const body = getBody(state.seed, bodyId);
  const sys = getSystem(state.seed, systemId);
  const tech = techId ? findTech(techId)?.name : null;
  emit(state, out, {
    kind: 'discovery', severity: 'major', icon: ICONS[kind], title: TITLES[kind](body.name),
    text: `${def.name}: ${def.description} The light left ${sys.name} ${fmtYears(d)} years ago${tech ? ` — seen with ${tech}` : ''}.`,
    ref: { bodyId, discoveryId: rec.id, ...(knownCiv ? { alienCivId: knownCiv.id, speciesId: knownCiv.speciesId } : {}) },
  });
}

/** Whether the player has detected this civilization (any technosignature of its bodies). */
export function civDiscovered(state: GameState, civId: string): boolean {
  return state.life.discoveries.some((d) => d.civId === civId);
}

/** Whether any signature of the civilization could pass the knowledge / reach gates of this context. */
function anyVisible(state: GameState, ctx: DetectCtx, civ: AlienCivState): boolean {
  let v = ctx.visible.get(civ.id);
  if (v === undefined) {
    // The same gates as `canSee` (knowledge, then reach over the distance): far civilizations cost nothing per tick.
    v = SIGNATURE_DEFS.some((def) => def.category === 'technosignature' && canSee(state, ctx, def.id, civ.homeBodyId, civ.systemId));
    ctx.visible.set(civ.id, v);
  }
  return v;
}

function bioBodiesOf(state: GameState, ctx: DetectCtx): BioEntry[] {
  if (!ctx.bioBodies) {
    ctx.bioBodies = lifeBodies(state.seed)
      .filter((bodyId) => bodyId.split(':')[0] !== state.player.homeSystemId && knowledgeOf(state, ctx, bodyId) >= 2)
      .map((bodyId) => ({ bodyId, f: fullHistory(state.seed, bodyId), d: distanceOf(state, ctx, bodyId.split(':')[0]), lastK: -1 }));
  }
  return ctx.bioBodies;
}

const BIO_LAST = new WeakMap<GameState, readonly BodyId[]>();

const MEMO = new WeakMap<AlienCivState, { key: string; stage: string; milestones: number; discoveries: number }>();

/**
 * Detection pass at tick age `age` over the civilizations `ids` (sorted). A civilization is re-examined
 * only when what could be seen of it changes (its observed stage, its milestones, the reach, the records).
 * `bio` also re-checks the biosignatures (every few ticks or when the reach changed).
 */
export function detect(state: GameState, out: GameEvent[], age: Years, bio: boolean, ids: readonly string[], ctx: DetectCtx): void {
  if (!playerCiv(state)) return;
  for (const id of ids) {
    const civ = state.life.civs[id];
    if (!anyVisible(state, ctx, civ)) continue;
    const d = distanceOf(state, ctx, civ.systemId);
    const s = sampleAt(civ, age - d);
    const memo = MEMO.get(civ);
    const stage = s ? s.stage : '-';
    if (memo && memo.key === ctx.key && memo.stage === stage && memo.milestones === civ.milestones.length && memo.discoveries === state.life.discoveries.length
      && !(memo.milestones && civ.milestones[memo.milestones - 1].age > age - d - LIFE_TICK_YEARS)) continue;
    const kinds = civSignaturesAt(civ, age - d);
    for (const kind of kinds) {
      if (isDiscovered(state, civ.homeBodyId, kind)) continue;
      if (!canSee(state, ctx, kind, civ.homeBodyId, civ.systemId)) continue;
      record(state, out, ctx, age, kind, civ.homeBodyId, civ);
    }
    MEMO.set(civ, { key: ctx.key, stage, milestones: civ.milestones.length, discoveries: state.life.discoveries.length });
  }
  // Biosignatures depend only on the knowledge of the bodies (and on biospheres that change over
  // millions of years): checked every century and when the set of well-known bodies changes.
  const bodies = bioBodiesOf(state, ctx);
  if (!ctx.bioChecked && !bio) {
    const last = BIO_LAST.get(state);
    bio = !last || last.length !== bodies.length || last.some((b, i) => b !== bodies[i].bodyId);
  }
  ctx.bioChecked = true;
  if (bio) {
    BIO_LAST.set(state, bodies.map((e) => e.bodyId));
    for (const e of bodies) {
      // Everything visible at this stage index was recorded when it was last examined.
      const k = bioStageIndex(e.f, age - e.d);
      if (k === e.lastK) continue;
      e.lastK = k;
      const bodyId = e.bodyId;
      for (const kind of bioSignaturesOf(e.f, k)) {
        if (isDiscovered(state, bodyId, kind)) continue;
        const civ = state.life.civs[`alien:${bodyId}`];
        record(state, out, ctx, age, kind, bodyId, civ && civDiscovered(state, civ.id) ? civ : null);
      }
    }
  }
  if (state.life.programme) decode(state, out, age, ids);
}

/** Years of targeted listening needed to decode a civilization's radio signals. */
export const DECODE_YEARS = { beacon: 2, 'radio-leakage': 10 } as const;

/** Age at which the programme will (or did) decode a civilization; null when it cannot now. */
export function decodeAge(state: GameState, civ: AlienCivState): number | null {
  const prog = state.life.programme;
  if (!prog || prog.systemId !== civ.systemId) return null;
  let best: number | null = null;
  for (const d of state.life.discoveries) {
    if (d.bodyId !== civ.homeBodyId || (d.kind !== 'beacon' && d.kind !== 'radio-leakage')) continue;
    const at = Math.max(prog.since, d.age) + DECODE_YEARS[d.kind];
    if (best === null || at < best) best = at;
  }
  return best;
}

function decode(state: GameState, out: GameEvent[], age: Years, ids: readonly string[]): void {
  const prog = state.life.programme;
  if (!prog) return;
  for (const id of ids) {
    const civ = state.life.civs[id];
    if (civ.systemId !== prog.systemId || state.life.decoded[id] !== undefined) continue;
    const at = decodeAge(state, civ);
    if (at === null || at > age + 1e-9) continue;
    state.life.decoded[id] = age;
    const body = getBody(state.seed, civ.homeBodyId);
    emit(state, out, {
      kind: 'discovery', severity: 'major', icon: 'book', title: `Signals from ${body.name} decoded`,
      text: `Years of targeted listening have cracked the structure of their transmissions: we can now read who they are and what they say about themselves.`,
      ref: { bodyId: civ.homeBodyId, alienCivId: civ.id, speciesId: civ.speciesId },
    });
  }
}
