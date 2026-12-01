/** Shared pieces of the planetary panels (Planet, Stars & worlds): names, unknown values, tech links. */
import type { ComponentChildren } from 'preact';
import type { BodyDescriptor, CivState, Gas, GameState, KnowledgeView, LifeLevel, PlanetClass, TechId, TectonicRegime } from '@/sim/types';
import type { GameApp } from '@/app/GameApp';
import { openPanel, techFocus } from '../ctx';
import { Icon } from '../icons';

export const KIND_NAME: Record<BodyDescriptor['kind'], string> = { planet: 'Planet', moon: 'Moon', dwarf: 'Dwarf planet' };
export const GAS_NAME: Record<Gas, string> = { N2: 'N₂', O2: 'O₂', CO2: 'CO₂', CH4: 'CH₄', H2: 'H₂', He: 'He', Ar: 'Ar', H2O: 'H₂O', SO2: 'SO₂', NH3: 'NH₃', Ne: 'Ne', CO: 'CO', H2S: 'H₂S' };
/** Fixed colour per gas (identity follows the gas, not its rank in a given atmosphere). */
export const GAS_COLOR: Record<Gas, string> = {
  N2: '#4f8fe6', O2: '#49b6c9', CO2: '#d9824f', CH4: '#b08ae0', H2: '#7c8fd6', He: '#d6b25a', Ar: '#8793b8', H2O: '#5ac0a0', SO2: '#cf6f8f', NH3: '#9bbf63', Ne: '#c58fd0', CO: '#a0a0a8', H2S: '#c9c45a',
};
export const TECTONICS_NAME: Record<TectonicRegime, string> = {
  none: 'Geologically dead', stagnantLid: 'Stagnant lid', plate: 'Plate tectonics', episodic: 'Episodic resurfacing', tidal: 'Tidally heated',
};
export const LIFE_NAME: Record<LifeLevel, string> = { none: 'None found', microbial: 'Microbial life', vegetation: 'Plant life' };

/** Class name from the sim catalog. */
export function className(app: GameApp, id: PlanetClass | null): string {
  if (id === null) return 'Unclassified world';
  return app.sim.planetClasses.find((c) => c.id === id)?.name ?? id;
}

export const UNKNOWN = 'Unknown';

/** Format a value the player may not know; null → "Unknown". */
export function known<T>(v: T | null, fmt: (v: T) => string): string {
  return v === null ? UNKNOWN : fmt(v);
}

export function dayLength(hours: number): string {
  const a = Math.abs(hours);
  const text = a < 48 ? `${Number(a.toPrecision(3))} hours` : `${Number((a / 24).toPrecision(3))} Earth days`;
  return hours < 0 ? `${text} (retrograde)` : text;
}

export function Fact({ k, v }: { k: string; v: string }) {
  return <div class={`gx-fact${v === UNKNOWN ? ' is-unknown' : ''}`}><dt>{k}</dt><dd>{v}</dd></div>;
}

/** Opens a technology in the Technology panel. */
export function openTech(id: TechId): void {
  techFocus.value = id;
  openPanel.value = 'technology';
}

export function TechLink({ app, id, children }: { app: GameApp; id: TechId; children?: ComponentChildren }) {
  const name = app.sim.techs.find((t) => t.id === id)?.name ?? id;
  return (
    <button type="button" class="gx-techlink" data-tech={id} onClick={() => openTech(id)} title={`Show ${name} in the technology tree`}>
      <Icon id="flask" size={12} />{children ?? name}
    </button>
  );
}

/**
 * Why something is not known yet and what would reveal it — straight from the sim's KnowledgeView.
 * `need` is the level the hidden information requires.
 */
export function Unknown({ app, knowledge, need, what }: { app: GameApp; knowledge: KnowledgeView; need: 2 | 3; what: string }) {
  const next = knowledge.next;
  const levelName = need === 2 ? 'surveyed' : 'explored';
  return (
    <div class="gx-note gx-unknown" data-unknown={what}>
      <Icon id="eye" size={15} />
      <span>
        {what} unknown — known once the world has been {levelName}.
        {next && next.level <= need && <> {next.text}</>}
        {next && next.level <= need && next.techIds.length > 0 && (
          <span class="gx-techlinks">{next.techIds.map((t) => <TechLink key={t} app={app} id={t} />)}</span>
        )}
      </span>
    </div>
  );
}

/** Research status of a technology for the player civ, as a short label. */
export function techStatus(app: GameApp, state: GameState, civ: CivState, id: TechId): { status: 'completed' | 'active' | 'available' | 'locked'; queued: boolean } {
  const v = app.sim.techViews(state, civ.id).find((t) => t.def.id === id);
  return { status: v?.status ?? 'locked', queued: v?.queuePosition != null };
}
