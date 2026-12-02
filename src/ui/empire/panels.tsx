/** Empire mode panels: Upgrades (money), Research (XP), Planets (discoveries) and Military. */
import { Bar, PanelHeader, Section } from '../common';
import { empPlanet, empResearchTab, empUpgradeTab } from '../ctx';
import { Icon } from '../icons';
import type { EmpPlanetView, EmpResearchView } from '@/sim/empire';
import { Fig, ResourceList, money, num, openEmpirePanel, openEmpirePlanet, openResearch, openUpgrades, power, useEmpire, type EmpireCtx } from './common';

/* ================================================================== Upgrades */

export function EmpUpgradesPanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { app, state, emp, econ } = ctx;
  const tab = empUpgradeTab.value;
  const items = app.sim.empire.buildingViews(state).filter((b) => b.def.category === tab);
  return (
    <>
      <PanelHeader icon="development" kicker={`${money(emp.money)} · ${econ.incomePerDay < 0 ? '−' : '+'}${money(Math.abs(econ.incomePerDay))}/day`} title="Upgrades" onClose={onClose} />
      <div class="gx-tabs" role="tablist" aria-label="Upgrade type">
        <button type="button" role="tab" aria-selected={tab === 'economy'} class={tab === 'economy' ? 'is-active' : ''} onClick={() => (empUpgradeTab.value = 'economy')}><Icon id="industry" size={14} />Economy</button>
        <button type="button" role="tab" aria-selected={tab === 'military'} class={tab === 'military' ? 'is-active' : ''} onClick={() => (empUpgradeTab.value = 'military')}><Icon id="military" size={14} />Military</button>
      </div>
      <div class="gx-panel__body gx-scroll">
        <p class="gx-emp-intro">{tab === 'economy' ? 'Pay money to grow your home world. Every level costs a bit more than the last.' : 'Soldiers and warships conquer planets and defend against raids. They cost upkeep every day.'}</p>
        <ul class="gx-ups gx-emp-ups">
          {items.map((u) => {
            const locked = u.def.requires && u.blocked?.startsWith('Research');
            return (
              <li class={`gx-up${locked ? ' is-locked' : ''}`} key={u.def.id} data-emp-building={u.def.id}>
                <div class="gx-up__head">
                  <span class="gx-up__icon"><Icon id={u.def.icon} size={18} /></span>
                  <div class="gx-up__title"><h3>{u.def.name}</h3><p>{u.def.effect}</p></div>
                  <div class="gx-up__level"><span class="gx-label">Level</span><span class="gx-up__lv">{u.level}<small> / {u.def.maxLevel}</small></span></div>
                </div>
                {u.level > 0 && <p class="gx-emp-now"><Icon id="check" size={12} />Now: {u.current}</p>}
                {locked ? (
                  <p class="gx-up__locked"><Icon id="lock" size={13} />{u.blocked}</p>
                ) : u.level >= u.def.maxLevel ? (
                  <p class="gx-up__maxed">Maximum level</p>
                ) : (
                  <div class="gx-up__foot">
                    <dl class="gx-up__costs"><div><dt>Cost</dt><dd class={u.affordable ? '' : 'gx-neg'}>{money(u.cost)}</dd></div></dl>
                    <button type="button" class="gx-btn is-primary" disabled={!!u.blocked} title={u.blocked ?? undefined} onClick={() => app.empireAct((s) => app.sim.empire.build(s, u.def.id), true)}>
                      <Icon id="plus" size={14} />{u.level === 0 ? 'Build' : 'Upgrade'}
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

/* ================================================================== Research */

const BRANCHES = [
  { id: 'space', label: 'Space', icon: 'rocket', intro: 'Telescopes find new planets. Rockets reach them. Suits keep your people alive there.' },
  { id: 'military', label: 'Military', icon: 'military', intro: 'Stronger soldiers, warships and defence.' },
  { id: 'economy', label: 'Economy', icon: 'trade', intro: 'More money, more XP, more resources.' },
] as const;

export function EmpResearchPanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { app, state, emp, econ } = ctx;
  const tab = empResearchTab.value;
  const all = app.sim.empire.researchViews(state);
  const active = all.find((r) => r.state === 'active');
  const items = all.filter((r) => r.def.branch === tab);
  const branch = BRANCHES.find((b) => b.id === tab)!;
  return (
    <>
      <PanelHeader icon="flask" kicker={`${num(emp.xp)} XP · +${econ.xpPerDay.toFixed(1)}/day`} title="Research" onClose={onClose} />
      <div class="gx-tabs" role="tablist" aria-label="Research branch">
        {BRANCHES.map((b) => {
          const ready = all.filter((r) => r.def.branch === b.id && r.canStart).length;
          return (
            <button key={b.id} type="button" role="tab" aria-selected={tab === b.id} class={tab === b.id ? 'is-active' : ''} onClick={() => (empResearchTab.value = b.id)}>
              <Icon id={b.icon} size={14} />{b.label}{ready > 0 && <span class="gx-tabs__badge">{ready}</span>}
            </button>
          );
        })}
      </div>
      <div class="gx-panel__body gx-scroll">
        {active ? (
          <div class="gx-emp-active">
            <div class="gx-kv"><span>Researching <strong>{active.def.name}</strong></span><strong>{active.daysLeft} days left</strong></div>
            <Bar value={active.progress} tone="grad" tall />
          </div>
        ) : emp.research.done.length >= all.length ? (
          <p class="gx-note"><Icon id="check" size={15} /><span>All research is complete.</span></p>
        ) : (
          <p class="gx-note"><Icon id="flask" size={15} /><span>Nothing is being researched. Pick a project: it costs XP (and sometimes resources) and takes some days.</span></p>
        )}
        <p class="gx-emp-intro">{branch.intro}</p>
        {tab === 'space' && <ReachCards ctx={ctx} />}
        <ul class="gx-techs gx-emp-techs">
          {items.map((r) => <ResearchCard key={r.def.id} r={r} ctx={ctx} />)}
        </ul>
      </div>
    </>
  );
}

function ResearchCard({ r, ctx }: { r: EmpResearchView; ctx: EmpireCtx }) {
  const { app, emp } = ctx;
  const cls = r.state === 'active' ? ' is-active' : r.state === 'done' ? ' is-done' : r.state === 'locked' ? ' is-locked' : '';
  return (
    <li class={`gx-tech${cls}`} data-emp-research={r.def.id}>
      <div class="gx-tech__head">
        <span class="gx-tech__icon"><Icon id={r.def.icon} size={17} /></span>
        <div class="gx-tech__title">
          <h3>{r.def.name}</h3>
          <span>{r.state === 'done' ? 'Done' : r.state === 'active' ? `${r.daysLeft} days left` : `${num(r.def.xp)} XP · ${r.def.days} days`}</span>
        </div>
        {r.state === 'done' && <span class="gx-tag is-home"><Icon id="check" size={11} />Done</span>}
      </div>
      <p class="gx-tech__desc">{r.def.description}</p>
      {r.state === 'active' && <div class="gx-tech__progress"><Bar value={r.progress} tone="grad" /></div>}
      {r.state !== 'done' && r.state !== 'active' && (
        <>
          {r.def.resources && <ResourceList need={r.def.resources} have={emp.resources} />}
          {r.state === 'locked' ? (
            <p class="gx-up__locked"><Icon id="lock" size={13} />Needs: {r.missing.join(', ')}</p>
          ) : (
            <div class="gx-emp-act">
              {!r.canStart && r.reason && <span class="gx-emp-why">{r.reason}</span>}
              <button type="button" class="gx-btn is-primary is-small" disabled={!r.canStart} onClick={() => app.empireAct((s) => app.sim.empire.startResearch(s, r.def.id))}><Icon id="flask" size={13} />Research</button>
            </div>
          )}
        </>
      )}
    </li>
  );
}

/** Space tab: what we have now and what the next step brings. */
function ReachCards({ ctx }: { ctx: EmpireCtx }) {
  const { econ } = ctx;
  return (
    <div class="gx-emp-reach">
      <div class="gx-emp-reach__card">
        <span class="gx-label"><Icon id="eye" size={12} />Telescope</span>
        <strong>{econ.telescope.name}</strong>
        <small>Finds {econ.telescope.sees}.</small>
        {econ.nextTelescope && <small class="gx-emp-next">Next: {econ.nextTelescope.name} → {econ.nextTelescope.sees}</small>}
      </div>
      <div class="gx-emp-reach__card">
        <span class="gx-label"><Icon id="rocket" size={12} />Rocket</span>
        <strong>{econ.rocket.name}</strong>
        <small>Reaches {econ.rocket.reach}.</small>
        {econ.nextRocket && <small class="gx-emp-next">Next: {econ.nextRocket.name} → {econ.nextRocket.reach}</small>}
      </div>
      <div class="gx-emp-reach__card is-wide">
        <span class="gx-label"><Icon id="shield" size={12} />Survival gear</span>
        <strong>{econ.suits.name}</strong>
        <small>Protects against {econ.suits.protects}.</small>
        {econ.nextSuits && <small class="gx-emp-next">Next: {econ.nextSuits.name} → {econ.nextSuits.protects}</small>}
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
      <PanelHeader icon="planet" kicker={`${econ.discovered} discovered · ${econ.owned} yours`} title="Planets" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <ReachCards ctx={ctx} />
        {econ.nextTelescope && (
          <p class="gx-note"><Icon id="eye" size={15} /><span>There is more out there. Research better telescopes to find {econ.nextTelescope.sees}. <button type="button" class="gx-link" onClick={() => openResearch('space')}>Research</button></span></p>
        )}
        {[...groups.entries()].map(([name, vs]) => (
          <Section key={name} title={name} aside={<span class="gx-dim">{vs[0].info.systemId === 'sol' ? '' : vs[0].info.distanceText}</span>}>
            <ul class="gx-emp-planets">
              {vs.map((v) => (
                <li key={v.info.id}>
                  <button type="button" class="gx-emp-planet" data-emp-planet={v.info.id} onClick={() => (empPlanet.value = v.info.id)}>
                    <span class={`gx-emp-planet__dot ${STATUS[v.status].cls}`} aria-hidden="true" />
                    <span class="gx-emp-planet__main">
                      <strong>{v.info.name}</strong>
                      <small>{v.info.className}{v.info.systemId === 'sol' && v.status !== 'home' ? ` · ${v.info.distanceText}` : ''} · {v.info.env.tempC} °C · <span class={habTone(v.info.env.habitability)}>{v.info.env.habitabilityText}</span></small>
                    </span>
                    <span class="gx-emp-planet__side">
                      <span class={`gx-emp-chip ${STATUS[v.status].cls}`}>{STATUS[v.status].label}</span>
                      {v.mission?.kind === 'attack' && <span class="gx-emp-chip is-enroute">Attacking</span>}
                      {!v.reachable && v.status !== 'home' && v.status !== 'owned' && <span class="gx-emp-chip is-far"><Icon id="lock" size={10} />Too far</span>}
                      {v.reachable && !v.survivable && v.status !== 'home' && v.status !== 'owned' && <span class="gx-emp-chip is-far"><Icon id="shield" size={10} />Too dangerous</span>}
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
      <PanelHeader icon="planet" kicker={i.systemId === 'sol' ? 'Solar system' : `${i.systemName} · ${i.distanceText}`} title={i.name} onClose={onClose}>
        <button type="button" class="gx-btn is-ghost is-small" onClick={() => (empPlanet.value = null)}><Icon id="back" size={13} />All planets</button>
      </PanelHeader>
      <div class="gx-panel__body gx-scroll">
        <div class="gx-emp-detail__top">
          <span class={`gx-emp-chip ${STATUS[v.status].cls}`}>{STATUS[v.status].label}</span>
          <span class="gx-muted">{i.className}{i.kind === 'moon' ? ' · moon' : ''}</span>
          <button type="button" class="gx-btn is-small" onClick={() => app.focusBody(i.id)}><Icon id="focus" size={13} />Show in 3D</button>
        </div>
        <p>{i.description}</p>
        <dl class="gx-facts">
          <div class="gx-fact"><dt>Distance</dt><dd>{i.distanceText}</dd></div>
          <div class="gx-fact"><dt>Held by</dt><dd class={v.status === 'enemy' ? 'gx-neg' : ''}>{v.ownerName}</dd></div>
          {v.status !== 'home' && <div class="gx-fact"><dt>Travel time</dt><dd>{v.travelDays} days</dd></div>}
          {v.status === 'enemy' && <div class="gx-fact"><dt>Enemy strength</dt><dd class="gx-neg">{power(v.state.defense)}</dd></div>}
        </dl>

        <EnvironmentBox v={v} ctx={ctx} />

        <Section title="Resources" aside={<span class="gx-dim">per day once it is yours</span>}>
          {Object.values(i.yields).some((n) => (n ?? 0) > 0) ? <ResourceList need={i.yields} perDay /> : <p class="gx-muted">Nothing worth mining.</p>}
        </Section>

        <Section title="Can we get there?">
          {v.status === 'home' || v.status === 'owned' ? (
            <p class="gx-pos gx-emp-line"><Icon id="check" size={13} /> {v.status === 'home' ? 'This is our home world.' : 'This planet is ours.'}</p>
          ) : v.reachable ? (
            <p class="gx-pos gx-emp-line"><Icon id="check" size={13} /> Yes: our {ctx.econ.rocket.name} gets there in {v.travelDays} days.</p>
          ) : (
            <div class="gx-emp-far">
              <p class="gx-warn gx-emp-line"><Icon id="lock" size={13} /> {v.reachNote}</p>
              <button type="button" class="gx-btn is-small" onClick={() => openResearch('space')}><Icon id="rocket" size={13} />Open rocket research</button>
            </div>
          )}
        </Section>

        {v.mission && (
          <div class="gx-emp-active">
            <div class="gx-kv"><span>{v.mission.kind === 'colonize' ? 'Colony ship on its way' : 'Army on its way'}</span><strong>arrives in {v.mission.arriveDay - emp.day} days</strong></div>
            <Bar value={(emp.day - v.mission.departDay) / Math.max(1, v.mission.arriveDay - v.mission.departDay)} tone="grad" tall />
          </div>
        )}

        {v.colonize && !v.mission && (
          <Section title={i.giant ? 'Build an orbital station' : 'Colonize'}>
            <p class="gx-muted">A colony earns money every day and mines this planet's resources.</p>
            <div class="gx-emp-cost"><span class="gx-label">Cost</span><strong class={emp.money < v.colonize.money ? 'gx-neg' : ''}>{money(v.colonize.money)}</strong><ResourceList need={v.colonize.resources} have={emp.resources} /></div>
            <div class="gx-emp-act">
              {v.colonize.reason && v.reachable && v.survivable && <span class="gx-emp-why">{v.colonize.reason}</span>}
              <button type="button" class="gx-btn is-primary" disabled={!v.colonize.ok} onClick={() => app.empireAct((s) => app.sim.empire.colonize(s, i.id))}><Icon id="rocket" size={14} />Send colony ship</button>
            </div>
          </Section>
        )}

        {v.attack && !v.mission && <AttackBox v={v} ctx={ctx} />}
      </div>
    </>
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
    <Section title="Environment" aside={<span class={habTone(e.habitability)}>{e.habitabilityText}</span>}>
      <dl class="gx-facts">
        <div class="gx-fact"><dt>Temperature</dt><dd>{e.tempC} °C</dd></div>
        <div class="gx-fact"><dt>Gravity</dt><dd>{e.gravityG.toFixed(2)} g</dd></div>
        <div class="gx-fact"><dt>Air</dt><dd>{e.atmosphere}{e.pressureBar >= 0.001 && !v.info.giant ? ` · ${e.pressureBar < 10 ? e.pressureBar.toFixed(2) : Math.round(e.pressureBar)} bar` : ''}</dd></div>
        <div class="gx-fact"><dt>Radiation</dt><dd class={e.radiationText === 'Deadly' || e.radiationText === 'Strong' ? 'gx-neg' : ''}>{e.radiationText}</dd></div>
      </dl>
      <div class="gx-kv"><span>Habitability</span><strong class={habTone(e.habitability)}>{e.habitability} / 100</strong></div>
      <Bar value={e.habitability / 100} tone={e.habitability >= 85 ? 'pos' : e.habitability >= 60 ? 'warn' : 'neg'} />
      {e.hazards.length > 0 && (
        <ul class="gx-emp-hazards">
          {e.hazards.map((h) => <li key={h.id}><Icon id="disaster" size={12} />{h.text}</li>)}
        </ul>
      )}
      {!ours && (v.survivable ? (
        <p class="gx-pos gx-emp-line"><Icon id="check" size={13} /> Our {ctx.econ.suits.name.toLowerCase()} protect colonists and soldiers here.</p>
      ) : (
        <div class="gx-emp-far">
          <p class="gx-warn gx-emp-line"><Icon id="lock" size={13} /> {v.suitNote}</p>
          <button type="button" class="gx-btn is-small" onClick={() => openResearch('space')}><Icon id="shield" size={13} />Open suit research</button>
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
    <Section title="Attack">
      <div class="gx-emp-vs">
        <Fig label="Our army" value={power(a.ourPower)} />
        <span class="gx-emp-vs__x">vs</span>
        <Fig label={v.ownerName} value={power(a.theirPower)} tone="neg" />
      </div>
      <div class="gx-kv"><span>Chance to win</span><strong class={pct >= 70 ? 'gx-pos' : pct >= 40 ? 'gx-warn' : 'gx-neg'}>{pct} %</strong></div>
      <Bar value={a.chance} tone={pct >= 70 ? 'pos' : pct >= 40 ? 'warn' : 'neg'} />
      <p class="gx-muted">The whole army at home goes. Survivors come back after the battle.</p>
      <div class="gx-emp-act">
        {a.reason && v.reachable && v.survivable && <span class="gx-emp-why">{a.reason}</span>}
        {!a.reason && pct < 50 && <span class="gx-emp-why">Risky: build more soldiers or warships first.</span>}
        <button type="button" class="gx-btn is-danger" disabled={!a.ok} onClick={() => app.empireAct((s) => app.sim.empire.attack(s, v.info.id))}><Icon id="military" size={14} />Attack</button>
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
      <PanelHeader icon="military" kicker={`Attack ${power(econ.armyPower)} · defence ${power(econ.defensePower)}`} title="Military" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <div class="gx-emp-figs">
          <Fig label="Soldiers" value={num(emp.soldiers)} sub={econ.soldiersPerDay > 0 ? `+${num(econ.soldiersPerDay)}/day` : emp.buildings.barracks === 0 ? 'build Barracks' : emp.money <= 0 ? 'no money: training stopped' : 'full: build more Barracks'} />
          <Fig label="Warships" value={num(emp.warships)} sub={econ.warshipsPerDay > 0 ? `1 per ${Math.round(1 / econ.warshipsPerDay)} days` : emp.buildings.shipyard === 0 ? 'needs a Shipyard' : emp.money <= 0 ? 'no money: building stopped' : emp.resources.metals < 30 ? 'needs 30 metals each' : 'full: upgrade the Shipyard'} />
          <Fig label="Attack power" value={power(econ.armyPower)} />
          <Fig label="Defence" value={power(econ.defensePower)} sub="against raids" />
        </div>
        <p class="gx-emp-intro">1,000 soldiers = {econ.soldierPower.toFixed(2)} power · 1 warship = {econ.warshipPower.toFixed(0)} power. Army upkeep: {money(econ.upkeep)}/day.</p>
        <div class="gx-emp-btnrow">
          <button type="button" class="gx-btn is-small" onClick={() => openUpgrades('military')}><Icon id="plus" size={13} />Military upgrades</button>
          <button type="button" class="gx-btn is-small" onClick={() => openResearch('military')}><Icon id="flask" size={13} />Military research</button>
        </div>

        {emp.missions.length > 0 && (
          <Section title="Under way">
            <ul class="gx-emp-missions">
              {emp.missions.map((m) => {
                const info = app.sim.empire.planetInfo(state.seed, m.target);
                return (
                  <li key={m.id}>
                    <div class="gx-kv"><span><Icon id={m.kind === 'attack' ? 'military' : 'rocket'} size={13} /> {m.kind === 'attack' ? 'Attack on' : 'Colony ship to'} <strong>{info?.name ?? m.target}</strong></span><strong>{m.arriveDay - emp.day} days</strong></div>
                    <Bar value={(emp.day - m.departDay) / Math.max(1, m.arriveDay - m.departDay)} tone="grad" />
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        <Section title="Targets" aside={<span class="gx-dim">planets held by others</span>}>
          {targets.length === 0 ? (
            <p class="gx-muted">No enemies found yet. Better telescopes will find more planets — some are held by other factions.</p>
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
                        <small>{v.ownerName} · strength {power(v.state.defense)}</small>
                      </span>
                      <span class="gx-emp-planet__side">
                        {v.mission ? <span class="gx-emp-chip is-enroute">Attacking</span> : !v.reachable ? <span class="gx-emp-chip is-far"><Icon id="lock" size={10} />Too far</span> : pct !== null && <span class={`gx-emp-chip ${pct >= 70 ? 'is-owned' : pct >= 40 ? 'is-free' : 'is-enemy'}`}>{pct} % win</span>}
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
          <Section title="Factions">
            <ul class="gx-emp-factions">
              {factions.map((f) => (
                <li key={f.id}>
                  <strong class={f.alive ? 'gx-neg' : 'gx-dim'}>{f.name}</strong>
                  <span class="gx-muted">{!f.alive ? 'Defeated' : f.nextRaidDay >= 0 ? `Raids with strength ≈ ${power(f.raidPower)} · next in about ${Math.max(0, f.nextRaidDay - emp.day)} days` : 'Out of reach — no raids yet'}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        <p class="gx-dim gx-emp-foot"><button type="button" class="gx-link" onClick={() => openEmpirePanel('planets', null)}>All planets</button></p>
      </div>
    </>
  );
}
