/**
 * Budget policies. Public spending is divided between four lines whose shares always sum to 1, so
 * raising one lowers the others. Each line has a default share at which it changes nothing; every
 * `POLICY_STEP` of budget above (below) the default applies (removes) the line's `effects` once
 * through the ordinary modifier pipeline — which is also where the texts shown to the player come from.
 */
import type { CivState, EffectDef, PolicyDef, PolicyId } from '../types';
import { add, mul } from './stats';

export interface PolicySpec extends PolicyDef {
  /** Effects of each POLICY_STEP of budget above the default share. */
  effects: EffectDef[];
}

/** Budget share that counts as one "level" of a policy's effects. */
export const POLICY_STEP = 0.05;

export const POLICIES: readonly PolicySpec[] = [
  {
    id: 'research', name: 'Research', icon: 'research', defaultShare: 0.15, minShare: 0.02, maxShare: 0.6,
    description: 'Academies, laboratories and grants. More discoveries, sooner.',
    effects: [mul('research', 0.14)],
  },
  {
    id: 'development', name: 'Development', icon: 'infrastructure', defaultShare: 0.4, minShare: 0.1, maxShare: 0.8,
    description: 'Capital set aside for development projects: this is what fills the treasury.',
    effects: [mul('treasury', 0.1)],
  },
  {
    id: 'welfare', name: 'Welfare', icon: 'heart', defaultShare: 0.3, minShare: 0.05, maxShare: 0.7,
    description: 'Relief, pensions, public health and services that keep people secure.',
    effects: [add('health', 0.012), add('quality', 0.015), add('stability', 0.015)],
  },
  {
    id: 'environment', name: 'Environment', icon: 'leaf', defaultShare: 0.15, minShare: 0.02, maxShare: 0.6,
    description: 'Clean-up, conservation and carbon removal.',
    effects: [mul('emissions', -0.09), mul('carbonSink', 0.15), mul('landUse', -0.03)],
  },
];

export const POLICY_IDS: readonly PolicyId[] = POLICIES.map((p) => p.id);

export function findPolicy(id: string): PolicySpec | undefined {
  return POLICIES.find((p) => p.id === id);
}

export function defaultPolicies(): CivState['policies'] {
  const out = {} as CivState['policies'];
  for (const p of POLICIES) out[p.id] = p.defaultShare;
  return out;
}

/** How many times the policy's effects apply at `share` (negative below the default). */
export function policyLevels(spec: PolicySpec, share: number): number {
  return (share - spec.defaultShare) / POLICY_STEP;
}

/**
 * Shares after setting `id` to `share`: the other lines keep their proportions, within their own
 * bounds. Returns null when no valid division exists.
 */
export function rebalance(current: CivState['policies'], id: PolicyId, share: number): CivState['policies'] | null {
  const spec = findPolicy(id);
  if (!spec) return null;
  const next = { ...current };
  next[id] = Math.min(spec.maxShare, Math.max(spec.minShare, share));
  const others = POLICIES.filter((p) => p.id !== id);
  let free = others.slice();
  let budget = 1 - next[id];
  // Water-filling: lines pushed against a bound are fixed there, the rest share what remains.
  for (let pass = 0; pass < others.length + 1; pass++) {
    const weight = free.reduce((sum, p) => sum + Math.max(1e-6, current[p.id]), 0);
    let clamped = false;
    for (const p of free) {
      const want = (budget * Math.max(1e-6, current[p.id])) / weight;
      if (want < p.minShare || want > p.maxShare) {
        next[p.id] = want < p.minShare ? p.minShare : p.maxShare;
        budget -= next[p.id];
        free = free.filter((q) => q !== p);
        clamped = true;
        break;
      }
      next[p.id] = want;
    }
    if (!clamped) break;
  }
  if (free.length === 0 && Math.abs(budget) > 1e-9) return null;
  return next;
}
