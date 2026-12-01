/** Empire mode HUD: top bar (date, speed, money, XP, people, army, resources) and the "next step" card. */
import { useApp } from '../ctx';
import { Icon } from '../icons';
import { Row, Stat, TimeControls } from '../hud/TopBar';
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
          <span class="gx-clock__primary">{clock.primary}</span>
          <span class="gx-clock__secondary">{clock.secondary}</span>
        </div>
        <div class="gx-top__controls">
          <TimeControls />
          <span class={`gx-rate${speed === 0 ? ' is-paused' : ''}`}>{clock.rateText}</span>
        </div>
      </div>

      <div class="gx-top__stats gx-glass">
        <Stat id="money" icon="treasury" label="Money" value={money(emp.money)} sub={<span class={econ.incomePerDay < 0 ? 'gx-neg' : 'gx-pos'}>{signedMoney(econ.incomePerDay)}/day</span>}>
          <h4>Money</h4>
          <p>Spend it on upgrades (houses, factories, labs, mines, military) and on colony ships.</p>
          <Row k="Taxes (people)" v={`${signedMoney(econ.taxes)}/day`} tone="pos" />
          <Row k="Factories" v={`${signedMoney(econ.factories)}/day`} tone="pos" />
          <Row k="Colonies" v={`${signedMoney(econ.colonies)}/day`} tone="pos" />
          <Row k="Army upkeep" v={`${signedMoney(-econ.upkeep)}/day`} tone={econ.upkeep > 0 ? 'neg' : undefined} />
          <Row k="Total" v={`${signedMoney(econ.incomePerDay)}/day`} tone={econ.incomePerDay < 0 ? 'neg' : 'pos'} />
        </Stat>
        <Stat id="xp" icon="research" label="XP" value={num(emp.xp)} sub={<span class="gx-pos">+{econ.xpPerDay.toFixed(1)}/day</span>} bar={active ? active.progress : undefined}>
          <h4>XP · research points</h4>
          <p>XP pays for research. Labs give more XP; discoveries, colonies and victories give a bonus.</p>
          <Row k="Per day" v={`+${econ.xpPerDay.toFixed(1)}`} tone="pos" />
          <Row k="Researching" v={active ? `${active.def.name} · ${active.daysLeft} days left` : emp.research.done.length >= app.sim.empire.research.length ? 'All research complete' : 'Nothing — pick a project'} />
          <Row k="Researched" v={`${emp.research.done.length} of ${app.sim.empire.research.length}`} />
        </Stat>
        <Stat id="people" icon="population" label="People" value={people(emp.population)} sub={<span>room for {people(econ.populationCap)}</span>}>
          <h4>People</h4>
          <p>Every person pays taxes. Build Houses to make room for more people.</p>
          <Row k="Population" v={people(emp.population)} />
          <Row k="Room (houses)" v={people(econ.populationCap)} />
        </Stat>
        <Stat id="army" icon="military" label="Army" value={power(econ.armyPower)} sub={<span>defence {power(econ.defensePower)}</span>}>
          <h4>Army power</h4>
          <p>Soldiers and warships at home. Use them to conquer planets; at home they also defend against raids.</p>
          <Row k="Soldiers" v={num(emp.soldiers)} />
          <Row k="Warships" v={num(emp.warships)} />
          <Row k="Attack power" v={power(econ.armyPower)} />
          <Row k="Defence vs raids" v={power(econ.defensePower)} />
          {emp.missions.length > 0 && <Row k="Missions under way" v={String(emp.missions.length)} />}
        </Stat>
        <Stat id="planets" icon="planet" label="Planets" value={`${econ.owned} owned`} sub={<span>{econ.discovered} discovered</span>}>
          <h4>Planets</h4>
          <p>Telescopes find planets, rockets reach them. Every planet you own gives resources every day.</p>
          <Row k="Telescope" v={econ.telescope.name} />
          <Row k="Rocket" v={econ.rocket.name} />
          <Row k="Reach" v={econ.rocket.reach} />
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
    <ul class="gx-emp-resbar gx-glass" aria-label="Resources">
      {app.sim.empire.resources.map((r) => {
        const per = econ.resourcesPerDay[r.id];
        const have = emp.resources[r.id];
        if (have < 0.5 && per <= 0) return null;
        return (
          <li key={r.id} tabIndex={0} title={`${r.name}: ${r.use}`}>
            <Icon id={r.icon} size={14} />
            <span class="gx-emp-resbar__name">{r.name}</span>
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
      const tab = ctx.app.sim.empire.researchViews(ctx.state).find((r) => r.state !== 'done' && (g.title.includes(r.def.name) || g.text.includes(r.def.name)))?.def.branch;
      openResearch(tab ?? 'space');
      return;
    }
    openEmpirePanel(g.panel, g.planet ?? null);
  };
  return (
    <button type="button" class="gx-emp-goal gx-glass" onClick={go} aria-label={`Next step: ${g.title}. ${g.text}`}>
      <span class="gx-emp-goal__icon"><Icon id="check" size={14} /></span>
      <span class="gx-emp-goal__body">
        <span class="gx-label">Next step</span>
        <strong>{g.title}</strong>
        <small>{g.text}</small>
      </span>
      <Icon id="chevron" size={14} />
    </button>
  );
}
