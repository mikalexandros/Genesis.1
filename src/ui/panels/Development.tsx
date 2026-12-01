/** Development: the upgrade system — the player's main lever. */
import { useState } from 'preact/hooks';
import { formatDuration, formatMoney } from '@/core/format';
import type { UpgradeCategory, UpgradeView } from '@/sim/types';
import { Bar, ConfirmButton, EffectList, PanelHeader } from '../common';
import { useApp, useGame } from '../ctx';
import { Icon } from '../icons';

const CATEGORY_NAME: Record<UpgradeCategory, string> = {
  population: 'Population', economy: 'Economy', technology: 'Technology', environment: 'Environment', military: 'Military', space: 'Space',
};
const CATEGORY_ORDER: UpgradeCategory[] = ['population', 'economy', 'technology', 'environment', 'military', 'space'];

function UpgradeCard({ u, civId }: { u: UpgradeView; civId: string }) {
  const app = useApp();
  const maxed = u.nextCost === null;
  const start = (): void => {
    const r = app.dispatch({ type: 'upgrade.start', civId, upgradeId: u.def.id });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not start this development.');
  };
  const cancel = (): void => {
    const r = app.dispatch({ type: 'upgrade.cancel', civId, upgradeId: u.def.id });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not cancel.');
    else app.pushNotice('info', `${u.def.name} cancelled — part of the cost was refunded.`);
  };
  return (
    <li class={`gx-up${u.building ? ' is-building' : ''}`} data-upgrade={u.def.id}>
      <div class="gx-up__head">
        <span class="gx-up__icon"><Icon id={u.def.icon} size={18} /></span>
        <div class="gx-up__title">
          <h3>{u.def.name}</h3>
          <p>{u.def.description}</p>
        </div>
        <div class="gx-up__level" title={`Level ${u.level}. Reachable now: ${u.levelCap}. Maximum: ${u.def.maxLevel}.`}>
          <span class="gx-label">Level</span>
          <span class="gx-up__lv">{u.level}<small> / {u.levelCap}</small></span>
        </div>
      </div>
      <div class="gx-up__pips" aria-hidden="true">
        <i class="is-cap" style={{ width: `${(u.levelCap / u.def.maxLevel) * 100}%` }} />
        <i class="is-own" style={{ width: `${(u.level / u.def.maxLevel) * 100}%` }} />
      </div>

      {u.building ? (
        <div class="gx-up__build">
          <div class="gx-kv"><span>Developing level {u.level + 1}</span><strong>{formatDuration(u.building.remainingYears)} left</strong></div>
          <Bar value={u.building.progress} tone="grad" tall label={`${u.def.name} development progress`} />
          <div class="gx-up__foot">
            <EffectList effects={[...u.nextBenefits, ...u.nextConsequences]} class="is-inline" />
            <ConfirmButton class="is-small is-ghost" label="Cancel" question="Cancel for a partial refund?" confirmLabel="Cancel it" onConfirm={cancel} ariaLabel={`Cancel ${u.def.name}`} />
          </div>
        </div>
      ) : maxed ? (
        <p class="gx-up__maxed"><Icon id="check" size={14} />Fully developed</p>
      ) : (
        <>
          <div class="gx-up__next">
            <span class="gx-label">Level {u.level + 1} brings</span>
            <EffectList effects={u.nextBenefits} />
            <EffectList effects={u.nextConsequences} />
          </div>
          <div class="gx-up__foot">
            <dl class="gx-up__costs">
              <div><dt>Cost</dt><dd class={u.affordable ? '' : 'gx-neg'}>{formatMoney(u.nextCost!)}</dd></div>
              <div><dt>Time</dt><dd>{formatDuration(u.nextDurationYears ?? 0)}</dd></div>
              <div><dt>Upkeep now</dt><dd>{formatMoney(u.upkeep)}/yr</dd></div>
            </dl>
            <button type="button" class="gx-btn is-primary" disabled={!u.canStart} onClick={start} aria-label={`Develop ${u.def.name} to level ${u.level + 1}`} aria-describedby={u.lockedReason ? `gx-lock-${u.def.id}` : undefined}>
              Develop
            </button>
          </div>
          {u.lockedReason && <p class="gx-up__locked" id={`gx-lock-${u.def.id}`}><Icon id="lock" size={13} />{u.lockedReason}</p>}
        </>
      )}
    </li>
  );
}

export function DevelopmentPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  const [tab, setTab] = useState<UpgradeCategory | null>(null);
  if (!g) return null;
  const { app, state, civ } = g;
  const views = app.sim.upgradeViews(state, civ.id);
  const cats = CATEGORY_ORDER.filter((c) => views.some((v) => v.def.category === c));
  const current = tab && cats.includes(tab) ? tab : cats[0];
  const shown = views.filter((v) => v.def.category === current);
  return (
    <>
      <PanelHeader icon="development" kicker={`Treasury ${formatMoney(civ.treasury)}`} title="Development" onClose={onClose} />
      <div class="gx-tabs" role="tablist" aria-label="Development categories">
        {cats.map((c) => {
          const n = views.filter((v) => v.def.category === c && v.building).length;
          return (
            <button key={c} type="button" role="tab" aria-selected={c === current} class={c === current ? 'is-active' : ''} onClick={() => setTab(c)}>
              {CATEGORY_NAME[c]}{n > 0 && <span class="gx-tabs__badge" aria-label={`${n} in development`}>{n}</span>}
            </button>
          );
        })}
      </div>
      <div class="gx-panel__body gx-scroll">
        <ul class="gx-ups">
          {shown.map((u) => <UpgradeCard key={u.def.id} u={u} civId={civ.id} />)}
        </ul>
      </div>
    </>
  );
}
