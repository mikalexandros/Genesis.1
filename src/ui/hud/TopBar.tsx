/** Top bar: clock, era, time controls and the civilization's live key figures. */
import type { ComponentChildren } from 'preact';
import { formatDelta, formatDuration, formatMoney, formatNumber, formatPercent, formatPower, MINUS } from '@/core/format';
import type { SpeedLevel } from '@/sim/types';
import { Bar } from '../common';
import { useApp, useGame } from '../ctx';
import { Icon, type AnyIcon } from '../icons';
import { NetStatus } from '../multiplayer/common';
import { t } from '../i18n';

const SPEEDS: { level: SpeedLevel; label: string; icon: AnyIcon; key: string }[] = [
  { level: 0, label: 'Pause', icon: 'pause', key: 'Space' },
  { level: 1, label: 'Slow', icon: 'speed1', key: '1' },
  { level: 2, label: 'Normal', icon: 'speed2', key: '2' },
  { level: 3, label: 'Fast', icon: 'speed3', key: '3' },
  { level: 4, label: 'Extreme', icon: 'speed4', key: '4' },
];

export function signedMoney(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return (n < 0 ? MINUS : '+') + formatMoney(Math.abs(n));
}

export function Stat(props: { icon: AnyIcon; label: string; value: string; sub?: ComponentChildren; bar?: number; children: ComponentChildren; id: string }) {
  return (
    <div class="gx-stat" tabIndex={0} aria-describedby={`gx-pop-${props.id}`} data-stat={props.id}>
      <span class="gx-stat__icon"><Icon id={props.icon} size={16} /></span>
      <div class="gx-stat__body">
        <span class="gx-stat__label">{props.label}</span>
        <span class="gx-stat__value">{props.value}</span>
        {props.sub !== undefined && <span class="gx-stat__sub">{props.sub}</span>}
        {props.bar !== undefined && <Bar value={props.bar} tone="grad" />}
      </div>
      <div class="gx-stat__pop gx-glass" role="tooltip" id={`gx-pop-${props.id}`}>{props.children}</div>
    </div>
  );
}

export function Row({ k, v, tone }: { k: string; v: string; tone?: 'pos' | 'neg' | 'warn' }) {
  return <div class="gx-kv"><span>{k}</span><strong class={tone ? `gx-${tone}` : ''}>{v}</strong></div>;
}

/** Multiplayer: why this client cannot set the speed (null = it can vote / set it). */
function speedLock(app: ReturnType<typeof useApp>): string | null {
  if (app.sessionMode.value !== 'multi') return null;
  const c = app.connection.value;
  const id = app.mpIdentity.value;
  const lobby = app.lobby.value;
  if (!c || !id || !lobby) return t('Not connected.');
  if (id.role === 'spectator' || !id.slotId) return t('Spectators do not vote on the speed.');
  if (c.policy === 'fixed') return t('The server rules fix the speed.');
  if (c.policy === 'host' && lobby.hostId !== id.playerId) return t('Only the host sets the speed.');
  return null;
}

export function TimeControls() {
  const app = useApp();
  const speed = app.speed.value;
  const multi = app.sessionMode.value === 'multi';
  const lock = speedLock(app);
  const c = app.connection.value;
  const myVote = multi && c && app.mpIdentity.value ? c.votes[app.mpIdentity.value.playerId] : undefined;
  const max = multi ? app.lobby.value?.rules.speed.maxLevel ?? 4 : 4;
  const verb = multi ? (c?.policy === 'vote' ? t('Vote: ') : t('Set: ')) : '';
  return (
    <div class={`gx-time${multi ? ' is-multi' : ''}`} role="group" aria-label={multi ? `${t('Server speed')}${lock ? ` — ${lock}` : c?.policy === 'vote' ? t(' — your vote') : ''}` : t('Time controls')} title={lock ?? undefined}>
      {SPEEDS.map((s) => (
        <button
          key={s.level}
          type="button"
          class={`gx-time__btn${speed === s.level ? ' is-active' : ''}${s.level === 0 ? ' is-pause' : ''}${myVote === s.level ? ' is-voted' : ''}`}
          aria-pressed={speed === s.level}
          aria-label={`${verb}${t(s.label)} (${s.key})`}
          title={lock ?? `${verb}${t(s.label)} · ${s.key}`}
          disabled={multi && (lock !== null || s.level > max)}
          onClick={() => (multi ? app.setSpeed(s.level) : s.level === 0 ? app.togglePause() : app.setSpeed(s.level))}
        >
          <Icon id={s.level === 0 && speed === 0 ? 'play' : s.icon} size={15} />
        </button>
      ))}
    </div>
  );
}

export function TopBar() {
  const g = useGame();
  const app = useApp();
  const speed = app.speed.value;
  if (!g) return null;
  const { state, civ } = g;
  const d = civ.derived;
  const clock = app.sim.clock(state, speed);
  const active = civ.research.activeId ? app.sim.techViews(state, civ.id).find((t) => t.def.id === civ.research.activeId) : undefined;
  const sufficiency = d.energyDemandW > 0 ? d.energySupplyW / d.energyDemandW : 1;
  const pop = app.sim.populationSplit(state, civ.id);
  const foodRatio = civ.population > 0 ? d.foodSupply / civ.population : 1;

  return (
    <header class="gx-top">
      <div class="gx-top__time gx-glass">
        <div class="gx-clock" aria-live="off">
          <span class="gx-clock__primary">{clock.primary}</span>
          <span class="gx-clock__secondary">{clock.secondary}</span>
        </div>
        <div class="gx-top__era">
          <span class="gx-label gx-top__civname" title={civ.name}>{civ.name}</span>
          <span class="gx-top__eraname" title={clock.eraName}>{clock.eraName}</span>
        </div>
        <div class="gx-top__controls">
          <TimeControls />
          <span class={`gx-rate${speed === 0 ? ' is-paused' : ''}`}>{app.sessionMode.value === 'multi' ? `${t('Server')} · ${clock.rateText}` : clock.rateText}</span>
        </div>
      </div>
      {app.sessionMode.value === 'multi' && <div class="gx-top__net"><NetStatus /></div>}

      <div class="gx-top__stats gx-glass">
        <Stat id="population" icon="population" label="Population" value={formatNumber(pop.total, 'short')} sub={<span class={d.growthRate < 0 ? 'gx-neg' : 'gx-pos'}>{formatPercent(d.growthRate, { signed: true, digits: 2 })}/yr</span>}>
          <h4>Population</h4>
          <p>Grows toward what food and settlement capacity can carry; health, education and stability shape the rate.</p>
          <Row k="People" v={formatNumber(pop.total, 'long')} />
          <Row k="Home world" v={formatNumber(pop.home, 'long')} />
          {pop.settlements > 0 && <Row k={`Off-world (${pop.settlements} settlement${pop.settlements === 1 ? '' : 's'})`} v={formatNumber(pop.offWorld, 'long')} />}
          <Row k={pop.settlements > 0 ? 'Change per year (home world)' : 'Change per year'} v={formatDelta(civ.population * d.growthRate, 'long')} tone={d.growthRate < 0 ? 'neg' : 'pos'} />
          <Row k="Food supply feeds" v={formatNumber(d.foodSupply, 'long')} tone={foodRatio < 1 ? 'neg' : undefined} />
          <Row k="Carrying capacity" v={formatNumber(d.carryingCapacity, 'long')} />
          <Row k="Health index" v={formatPercent(civ.indices.health, { digits: 2 })} />
        </Stat>
        <Stat id="economy" icon="chart" label="Economy" value={formatMoney(d.gdp)} sub={<span>{formatMoney(d.gdpPerCapita)} per person</span>}>
          <h4>Economy · GDP per year</h4>
          <p>People × productivity. Productivity rises with sectors, education and energy, and falls with instability and environmental damage.</p>
          <Row k="GDP" v={`${formatMoney(d.gdp, 'long')}/yr`} />
          <Row k="GDP per person" v={`${formatMoney(d.gdpPerCapita, 'long')}/yr`} />
          <Row k="Development index" v={formatPercent(d.developmentIndex, { digits: 2 })} />
          <Row k="Stability" v={formatPercent(civ.indices.stability, { digits: 2 })} />
        </Stat>
        <Stat id="treasury" icon="treasury" label="Treasury" value={formatMoney(civ.treasury)} sub={<span class={d.income < 0 ? 'gx-neg' : 'gx-pos'}>{signedMoney(d.income)}/yr</span>}>
          <h4>Treasury</h4>
          <p>The discretionary share of the economy you can invest, minus the upkeep of everything already developed.</p>
          <Row k="Available" v={formatMoney(civ.treasury, 'long')} />
          <Row k="Net income" v={`${signedMoney(d.income)}/yr`} tone={d.income < 0 ? 'neg' : 'pos'} />
          <Row k="Upkeep of developments" v={`${formatMoney(d.upkeep)}/yr`} />
        </Stat>
        <Stat
          id="research"
          icon="research"
          label="Research"
          value={active ? active.def.name : 'Choosing…'}
          sub={active ? <span>{formatPercent(active.progress, { digits: 2 })}{active.etaYears !== null ? ` · ${formatDuration(active.etaYears)}` : ''}</span> : <span>No active project</span>}
          bar={active ? active.progress : undefined}
        >
          <h4>Research</h4>
          <p>A share of the economy, multiplied by science and education, flows into the active technology.</p>
          <Row k="Active project" v={active ? active.def.name : 'None — one is chosen automatically'} />
          {active && <Row k="Progress" v={formatPercent(active.progress, { digits: 3 })} />}
          {active && <Row k="Time remaining" v={active.etaYears !== null ? formatDuration(active.etaYears) : 'No research flowing'} />}
          <Row k="Research output" v={`${formatNumber(d.researchRate, 'short')} pts/yr`} />
          <Row k="Technologies known" v={`${civ.research.completed.length} of ${app.sim.techs.length}`} />
        </Stat>
        <Stat id="energy" icon="energy" label="Energy" value={formatPower(d.energySupplyW)} sub={<span class={sufficiency < 0.995 ? 'gx-neg' : ''}>of {formatPower(d.energyDemandW)} needed</span>}>
          <h4>Energy</h4>
          <p>Supply against demand. A shortfall throttles industry, research and quality of life.</p>
          <Row k="Supply" v={formatPower(d.energySupplyW)} />
          <Row k="Demand" v={formatPower(d.energyDemandW)} />
          <Row k="Demand covered" v={formatPercent(Math.min(sufficiency, 9.99), { digits: 3 })} tone={sufficiency < 0.995 ? 'neg' : 'pos'} />
          <Row k="Kardashev scale" v={d.kardashev.toFixed(3)} />
        </Stat>
      </div>
    </header>
  );
}
