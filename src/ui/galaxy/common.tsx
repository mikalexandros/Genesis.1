/** Shared pieces of the galactic UI (Phase 7): navigation helpers and small formatters. Values come from sim views. */
import { formatDuration, formatNumber } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { AlienCivId, GalaxyKnowledge, SystemId } from '@/sim/types';
import { galaxyEvent, galaxyTab, openPanel } from '../ctx';

export const GALAXY_KNOW_LABEL: Record<GalaxyKnowledge, string> = { 0: 'Star only', 1: 'Planets detected', 2: 'Surveyed', 3: 'Explored' };

/** "4.37 ly" / "128 ly". */
export function ly(v: number): string {
  return `${formatNumber(v, 'long', v < 10 ? 3 : v < 100 ? 3 : 4)} ly`;
}

/** Years as a duration ("8 years 9 months"); 0 → "none". */
export function years(v: number): string {
  return v <= 0 ? 'none' : formatDuration(v);
}

/** Open the galaxy map on a system: 3D view switches to the map, the Galaxy panel shows the system. */
export function openGalaxySystem(app: GameApp, id: SystemId): void {
  app.showInGalaxy(id);
  galaxyTab.value = 'system';
  openPanel.value = 'galaxy';
}

/** Open the galaxy panel on a large-scale event (and the map on its place when it has a system). */
export function openGalacticEvent(app: GameApp, id: number, systemId?: SystemId | null): void {
  if (systemId) app.showInGalaxy(systemId);
  else app.setViewMode('galaxy');
  galaxyEvent.value = id;
  galaxyTab.value = 'events';
  openPanel.value = 'galaxy';
}

/** Open the alien diplomacy panel on a civilization. */
export function openDiplomacy(app: GameApp, civId: AlienCivId | null): void {
  if (civId) app.selectAlienCiv(civId);
  openPanel.value = 'diplomacy';
}
