/** Overview: the state of the civilization at a glance. */
import { formatDuration, formatNumber, formatPercent, formatPower, formatSigned, formatTemperature } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { ExplorationView, GameState } from '@/sim/types';
import { Bar, PanelHeader, Section, Sparkline, tail } from '../common';
import { openPanel, openPlanner, spaceTab, useGame } from '../ctx';
import { Icon, type AnyIcon } from '../icons';

const SPARK_SAMPLES = 60;

function Meter(props: { icon: AnyIcon; label: string; value: string; fill: number; tone?: 'pos' | 'warn' | 'neg'; series?: readonly number[]; hint?: string }) {
  return (
    <li class="gx-meter" title={props.hint}>
      <span class="gx-meter__icon"><Icon id={props.icon} size={15} /></span>
      <span class="gx-meter__label">{props.label}</span>
      <span class="gx-meter__value">{props.value}</span>
      <Sparkline values={props.series ?? []} />
      <Bar value={props.fill} tone={props.tone} label={props.label} />
    </li>
  );
}

const good = (v: number): 'pos' | 'warn' | 'neg' => (v >= 0.6 ? 'pos' : v >= 0.4 ? 'warn' : 'neg');
const bad = (v: number): 'pos' | 'warn' | 'neg' => (v < 0.3 ? 'pos' : v < 0.6 ? 'warn' : 'neg');

export function OverviewPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const sim = app.sim;
  const d = civ.derived;
  const h = state.history.series;
  const s = (k: string): readonly number[] => tail(h[k], SPARK_SAMPLES);
  const era = sim.eras.find((e) => e.id === civ.era);
  const nextEra = era ? sim.eras.find((e) => e.index === era.index + 1) : undefined;
  const techs = sim.techViews(state, civ.id);
  const gate = nextEra ? techs.find((t) => t.def.advancesEra === nextEra.id) : undefined;
  const active = techs.find((t) => t.status === 'active');
  const building = sim.upgradeViews(state, civ.id).filter((u) => u.building);
  const nameOfTech = (id: string): string => sim.techs.find((t) => t.id === id)?.name ?? id;
  const foodRatio = civ.population > 0 ? d.foodSupply / civ.population : 1;
  const energyRatio = d.energyDemandW > 0 ? d.energySupplyW / d.energyDemandW : 1;
  const env = civ.environment;

  return (
    <>
      <PanelHeader icon="overview" kicker={civ.name} title="Overview" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <section class="gx-era">
          <div class="gx-era__head">
            <div>
              <span class="gx-label">Current era</span>
              <h3 class="gx-era__name">{era?.name ?? civ.era}</h3>
            </div>
            <span class="gx-era__count">{civ.research.completed.length}<small> / {sim.techs.length} technologies</small></span>
          </div>
          <p class="gx-muted">{era?.description}</p>
          <ol class="gx-era__strip" aria-label="Eras">
            {sim.eras.map((e) => (
              <li key={e.id} class={era && e.index < era.index ? 'is-past' : e.id === civ.era ? 'is-now' : ''} title={e.name}><span class="gx-sr">{e.name}</span></li>
            ))}
          </ol>
          {nextEra && gate ? (
            <div class="gx-era__next">
              <div class="gx-kv">
                <span>Next · <strong>{nextEra.name}</strong> begins with {gate.def.name}</span>
                <strong>{gate.status === 'active' ? formatPercent(gate.progress, { digits: 2 }) : gate.status === 'available' ? 'Ready to research' : gate.status === 'completed' ? 'Discovered' : 'Locked'}</strong>
              </div>
              {gate.status === 'active' && <Bar value={gate.progress} tone="grad" label={`Progress toward the ${nextEra.name}`} />}
              {gate.status === 'locked' && <p class="gx-dim">Needs {gate.missing.map(nameOfTech).join(', ')}</p>}
            </div>
          ) : (
            !nextEra && <p class="gx-dim">This is the last era modelled in this build.</p>
          )}
        </section>

        <Section title="Society" aside={<button type="button" class="gx-btn is-small is-ghost" onClick={() => (openPanel.value = 'civilization')}>Civilization<Icon id="chevron" size={12} /></button>}>
          <ul class="gx-meters">
            <Meter icon="health" label="Health" value={formatPercent(civ.indices.health, { digits: 2 })} fill={civ.indices.health} tone={good(civ.indices.health)} series={s('health')} />
            <Meter icon="education" label="Education" value={formatPercent(civ.indices.education, { digits: 2 })} fill={civ.indices.education} tone={good(civ.indices.education)} series={s('education')} />
            <Meter icon="society" label="Stability" value={formatPercent(civ.indices.stability, { digits: 2 })} fill={civ.indices.stability} tone={good(civ.indices.stability)} series={s('stability')} />
            <Meter icon="quality" label="Quality of life" value={formatPercent(civ.indices.qualityOfLife, { digits: 2 })} fill={civ.indices.qualityOfLife} tone={good(civ.indices.qualityOfLife)} series={s('qualityOfLife')} />
            <Meter icon="chart" label="Development index" value={formatPercent(d.developmentIndex, { digits: 2 })} fill={d.developmentIndex} tone={good(d.developmentIndex)} series={s('developmentIndex')} hint="Composite of health, education and income" />
          </ul>
        </Section>

        <Section title="Environment">
          <ul class="gx-meters">
            <Meter icon="pollution" label="Pollution load" value={formatPercent(env.pollution, { digits: 2 })} fill={env.pollution} tone={bad(env.pollution)} series={s('pollution')} />
            <Meter icon="climate" label="Climate anomaly" value={formatTemperature(env.climateAnomalyC, { signed: true, decimals: 2 })} fill={env.climateAnomalyC / 4} tone={env.climateAnomalyC < 1 ? 'pos' : env.climateAnomalyC < 2 ? 'warn' : 'neg'} series={s('climateAnomalyC')} hint="Relative to the pre-industrial baseline; bar spans 0 to +4 °C" />
            <Meter icon="climate" label="CO₂ in the air" value={`${formatNumber(env.co2ppm, 'long', 4)} ppm`} fill={(env.co2ppm - 280) / 560} tone={env.co2ppm < 350 ? 'pos' : env.co2ppm < 450 ? 'warn' : 'neg'} series={s('co2ppm')} hint="The carbon stock that the temperature follows with a lag; bar spans 280 to 840 ppm" />
            <Meter icon="water" label="Sea level" value={`${formatSigned(env.seaLevelM, 3)} m`} fill={env.seaLevelM / 2} tone={env.seaLevelM < 0.3 ? 'pos' : env.seaLevelM < 1 ? 'warn' : 'neg'} series={s('seaLevelM')} hint="Relative to the pre-industrial sea; bar spans 0 to 2 m" />
            <Meter icon="leaf" label="Biodiversity" value={formatPercent(env.biodiversity, { digits: 2 })} fill={env.biodiversity} tone={good(env.biodiversity)} series={s('biodiversity')} />
            <Meter icon="mining" label="Resources depleted" value={formatPercent(env.resourceDepletion, { digits: 2 })} fill={env.resourceDepletion} tone={bad(env.resourceDepletion)} series={s('resourceDepletion')} hint="Share of non-renewable resources consumed" />
          </ul>
        </Section>

        <Section title="Supply" aside={<button type="button" class="gx-btn is-small is-ghost" onClick={() => (openPanel.value = 'economy')}>Economy<Icon id="chevron" size={12} /></button>}>
          <ul class="gx-meters">
            <Meter icon="agriculture" label="Food" value={`feeds ${formatNumber(d.foodSupply, 'short')}`} fill={foodRatio / 1.5} tone={foodRatio >= 1.05 ? 'pos' : foodRatio >= 0.98 ? 'warn' : 'neg'} hint={`Food supply covers ${formatPercent(foodRatio, { digits: 3 })} of the population; bar spans 0 to 150%`} />
            <Meter icon="energy" label="Energy" value={`${formatPower(d.energySupplyW)} / ${formatPower(d.energyDemandW)}`} fill={energyRatio / 1.5} tone={energyRatio >= 1.02 ? 'pos' : energyRatio >= 0.98 ? 'warn' : 'neg'} series={s('energySupplyW')} hint={`Supply covers ${formatPercent(energyRatio, { digits: 3 })} of demand; bar spans 0 to 150%`} />
          </ul>
        </Section>

        <Section title="Research" aside={<button type="button" class="gx-btn is-small is-ghost" onClick={() => (openPanel.value = 'technology')}>Technology<Icon id="chevron" size={12} /></button>}>
          {active ? (
            <div class="gx-mini">
              <span class="gx-mini__icon"><Icon id={active.def.icon} size={16} /></span>
              <div class="gx-mini__body">
                <div class="gx-kv"><span>{active.def.name}</span><strong>{active.etaYears !== null ? formatDuration(active.etaYears) : '—'}</strong></div>
                <Bar value={active.progress} tone="grad" label={`${active.def.name} progress`} />
              </div>
            </div>
          ) : (
            <p class="gx-empty">{techs.some((t) => t.status === 'available') ? 'No project selected — one will be chosen automatically.' : 'Every technology in this build has been discovered.'}</p>
          )}
        </Section>

        <SpaceAdvisor />

        <Section title="Under development" aside={<button type="button" class="gx-btn is-small is-ghost" onClick={() => (openPanel.value = 'development')}>Development<Icon id="chevron" size={12} /></button>}>
          {building.length === 0 ? (
            <p class="gx-empty">Nothing is being developed.</p>
          ) : (
            <ul class="gx-minis">
              {building.map((u) => (
                <li key={u.def.id} class="gx-mini">
                  <span class="gx-mini__icon"><Icon id={u.def.icon} size={16} /></span>
                  <div class="gx-mini__body">
                    <div class="gx-kv"><span>{u.def.name} <span class="gx-dim">level {u.level + 1}</span></span><strong>{formatDuration(u.building!.remainingYears)}</strong></div>
                    <Bar value={u.building!.progress} label={`${u.def.name} progress`} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}

/** Phase 6: the space stage and the advisor's best suggestions (suggestions only — nothing launches by itself). */
function SpaceAdvisor() {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const p = app.sim.spaceProgress(state, civ.id);
  if (p.stage === 0 && p.missions.active + p.missions.completed === 0) return null;
  const ex = cachedExploration(app, state);
  const top = ex.suggestions.slice(0, 2);
  return (
    <Section title="Space programme" aside={<button type="button" class="gx-btn is-small is-ghost" onClick={() => { spaceTab.value = 'programme'; openPanel.value = 'space'; }}>Space<Icon id="chevron" size={12} /></button>}>
      <div class="gx-kv"><span>Stage {p.stage} · <strong>{p.stageName}</strong></span><strong>{p.missions.active} active · {p.launch.capacity} slots</strong></div>
      {top.length > 0 && (
        <ul class="gx-minis gx-advice" aria-label="Suggested missions">
          {top.map((s) => (
            <li key={s.type + s.targetName} class="gx-mini">
              <span class="gx-mini__icon"><Icon id={app.sim.missionTypes.find((d) => d.id === s.type)?.icon ?? 'rocket'} size={16} /></span>
              <div class="gx-mini__body">
                <div class="gx-kv"><span>{app.sim.missionTypes.find((d) => d.id === s.type)?.name} · {s.targetName}</span>
                  <button type="button" class="gx-btn is-small" onClick={() => openPlanner({ type: s.type, target: s.target })}>Plan</button></div>
                <p class="gx-dim">{s.reason}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** explorationView costs a few ms: the Overview refreshes it at most once a second. */
let exCache: { state: object; at: number; view: ExplorationView } | null = null;
function cachedExploration(app: GameApp, state: GameState): ExplorationView {
  const now = performance.now();
  if (exCache && exCache.state === state && now - exCache.at < 1000) return exCache.view;
  exCache = { state, at: now, view: app.sim.explorationView(state) };
  return exCache.view;
}
