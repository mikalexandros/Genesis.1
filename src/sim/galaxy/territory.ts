/**
 * Alien expansion (Phase 7). A living spacefaring civilization settles the systems around its home in order of
 * distance: its frontier grows at `v` ly per year (0.004 + 0.03 × expansionism) up to a maximum radius set by its traits
 * (8 + 45 × expansionism ly, expansionism = curiosity and aggression), and only outward: never a system closer to Sol
 * than its home star (a civilization near Sol grows away from us, not over us).
 * Expansion comes in waves: the present wave of an old civilization began `lag` (0–400, seeded) years before the
 * present day from a core of `baseR` (2 + 6 × expansionism ly), so frontiers are still growing when the game is played
 * (a young civilization simply grows from the age it became spacefaring):
 *     start = max(spacefaring since, NOW − lag − baseR / v)      radius(age) = min(maxR, v × (age − start))
 * The settled list is a pure function of the age (plus the systems it could not take: player colonies are contested,
 * not settled, and while a treaty that lowers tension is in force it stays 5 ly away from them), so the result does not
 * depend on how `advance` is called. Collapse stops the expansion; extinction or emigration empties it.
 *
 * Border pressure: a player colony inside (or within 5 ly of) a sphere. It raises the relation's tension (diplomacy.ts),
 * and tension draws border incidents here: pressure on the colony, a blockade, or — when the aliens are well ahead and
 * the tension is high — the loss of the colony.
 */
import type { AlienCivState, AlienTerritoryState, CivState, GameEvent, GameState, SettlementState, SystemId, Years } from '../types';
import * as rngLib from '../../core/rng';
import { NOW_AGE } from '../universe/generator';
import { emit } from '../systems/events';
import { getBody } from '../universe';
import { civBodies } from '../life/registry';
import { galacticLifeSystems } from '../life/history';
import { galaxyIds, offsetOf, systemName, systemsWithin } from './catalog';
import { distanceBetween } from './drive';
import { alienDistance, clamp01, fmtLy, isAlive, knownToPlayer, spacefaringSince, techLeadOf, temperamentOf, wellKnown } from './common';
import * as galaxyData from '../data/galaxy';

const { nextFloat, hashString } = rngLib;
const { findTreaty } = galaxyData;

/** A territory that is not growing is looked at again after this many years. */
export const RECHECK_YEARS = 50;
/** Lost / given-up systems kept per territory. */
const MAX_LOST = 24;

interface Plan { v: number; maxR: number; baseR: number; lag: number; cands: { id: SystemId; d: number }[] }
/** Distance a frontier keeps from the player's colonies while a tension-lowering treaty is in force, ly. */
const PACT_BUFFER_LY = 5;
/** Local reach of one settled alien system for border pressure, ly. */
const LOCAL_REACH_LY = 6;
const PLANS = new Map<string, Plan>();

/** Systems that host intelligent life at some time, or may (the simulated sample of the wider neighbourhood): never settled by others. */
const ALIEN_HOMES = new Map<string, Set<SystemId>>();
function alienHomes(seed: string): Set<SystemId> {
  let s = ALIEN_HOMES.get(seed);
  if (!s) {
    s = new Set([...civBodies(seed).map((c) => c.bodyId.split(':')[0]), ...galacticLifeSystems(seed)]);
    if (ALIEN_HOMES.size > 6) ALIEN_HOMES.delete(ALIEN_HOMES.keys().next().value as string);
    ALIEN_HOMES.set(seed, s);
  }
  return s;
}

export function expansionism(state: GameState, c: AlienCivState): number {
  const t = temperamentOf(state, c);
  return clamp01(0.55 * t.curiosity + 0.45 * t.aggression);
}

/** The expansion plan of a civilization (cached per seed + civ). */
export function planOf(state: GameState, c: AlienCivState): Plan {
  const key = `${state.seed}|${state.player.homeSystemId}|${c.id}`;
  let p = PLANS.get(key);
  if (p) return p;
  const x = expansionism(state, c);
  const home = offsetOf(state.seed, c.systemId);
  const toSol = alienDistance(state, c);
  const maxR = 8 + 45 * x;
  const homes = alienHomes(state.seed);
  const cands: Plan['cands'] = [];
  if (home) {
    const ids = galaxyIds(state.seed);
    for (const { index, d } of systemsWithin(state.seed, home, maxR)) {
      const id = ids[index];
      if (id === c.systemId || id === state.player.homeSystemId || homes.has(id)) continue;
      if (distanceBetween(state.seed, state.player.homeSystemId, id) < toSol) continue; // never toward Sol
      cands.push({ id, d });
    }
  }
  p = { v: 0.004 + 0.03 * x, maxR, baseR: 2 + 6 * x, lag: (hashString(`${state.seed}|wave|${c.id}`) % 4001) / 10, cands };
  if (PLANS.size > 200) PLANS.clear();
  PLANS.set(key, p);
  return p;
}

/** Age the present expansion wave started (Infinity when not spacefaring); see the header. */
export function frontierStart(state: GameState, c: AlienCivState, p: Plan = planOf(state, c)): Years {
  const since = spacefaringSince(state, c);
  return Number.isFinite(since) ? Math.max(since, NOW_AGE - p.lag - p.baseR / p.v) : Infinity;
}

export const expanding = (c: AlienCivState): boolean => isAlive(c) && c.stage === 'spacefaring' && c.status !== 'collapsed' && c.status !== 'declining';

/** Systems (other than home) with an active colony or outpost of the player. */
export function playerColonySystems(state: GameState): Map<SystemId, SettlementState[]> {
  const out = new Map<SystemId, SettlementState[]>();
  const home = state.player.homeSystemId;
  for (const s of state.space.settlements) {
    if (s.status !== 'active' || s.civId !== state.player.civId) continue;
    const sys = s.bodyId.split(':')[0];
    if (sys === home) continue;
    const l = out.get(sys);
    if (l) l.push(s); else out.set(sys, [s]);
  }
  return out;
}

/** A fresh territory record at `age` (systems already settled by then). */
export function newTerritory(state: GameState, c: AlienCivState, age: Years): AlienTerritoryState {
  const t: AlienTerritoryState = { civId: c.id, systems: [], radiusLy: 0, nextExpansionAge: age, lost: [] };
  advanceTerritory(state, c, t, age, null);
  return t;
}

/**
 * Settles every system due by `age`. Returns the systems settled now. With `out`, systems close to the player's bases
 * that a well-known civilization settles are announced.
 */
export function advanceTerritory(state: GameState, c: AlienCivState, t: AlienTerritoryState, age: Years, out: GameEvent[] | null): SystemId[] {
  const p = planOf(state, c);
  const added: SystemId[] = [];
  const tStart = expanding(c) ? frontierStart(state, c, p) : Infinity;
  // Not expanding now (or nothing left in reach): looked at again later (stored ages stay finite).
  if (!Number.isFinite(tStart)) { t.nextExpansionAge = age + RECHECK_YEARS; return added; }
  const r = Math.min(p.maxR, p.v * Math.max(0, age - tStart));
  const colonies = playerColonySystems(state);
  const pact = colonies.size > 0 && treatyTensionFactor(state, c.id) < 1;
  let next = age + RECHECK_YEARS;
  for (const cand of p.cands) {
    if (t.systems.includes(cand.id) || t.lost.includes(cand.id)) continue;
    if (colonies.has(cand.id)) continue; // contested: the player is there
    if (pact && nearAny(state, cand.id, colonies.keys(), PACT_BUFFER_LY)) continue; // kept apart by the treaty
    if (cand.d > r) { next = tStart + cand.d / p.v; break; }
    t.systems.push(cand.id);
    added.push(cand.id);
    if (cand.d > t.radiusLy) t.radiusLy = cand.d;
  }
  t.nextExpansionAge = next;
  if (out && added.length && wellKnown(state, c)) {
    const near = added.filter((id) => distanceBetween(state.seed, state.player.homeSystemId, id) <= 30);
    if (near.length) {
      const name = systemName(state.seed, near[0]);
      emit(state, out, {
        kind: 'galaxy', severity: 'notable', icon: 'galaxy', title: `The ${designation(state, c)} settles ${name}`,
        text: `Their frontier now reaches ${fmtLy(t.radiusLy)} from their home star (${t.systems.length} systems).`,
        ref: { alienCivId: c.id, systemId: near[0] },
      });
    }
  }
  return added;
}

function nearAny(state: GameState, id: SystemId, centers: Iterable<SystemId>, ly: number): boolean {
  for (const x of centers) if (distanceBetween(state.seed, x, id) <= ly) return true;
  return false;
}

export const designation = (state: GameState, c: AlienCivState): string => `${getBody(state.seed, c.homeBodyId).name} civilization`;

/** Empties a territory (extinction / emigration); the systems become 'lost'. */
export function abandonTerritory(t: AlienTerritoryState): void {
  t.lost.push(...t.systems);
  if (t.lost.length > MAX_LOST) t.lost.splice(0, t.lost.length - MAX_LOST);
  t.systems = [];
  t.radiusLy = 0;
}

/** Gives up the systems within `radiusLy` of any of `centers` (an accepted demand to withdraw). Returns how many. */
export function withdrawFrom(state: GameState, t: AlienTerritoryState, centers: SystemId[], radiusLy: number): number {
  const keep: SystemId[] = [], gone: SystemId[] = [];
  for (const id of t.systems) (centers.some((c) => distanceBetween(state.seed, c, id) <= radiusLy) ? gone : keep).push(id);
  if (!gone.length) return 0;
  t.systems = keep;
  t.lost.push(...gone);
  if (t.lost.length > MAX_LOST) t.lost.splice(0, t.lost.length - MAX_LOST);
  return gone.length;
}

/**
 * Border pressure 0..1 of a civilization's sphere on the player's colonies (1 = a colony inside the sphere; falls to 0
 * five light-years beyond it), with the most pressed colony system.
 */
export function borderPressure(state: GameState, c: AlienCivState, colonies = playerColonySystems(state)): { pressure: number; systemId: SystemId | null } {
  const t = state.galaxy.territories[c.id];
  if (!t || !isAlive(c) || !colonies.size) return { pressure: 0, systemId: null };
  // Pressure comes from the civ's actual settled systems (home + colonies), each with a local
  // reach, not from a sphere around the home star (a civ expanding away from Sol must not press on it).
  let best = 0, at: SystemId | null = null;
  for (const sys of colonies.keys()) {
    let d = distanceBetween(state.seed, c.systemId, sys);
    for (let i = 0; i < t.systems.length && d > LOCAL_REACH_LY; i++) {
      const di = distanceBetween(state.seed, t.systems[i], sys);
      if (di < d) d = di;
    }
    const p = d <= LOCAL_REACH_LY ? 1 : clamp01(1 - (d - LOCAL_REACH_LY) / 5);
    if (p > best) { best = p; at = sys; }
  }
  return { pressure: best, systemId: at };
}

/** Product of the tension factors of the treaties in force with a civilization. */
export function treatyTensionFactor(state: GameState, civId: string): number {
  let f = 1;
  for (const tr of state.galaxy.relations[civId]?.treaties ?? []) f *= findTreaty(tr.id)?.tensionFactor ?? 1;
  return f;
}

/** Border incidents per year with the player now (0 without pressure), with what drives them. */
export function incidentRate(state: GameState, c: AlienCivState): { rate: number; pressure: number; lead: number; factor: number; aggression: number } {
  const rel = state.galaxy.relations[c.id];
  const { pressure } = borderPressure(state, c);
  const lead = techLeadOf(state, c);
  const aggression = temperamentOf(state, c).aggression;
  const factor = treatyTensionFactor(state, c.id);
  if (!rel || pressure <= 0 || !isAlive(c)) return { rate: 0, pressure, lead, factor, aggression };
  const rate = 0.03 * rel.tension * (0.3 + aggression) * factor * (lead > 0 ? 1 + 0.3 * Math.min(5, lead) : 0.6);
  return { rate, pressure, lead, factor, aggression };
}

/** Draws this tick's border incident with a civilization (one draw from the galaxy stream when there is pressure). */
export function borderIncident(state: GameState, civ: CivState, c: AlienCivState, age: Years, dt: number, out: GameEvent[]): boolean {
  const { rate, lead } = incidentRate(state, c);
  if (rate <= 0) return false;
  const rng = state.galaxy.rng;
  if (nextFloat(rng) >= 1 - Math.exp(-rate * dt)) return false;
  const rel = state.galaxy.relations[c.id];
  const { systemId } = borderPressure(state, c);
  const colonies = systemId ? playerColonySystems(state).get(systemId) ?? [] : [];
  const s = colonies.slice().sort((a, b) => b.population - a.population)[0];
  if (!s) return false;
  const u = nextFloat(rng);
  const who = designation(state, c);
  rel.lastIncidentAge = age;
  const ref = { civId: civ.id, alienCivId: c.id, settlementId: s.id, bodyId: s.bodyId, systemId: systemId! };
  if (u > 0.9 && lead > 0.5 && rel.tension > 0.6) {
    const people = Math.round(s.population);
    s.status = 'lost';
    s.endAge = age;
    s.population = 0;
    emit(state, out, {
      kind: 'galaxy', severity: 'major', icon: 'disaster', title: `${s.name} lost to the ${who}`,
      text: `After years of rising tension at the frontier, the ${who} has taken ${getBody(state.seed, s.bodyId).name}. Contact with the colony has ended.`,
      consequences: [`${people.toLocaleString('en-US')} colonists are lost to us`, 'Its yields and upkeep end', `Tension was ${Math.round(rel.tension * 100)} %; they are ${lead.toFixed(1)} stages ahead`],
      ref,
    });
  } else if (u > 0.55) {
    s.selfSufficiency = Math.max(0, s.selfSufficiency - 0.25);
    const lost = Math.round(s.population * 0.02);
    s.population -= lost;
    emit(state, out, {
      kind: 'galaxy', severity: 'major', icon: 'shield', title: `${who} blockades ${s.name}`,
      text: `Ships of the ${who} close the approaches to ${getBody(state.seed, s.bodyId).name}. Supplies cannot get through.`,
      consequences: ['Self-sufficiency −25 points', `${lost.toLocaleString('en-US')} colonists die in the shortages`, 'Treaties and lower tension make incidents rarer'],
      ref,
    });
  } else {
    s.loyalty = Math.max(0, (s.loyalty ?? 1) - 0.15);
    emit(state, out, {
      kind: 'galaxy', severity: 'notable', icon: 'diplomacy', title: `Pressure on ${s.name}`,
      text: `The ${who} presses ${s.name} to accept its authority. Some colonists start to wonder whether home can protect them.`,
      consequences: ['Colony loyalty −15 points'],
      ref,
    });
  }
  return true;
}

export { knownToPlayer };
