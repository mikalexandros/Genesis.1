/** Empire mode HUD: top bar (date, speed, money, XP, people, army, resources) and the "next step" card. */
import { useApp } from '../ctx';
import { Icon } from '../icons';
import { Row, Stat, TimeControls } from '../hud/TopBar';
import { t, tr, trDate } from '../i18n';
import { empTechSel } from '../ctx';
import { CoopButton } from './Coop';
import { money, num, openEmpirePanel, openResearch, people, power, signedMoney, useEmpire } from './common';

export function EmpireTopBar() {
  const ctx = useEmpire();
  const app = useApp();
  if (!ctx) return null;
  const { state, emp, econ } = ctx;
  const speed = app.speed.value;
  const clock = app.sim.clock(state, speed);
  const active = emp.research.active ? app.sim.empire.researchViews(state).find((r) => r.state === 'active') : undefined;
  return (
    <header class="gx-top is-empire">
      <div class="gx-top__time gx-glass">
        <div class="gx-clock" aria-live="off">
          <span class="gx-clock__primary">{trDate(clock.primary)}</span>
          <span class="gx-clock__secondary">{tr(clock.secondary)}</span>
        </div>
        <div class="gx-top__controls">
          <TimeControls />
          <span class={`gx-rate${speed === 0 ? ' is-paused' : ''}`}>{tr(clock.rateText)}</span>
        </div>
        <CoopButton />
      </div>

      <div class="gx-top__stats gx-glass">
        <Stat id="money" icon="treasury" label={t('Money')} value={money(emp.money)} sub={<span class={econ.incomePerDay < 0 ? 'gx-neg' : 'gx-pos'}>{signedMoney(econ.incomePerDay)}{t('/day')}</span>}>
          <h4>{t('Money')}</h4>
          <p>{t('Spend it on upgrades (houses, factories, labs, mines, military) and on colony ships.')}</p>
          <Row k={t('Taxes (people)')} v={`${signedMoney(econ.taxes)}${t('/day')}`} tone="pos" />
          <Row k={t('Factories')} v={`${signedMoney(econ.factories)}${t('/day')}`} tone="pos" />
          <Row k={t('Colonies')} v={`${signedMoney(econ.colonies)}${t('/day')}`} tone="pos" />
          <Row k={t('Army upkeep')} v={`${signedMoney(-econ.upkeep)}${t('/day')}`} tone={econ.upkeep > 0 ? 'neg' : undefined} />
          <Row k={t('Total')} v={`${signedMoney(econ.incomePerDay)}${t('/day')}`} tone={econ.incomePerDay < 0 ? 'neg' : 'pos'} />
        </Stat>
        <Stat id="xp" icon="research" label="XP" value={num(emp.xp)} sub={<span class="gx-pos">+{econ.xpPerDay.toFixed(1)}{t('/day')}</span>} bar={active ? active.progress : undefined}>
          <h4>{t('XP · research points')}</h4>
          <p>{t('XP pays for research. Labs give more XP; discoveries, colonies and victories give a bonus.')}</p>
          <Row k={t('Per day')} v={`+${econ.xpPerDay.toFixed(1)}`} tone="pos" />
          <Row k={t('Researching')} v={active ? `${tr(active.def.name)} · ${t('{n} days left', { n: active.daysLeft })}` : emp.research.done.length >= app.sim.empire.research.length ? t('All research complete') : t('Nothing — pick a project')} />
          <Row k={t('Researched')} v={t('{a} of {b}', { a: emp.research.done.length, b: app.sim.empire.research.length })} />
        </Stat>
        <Stat id="people" icon="population" label={t('People')} value={people(emp.population)} sub={<span>{t('room for {n}', { n: people(econ.populationCap) })}</span>}>
          <h4>{t('People')}</h4>
          <p>{t('Every person pays taxes. Build Houses to make room for more people.')}</p>
          <Row k={t('Population')} v={people(emp.population)} />
          <Row k={t('Room (houses)')} v={people(econ.populationCap)} />
          <Row k={t('Everyone (all planets)')} v={people(app.sim.empire.peopleView(state)?.total ?? emp.population)} />
        </Stat>
        <Stat id="army" icon="military" label={t('Army')} value={power(econ.armyPower)} sub={<span>{t('defence')} {power(econ.defensePower)}</span>}>
          <h4>{t('Army power')}</h4>
          <p>{t('Soldiers and warships at home. Use them to conquer planets; at home they also defend against raids.')}</p>
          <Row k={t('Soldiers')} v={num(emp.soldiers)} />
          <Row k={t('Warships')} v={num(emp.warships)} />
          <Row k={t('Attack power')} v={power(econ.armyPower)} />
          <Row k={t('Defence vs raids')} v={power(econ.defensePower)} />
          {emp.missions.length > 0 && <Row k={t('Missions under way')} v={String(emp.missions.length)} />}
        </Stat>
        <Stat id="planets" icon="planet" label={t('Planets')} value={t('{n} owned', { n: econ.owned })} sub={<span>{t('{n} discovered', { n: econ.discovered })}</span>}>
          <h4>{t('Planets')}</h4>
          <p>{t('Telescopes find planets, rockets reach them. Every planet you own gives resources every day.')}</p>
          <Row k={t('Telescope')} v={tr(econ.telescope.name)} />
          <Row k={t('Rocket')} v={tr(econ.rocket.name)} />
          <Row k={t('Reach')} v={tr(econ.rocket.reach)} />
        </Stat>
      </div>
      <ResourceBar />
    </header>
  );
}

function ResourceBar() {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { app, emp, econ } = ctx;
  return (
    <ul class="gx-emp-resbar gx-glass" aria-label={t('Resources')}>
      {app.sim.empire.resources.map((r) => {
        const per = econ.resourcesPerDay[r.id] + econ.miningPerDay[r.id];
        const have = emp.resources[r.id];
        if (have < 0.5 && per <= 0) return null;
        return (
          <li key={r.id} tabIndex={0} title={`${tr(r.name)}: ${tr(r.use)}`}>
            <Icon id={r.icon} size={14} />
            <span class="gx-emp-resbar__name">{tr(r.name)}</span>
            <strong>{num(have)}</strong>
            {per > 0 && <small class="gx-pos">+{per < 10 ? per.toFixed(1) : num(per)}</small>}
          </li>
        );
      })}
    </ul>
  );
}

/** "Next step": the one thing to do now, one click away. */
export function EmpireGoal() {
  const ctx = useEmpire();
  if (!ctx) return null;
  const g = ctx.app.sim.empire.goal(ctx.state);
  if (!g) return null;
  const go = (): void => {
    if (g.panel === 'research') {
      const hit = ctx.app.sim.empire.researchViews(ctx.state).find((r) => r.state !== 'done' && (g.title.includes(r.def.name) || g.text.includes(r.def.name)));
      openResearch(hit?.def.branch ?? 'space');
      if (hit) empTechSel.value = hit.def.id;
      return;
    }
    openEmpirePanel(g.panel, g.planet ?? null);
  };
  return (
    <button type="button" class="gx-emp-goal gx-glass" onClick={go} aria-label={`${t('Next step')}: ${tr(g.title)}. ${tr(g.text)}`}>
      <span class="gx-emp-goal__icon"><Icon id="check" size={14} /></span>
      <span class="gx-emp-goal__body">
        <span class="gx-label">{t('Next step')}</span>
        <strong>{tr(g.title)}</strong>
        <small>{tr(g.text)}</small>
      </span>
      <Icon id="chevron" size={14} />
    </button>
  );
}
