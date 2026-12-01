/**
 * Shared helpers of the Phase 7 galaxy model (pure reads of the state): the player, alien civilizations' traits as
 * diplomatic actors, relative technological level, distances.
 */
import type { AlienCivState, AlienDisposition, CivState, GameState, SpeciesDescriptor, Years } from '../types';
import { fullHistory } from '../life/history';
import { civStageIndex } from '../life/civ';
import { civDiscovered } from '../life/detect';
import { eraById } from '../data/eras';
import { SPACE_STAGES } from '../data/space';
import { stageAgesOf, stageReached } from '../space/model';
import { distanceBetween } from './drive';

export function playerOf(state: GameState): CivState | null {
  return (state.player.civId && state.civs[state.player.civId]) || null;
}

export const isAlive = (c: AlienCivState): boolean => civStageIndex(c.stage) >= 5 && c.population > 0;

/** Light-years from the player's home system to the civilization's. */
export const alienDistance = (state: GameState, c: AlienCivState): number => distanceBetween(state.seed, state.player.homeSystemId, c.systemId);

export function speciesOfCiv(state: GameState, c: AlienCivState): SpeciesDescriptor | null {
  return fullHistory(state.seed, c.homeBodyId).species;
}

/** Age the civilization became spacefaring (nominal trajectory; Infinity when never). */
export function spacefaringSince(state: GameState, c: AlienCivState): Years {
  for (const m of c.milestones) if (m.kind === 'stage' && m.stage === 'spacefaring') return m.age;
  const plan = fullHistory(state.seed, c.homeBodyId).civ;
  return plan && c.stage === 'spacefaring' ? Math.min(plan.t[4], state.age) : Infinity;
}

/**
 * A technological level on the stage scale: stage index (5..9) + progress, plus for spacefaring civilizations the
 * decades of their interstellar age on a log scale (a civilization that has had starships for a million years is
 * far beyond one that has just launched its first).
 */
export function alienLevel(state: GameState, c: AlienCivState): number {
  const i = civStageIndex(c.stage);
  if (i < 5) return 0;
  const since = spacefaringSince(state, c);
  return i + c.progress + (i === 9 && Number.isFinite(since) ? Math.log10(1 + Math.max(0, state.age - since) / 1000) : 0);
}

/** Stage index (5..9) of the player civilization, from its era (as life/views playerStageIndex). */
export function playerStageIdx(state: GameState): number {
  const civ = playerOf(state);
  if (!civ) return 5;
  const i = eraById(civ.era).index;
  return i === 0 ? 5 : i <= 4 ? 6 : i <= 7 ? 7 : i <= 9 ? 8 : 9;
}

export function playerLevel(state: GameState): number {
  const i = playerStageIdx(state);
  const since = state.space?.stageAges['9'];
  return i + 0.5 + (i === 9 && since !== undefined ? Math.log10(1 + Math.max(0, state.age - since) / 1000) : 0);
}

/** + = the aliens are ahead (stage-scale units). */
export const techLeadOf = (state: GameState, c: AlienCivState): number => alienLevel(state, c) - playerLevel(state);

/** Whether the player knows the civilization at all (any detection, contact or message). */
export function knownToPlayer(state: GameState, c: AlienCivState): boolean {
  return civDiscovered(state, c.id) || !!state.space?.contacted[c.id] || !!state.galaxy.relations[c.id];
}

/** Whether the player knows them well (contact, decoded signals or an exchange of messages). */
export function wellKnown(state: GameState, c: AlienCivState): boolean {
  return !!state.space?.contacted[c.id] || state.life.decoded[c.id] !== undefined || !!state.galaxy.relations[c.id];
}

/** `alien`: how strange we are to them (society, senses); `xeno`: distrust of outsiders from their social structure. */
export interface Temperament { aggression: number; curiosity: number; cooperation: number; alien: number; xeno: number }

/** The traits that drive diplomacy (neutral defaults when the species is unknown to the generator). */
export function temperamentOf(state: GameState, c: AlienCivState): Temperament {
  const sp = speciesOfCiv(state, c);
  if (!sp) return { aggression: 0.4, curiosity: 0.5, cooperation: 0.5, alien: 0.3, xeno: 0.1 };
  const alien = (sp.social === 'hive' || sp.social === 'collective-mind' ? 0.35 : sp.social === 'solitary' ? 0.25 : 0.1)
    + (sp.communication === 'chemical' || sp.communication === 'electric' || sp.communication === 'vibration' ? 0.2 : 0.05);
  return { ...sp.temperament, alien: Math.min(1, alien), xeno: XENOPHOBIA[sp.social] ?? 0 };
}

/** Distrust of outsiders by social structure (ranked or solitary societies guard their borders). */
const XENOPHOBIA: Partial<Record<string, number>> = { hierarchical: 0.15, solitary: 0.2, hive: 0.1, 'collective-mind': 0.1 };

export interface AttitudePart { id: string; label: string; value: number }

/**
 * The parts of the trait-driven baseline attitude (they sum to `baselineAttitude` before clamping):
 *   0.6 cooperation − 1.2 aggression + 0.3 curiosity − 0.35 alienness − xenophobia + 0.15
 *   far ahead (lead > 1.5): a friendly civilization cares less (× 0.6); an aggressive one dominates:
 *   − 1.2 × (aggression − 0.45)⁺ × min(1, (lead − 1.5) / 2)
 * Calibrated over 40 seeds (160 living civilizations): ~4 % start hostile, ~25 % wary, ~4 % benevolent.
 */
export function attitudeParts(t: Temperament, lead: number): AttitudePart[] {
  const parts: AttitudePart[] = [
    { id: 'cooperation', label: 'Cooperative nature', value: 0.6 * t.cooperation },
    { id: 'aggression', label: 'Aggression', value: -1.2 * t.aggression },
    { id: 'curiosity', label: 'Curiosity', value: 0.3 * t.curiosity },
    { id: 'alien', label: 'How familiar or alien we are to them (senses, society)', value: -0.35 * t.alien + 0.15 },
  ];
  if (t.xeno > 0) parts.push({ id: 'xeno', label: 'Distrust of outsiders (social structure)', value: -t.xeno });
  if (lead > 1.5) {
    const raw = parts.reduce((s, p) => s + p.value, 0);
    if (raw > 0) parts.push({ id: 'lead', label: `They are ${lead.toFixed(1)} stages ahead: we matter less to them`, value: -0.4 * raw });
    const dom = Math.max(0, t.aggression - 0.45) * Math.min(1, (lead - 1.5) / 2);
    if (dom > 0) parts.push({ id: 'dominance', label: 'Far ahead and aggressive: they see us as beneath them', value: -1.2 * dom });
  }
  return parts;
}

/** Trait-driven baseline attitude toward strangers, −1..1 (what attitude relaxes to without history). */
export function baselineAttitude(t: Temperament, lead: number): number {
  let v = 0;
  for (const p of attitudeParts(t, lead)) v += p.value;
  return Math.max(-1, Math.min(1, v));
}

export function dispositionOf(attitude: number, t: Temperament, lead: number): AlienDisposition {
  if (attitude > 0.4) return 'benevolent';
  if (attitude > 0.1) return t.curiosity > 0.5 ? 'curious' : 'indifferent';
  if (attitude > -0.2) return lead > 1.5 ? 'indifferent' : 'wary';
  if (attitude > -0.5 && t.aggression < 0.7) return 'wary';
  return 'hostile';
}

/** Years the aliens take to decide an answer (curious and hive-minded species decide faster). */
export function deliberationYears(t: Temperament): number {
  return Math.max(0.5, Math.min(8, 1 + 4 * (1 - t.curiosity) - 1.5 * t.cooperation + 2 * t.alien));
}

/** Whether the civilization has reached a space stage (recorded, or its conditions hold now). */
export function stageReachedOf(state: GameState, civ: CivState, stage: number): boolean {
  if (stageAgesOf(state, civ)[String(stage)] !== undefined) return true;
  const def = SPACE_STAGES.find((d) => d.stage === stage);
  return !!def && stageReached(state, civ, def);
}

export const logistic = (x: number): number => 1 / (1 + Math.exp(-x));
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const fmtLy = (x: number): string => `${x >= 100 ? Math.round(x) : Math.round(x * 10) / 10} ly`;
export const fmtYears = (x: number): string => (x >= 10 ? `${Math.round(x)} years` : x >= 1 ? `${Math.round(x * 10) / 10} years` : `${Math.max(1, Math.round(x * 12))} months`);
