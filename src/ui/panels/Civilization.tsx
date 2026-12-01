/** Civilization: people, cities, the society indices and — from the simulation's own terms — what drives them. */
import { formatDuration, formatNumber, formatPercent, formatSigned } from '@/core/format';
import type { DriverView, SocietyView } from '@/sim/types';
import { Bar, EffectList, PanelHeader, Section, Sparkline, tail } from '../common';
import { useGame } from '../ctx';
import { Icon, type AnyIcon } from '../icons';

const pct = (v: number, digits = 3): string => formatPercent(v, { digits });
const good = (v: number): 'pos' | 'warn' | 'neg' => (v >= 0.6 ? 'pos' : v >= 0.4 ? 'warn' : 'neg');
const bad = (v: number): 'pos' | 'warn' | 'neg' => (v < 0.15 ? 'pos' : v < 0.35 ? 'warn' : 'neg');

/** An index with where it is heading. */
function Index(props: { icon: AnyIcon; label: string; value: number; target: number; tone: 'pos' | 'warn' | 'neg'; series: readonly number[] }) {
  const diff = props.target - props.value;
  const heading = Math.abs(diff) < 0.002 ? 'steady' : `${diff > 0 ? 'rising' : 'falling'} toward ${pct(props.target)}`;
  return (
    <li class="gx-meter" title={`${props.label} ${pct(props.value)}, ${heading}`}>
      <span class="gx-meter__icon"><Icon id={props.icon} size={15} /></span>
      <span class="gx-meter__label">{props.label} <small class="gx-dim">{heading}</small></span>
      <span class="gx-meter__value">{pct(props.value)}</span>
      <Sparkline values={props.series} />
      <Bar value={props.value} tone={props.tone} label={props.label} />
    </li>
  );
}

/** The terms of a sum exactly as the simulation added them, largest first. */
function Drivers({ drivers, total, totalLabel }: { drivers: DriverView[]; total: number; totalLabel: string }) {
  const sorted = [...drivers].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const scale = Math.max(0.05, ...sorted.map((d) => Math.abs(d.value)));
  return (
    <ul class="gx-drivers">
      {sorted.map((d) => (
        <li key={d.id} class={d.good ? 'is-good' : 'is-bad'}>
          <span class="gx-drivers__label">{d.label}</span>
          <span class="gx-drivers__bar"><i style={{ width: `${(Math.abs(d.value) / scale) * 100}%` }} /></span>
          <strong>{formatSigned(d.value * 100, 2)} pts</strong>
        </li>
      ))}
      <li class="is-total">
        <span class="gx-drivers__label">{totalLabel}</span>
        <span />
        <strong>{pct(total)}</strong>
      </li>
    </ul>
  );
}

function Hazards({ v }: { v: SocietyView }) {
  const every = (rate: number): string => (rate > 0 ? `every ${formatDuration(1 / rate)}` : 'never');
  return (
    <ul class="gx-hazards">
      {v.hazards.map((h) => {
        const factor = h.baselineRatePerYear > 0 ? h.ratePerYear / h.baselineRatePerYear : 1;
        return (
          <li key={h.id}>
            <span class="gx-hazards__icon"><Icon id={h.icon} size={14} /></span>
            <span class="gx-hazards__name">{h.name}</span>
            <span class="gx-hazards__rate">{every(h.ratePerYear)}{factor > 1.005 && <small class="gx-hazards__up"> ×{formatNumber(factor, 'long', 3)} from the changed climate</small>}</span>
            <strong title="Share of the population lost in an event of median strength">{formatPercent(-h.typicalLoss, { digits: 2 })}</strong>
          </li>
        );
      })}
      <li>
        <span class="gx-hazards__icon"><Icon id="health" size={14} /></span>
        <span class="gx-hazards__name">Epidemic outbreak</span>
        <span class="gx-hazards__rate">{every(v.plagueRatePerYear)}</span>
        <strong class="gx-dim">varies</strong>
      </li>
    </ul>
  );
}

export function CivilizationPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const v = app.sim.societyView(state, civ.id);
  if (!v) return null;
  const h = state.history.series;
  const s = (k: string): readonly number[] => tail(h[k], 60);
  const crowding = v.habitat > 0 ? v.population / v.habitat : 0;
  const ripe = v.unrest >= v.revolutionUnrest;

  return (
    <>
      <PanelHeader icon="society" kicker={civ.name} title="Civilization" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <Section title="People">
          <div class="gx-kv"><span>Population</span><strong>{formatNumber(v.population, 'short')}</strong></div>
          <div class="gx-kv"><span>Growth</span><strong class={v.growthRate >= 0 ? '' : 'gx-neg'}>{formatPercent(v.growthRate, { signed: true, digits: 2 })} per year</strong></div>
          <div class="gx-kv"><span>The land can feed and house</span><strong>{formatNumber(v.carryingCapacity, 'short')}</strong></div>
          <div class="gx-kv"><span>Settlements are {pct(crowding, 2)} full</span><strong>room for {formatNumber(v.habitat, 'short')}</strong></div>
          <ul class="gx-meters">
            <Index icon="home" label="Urbanisation" value={v.urbanisation} target={v.urbanisationTarget} tone="pos" series={s('urbanisation')} />
          </ul>
          <div class="gx-kv"><span>Living in cities</span><strong>{formatNumber(v.urbanPopulation, 'short')}</strong></div>
        </Section>

        <Section title="Society">
          <ul class="gx-meters">
            <Index icon="health" label="Health" value={v.indices.health} target={v.targets.health} tone={good(v.indices.health)} series={s('health')} />
            <Index icon="education" label="Education" value={v.indices.education} target={v.targets.education} tone={good(v.indices.education)} series={s('education')} />
            <Index icon="society" label="Stability" value={v.indices.stability} target={v.targets.stability} tone={good(v.indices.stability)} series={s('stability')} />
            <Index icon="quality" label="Quality of life" value={v.indices.qualityOfLife} target={v.targets.qualityOfLife} tone={good(v.indices.qualityOfLife)} series={s('qualityOfLife')} />
          </ul>
        </Section>

        <Section title="What drives stability">
          <Drivers drivers={v.stabilityDrivers} total={v.targets.stability} totalLabel="Stability is heading to" />
        </Section>

        <Section title="What drives health">
          <Drivers drivers={v.healthDrivers} total={v.targets.health} totalLabel="Health is heading to" />
        </Section>

        <Section title="Unrest">
          <ul class="gx-meters">
            <Index icon="alert" label="Unrest" value={v.unrest} target={v.unrestTarget} tone={bad(v.unrest)} series={s('unrest')} />
          </ul>
          {v.unrestDrivers.length > 0
            ? <Drivers drivers={v.unrestDrivers} total={v.unrestTarget} totalLabel="Unrest is heading to" />
            : <p class="gx-empty">No grievances are feeding unrest.</p>}
          <p class={`gx-note${ripe ? ' is-warn' : ''}`}>
            <Icon id="alert" size={14} />
            <span>{ripe
              ? `Unrest is above ${pct(v.revolutionUnrest)}: a revolution can break out at any time.`
              : `A revolution becomes possible when unrest passes ${pct(v.revolutionUnrest)}. Unrest fades only slowly once its causes are gone.`}</span>
          </p>
        </Section>

        <Section title="Migration pressure">
          <ul class="gx-meters">
            <Index icon="globe" label="Pressure to move" value={v.migrationPressure} target={v.migrationPressure} tone={bad(v.migrationPressure)} series={s('migrationPressure')} />
          </ul>
          {v.migrationDrivers.length > 0
            ? <Drivers drivers={v.migrationDrivers} total={v.migrationPressure} totalLabel="Migration pressure" />
            : <p class="gx-empty">Nothing is pushing people to move.</p>}
        </Section>

        {v.conditions.length > 0 && (
          <Section title="In force now">
            <ul class="gx-conds">
              {v.conditions.map((c) => (
                <li key={c.id} class="gx-cond">
                  <div class="gx-kv"><span><Icon id={c.icon} size={13} /> {c.name}</span><strong>{formatDuration(c.remainingYears)} left</strong></div>
                  <p class="gx-dim">{c.description}</p>
                  <EffectList effects={c.effects} class="is-inline" />
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Hazards" aside={<span class="gx-dim gx-section__hint">Expected frequency · typical loss of life</span>}>
          <Hazards v={v} />
        </Section>
      </div>
    </>
  );
}
