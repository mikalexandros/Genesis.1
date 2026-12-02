/**
 * Empire mode research as a tech tree: one band per branch (space, military, economy), a column per step,
 * lines from every project to what it unlocks, and a side pane with the selected project.
 *
 * The layout is computed from the research data (`requires`), so new projects added to EMP_RESEARCH
 * appear in the right place without touching this file.
 */
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { EmpBranch, EmpResearchDef, EmpResearchView } from '@/sim/empire';
import { Bar, PanelHeader } from '../common';
import { empResearchTab, empTechSel } from '../ctx';
import { Icon, type AnyIcon } from '../icons';
import { t, tr } from '../i18n';
import { ResourceList, num, openUpgrades, useEmpire, type EmpireCtx } from './common';

export const BRANCHES: readonly { id: EmpBranch; label: string; icon: AnyIcon; intro: string }[] = [
  { id: 'space', label: 'Space', icon: 'rocket', intro: 'Telescopes find new planets. Rockets reach them. Suits keep your people alive there.' },
  { id: 'military', label: 'Military', icon: 'military', intro: 'Stronger soldiers, warships and defence.' },
  { id: 'economy', label: 'Economy', icon: 'trade', intro: 'More money, more XP, more resources.' },
];

const STATUS_LABEL: Record<EmpResearchView['state'], string> = { done: 'Done', active: 'Researching', available: 'Available', locked: 'Locked' };

/* ------------------------------------------------------------------ layout */

const NODE_W = 196;
const NODE_H = 54;
const COL_W = 236;
const ROW_H = 68;
const BAND_HEAD = 30;
const BAND_GAP = 14;
const PAD = 16;

interface TreeLayout {
  pos: Map<string, { x: number; y: number }>;
  bands: { id: EmpBranch; y: number; h: number }[];
  links: { from: string; to: string; d: string }[];
  width: number;
  height: number;
}

/** Column = longest chain of prerequisites before it; inside a branch band a project keeps the row of its parent when it can. */
export function layoutEmpireTree(defs: readonly EmpResearchDef[]): TreeLayout {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const depth = new Map<string, number>();
  const depthOf = (id: string, seen = new Set<string>()): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const d = byId.get(id);
    const v = d && d.requires.length ? 1 + Math.max(...d.requires.map((r) => (byId.has(r) ? depthOf(r, seen) : -1))) : 0;
    depth.set(id, Math.max(0, v));
    return Math.max(0, v);
  };
  defs.forEach((d) => depthOf(d.id));
  const maxDepth = Math.max(0, ...depth.values());

  const lane = new Map<string, number>();
  const pos = new Map<string, { x: number; y: number }>();
  const bands: TreeLayout['bands'] = [];
  let y = PAD;
  const branches = [...BRANCHES.map((b) => b.id), ...new Set(defs.map((d) => d.branch).filter((b) => !BRANCHES.some((x) => x.id === b)))];
  for (const branch of branches) {
    const members = defs.filter((d) => d.branch === branch).sort((a, b) => depth.get(a.id)! - depth.get(b.id)!);
    if (!members.length) continue;
    const taken: Set<number>[] = []; // per lane: columns used
    const free = (l: number, c: number): boolean => !(taken[l]?.has(c));
    for (const d of members) {
      const c = depth.get(d.id)!;
      const parentLanes = d.requires.map((r) => (byId.get(r)?.branch === branch ? lane.get(r) : undefined)).filter((v): v is number => v !== undefined);
      let l = parentLanes.find((p) => free(p, c)) ?? -1;
      if (l < 0) { l = 0; while (!free(l, c)) l++; }
      (taken[l] ??= new Set()).add(c);
      lane.set(d.id, l);
    }
    const lanes = taken.length;
    const h = BAND_HEAD + lanes * ROW_H - (ROW_H - NODE_H) + 12;
    bands.push({ id: branch, y, h });
    for (const d of members) pos.set(d.id, { x: PAD + depth.get(d.id)! * COL_W, y: y + BAND_HEAD + lane.get(d.id)! * ROW_H });
    y += h + BAND_GAP;
  }

  const links: TreeLayout['links'] = [];
  for (const d of defs) {
    const to = pos.get(d.id);
    if (!to) continue;
    for (const r of d.requires) {
      const from = pos.get(r);
      if (!from) continue;
      const x1 = from.x + NODE_W;
      const y1 = from.y + NODE_H / 2;
      const x2 = to.x;
      const y2 = to.y + NODE_H / 2;
      const bend = Math.max(16, Math.min(60, (x2 - x1) / 2));
      links.push({ from: r, to: d.id, d: `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` });
    }
  }
  return { pos, bands, links, width: PAD * 2 + maxDepth * COL_W + NODE_W, height: y - BAND_GAP + PAD };
}

function ancestors(id: string, byId: Map<string, EmpResearchDef>): Set<string> {
  const out = new Set<string>();
  const visit = (x: string): void => {
    for (const r of byId.get(x)?.requires ?? []) {
      if (out.has(r)) continue;
      out.add(r);
      visit(r);
    }
  };
  visit(id);
  return out;
}

/* ------------------------------------------------------------------ panel */

export function EmpResearchPanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { app, state, emp, econ } = ctx;
  const all = app.sim.empire.researchViews(state);
  const active = all.find((r) => r.state === 'active');
  const doneCount = all.filter((r) => r.state === 'done').length;
  const sel = all.find((r) => r.def.id === empTechSel.value)
    ?? active ?? all.find((r) => r.canStart) ?? all.find((r) => r.state === 'available') ?? all[0];
  return (
    <>
      <PanelHeader icon="flask" kicker={`${num(emp.xp)} XP · +${econ.xpPerDay.toFixed(1)}${t('/day')} · ${t('{done} of {all} researched', { done: doneCount, all: all.length })}`} title={t('Tech tree')} onClose={onClose} />
      <div class="gx-tt gx-emp-tt">
        <div class="gx-tt__main">
          <div class="gx-tt__bar">
            {active ? (
              <div class="gx-emp-tt__now">
                <span>{t('Researching')} <strong>{tr(active.def.name)}</strong> · {t('{n} days left', { n: active.daysLeft })}</span>
                <Bar value={active.progress} tone="grad" />
              </div>
            ) : doneCount >= all.length ? (
              <span class="gx-pos"><Icon id="check" size={13} /> {t('All research is complete.')}</span>
            ) : (
              <span class="gx-muted">{t('Nothing is being researched. Click a project in the tree.')}</span>
            )}
            <ul class="gx-tt__legend">
              <li class="is-completed">{t('Done')}</li>
              <li class="is-active">{t('Researching')}</li>
              <li class="is-available">{t('Available')}</li>
              <li class="is-locked">{t('Locked')}</li>
            </ul>
          </div>
          <Tree items={all} selectedId={sel?.def.id ?? null} onSelect={(id) => (empTechSel.value = id)} ctx={ctx} />
          <p class="gx-dim gx-tt__hint">{t('Drag to move around. The lines show what each project unlocks.')}</p>
        </div>
        <aside class="gx-tt__side gx-scroll">
          {sel && <Detail r={sel} all={all} ctx={ctx} />}
        </aside>
      </div>
    </>
  );
}

function Tree({ items, selectedId, onSelect, ctx }: { items: EmpResearchView[]; selectedId: string | null; onSelect: (id: string) => void; ctx: EmpireCtx }) {
  const defs = useMemo(() => items.map((r) => r.def), [items.length]);
  const layout = useMemo(() => layoutEmpireTree(defs), [defs]);
  const byId = useMemo(() => new Map(defs.map((d) => [d.id, d])), [defs]);
  const status = new Map(items.map((r) => [r.def.id, r.state]));
  const path = selectedId ? ancestors(selectedId, byId) : new Set<string>();
  if (selectedId) path.add(selectedId);

  const view = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean; id: number } | null>(null);

  // Open on the branch asked for (links from other panels), else on the selected project.
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const tab = empResearchTab.value;
    const focus = items.find((r) => r.def.id === selectedId && r.def.branch === tab) ?? items.find((r) => r.def.branch === tab && r.state !== 'done') ?? items.find((r) => r.def.id === selectedId);
    const p = focus && layout.pos.get(focus.def.id);
    if (p) {
      el.scrollLeft = Math.max(0, p.x - el.clientWidth * 0.3);
      el.scrollTop = Math.max(0, p.y - el.clientHeight * 0.4);
    }
  }, [empResearchTab.value]);

  const onPointerDown = (e: PointerEvent): void => {
    const el = view.current;
    if (!el || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: PointerEvent): void => {
    const el = view.current;
    const d = drag.current;
    if (!el || !d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    if (!d.moved) {
      d.moved = true;
      el.setPointerCapture(e.pointerId);
      el.classList.add('is-panning');
    }
    el.scrollLeft = d.left - dx;
    el.scrollTop = d.top - dy;
  };
  const onPointerUp = (e: PointerEvent): void => {
    const el = view.current;
    const d = drag.current;
    if (el && d?.moved) {
      el.releasePointerCapture(e.pointerId);
      el.classList.remove('is-panning');
      const swallow = (ev: Event): void => { ev.stopPropagation(); ev.preventDefault(); };
      el.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 0);
    }
    drag.current = null;
  };

  const { app } = ctx;
  return (
    <div class="gx-tt__view" ref={view} role="group" aria-label={t('Tech tree')} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      <div class="gx-tt__canvas" style={{ width: `${layout.width}px`, height: `${layout.height}px` }}>
        {layout.bands.map((b) => {
          const def = BRANCHES.find((x) => x.id === b.id);
          return (
            <div key={b.id} class={`gx-emp-tt__band is-${b.id}`} style={{ top: `${b.y}px`, height: `${b.h}px` }}>
              <span class="gx-emp-tt__bandname"><Icon id={def?.icon ?? 'flask'} size={12} />{t(def?.label ?? b.id)}<small>{t(def?.intro ?? '')}</small></span>
            </div>
          );
        })}
        <svg class="gx-tt__links" width={layout.width} height={layout.height} aria-hidden="true">
          {layout.links.map((l) => {
            const from = status.get(l.from);
            const to = status.get(l.to);
            const kind = to === 'done' ? 'is-done' : from === 'done' ? 'is-open' : 'is-locked';
            return <path key={`${l.from}>${l.to}`} d={l.d} class={`${kind}${path.has(l.to) && path.has(l.from) ? ' is-path' : ''}`} />;
          })}
        </svg>
        {items.map((r) => {
          const p = layout.pos.get(r.def.id);
          if (!p) return null;
          const selected = r.def.id === selectedId;
          const st = r.state === 'done' ? 'completed' : r.state;
          return (
            <div
              key={r.def.id} data-emp-research={r.def.id}
              class={`gx-tech gx-node gx-emp-node is-${st} is-${r.def.branch}${selected ? ' is-selected' : ''}${path.has(r.def.id) && !selected ? ' is-path' : ''}${r.canStart ? ' is-ready' : ''}`}
              style={{ left: `${p.x}px`, top: `${p.y}px` }}
            >
              <button type="button" class="gx-node__main" aria-pressed={selected} aria-label={`${tr(r.def.name)} — ${t(STATUS_LABEL[r.state])}`} title={tr(r.def.description)} onClick={() => onSelect(r.def.id)}>
                <span class="gx-node__icon"><Icon id={r.state === 'done' ? 'check' : r.state === 'locked' ? 'lock' : r.def.icon} size={14} /></span>
                <span class="gx-emp-node__text">
                  <span class="gx-node__name">{tr(r.def.name)}</span>
                  <small>{r.state === 'done' ? t('Done') : r.state === 'active' ? t('{n} days left', { n: r.daysLeft }) : `${num(r.def.xp)} XP · ${t('{n} days', { n: r.def.days })}`}</small>
                </span>
              </button>
              {r.canStart && (
                <button type="button" class="gx-btn is-primary gx-node__go" aria-label={t('Research {name}', { name: tr(r.def.name) })} title={t('Research {name}', { name: tr(r.def.name) })} onClick={() => app.empireAct((s) => app.sim.empire.startResearch(s, r.def.id))}>
                  <Icon id="play" size={11} />
                </button>
              )}
              {r.state === 'active' && <i class="gx-node__progress" style={{ width: `${Math.max(2, r.progress * 100)}%` }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** What a project unlocks, in words (from its effects and the buildings that need it). */
function unlocks(def: EmpResearchDef, ctx: EmpireCtx): string[] {
  const { app } = ctx;
  const out: string[] = [];
  if (def.effects.telescope !== undefined) {
    const tel = app.sim.empire.telescopes.find((x) => x.level === def.effects.telescope);
    if (tel) out.push(t('Telescopes find: {what}', { what: tr(tel.sees) }));
  }
  if (def.effects.rocket !== undefined) {
    const r = app.sim.empire.rockets.find((x) => x.tier === def.effects.rocket);
    if (r) out.push(t('Rockets reach: {what}', { what: tr(r.reach) }));
  }
  for (const b of app.sim.empire.buildings) if (b.requires === def.id) out.push(t('New upgrade: {name}', { name: tr(b.name) }));
  for (const r of app.sim.empire.research) if (r.requires.includes(def.id)) out.push(t('Leads to: {name}', { name: tr(r.name) }));
  return out;
}

function Detail({ r, all, ctx }: { r: EmpResearchView; all: EmpResearchView[]; ctx: EmpireCtx }) {
  const { app, emp } = ctx;
  const branch = BRANCHES.find((b) => b.id === r.def.branch);
  const st = r.state === 'done' ? 'completed' : r.state;
  const opens = unlocks(r.def, ctx);
  return (
    <>
      <article class={`gx-techd is-${st}`} data-detail={r.def.id}>
        <div class="gx-tech__head">
          <span class="gx-tech__icon"><Icon id={r.def.icon} size={17} /></span>
          <div class="gx-tech__title">
            <h3>{tr(r.def.name)}</h3>
            <span class="gx-dim">{t(branch?.label ?? r.def.branch)}</span>
          </div>
          <span class={`gx-techd__status is-${st}`}>{t(STATUS_LABEL[r.state])}</span>
        </div>
        <p class="gx-tech__desc">{tr(r.def.description)}</p>
        {r.state === 'active' && (
          <div class="gx-tech__progress">
            <Bar value={r.progress} tone="grad" tall />
            <div class="gx-kv"><span>{t('Time left')}</span><strong>{t('{n} days', { n: r.daysLeft })}</strong></div>
          </div>
        )}
        {r.state !== 'done' && r.state !== 'active' && (
          <div class="gx-techd__block">
            <div class="gx-kv"><span>{t('Cost')}</span><strong class={emp.xp < r.def.xp ? 'gx-neg' : ''}>{num(r.def.xp)} XP</strong></div>
            <div class="gx-kv"><span>{t('Time needed')}</span><strong>{t('{n} days', { n: r.def.days })}</strong></div>
            {r.def.resources && <ResourceList need={r.def.resources} have={emp.resources} />}
          </div>
        )}
        {r.def.requires.length > 0 && (
          <div class="gx-techd__needs">
            <span class="gx-label">{t('Needs first')}</span>
            <div class="gx-techd__chips">
              {r.def.requires.map((id) => {
                const req = all.find((x) => x.def.id === id);
                if (!req) return null;
                return (
                  <button key={id} type="button" class={`gx-chip${req.state === 'done' ? ' is-done' : ''}`} onClick={() => (empTechSel.value = id)}>
                    <Icon id={req.state === 'done' ? 'check' : 'lock'} size={11} /> {tr(req.def.name)}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {opens.length > 0 && (
          <div class="gx-techd__needs">
            <span class="gx-label">{t('Unlocks')}</span>
            <ul class="gx-emp-tt__opens">{opens.map((o) => <li key={o}><Icon id="chevron" size={11} />{o}</li>)}</ul>
          </div>
        )}
        {r.state !== 'done' && r.state !== 'active' && (
          <div class="gx-emp-act">
            {!r.canStart && r.reason && <span class="gx-emp-why">{tr(r.reason)}</span>}
            <button type="button" class="gx-btn is-primary" disabled={!r.canStart} onClick={() => app.empireAct((s) => app.sim.empire.startResearch(s, r.def.id))}><Icon id="flask" size={14} />{t('Research')}</button>
          </div>
        )}
      </article>
      <TreeSummary ctx={ctx} />
    </>
  );
}

/** Below the detail: what we can see and reach now, and a link to the money upgrades. */
function TreeSummary({ ctx }: { ctx: EmpireCtx }) {
  const { econ } = ctx;
  return (
    <div class="gx-emp-tt__sum">
      <div class="gx-kv"><span><Icon id="eye" size={12} /> {t('Telescope')}</span><strong>{tr(econ.telescope.name)}</strong></div>
      <div class="gx-kv"><span><Icon id="rocket" size={12} /> {t('Rocket')}</span><strong>{tr(econ.rocket.name)}</strong></div>
      <p class="gx-dim">{t('Buildings (houses, factories, labs, mines, army) are bought with money under Upgrades.')} <button type="button" class="gx-link" onClick={() => openUpgrades('economy')}>{t('Upgrades')}</button></p>
    </div>
  );
}
