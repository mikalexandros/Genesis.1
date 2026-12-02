/**
 * GENESIS interface entry. `mountUI(root, app)` layers the menus and HUD over the 3D view and
 * returns an unmount function. Everything renders from GameApp signals and talks back through
 * GameApp methods; the UI never writes simulation state.
 */
import '@fontsource-variable/sora';
import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/shell.css';
import './styles/panels.css';
import './styles/geo.css';
import './styles/worlds.css';
import './styles/life.css';
import './styles/space.css';
import './styles/galaxy.css';
import './styles/empire.css';

import { render, type JSX } from 'preact';
import { effect } from '@preact/signals';
import type { GameApp } from '@/app/GameApp';
import { probeHost } from '@/app/platform';
import type { SpeedLevel } from '@/sim/types';
import { AppCtx, galaxyTab, isTyping, openPanel, relationWith, useApp, type PanelId } from './ctx';
import { GalaxyLabels, GalaxyTooltip } from './hud/GalaxyHud';
import { MapBar, MapTooltip } from './hud/MapBar';
import { EventFeed, Labels, MajorEvent, Notices, Rail, ViewControls } from './hud/Hud';
import { TopBar } from './hud/TopBar';
import { MainMenu } from './menu/MainMenu';
import { CivilizationPanel } from './panels/Civilization';
import { DevelopmentPanel } from './panels/Development';
import { EconomyPanel } from './panels/Economy';
import { NationPanel } from './panels/Nation';
import { WarsPanel } from './panels/Wars';
import { WorldPanel } from './panels/World';
import { GameMenuPanel } from './panels/GameMenu';
import { OverviewPanel } from './panels/Overview';
import { PlanetPanel } from './panels/Planet';
import { StatisticsPanel } from './panels/Statistics';
import { TechnologyPanel } from './panels/Technology';
import { SystemsPanel } from './panels/Systems';
import { LifePanel } from './panels/Life';
import { SpacePanel } from './panels/Space';
import { GalaxyPanel } from './panels/Galaxy';
import { WorldsPanel } from './panels/Worlds';
import { DiplomacyPanel } from './panels/Diplomacy';
import { PlayersPanel } from './panels/Players';
import { Lobby } from './multiplayer/Lobby';
import { EmpireGoal, EmpireTopBar } from './empire/EmpireHud';
import { EmpMilitaryPanel, EmpPlanetsPanel, EmpUpgradesPanel } from './empire/panels';
import { EmpResearchPanel } from './empire/TechTree';
import { EmpNewsPanel } from './empire/News';
import { EmpPeoplePanel } from './empire/People';
import { EmpireFlights } from './empire/Flights';
import { empPlanet } from './ctx';
import './styles/multiplayer.css';

const QUICKSAVE_SLOT = 'quicksave';

const PANELS: Record<PanelId, (props: { onClose: () => void }) => JSX.Element | null> = {
  'emp-upgrades': EmpUpgradesPanel,
  'emp-research': EmpResearchPanel,
  'emp-planets': EmpPlanetsPanel,
  'emp-people': EmpPeoplePanel,
  'emp-military': EmpMilitaryPanel,
  'emp-news': EmpNewsPanel,
  overview: OverviewPanel,
  development: DevelopmentPanel,
  technology: TechnologyPanel,
  economy: EconomyPanel,
  civilization: CivilizationPanel,
  planet: PlanetPanel,
  statistics: StatisticsPanel,
  menu: GameMenuPanel,
  world: WorldPanel,
  nation: NationPanel,
  wars: WarsPanel,
  systems: SystemsPanel,
  life: LifePanel,
  space: SpacePanel,
  galaxy: GalaxyPanel,
  worlds: WorldsPanel,
  diplomacy: DiplomacyPanel,
  players: PlayersPanel,
};

function Game() {
  const app = useApp();
  void app.tick.value;
  const empire = !!app.state?.empire;
  const open = openPanel.value;
  const Panel = open ? PANELS[open] : null;
  return (
    <div class={`gx-game${open ? ' has-panel' : ''}${empire ? ' is-empire' : ''}`}>
      {empire ? <EmpireTopBar /> : <TopBar />}
      <Rail />
      {empire && <EmpireGoal />}
      {Panel && open && (
        <aside class={`gx-panel gx-glass is-${open}`} key={open} aria-label={`${open} panel`}>
          <Panel onClose={() => (openPanel.value = null)} />
        </aside>
      )}
      <div class="gx-corner">
        <EventFeed />
        {!empire && <MapBar />}
        <ViewControls />
      </div>
      <MajorEvent />
    </div>
  );
}

function Root() {
  const app = useApp();
  const screen = app.screen.value;
  const scale = app.settings.value.uiScale;
  const galaxy = app.viewMode.value === 'galaxy';
  return (
    <div class={`gx-root is-${screen}`} style={{ '--ui-scale': String(scale) }}>
      {screen === 'game' && galaxy && <GalaxyLabels />}
      {screen === 'game' && galaxy && <GalaxyTooltip />}
      {screen === 'game' && !galaxy && <Labels />}
      {screen === 'game' && !galaxy && <EmpireFlights />}
      {screen === 'game' && !galaxy && <MapTooltip />}
      <div class="gx-layer is-zoomed">
        {screen === 'menu' ? <MainMenu /> : screen === 'lobby' ? <Lobby /> : <Game />}
        <Notices />
      </div>
    </div>
  );
}

export function mountUI(root: HTMLElement, app: GameApp): () => void {
  probeHost();

  const onKey = (e: KeyboardEvent): void => {
    if (app.screen.peek() !== 'game' || e.defaultPrevented) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      app.saveGame(QUICKSAVE_SLOT, 'Quick save');
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    // While a major event is presented, its own Continue button owns the keyboard.
    if (app.majorEvents.peek().length > 0) return;
    if (e.key === 'Escape') {
      if (openPanel.peek() !== null) { e.preventDefault(); openPanel.value = null; }
      return;
    }
    if (e.key === ' ' || e.code === 'Space') {
      // A focused control keeps its native Space activation.
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return;
      e.preventDefault();
      app.togglePause();
      return;
    }
    if ((e.key === 'g' || e.key === 'G') && !app.state?.empire) {
      e.preventDefault();
      app.setViewMode(app.viewMode.peek() === 'galaxy' ? 'system' : 'galaxy');
      return;
    }
    if (e.key >= '1' && e.key <= '4') {
      e.preventDefault();
      app.setSpeed(Number(e.key) as SpeedLevel);
    }
  };
  window.addEventListener('keydown', onKey);

  // Selecting a nation (on the globe or in a list) opens its panel.
  let lastNation: string | null = app.selectedNation.peek();
  const stopNation = effect(() => {
    const id = app.selectedNation.value;
    if (id === lastNation) return;
    lastNation = id;
    relationWith.value = null;
    if (id !== null) openPanel.value = 'nation';
    else if (openPanel.peek() === 'nation') openPanel.value = null;
  });

  // Phase 7: opening the Galaxy panel shows the galaxy map; picking a star on the map shows it in the panel.
  let lastPanel = openPanel.peek();
  const stopGalaxyPanel = effect(() => {
    const p = openPanel.value;
    if (p === lastPanel) return;
    lastPanel = p;
    if (p === 'galaxy') app.setViewMode('galaxy');
  });
  let lastPick = app.selectedGalaxySystem.peek();
  const stopPick = effect(() => {
    const id = app.selectedGalaxySystem.value;
    if (id === lastPick) return;
    lastPick = id;
    if (id !== null && app.viewMode.peek() === 'galaxy') {
      galaxyTab.value = 'system';
      openPanel.value = 'galaxy';
    }
  });

  // Empire mode: clicking a discovered planet in 3D shows it in the Planets panel when that panel is open.
  let lastEmpPick = app.picked.peek().n;
  let lastScreen = app.screen.peek();
  const stopEmpSel = effect(() => {
    const scr = app.screen.value;
    if (scr !== lastScreen) { lastScreen = scr; empPlanet.value = null; }
    const pick = app.picked.value;
    if (pick.n === lastEmpPick) return;
    lastEmpPick = pick.n;
    const id = pick.id;
    const s = app.state;
    if (!id || !s?.empire || !s.empire.planets[id]) return;
    if (openPanel.peek() === 'emp-planets') empPlanet.value = id;
  });

  render(<AppCtx.Provider value={app}><Root /></AppCtx.Provider>, root);

  return () => {
    window.removeEventListener('keydown', onKey);
    stopNation();
    stopGalaxyPanel();
    stopPick();
    stopEmpSel();
    empPlanet.value = null;
    openPanel.value = null;
    render(null, root);
  };
}
