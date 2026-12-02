/** Shared UI context: the GameApp handle, the UI's own view state and small derived helpers. */
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { GameApp } from '@/app/GameApp';
import type { CivState, GameState, InfrastructureId, MissionTarget, MissionTypeId } from '@/sim/types';

export const AppCtx = createContext<GameApp | null>(null);

export function useApp(): GameApp {
  const app = useContext(AppCtx);
  if (!app) throw new Error('UI rendered outside mountUI');
  return app;
}

/** Subscribe the calling component to simulation refreshes (≈8 Hz) and return the live state. */
export function useGame(): { app: GameApp; state: GameState; civ: CivState } | null {
  const app = useApp();
  void app.tick.value;
  const state = app.state;
  if (!state) return null;
  const civ = app.sim.playerCiv(state);
  if (!civ) return null;
  return { app, state, civ };
}

export type PanelId = 'emp-upgrades' | 'emp-research' | 'emp-news' | 'emp-planets' | 'emp-people' | 'emp-military' | 'overview' | 'development' | 'technology' | 'economy' | 'civilization' | 'planet' | 'statistics' | 'menu' | 'world' | 'nation' | 'wars' | 'systems' | 'life' | 'space' | 'galaxy' | 'worlds' | 'diplomacy' | 'players';

/** The one panel currently open from the rail (null = the world is unobstructed). */
export const openPanel = signal<PanelId | null>(null);
/** Event the timeline should reveal (set by the event feed). */
export const focusEventId = signal<number | null>(null);
/** Statistics panel tab. */
export const statsTab = signal<'charts' | 'timeline'>('charts');

/** Technology the Technology panel should show when it opens next (set by links in other panels). */
export const techFocus = signal<string | null>(null);

/** World panel tab. */
export const worldTab = signal<'nations' | 'blocs' | 'news'>('nations');
/** Nation panel: the other nation whose relation with the selected one is shown in detail (null = the nation itself). */
export const relationWith = signal<string | null>(null);
/** Life & species panel tab. */
export const lifeTab = signal<'discoveries' | 'species' | 'civs' | 'galaxy'>('discoveries');

/** Space programme panel tab (Phase 6). */
export const spaceTab = signal<'programme' | 'missions' | 'plan' | 'explore'>('programme');
/** Mission planner selection (kept while the panel is closed; validated against the sim on every render). */
export const planType = signal<MissionTypeId>('probe-flyby');
export const planTarget = signal<MissionTarget | null>(null);
export const planPayload = signal<InfrastructureId | null>(null);
export const planSettlers = signal<number | null>(null);

/** Open the mission planner on a type and / or target (other fields keep their choice). */
export function openPlanner(opts: { type?: MissionTypeId; target?: MissionTarget | null }): void {
  if (opts.type) { planType.value = opts.type; planPayload.value = null; planSettlers.value = null; }
  if (opts.target !== undefined) planTarget.value = opts.target;
  spaceTab.value = 'plan';
  openPanel.value = 'space';
}

/** Galaxy panel tab (Phase 7). */
export const galaxyTab = signal<'system' | 'neighbourhood' | 'events'>('neighbourhood');
/** Galaxy panel: the large-scale event that is unfolded (null = none). */
export const galaxyEvent = signal<number | null>(null);

/** Empire mode: the planet shown in detail in the Planets panel (null = the list). */
export const empPlanet = signal<string | null>(null);
/** Empire mode: tabs of the Upgrades and Research panels. */
export const empUpgradeTab = signal<'economy' | 'military'>('economy');
export const empResearchTab = signal<'space' | 'military' | 'economy'>('space');
/** Empire mode: the project selected in the tech tree (null = the current or next one). */
export const empTechSel = signal<string | null>(null);
/** Empire mode: the News panel filter. */
export const empNewsFilter = signal<'all' | 'research' | 'planets' | 'military' | 'economy'>('all');

/** Wars panel: the war that is unfolded. */
export const openWar = signal<number | null>(null);

export function togglePanel(id: PanelId): void {
  openPanel.value = openPanel.peek() === id ? null : id;
}

/** True when keyboard input is going to a form field (shortcuts must stay out of the way). */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}
