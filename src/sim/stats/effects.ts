/**
 * The one place where numeric effects become player-facing text. Upgrade cards, technology cards
 * and event consequences all go through here, so what the player reads is what the model applies.
 */
import { formatPercent, formatSigned } from '../../core/format';
import type { EffectDef, EffectView } from '../types';
import { findStat } from '../data/stats';

/** View of one effect applied `levels` times (multiplicative effects compound). */
export function effectView(effect: EffectDef, levels = 1): EffectView {
  const def = findStat(effect.stat);
  const label = def?.label ?? effect.stat;
  const higherIsBetter = def?.higherIsBetter ?? true;
  let delta: number;
  let valueText: string;
  if (effect.op === 'mul') {
    delta = Math.pow(Math.max(0, 1 + effect.value), levels) - 1;
    valueText = formatPercent(delta, { signed: true });
  } else {
    delta = effect.value * levels;
    valueText = def?.kind === 'factor' ? formatSigned(delta)
      : def?.kind === 'reach' ? `${formatSigned(delta)} ly`
        : def?.kind === 'mitigation' ? formatPercent(delta, { signed: true })
          : def?.kind === 'count' ? formatSigned(delta)
            : def?.kind === 'speed' ? `${formatSigned(delta)} c`
          : `${formatSigned(delta * 100)} pts`;
  }
  return { stat: effect.stat, label, valueText, good: delta >= 0 === higherIsBetter };
}

export function effectViews(effects: readonly EffectDef[], levels = 1): EffectView[] {
  return effects.map((e) => effectView(e, levels));
}

/** "Research output +12%" */
export function effectText(view: EffectView): string {
  return `${view.label} ${view.valueText}`;
}

export function effectTexts(effects: readonly EffectDef[], levels = 1): string[] {
  return effectViews(effects, levels).map(effectText);
}
