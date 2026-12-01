/** Per-seed lists of the bodies of the offered systems that matter for life (pure, cached). */
import type { BodyId, Years } from '../types';
import { getSystem, HOME_SYSTEM_ID, NEARBY_SYSTEM_IDS } from '../universe';
import { recordedPreHistory } from './prehistory';
import { fullHistoryOf, galacticLifeSystems } from './history';

interface Lists { life: BodyId[]; civs: { bodyId: BodyId; civId: string; t5: Years }[] }
const CACHE = new Map<string, Lists>();
const GALACTIC = new Map<string, Lists>();

function build(seed: string, systems: readonly string[]): Lists {
  const l: Lists = { life: [], civs: [] };
  for (const sysId of systems) {
    if (sysId === HOME_SYSTEM_ID) continue;
    for (const body of getSystem(seed, sysId).bodies) {
      const pre = recordedPreHistory(body);
      if (!pre || pre.abiogenesisAt === null) continue;
      l.life.push(body.id);
      const f = fullHistoryOf(seed, body);
      if (f.civ) l.civs.push({ bodyId: body.id, civId: `alien:${body.id}`, t5: f.civ.t[0] });
    }
  }
  l.civs.sort((a, b) => a.t5 - b.t5 || (a.bodyId < b.bodyId ? -1 : 1));
  return l;
}

function cached(map: Map<string, Lists>, seed: string, systems: () => readonly string[]): Lists {
  let l = map.get(seed);
  if (l) return l;
  l = build(seed, systems());
  if (map.size >= 6) map.delete(map.keys().next().value as string);
  map.set(seed, l);
  return l;
}

const lists = (seed: string): Lists => cached(CACHE, seed, () => NEARBY_SYSTEM_IDS);
/** Phase 7: the simulated sample of the wider neighbourhood (generates its planets on first use). */
const galacticLists = (seed: string): Lists => cached(GALACTIC, seed, () => galacticLifeSystems(seed));

/** Bodies of the nearby catalogue systems on which life ever arises. */
export function lifeBodies(seed: string): readonly BodyId[] {
  return lists(seed).life;
}

/** Bodies of the nearby systems whose life becomes intelligent, by emergence age. */
export function civBodies(seed: string): readonly { bodyId: BodyId; civId: string; t5: Years }[] {
  return lists(seed).civs;
}

/** Phase 7: bodies of the simulated sample of the wider neighbourhood on which life ever arises. */
export function galacticLifeBodies(seed: string): readonly BodyId[] {
  return galacticLists(seed).life;
}

/** Phase 7: bodies of the simulated sample of the wider neighbourhood whose life becomes intelligent, by emergence age. */
export function galacticCivBodies(seed: string): readonly { bodyId: BodyId; civId: string; t5: Years }[] {
  return galacticLists(seed).civs;
}
