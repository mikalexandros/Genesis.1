/** Economy: output by sector, the budget and its policies, and the resources everything runs on. */
import { formatDuration, formatMoney, formatNumber, formatPercent, formatPower } from '@/core/format';
import type { EconomyView, PolicyId, PolicyView } from '@/sim/types';
import { Bar, EffectList, PanelHeader, Section } from '../common';
import { useApp, useGame } from '../ctx';
import { Icon } from '../icons';

const pct = (v: number, digits = 3): string => formatPercent(v, { digits });

/** One horizontal bar divided into labelled parts. */
function Split({ parts, label }: { parts: { id: string; label: string; share: number }[]; label: string }) {
  return (
    <div class="gx-split" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${pct(p.share, 2)}`).join(', ')}`}>
      {parts.map((p) => p.share > 0.0005 && <i key={p.id} class={`is-${p.id}`} style={{ width: `${p.share * 100}%` }} title={`${p.label} ${pct(p.share)}`} />)}
    </div>
  );
}

function SplitRows({ rows }: { rows: { id: string; label: string; share: number; value: string }[] }) {
  return (
    <ul class="gx-rows">
      {rows.map((r) => (
        <li key={r.id}>
          <i class={`gx-swatch is-${r.id}`} />
          <span class="gx-rows__label">{r.label}</span>
          <span class="gx-rows__value">{r.value}</span>
          <strong>{pct(r.share)}</strong>
        </li>
      ))}
    </ul>
  );
}

function Policy({ p, onSet }: { p: PolicyView; onSet: (id: PolicyId, share: number) => void }) {
  const points = Math.round(p.share * 100);
  const atDefault = Math.abs(p.share - p.def.defaultShare) < 5e-4;
  const id = `gx-policy-${p.def.id}`;
  return (
    <li class="gx-policy" data-policy={p.def.id}>
      <div class="gx-policy__head">
        <span class="gx-policy__icon"><Icon id={p.def.icon} size={15} /></span>
        <label class="gx-policy__name" for={id}>{p.def.name}</label>
        <strong class="gx-policy__share">{pct(p.share)}</strong>
      </div>
      <p class="gx-policy__desc gx-dim">{p.def.description}</p>
      <div class="gx-policy__slider">
        <input
          id={id} class="gx-range" type="range" min={Math.round(p.def.minShare * 100)} max={Math.round(p.def.maxShare * 100)} step={1} value={points}
          aria-valuetext={`${points}% of the budget`}
          onInput={(e) => onSet(p.def.id, Number((e.target as HTMLInputElement).value) / 100)}
        />
        <i class="gx-policy__default" style={{ left: `${((p.def.defaultShare - p.def.minShare) / (p.def.maxShare - p.def.minShare)) * 100}%` }} title={`Default ${pct(p.def.defaultShare)}`} />
      </div>
      {atDefault ? (
        <p class="gx-dim gx-hint">At its default share: no effect either way.</p>
      ) : (
        <EffectList effects={p.effects} class="is-inline" />
      )}
      <p class="gx-policy__step gx-dim">
        Each {pct(p.stepShare)} of the budget: {p.stepEffects.map((e) => `${e.label} ${e.valueText}`).join(', ')}
      </p>
    </li>
  );
}

function Depletion(props: { title: string; icon: 'energy' | 'mining'; depletion: number; rate: number; lines: [string, string, boolean?][] }) {
  const left = 1 - props.depletion;
  const years = props.rate > 0 ? left / props.rate : Infinity;
  return (
    <div class="gx-stock">
      <div class="gx-kv">
        <span><Icon id={props.icon} size={13} /> {props.title}</span>
        <strong>{pct(props.depletion)} consumed</strong>
      </div>
      <Bar value={props.depletion} tone={props.depletion < 0.5 ? 'pos' : props.depletion < 0.8 ? 'warn' : 'neg'} label={`${props.title} consumed`} />
      <div class="gx-kv"><span>Consumed per year</span><strong>{props.rate > 0 ? `${pct(props.rate, 2)} of the original reserve` : 'none'}</strong></div>
      {props.rate > 0 && <div class="gx-kv"><span>At this rate the rest lasts</span><strong>{formatDuration(years)}</strong></div>}
      {props.lines.map(([k, v, bad]) => <div class="gx-kv" key={k}><span>{k}</span><strong class={bad ? 'gx-neg' : ''}>{v}</strong></div>)}
    </div>
  );
}

function Resources({ v }: { v: EconomyView }) {
  const foodRatio = v.food.demand > 0 ? v.food.supply / v.food.demand : 1;
  const energyRatio = v.energy.demandW > 0 ? v.energy.supplyW / v.energy.demandW : 1;
  const months = (years: number): string => formatDuration(years);
  return (
    <>
      <Section title="Food">
        <div class="gx-kv"><span>Harvest feeds</span><strong>{formatNumber(v.food.supply, 'short')} people</strong></div>
        <div class="gx-kv"><span>Mouths to feed</span><strong>{formatNumber(v.food.demand, 'short')}</strong></div>
        <div class="gx-kv">
          <span>Balance</span>
          <strong class={foodRatio >= 1 ? 'gx-pos' : 'gx-neg'}>{formatPercent(foodRatio - 1, { signed: true, digits: 3 })}</strong>
        </div>
        <div class="gx-kv"><span>Harvest conditions (climate, pollution, biosphere)</span><strong>{pct(v.food.harvest)}</strong></div>
        <div class="gx-stock">
          <div class="gx-kv">
            <span>Reserves</span>
            <strong>{v.food.reserveYears > 0 ? months(v.food.reserveYears) : 'empty'} <span class="gx-dim">of {months(v.food.reserveCapacityYears)}</span></strong>
          </div>
          <Bar value={v.food.reserveCapacityYears > 0 ? v.food.reserveYears / v.food.reserveCapacityYears : 0} tone={v.food.reserveYears > 0.25 * v.food.reserveCapacityYears ? 'pos' : v.food.reserveYears > 0 ? 'warn' : 'neg'} label="Food reserves" />
          <div class="gx-kv">
            <span>{v.food.reserveTrend > 0 ? 'Filling from the surplus' : v.food.reserveTrend < 0 ? 'Being drawn down' : v.food.reserveYears > 0 ? 'Full' : 'Nothing to store'}</span>
            <strong>{v.food.reserveTrend < 0 ? `empty in ${formatDuration(v.food.reserveYears / -v.food.reserveTrend)}` : v.food.reserveTrend > 0 ? `full in ${formatDuration((v.food.reserveCapacityYears - v.food.reserveYears) / v.food.reserveTrend)}` : '—'}</strong>
          </div>
        </div>
        {v.food.shortage > 0 && <p class="gx-note is-warn"><Icon id="alert" size={14} /><span>{pct(v.food.shortage)} of the people cannot be fed. Health, stability and quality of life suffer until food and population are in balance.</span></p>}
      </Section>

      <Section title="Energy">
        <div class="gx-kv"><span>Supply / demand</span><strong class={energyRatio >= 1 ? '' : 'gx-neg'}>{formatPower(v.energy.supplyW)} / {formatPower(v.energy.demandW)}</strong></div>
        <Split parts={v.energy.sources} label="Energy sources" />
        <SplitRows rows={v.energy.sources.map((s) => ({ ...s, value: formatPower(s.watts) }))} />
      </Section>

      <Section title="Non-renewable resources">
        <Depletion
          title="Fossil fuels" icon="energy" depletion={v.fossil.depletion} rate={v.fossil.ratePerYear}
          lines={[['Generating capacity lost to scarcity', v.fossil.supplyPenalty > 0 ? formatPercent(-v.fossil.supplyPenalty, { digits: 3 }) : 'none yet', v.fossil.supplyPenalty > 0]]}
        />
        <Depletion
          title="Minerals" icon="mining" depletion={v.minerals.depletion} rate={v.minerals.ratePerYear}
          lines={[
            ['Demand met by recycling and substitutes', pct(v.minerals.recycling)],
            ['Industrial output lost to scarcity', v.minerals.industryPenalty > 0 ? formatPercent(-v.minerals.industryPenalty, { digits: 3 }) : 'none yet', v.minerals.industryPenalty > 0],
          ]}
        />
        <p class="gx-dim gx-hint">Scarcity begins once {pct(v.scarcityOnset)} of a reserve is gone. The fossil share of energy and the recycled share of materials above are what it does not reach.</p>
      </Section>
    </>
  );
}

export function EconomyPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  const app = useApp();
  if (!g) return null;
  const { state, civ } = g;
  const v = app.sim.economyView(state, civ.id);
  if (!v) return null;
  const setPolicy = (policy: PolicyId, share: number): void => {
    const r = app.dispatch({ type: 'policy.set', civId: civ.id, policy, share });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not change the budget.');
  };
  const changed = v.policies.filter((p) => Math.abs(p.share - p.def.defaultShare) >= 5e-4);
  const reset = (): void => {
    const r = app.dispatch({ type: 'policy.reset', civId: civ.id });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not reset the budget.');
  };

  return (
    <>
      <PanelHeader icon="trade" kicker={`${formatMoney(v.gdp)} per year · ${formatMoney(v.gdpPerCapita)} per person`} title="Economy" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <Section title="Output by sector">
          <Split parts={v.sectors} label="GDP by sector" />
          <SplitRows rows={v.sectors.map((s) => ({ ...s, value: formatMoney(s.value) }))} />
        </Section>

        <Section title="Budget" aside={<button type="button" class="gx-btn is-small is-ghost" disabled={changed.length === 0} onClick={reset}>Reset to defaults</button>}>
          <Split parts={v.policies.map((p) => ({ id: p.def.id, label: p.def.name, share: p.share }))} label="Budget shares" />
          <p class="gx-dim gx-hint">The four lines always add up to 100%: raising one lowers the others in proportion.</p>
          <ul class="gx-policies">
            {v.policies.map((p) => <Policy key={p.def.id} p={p} onSet={setPolicy} />)}
          </ul>
        </Section>

        <Section title="Treasury">
          <div class="gx-kv"><span>Income</span><strong>{formatMoney(v.budget.grossIncome)}/yr</strong></div>
          <div class="gx-kv"><span>Upkeep of development levels</span><strong>{formatMoney(-v.budget.upkeep)}/yr</strong></div>
          <div class="gx-kv"><span>Net</span><strong class={v.budget.netIncome >= 0 ? 'gx-pos' : 'gx-neg'}>{formatMoney(v.budget.netIncome)}/yr</strong></div>
          <div class="gx-kv"><span>In the treasury</span><strong>{formatMoney(v.budget.treasury)}</strong></div>
        </Section>

        <Resources v={v} />
      </div>
    </>
  );
}
