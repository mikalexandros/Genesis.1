/**
 * Timed conditions: temporary states of a civilization started by historical events. While one is
 * in force its `effects` apply through the modifier pipeline like those of a technology.
 */
import type { EffectDef, IconId } from '../types';
import { add, mul } from './stats';

export interface ConditionSpec {
  id: string;
  name: string;
  description: string;
  icon: IconId;
  /** Duration in era paces… */
  paces: number;
  /** …but never shorter than this many years. */
  minYears?: number;
  effects: EffectDef[];
}

export const CONDITIONS: readonly ConditionSpec[] = [
  {
    id: 'golden-age', name: 'Golden age', icon: 'quality', paces: 3,
    description: 'A confident, stable society pours its surplus into learning, building and the arts.',
    effects: [mul('research', 0.15), mul('treasury', 0.1), add('quality', 0.03)],
  },
  {
    id: 'failed-harvests', name: 'Failed harvests', icon: 'agriculture', paces: 0.05, minYears: 2,
    description: 'Drought or a darkened sky has ruined the crops. Whether people starve depends on what is in the granaries.',
    effects: [mul('foodYield', -0.2)],
  },
  {
    id: 'plague-aftermath', name: 'Aftermath of the plague', icon: 'health', paces: 2,
    description: 'Labour is scarce and trade is disrupted while the survivors rebuild.',
    effects: [mul('productivity', -0.05), add('stability', -0.03), mul('epidemic', -0.3)],
  },
  {
    id: 'new-order', name: 'Reforms of the new order', icon: 'society', paces: 4,
    description: 'The settlement that follows a revolution: old privileges are gone and new institutions take root.',
    effects: [add('stability', 0.06), add('education', 0.02), mul('treasury', -0.08)],
  },
  {
    id: 'dark-age', name: 'Dark age', icon: 'disaster', paces: 4,
    description: 'Institutions have broken down. Knowledge is lost, trade withers and little is built.',
    effects: [mul('research', -0.35), mul('productivity', -0.12), mul('services', -0.25), add('urbanisation', -0.05)],
  },
  {
    id: 'recovery', name: 'Recovery', icon: 'chart', paces: 3,
    description: 'Order has returned; fields, workshops and schools are being rebuilt at speed.',
    effects: [mul('productivity', 0.06), mul('research', 0.1), add('stability', 0.03)],
  },
  // Phase 7: contact with alien civilizations.
  {
    id: 'cultural-shock', name: 'Cultural shock', icon: 'society', paces: 2, minYears: 8,
    description: 'Contact with an alien culture shakes beliefs and institutions: some cling to the old, some to the new.',
    effects: [add('stability', -0.03), mul('research', 0.03)],
  },
  {
    id: 'cultural-exchange', name: 'Cultural exchange', icon: 'book', paces: 2, minYears: 8,
    description: 'Alien art, philosophy and history are absorbed: a time of fascination and fresh ideas.',
    effects: [add('quality', 0.015), mul('research', 0.04)],
  },
  {
    id: 'alien-materials', name: 'Alien materials', icon: 'industry', paces: 1, minYears: 1,
    description: 'Materials and designs from an alien civilization flow through industry.',
    effects: [mul('industry', 0.06), mul('productivity', 0.02)],
  },
  {
    id: 'alien-threat', name: 'Alien threat', icon: 'shield', paces: 1, minYears: 10,
    description: 'A hostile civilization has warned us. Fear and suspicion spread; defence budgets and doomsayers both grow.',
    effects: [add('stability', -0.02)],
  },
];

export function findCondition(id: string): ConditionSpec | undefined {
  return CONDITIONS.find((c) => c.id === id);
}
