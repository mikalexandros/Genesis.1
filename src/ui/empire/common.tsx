/** Empire mode UI helpers: the live empire, number formatting, resource lists, navigation. */
import type { ComponentChildren } from 'preact';
import { formatNumber } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { EmpEconomyView, EmpireState, EmpResources, EmpResourceId } from '@/sim/empire';
import type { GameState } from '@/sim/types';
import { empPlanet, empResearchTab, empTechSel, empUpgradeTab, openPanel, useApp, type PanelId } from '../ctx';
import { Icon, type AnyIcon } from '../icons';
import { locale, t, tr } from '../i18n';

export interface EmpireCtx {
  app: GameApp;
  state: GameState;
  emp: EmpireState;
  econ: EmpEconomyView;
}

/** Subscribe to UI refreshes and return the live empire (null outside Empire mode). */
export function useEmpire(): EmpireCtx | null {
  const app = useApp();
  void app.tick.value;
  const state = app.state;
  const emp = state?.empire;
  if (!state || !emp) return null;
  const econ = app.sim.empire.economyView(state);
  if (!econ) return null;
  return { app, state, emp, econ };
}

/** "$1,250", "$12.4K", "$3.1M". */
export function money(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const body = a < 100_000 ? Math.round(a).toLocaleString(locale()) : formatNumber(a, 'short');
  return `${n < 0 ? '−' : ''}$${body}`;
}

export function signedMoney(n: number): string {
  return `${n < 0 ? '−' : '+'}${money(Math.abs(n))}`;
}

/** Whole numbers with separators, big ones short ("12,400", "1.2M"). */
export function num(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return Math.abs(n) < 1_000_000 ? Math.floor(n).toLocaleString(locale()) : formatNumber(n, 'short');
}

/** Population held in millions. */
export function people(millions: number): string {
  return millions >= 1000 ? t('{n} billion', { n: (millions / 1000).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }) : t('{n} million', { n: Math.round(millions) });
}

export function power(n: number): string {
  return n < 10 ? n.toFixed(1) : num(Math.round(n));
}

export function resIcon(app: GameApp, id: EmpResourceId): AnyIcon {
  return app.sim.empire.resources.find((r) => r.id === id)?.icon ?? 'mining';
}

/** A row of resource amounts (with "have" colouring when `have` is given). */
export function ResourceList({ need, have, perDay }: { need: Partial<EmpResources>; have?: EmpResources; perDay?: boolean }) {
  const app = useApp();
  const items = app.sim.empire.resources.filter((r) => (need[r.id] ?? 0) > 0);
  if (!items.length) return null;
  return (
    <ul class="gx-emp-res">
      {items.map((r) => {
        const n = need[r.id] ?? 0;
        const short = have ? have[r.id] < n : false;
        return (
          <li key={r.id} class={short ? 'is-short' : ''} title={`${tr(r.name)}: ${tr(r.use)}`}>
            <Icon id={r.icon} size={13} />
            <span>{perDay ? (n < 10 ? n.toFixed(1) : num(n)) : num(n)}{perDay ? t('/day') : ''}</span>
            <small>{tr(r.name)}</small>
          </li>
        );
      })}
    </ul>
  );
}

/** Open an Empire panel; the Planets panel opens on its list (or on `planet`). */
export function openEmpirePanel(panel: 'upgrades' | 'research' | 'planets' | 'military' | 'news', planet: string | null = null): void {
  if (panel === 'planets') empPlanet.value = planet;
  openPanel.value = `emp-${panel}` as PanelId;
}

/** Open the Planets panel on one planet. */
export function openEmpirePlanet(id: string): void {
  empPlanet.value = id;
  openPanel.value = 'emp-planets';
}

export function openResearch(branch: 'space' | 'military' | 'economy'): void {
  empResearchTab.value = branch;
  empTechSel.value = null;
  openPanel.value = 'emp-research';
}

export function openUpgrades(tab: 'economy' | 'military'): void {
  empUpgradeTab.value = tab;
  openPanel.value = 'emp-upgrades';
}

/** Small labelled number block used in summaries. */
export function Fig({ label, value, sub, tone }: { label: string; value: ComponentChildren; sub?: ComponentChildren; tone?: 'pos' | 'neg' | 'warn' }) {
  return (
    <div class="gx-emp-fig">
      <span class="gx-label">{label}</span>
      <strong class={tone ? `gx-${tone}` : ''}>{value}</strong>
      {sub !== undefined && <small>{sub}</small>}
    </div>
  );
}
