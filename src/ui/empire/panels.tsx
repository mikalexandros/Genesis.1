/** Empire mode panels: Upgrades (money), Research (XP), Planets (discoveries) and Military. */
import { Bar, PanelHeader, Section } from '../common';
import { empPlanet, empUpgradeTab } from '../ctx';
import { Icon } from '../icons';
import { bodyUse, formatTravel, type EmpBodyUse, type EmpPlanetView } from '@/sim/empire';
import { lang, t, tr } from '../i18n';
import { trAir } from '../i18n/nlEmpire';
import { persons } from './People';
import { Fig, ResourceList, money, num, openEmpirePanel, openEmpirePlanet, openResearch, openUpgrades, power, useEmpire, type EmpireCtx } from './common';

/** A trip length ("7 months", "1.4 years") in the chosen language. */
function travelText(days: number): string {
  return tr(formatTravel(days));
}

/* ================================================================== Upgrades */

export function EmpUpgradesPanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { app, state, emp, econ } = ctx;
  const tab = empUpgradeTab.value;
  const items = app.sim.empire.buildingViews(state).filter((b) => b.def.category === tab);
  return (
    <>
      <PanelHeader icon="development" kicker={`${money(emp.money)} · ${econ.incomePerDay < 0 ? '−' : '+'}${money(Math.abs(econ.incomePerDay))}${t('/day')}`} title={t('Upgrades')} onClose={onClose} />
      <div class="gx-tabs" role="tablist" aria-label={t('Upgrade type')}>
        <button type="button" role="tab" aria-selected={tab === 'economy'} class={tab === 'economy' ? 'is-active' : ''} onClick={() => (empUpgradeTab.value = 'economy')}><Icon id="industry" size={14} />{t('Economy')}</button>
        <button type="button" role="tab" aria-selected={tab === 'military'} class={tab === 'military' ? 'is-active' : ''} onClick={() => (empUpgradeTab.value = 'military')}><Icon id="military" size={14} />{t('Military')}</button>
      </div>
      <div class="gx-panel__body gx-scroll">
        <p class="gx-emp-intro">{tab === 'economy' ? t('Pay money to grow your home world. Every level costs a bit more than the last.') : t('Soldiers and warships conquer planets and defend against raids. They cost upkeep every day.')}</p>
        <ul class="gx-ups gx-emp-ups">
          {items.map((u) => {
            const locked = u.def.requires && u.blocked?.startsWith('Research');
            return (
              <li class={`gx-up${locked ? ' is-locked' : ''}`} key={u.def.id} data-emp-building={u.def.id}>
                <div class="gx-up__head">
                  <span class="gx-up__icon"><Icon id={u.def.icon} size={18} /></span>
                  <div class="gx-up__title"><h3>{tr(u.def.name)}</h3><p>{tr(u.def.effect)}</p></div>
                  <div class="gx-up__level"><span class="gx-label">{t('Level')}</span><span class="gx-up__lv">{u.level}<small> / {u.def.maxLevel}</small></span></div>
                </div>
                {u.level > 0 && <p class="gx-emp-now"><Icon id="check" size={12} />{t('Now:')} {tr(u.current)}</p>}
                {locked ? (
                  <p class="gx-up__locked"><Icon id="lock" size={13} />{tr(u.blocked)}</p>
                ) : u.level >= u.def.maxLevel ? (
                  <p class="gx-up__maxed">{t('Maximum level')}</p>
                ) : (
                  <div class="gx-up__foot">
                    <dl class="gx-up__costs"><div><dt>{t('Cost')}</dt><dd class={emp.money >= u.cost ? '' : 'gx-neg'}>{money(u.cost)}</dd></div></dl>
                    <ResourceList need={u.resources} have={emp.resources} />
                    <button type="button" class="gx-btn is-primary" disabled={!!u.blocked} title={u.blocked ? tr(u.blocked) : undefined} onClick={() => app.empireDo({ k: 'build', id: u.def.id }, true)}>
                      <Icon id="plus" size={14} />{u.level === 0 ? t('Build') : t('Upgrade')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

/* ================================================================== Reach (shared) */

/** Space tab: what we have now and what the next step brings. */
export function ReachCards({ ctx }: { ctx: EmpireCtx }) {
  const { econ } = ctx;
  return (
    <div class="gx-emp-reach">
      <div class="gx-emp-reach__card">
        <span class="gx-label"><Icon id="eye" size={12} />{t('Telescope')}</span>
        <strong>{tr(econ.telescope.name)}</strong>
        <small>{t('Finds {what}.', { what: tr(econ.telescope.sees) })}</small>
        {econ.nextTelescope && <small class="gx-emp-next">{t('Next:')} {tr(econ.nextTelescope.name)} → {tr(econ.nextTelescope.sees)}</small>}
      </div>
      <div class="gx-emp-reach__card">
        <span class="gx-label"><Icon id="rocket" size={12} />{t('Rocket')}</span>
        <strong>{tr(econ.rocket.name)}</strong>
        <small>{t('Reaches {what}.', { what: tr(econ.rocket.reach) })}</small>
        {econ.nextRocket && <small class="gx-emp-next">{t('Next:')} {tr(econ.nextRocket.name)} → {tr(econ.nextRocket.reach)}</small>}
      </div>
      <div class="gx-emp-reach__card is-wide">
        <span class="gx-label"><Icon id="shield" size={12} />{t('Survival gear')}</span>
        <strong>{tr(econ.suits.name)}</strong>
        <small>{t('Protects against {what}.', { what: tr(econ.suits.protects) })}</small>
        {econ.nextSuits && <small class="gx-emp-next">{t('Next:')} {tr(econ.nextSuits.name)} → {tr(econ.nextSuits.protects)}</small>}
      </div>
    </div>
  );
}

/* ================================================================== Planets */

const STATUS: Record<EmpPlanetView['status'], { label: string; cls: string }> = {
  home: { label: 'Home', cls: 'is-home' },
  owned: { label: 'Yours', cls: 'is-owned' },
  free: { label: 'Free', cls: 'is-free' },
  enemy: { label: 'Enemy', cls: 'is-enemy' },
  enroute: { label: 'Ship en route', cls: 'is-enroute' },
};

export function EmpPlanetsPanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { app, state, econ } = ctx;
  const sel = empPlanet.value;
  const view = sel ? app.sim.empire.planetView(state, sel) : null;
  if (view) return <PlanetDetail v={view} ctx={ctx} onClose={onClose} />;
  const list = app.sim.empire.planetViews(state);
  const groups = new Map<string, EmpPlanetView[]>();
  for (const v of list) {
    const g = groups.get(v.info.systemName) ?? [];
    g.push(v);
    groups.set(v.info.systemName, g);
  }
  return (
    <>
      <PanelHeader icon="planet" kicker={t('{d} discovered · {o} yours', { d: econ.discovered, o: econ.owned })} title={t('Planets')} onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <ReachCards ctx={ctx} />
        {econ.nextTelescope && (
          <p class="gx-note"><Icon id="eye" size={15} /><span>{t('There is more out there. Research better telescopes to find {what}.', { what: tr(econ.nextTelescope.sees) })} <button type="button" class="gx-link" onClick={() => openResearch('space')}>{t('Research')}</button></span></p>
        )}
        {[...groups.entries()].map(([name, vs]) => (
          <Section key={name} title={tr(name)} aside={<span class="gx-dim">{vs[0].info.systemId === 'sol' ? '' : vs[0].info.distanceText}</span>}>
            <ul class="gx-emp-planets">
              {vs.map((v) => (
                <li key={v.info.id}>
                  <button type="button" class="gx-emp-planet" data-emp-planet={v.info.id} onClick={() => (empPlanet.value = v.info.id)}>
                    <span class={`gx-emp-planet__dot ${STATUS[v.status].cls}`} aria-hidden="true" />
                    <span class="gx-emp-planet__main">
                      <strong>{tr(v.info.name)}</strong>
                      <small>{tr(v.info.className)}{v.info.systemId === 'sol' && v.status !== 'home' ? ` · ${tr(v.info.distanceText)}` : ''} · {v.info.env.tempC} °C · <span class={habTone(v.info.env.habitability)}>{t(v.info.env.habitabilityText)}</span></small>
                    </span>
                    <span class="gx-emp-planet__side">
                      <span class={`gx-emp-chip ${STATUS[v.status].cls}`}>{t(STATUS[v.status].label)}</span>
                      {v.mission?.kind === 'attack' && <span class="gx-emp-chip is-enroute">{t('Attacking')}</span>}
                      {bodyUse(v.info) === 'livable' && <span class="gx-emp-chip is-owned" title={t('People can live here')}><Icon id="housing" size={10} />{t('Livable')}</span>}
                      {v.mining && <span class="gx-emp-chip is-owned"><Icon id="mining" size={10} />{t('Mining')}</span>}
                      {!v.reachable && v.status !== 'home' && v.status !== 'owned' && <span class="gx-emp-chip is-far"><Icon id="lock" size={10} />{t('Too far')}</span>}
                      {v.reachable && !v.survivable && v.status !== 'home' && v.status !== 'owned' && <span class="gx-emp-chip is-far"><Icon id="shield" size={10} />{t('Too dangerous')}</span>}
                    </span>
                    <Icon id="chevron" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ))}
      </div>
    </>
  );
}

function PlanetDetail({ v, ctx, onClose }: { v: EmpPlanetView; ctx: EmpireCtx; onClose: () => void }) {
  const { app, emp } = ctx;
  const i = v.info;
  return (
    <>
      <PanelHeader icon="planet" kicker={i.systemId === 'sol' ? t('Solar system') : `${tr(i.systemName)} · ${tr(i.distanceText)}`} title={tr(i.name)} onClose={onClose}>
        <button type="button" class="gx-btn is-ghost is-small" onClick={() => (empPlanet.value = null)}><Icon id="back" size={13} />{t('All planets')}</button>
      </PanelHeader>
      <div class="gx-panel__body gx-scroll">
        <div class="gx-emp-detail__top">
          <span class={`gx-emp-chip ${STATUS[v.status].cls}`}>{t(STATUS[v.status].label)}</span>
          <span class="gx-muted">{tr(i.className)}{i.kind === 'moon' ? ` · ${t('moon')}` : ''}</span>
          <button type="button" class="gx-btn is-small" onClick={() => app.focusBody(i.id)}><Icon id="focus" size={13} />{t('Show in 3D')}</button>
        </div>
        <p>{tr(i.description)}</p>
        <dl class="gx-facts">
          <div class="gx-fact"><dt>{t('Distance')}</dt><dd>{tr(i.distanceText)}</dd></div>
          <div class="gx-fact"><dt>{t('Held by')}</dt><dd class={v.status === 'enemy' ? 'gx-neg' : ''}>{tr(v.ownerName)}</dd></div>
          {v.status !== 'home' && <div class="gx-fact"><dt>{t('Travel time')}</dt><dd>{travelText(v.travelDays)}</dd></div>}
          {v.status === 'enemy' && <div class="gx-fact"><dt>{t('Enemy strength')}</dt><dd class="gx-neg">{power(v.state.defense)}</dd></div>}
        </dl>

        <EnvironmentBox v={v} ctx={ctx} />

        {v.status === 'owned' && bodyUse(i) === 'livable' && (
          <p class="gx-emp-line">
            <Icon id="population" size={13} /> {t('Inhabitants')}: <strong>{persons(emp.colonists?.[i.id] ?? 0)}</strong>{' '}
            <button type="button" class="gx-link" onClick={() => openEmpirePanel('people')}>{t('Send people')}</button>
          </p>
        )}

        <Section title={t('Resources')} aside={v.surveyed ? <span class="gx-dim">{t('per day when mined')}</span> : undefined}>
          {!v.surveyed ? (
            <p class="gx-muted gx-emp-line"><Icon id="eye" size={13} /> {t('Unknown. Send a survey ship to find out what can be mined here.')}</p>
          ) : Object.values(i.yields).some((n) => (n ?? 0) > 0) ? <ResourceList need={i.yields} perDay /> : <p class="gx-muted">{t('Nothing worth mining.')}</p>}
        </Section>

        <SitesBox v={v} ctx={ctx} />

        <Section title={t('Can we get there?')}>
          {v.status === 'home' || v.status === 'owned' ? (
            <p class="gx-pos gx-emp-line"><Icon id="check" size={13} /> {v.status === 'home' ? t('This is our home world.') : t('This planet is ours.')}</p>
          ) : v.reachable ? (
            <p class="gx-pos gx-emp-line"><Icon id="check" size={13} /> {t('Yes: our {rocket} gets there in {time}.', { rocket: tr(ctx.econ.rocket.name), time: travelText(v.travelDays) })}</p>
          ) : (
            <div class="gx-emp-far">
              <p class="gx-warn gx-emp-line"><Icon id="lock" size={13} /> {tr(v.reachNote)}</p>
              <button type="button" class="gx-btn is-small" onClick={() => openResearch('space')}><Icon id="rocket" size={13} />{t('Open rocket research')}</button>
            </div>
          )}
        </Section>

        {v.mission && (
          <div class="gx-emp-active">
            <div class="gx-kv"><span>{v.mission.kind === 'colonize' ? t('Colony ship on its way') : v.mission.kind === 'survey' ? t('Survey ship on its way') : t('Army on its way')}</span><strong>{t('arrives in {time}', { time: travelText(v.mission.arriveDay - emp.day) })}</strong></div>
            <Bar value={(emp.day - v.mission.departDay) / Math.max(1, v.mission.arriveDay - v.mission.departDay)} tone="grad" tall />
          </div>
        )}

        {v.survey && !v.mission && (
          <Section title={t('Survey')}>
            <p class="gx-muted">{t('A robot probe flies there and maps the resources. Then you decide if you want to mine there.')}</p>
            <div class="gx-emp-cost"><span class="gx-label">{t('Cost')}</span><strong class={emp.money < v.survey.money ? 'gx-neg' : ''}>{money(v.survey.money)}</strong><ResourceList need={v.survey.resources} have={emp.resources} /></div>
            <div class="gx-emp-act">
              {v.survey.reason && v.reachable && <span class="gx-emp-why">{tr(v.survey.reason)}</span>}
              <button type="button" class="gx-btn is-primary" data-emp-survey={i.id} disabled={!v.survey.ok} onClick={() => app.empireDo({ k: 'survey', id: i.id })}><Icon id="satellite" size={14} />{t('Send survey ship')}</button>
            </div>
          </Section>
        )}

        {v.mining && <MiningBox v={v} ctx={ctx} />}

        {v.startMining && (
          <Section title={t('Mining')}>
            <p class="gx-muted">{t('Robots dig the resources out. One cargo ship flies them home, back and forth. Nobody has to live there.')}</p>
            <div class="gx-kv"><span>{t('Cargo ship carries')}</span><strong>{t('{n} per trip', { n: num(ctx.econ.cargoPerTrip) })}</strong></div>
            <div class="gx-kv"><span>{t('Round trip')}</span><strong>{travelText(v.travelDays * 2)}</strong></div>
            <div class="gx-emp-cost"><span class="gx-label">{t('Cost')}</span><strong class={emp.money < v.startMining.money ? 'gx-neg' : ''}>{money(v.startMining.money)}</strong><ResourceList need={v.startMining.resources} have={emp.resources} /></div>
            <div class="gx-emp-act">
              {v.startMining.reason && v.reachable && <span class="gx-emp-why">{tr(v.startMining.reason)}</span>}
              <button type="button" class="gx-btn is-primary" data-emp-mine={i.id} disabled={!v.startMining.ok} onClick={() => app.empireDo({ k: 'mine', id: i.id })}><Icon id="mining" size={14} />{t('Start mining')}</button>
            </div>
          </Section>
        )}

        {v.colonize && v.mission?.kind !== 'colonize' && (
          <Section title={i.giant ? t('Build an orbital station') : t('Colonize')}>
            <p class="gx-muted">{t("A colony earns money every day and mines this planet's resources.")}</p>
            <div class="gx-emp-cost"><span class="gx-label">{t('Cost')}</span><strong class={emp.money < v.colonize.money ? 'gx-neg' : ''}>{money(v.colonize.money)}</strong><ResourceList need={v.colonize.resources} have={emp.resources} /></div>
            <div class="gx-emp-act">
              {v.colonize.reason && v.reachable && v.survivable && <span class="gx-emp-why">{tr(v.colonize.reason)}</span>}
              <button type="button" class="gx-btn is-primary" disabled={!v.colonize.ok} onClick={() => app.empireDo({ k: 'colonize', id: i.id })}><Icon id="rocket" size={14} />{t('Send colony ship')}</button>
            </div>
          </Section>
        )}

        {v.attack && !v.mission && <AttackBox v={v} ctx={ctx} />}
      </div>
    </>
  );
}

/** What a world is good for, in a few words. */
const USE_LABEL: Record<EmpBodyUse, { label: string; cls: string; icon: 'home' | 'housing' | 'mining' | 'lock' }> = {
  home: { label: 'Home world', cls: 'is-home', icon: 'home' },
  livable: { label: 'People can live here', cls: 'is-owned', icon: 'housing' },
  resources: { label: 'Only for resources', cls: 'is-free', icon: 'mining' },
  none: { label: 'No ground to build on', cls: 'is-far', icon: 'lock' },
};

/** Buildings on this world: build and upgrade them level by level. */
function SitesBox({ v, ctx }: { v: EmpPlanetView; ctx: EmpireCtx }) {
  const { app, state, emp } = ctx;
  const site = app.sim.empire.siteView(state, v.info.id);
  if (!site) return null;
  const use = USE_LABEL[site.use];
  return (
    <Section title={t('Buildings')} aside={<span class={`gx-emp-chip ${use.cls}`}><Icon id={use.icon} size={10} />{t(use.label)}</span>}>
      {site.use === 'home' ? (
        <p class="gx-muted">{t('Earth is built up in the Upgrades panel.')} <button type="button" class="gx-link" onClick={() => openUpgrades('economy')}>{t('Upgrades')}</button></p>
      ) : site.use === 'none' ? (
        <p class="gx-muted">{tr(site.note)}</p>
      ) : (
        <>
          {site.note && <p class="gx-muted">{tr(site.note)}</p>}
          {site.use === 'resources' && <p class="gx-muted">{t('People cannot live here. You can mine it, research it and defend it.')}</p>}
          <ul class="gx-ups gx-emp-ups">
            {site.buildings.map((b) => (
              <li class="gx-up" key={b.def.id} data-emp-site={b.def.id}>
                <div class="gx-up__head">
                  <span class="gx-up__icon"><Icon id={b.def.icon} size={18} /></span>
                  <div class="gx-up__title"><h3>{tr(b.def.name)}</h3><p>{tr(b.def.effect)}</p></div>
                  <div class="gx-up__level"><span class="gx-label">{t('Level')}</span><span class="gx-up__lv">{b.level}<small> / {b.def.maxLevel}</small></span></div>
                </div>
                {b.level > 0 && <p class="gx-emp-now"><Icon id="check" size={12} />{t('Now:')} {tr(b.current)}</p>}
                {b.level >= b.def.maxLevel ? (
                  <p class="gx-up__maxed">{t('Maximum level')}</p>
                ) : v.status === 'owned' && (
                  <div class="gx-up__foot">
                    <dl class="gx-up__costs"><div><dt>{t('Cost')}</dt><dd class={emp.money >= b.money ? '' : 'gx-neg'}>{money(b.money)}</dd></div></dl>
                    <ResourceList need={b.resources} have={emp.resources} />
                    <button type="button" class="gx-btn is-primary" disabled={!!b.blocked} title={b.blocked ? tr(b.blocked) : undefined} onClick={() => app.empireDo({ k: 'buildSite', body: v.info.id, id: b.def.id }, true)}>
                      <Icon id="plus" size={14} />{b.level === 0 ? t('Build') : t('Upgrade')}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

/** A running mining outpost: what it digs, where the cargo ship is, what reaches Earth. */
function MiningBox({ v, ctx }: { v: EmpPlanetView; ctx: EmpireCtx }) {
  const { app } = ctx;
  const m = v.mining!;
  const total = (r: Partial<Record<string, number>>): number => Object.values(r).reduce<number>((n, x) => n + (x ?? 0), 0);
  const perDay = total(m.perDay);
  return (
    <Section title={t('Mining')} aside={<span class="gx-pos">{t('Running')}</span>}>
      <ResourceList need={m.perDay} perDay />
      <div class="gx-kv"><span>{m.leg === 'out' ? t('Cargo ship flying to {p}', { p: tr(v.info.name) }) : t('Cargo ship flying home with {n} units', { n: num(total(m.cargo)) })}</span><strong>{t('arrives in {time}', { time: travelText(m.daysLeft) })}</strong></div>
      <Bar value={m.progress} tone="grad" tall />
      <div class="gx-kv"><span>{t('Carries per trip')}</span><strong>{num(m.capacity)}</strong></div>
      <div class="gx-kv"><span>{t('Waiting at the mine')}</span><strong>{num(total(m.stock))}</strong></div>
      <div class="gx-kv"><span>{t('Reaches Earth on average')}</span><strong class={m.deliveredPerDay < perDay * 0.95 ? 'gx-warn' : 'gx-pos'}>{(m.deliveredPerDay < 10 ? m.deliveredPerDay.toFixed(1) : num(m.deliveredPerDay))}{t('/day')}</strong></div>
      {m.deliveredPerDay < perDay * 0.95 && <p class="gx-muted">{t('The cargo ship cannot carry everything. Better rockets carry more and fly faster.')}</p>}
      <div class="gx-emp-act">
        <button type="button" class="gx-btn is-small" onClick={() => app.empireDo({ k: 'stopMine', id: v.info.id })}><Icon id="close" size={13} />{t('Stop mining')}</button>
      </div>
    </Section>
  );
}

function habTone(h: number): string {
  return h >= 85 ? 'gx-pos' : h >= 60 ? 'gx-warn' : 'gx-neg';
}

/** Temperature, air, gravity, radiation, habitability and the survival gear the world needs. */
function EnvironmentBox({ v, ctx }: { v: EmpPlanetView; ctx: EmpireCtx }) {
  const e = v.info.env;
  const ours = v.status === 'home' || v.status === 'owned';
  return (
    <Section title={t('Environment')} aside={<span class={habTone(e.habitability)}>{t(e.habitabilityText)}</span>}>
      <dl class="gx-facts">
        <div class="gx-fact"><dt>{t('Temperature')}</dt><dd>{e.tempC} °C</dd></div>
        <div class="gx-fact"><dt>{t('Gravity')}</dt><dd>{e.gravityG.toFixed(2)} g</dd></div>
        <div class="gx-fact"><dt>{t('Air')}</dt><dd>{lang.value === 'nl' ? trAir(e.atmosphere) : e.atmosphere}{e.pressureBar >= 0.001 && !v.info.giant ? ` · ${e.pressureBar < 10 ? e.pressureBar.toFixed(2) : Math.round(e.pressureBar)} bar` : ''}</dd></div>
        <div class="gx-fact"><dt>{t('Radiation')}</dt><dd class={e.radiationText === 'Deadly' || e.radiationText === 'Strong' ? 'gx-neg' : ''}>{t(e.radiationText)}</dd></div>
      </dl>
      <div class="gx-kv"><span>{t('Habitability')}</span><strong class={habTone(e.habitability)}>{e.habitability} / 100</strong></div>
      <Bar value={e.habitability / 100} tone={e.habitability >= 85 ? 'pos' : e.habitability >= 60 ? 'warn' : 'neg'} />
      {e.hazards.length > 0 && (
        <ul class="gx-emp-hazards">
          {e.hazards.map((h) => <li key={h.id}><Icon id="disaster" size={12} />{tr(h.text)}</li>)}
        </ul>
      )}
      {!ours && (v.survivable ? (
        <p class="gx-pos gx-emp-line"><Icon id="check" size={13} /> {t('Our {gear} protect colonists and soldiers here.', { gear: tr(ctx.econ.suits.name) })}</p>
      ) : (
        <div class="gx-emp-far">
          <p class="gx-warn gx-emp-line"><Icon id="lock" size={13} /> {tr(v.suitNote)}</p>
          <button type="button" class="gx-btn is-small" onClick={() => openResearch('space')}><Icon id="shield" size={13} />{t('Open suit research')}</button>
        </div>
      ))}
    </Section>
  );
}

function AttackBox({ v, ctx }: { v: EmpPlanetView; ctx: EmpireCtx }) {
  const { app } = ctx;
  const a = v.attack!;
  const pct = Math.round(a.chance * 100);
  return (
    <Section title={t('Attack')}>
      <div class="gx-emp-vs">
        <Fig label={t('Our army')} value={power(a.ourPower)} />
        <span class="gx-emp-vs__x">{t('vs')}</span>
        <Fig label={tr(v.ownerName)} value={power(a.theirPower)} tone="neg" />
      </div>
      <div class="gx-kv"><span>{t('Chance to win')}</span><strong class={pct >= 70 ? 'gx-pos' : pct >= 40 ? 'gx-warn' : 'gx-neg'}>{pct} %</strong></div>
      <Bar value={a.chance} tone={pct >= 70 ? 'pos' : pct >= 40 ? 'warn' : 'neg'} />
      <p class="gx-muted">{t('The whole army at home goes. Survivors come back after the battle.')}</p>
      <div class="gx-emp-act">
        {a.reason && v.reachable && v.survivable && <span class="gx-emp-why">{tr(a.reason)}</span>}
        {!a.reason && pct < 50 && <span class="gx-emp-why">{t('Risky: build more soldiers or warships first.')}</span>}
        <button type="button" class="gx-btn is-danger" disabled={!a.ok} onClick={() => app.empireDo({ k: 'attack', id: v.info.id })}><Icon id="military" size={14} />{t('Attack')}</button>
      </div>
    </Section>
  );
}

/* ================================================================== Military */

export function EmpMilitaryPanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { app, state, emp, econ } = ctx;
  const planets = app.sim.empire.planetViews(state);
  const targets = planets.filter((v) => v.status === 'enemy' || (v.mission?.kind === 'attack'));
  const factions = Object.values(emp.factions).filter((f) => planets.some((p) => p.state.owner === f.id) || !f.alive && Object.keys(emp.planets).some((id) => app.sim.empire.planetInfo(state.seed, id)?.faction === f.id));
  return (
    <>
      <PanelHeader icon="military" kicker={t('Attack {a} · defence {d}', { a: power(econ.armyPower), d: power(econ.defensePower) })} title={t('Military')} onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <div class="gx-emp-figs">
          <Fig label={t('Soldiers')} value={num(emp.soldiers)} sub={econ.soldiersPerDay > 0 ? `+${num(econ.soldiersPerDay)}${t('/day')}` : emp.buildings.barracks === 0 ? t('build Barracks') : emp.money <= 0 ? t('no money: training stopped') : t('full: build more Barracks')} />
          <Fig label={t('Warships')} value={num(emp.warships)} sub={econ.warshipsPerDay > 0 ? t('1 per {n} days', { n: Math.round(1 / econ.warshipsPerDay) }) : emp.buildings.shipyard === 0 ? t('needs a Shipyard') : emp.money <= 0 ? t('no money: building stopped') : emp.resources.metals < 30 ? t('needs 30 metals each') : t('full: upgrade the Shipyard')} />
          <Fig label={t('Attack power')} value={power(econ.armyPower)} />
          <Fig label={t('Defence')} value={power(econ.defensePower)} sub={t('against raids')} />
        </div>
        <p class="gx-emp-intro">{t('1,000 soldiers = {s} power · 1 warship = {w} power. Army upkeep: {u}/day.', { s: econ.soldierPower.toFixed(2), w: econ.warshipPower.toFixed(0), u: money(econ.upkeep) })}</p>
        <div class="gx-emp-btnrow">
          <button type="button" class="gx-btn is-small" onClick={() => openUpgrades('military')}><Icon id="plus" size={13} />{t('Military upgrades')}</button>
          <button type="button" class="gx-btn is-small" onClick={() => openResearch('military')}><Icon id="flask" size={13} />{t('Military research')}</button>
        </div>

        {emp.missions.length > 0 && (
          <Section title={t('Under way')}>
            <ul class="gx-emp-missions">
              {emp.missions.map((m) => {
                const info = app.sim.empire.planetInfo(state.seed, m.target);
                return (
                  <li key={m.id}>
                    <div class="gx-kv"><span><Icon id={m.kind === 'attack' ? 'military' : 'rocket'} size={13} /> {m.kind === 'attack' ? t('Attack on') : t('Colony ship to')} <strong>{tr(info?.name ?? m.target)}</strong></span><strong>{travelText(m.arriveDay - emp.day)}</strong></div>
                    <Bar value={(emp.day - m.departDay) / Math.max(1, m.arriveDay - m.departDay)} tone="grad" />
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        <Section title={t('Targets')} aside={<span class="gx-dim">{t('planets held by others')}</span>}>
          {targets.length === 0 ? (
            <p class="gx-muted">{t('No enemies found yet. Better telescopes will find more planets — some are held by other factions.')}</p>
          ) : (
            <ul class="gx-emp-planets">
              {targets.map((v) => {
                const pct = v.attack ? Math.round(v.attack.chance * 100) : null;
                return (
                  <li key={v.info.id}>
                    <button type="button" class="gx-emp-planet" data-emp-target={v.info.id} onClick={() => openEmpirePlanet(v.info.id)}>
                      <span class="gx-emp-planet__dot is-enemy" aria-hidden="true" />
                      <span class="gx-emp-planet__main">
                        <strong>{v.info.name}</strong>
                        <small>{tr(v.ownerName)} · {t('strength')} {power(v.state.defense)}</small>
                      </span>
                      <span class="gx-emp-planet__side">
                        {v.mission ? <span class="gx-emp-chip is-enroute">{t('Attacking')}</span> : !v.reachable ? <span class="gx-emp-chip is-far"><Icon id="lock" size={10} />{t('Too far')}</span> : pct !== null && <span class={`gx-emp-chip ${pct >= 70 ? 'is-owned' : pct >= 40 ? 'is-free' : 'is-enemy'}`}>{t('{n} % win', { n: pct })}</span>}
                      </span>
                      <Icon id="chevron" size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        {factions.length > 0 && (
          <Section title={t('Factions')}>
            <ul class="gx-emp-factions">
              {factions.map((f) => (
                <li key={f.id}>
                  <strong class={f.alive ? 'gx-neg' : 'gx-dim'}>{tr(f.name)}</strong>
                  <span class="gx-muted">{!f.alive ? t('Defeated') : f.nextRaidDay >= 0 ? t('Raids with strength ≈ {p} · next in about {n} days', { p: power(f.raidPower), n: Math.max(0, f.nextRaidDay - emp.day) }) : t('Out of reach — no raids yet')}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        <p class="gx-dim gx-emp-foot"><button type="button" class="gx-link" onClick={() => openEmpirePanel('planets', null)}>{t('All planets')}</button></p>
      </div>
    </>
  );
}
