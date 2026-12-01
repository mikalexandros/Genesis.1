/**
 * Civilization eras, in order. `paceYears` is the natural timescale of an era: time controls,
 * development times, treasury mobilisation and history sampling all scale with it, so the stone
 * age and the information age both play at a sane tempo.
 */
import type { EraDef, EraId } from '../types';

export const ERAS: readonly EraDef[] = [
  {
    id: 'stone', index: 0, name: 'Stone Age', paceYears: 2000,
    description: 'Small bands of foragers spread across the world. Change is measured in millennia.',
  },
  {
    id: 'ancient', index: 1, name: 'Ancient Era', paceYears: 100,
    description: 'Farming villages grow into the first cities, states and written records.',
  },
  {
    id: 'classical', index: 2, name: 'Classical Era', paceYears: 60,
    description: 'Iron, coinage and philosophy knit empires and trade routes together.',
  },
  {
    id: 'medieval', index: 3, name: 'Medieval Era', paceYears: 40,
    description: 'Better ploughs, mills and universities slowly raise the ceiling of an agrarian world.',
  },
  {
    id: 'renaissance', index: 4, name: 'Renaissance', paceYears: 20,
    description: 'Printing, finance and the scientific method accelerate the spread of ideas.',
  },
  {
    id: 'industrial', index: 5, name: 'Industrial Era', paceYears: 10,
    description: 'Fossil energy multiplies production — and begins to change the atmosphere.',
  },
  {
    id: 'atomic', index: 6, name: 'Atomic Era', paceYears: 4,
    description: 'Electronics, medicine and the atom transform daily life within a single lifetime.',
  },
  {
    id: 'information', index: 7, name: 'Information Era', paceYears: 2,
    description: 'A networked planet of billions, rich in knowledge and pressing against its limits.',
  },
  {
    id: 'intelligence', index: 8, name: 'Intelligence Era', paceYears: 2,
    description: 'Thinking machines take over ever more of the work of discovery and production.',
  },
  {
    id: 'fusion', index: 9, name: 'Fusion Era', paceYears: 3,
    description: 'Abundant clean energy loosens the oldest constraint on civilization.',
  },
  {
    id: 'interplanetary', index: 10, name: 'Interplanetary Era', paceYears: 5,
    description: 'Industry and energy reach beyond the home world; the whole system is within range.',
  },
];

const BY_ID = new Map<EraId, EraDef>(ERAS.map((e) => [e.id, e]));

export const FIRST_ERA: EraDef = ERAS[0];
export const LAST_ERA: EraDef = ERAS[ERAS.length - 1];

export function findEra(id: EraId): EraDef | undefined {
  return BY_ID.get(id);
}

/** Era by id. Throws a readable Error for unknown ids (bad data or a corrupt save). */
export function eraById(id: EraId): EraDef {
  const era = BY_ID.get(id);
  if (!era) throw new Error(`Unknown era "${id}".`);
  return era;
}

export function eraByIndex(index: number): EraDef {
  return ERAS[Math.max(0, Math.min(ERAS.length - 1, index))];
}
