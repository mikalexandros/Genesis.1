/**
 * Technology: the whole tree at a glance (era columns, prerequisite links, status colours), a
 * detail pane for the selected technology, the current project and the research queue.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatDuration, formatNumber, formatPercent } from '@/core/format';
import type { EraDef, TechDef, TechDomain, TechId, TechView } from '@/sim/types';
import { Bar, EffectList, PanelHeader, Section } from '../common';
import { techFocus, useApp, useGame } from '../ctx';
import { Icon } from '../icons';

const DOMAIN: Record<TechDomain, string> = { science: 'Science', industry: 'Industry', society: 'Society', military: 'Military', space: 'Space', advanced: 'Advanced' };
const DOMAINS = Object.keys(DOMAIN) as TechDomain[];
const STATUS: Record<TechView['status'], string> = { completed: 'Discovered', active: 'In research', available: 'Available', locked: 'Locked' };

/* ------------------------------------------------------------------ layout */

const NODE_W = 172;
const NODE_H = 44;
const COL_W = 204;
const ROW_H = 56;
const ERA_GAP = 30;
const HEAD_H = 40;
const PAD = 14;

interface Layout {
  pos: Map<TechId, { x: number; y: number }>;
  eras: { era: EraDef; x: number; width: number; count: number }[];
  links: { from: TechId; to: TechId; d: string }[];
  width: number;
  height: number;
}

/**
 * Era bands from left to right; inside a band, a technology sits one column to the right of its
 * latest prerequisite from the same era. Rows follow the average row of the prerequisites, so
 * most links run roughly level.
 */
function layoutTree(techs: readonly TechDef[], eras: readonly EraDef[]): Layout {
  const byId = new Map(techs.map((t) => [t.id, t]));
  const depth = new Map<TechId, number>();
  const row = new Map<TechId, number>();
  const col = new Map<TechId, number>();
  const bands: Layout['eras'] = [];

  // Columns per era and the tallest column decide the canvas.
  const columnsOf = eras.map((era) => {
    const columns: TechDef[][] = [];
    for (const t of techs) {
      if (t.era !== era.id) continue;
      let d = 0;
      for (const r of t.requires) if (byId.get(r)?.era === era.id) d = Math.max(d, (depth.get(r) ?? 0) + 1);
      depth.set(t.id, d);
      (columns[d] ??= []).push(t);
    }
    return columns;
  });
  const rows = Math.max(1, ...columnsOf.flatMap((columns) => columns.map((c) => c.length)));
  const middle = (rows - 1) / 2;

  let column = 0;
  let x = PAD;
  eras.forEach((era, e) => {
    const columns = columnsOf[e];
    const startX = x;
    for (const members of columns) {
      const wanted = members.map((t, i) => {
        const parents = t.requires.map((r) => row.get(r)).filter((v): v is number => v !== undefined);
        // Half-way between the prerequisites and the middle of the canvas, so the tree does not drift to one edge.
        return { t, i, want: parents.length ? 0.5 * (parents.reduce((a, b) => a + b, 0) / parents.length + middle) : middle };
      }).sort((a, b) => a.want - b.want || a.i - b.i);
      // Greedy placement at the wanted row, then squeeze back into the canvas from the bottom.
      const placed: number[] = [];
      wanted.forEach((w, i) => { placed[i] = Math.max(Math.round(w.want), i === 0 ? 0 : placed[i - 1] + 1); });
      for (let i = wanted.length - 1; i >= 0; i--) placed[i] = Math.min(placed[i], rows - 1 - (wanted.length - 1 - i));
      wanted.forEach((w, i) => { row.set(w.t.id, placed[i]); col.set(w.t.id, column); });
      column++;
      x += COL_W;
    }
    if (columns.length) {
      bands.push({ era, x: startX - PAD / 2, width: x - startX + PAD / 2 - (COL_W - NODE_W) + PAD / 2, count: columns.reduce((n, c) => n + c.length, 0) });
      x += ERA_GAP;
    }
  });

  const pos = new Map<TechId, { x: number; y: number }>();
  // x of a column: walk the bands again so that era gaps are included.
  const columnX: number[] = [];
  let cx = PAD;
  columnsOf.forEach((columns) => {
    for (let i = 0; i < columns.length; i++) { columnX.push(cx); cx += COL_W; }
    if (columns.length) cx += ERA_GAP;
  });
  for (const t of techs) pos.set(t.id, { x: columnX[col.get(t.id) ?? 0], y: HEAD_H + PAD + (row.get(t.id) ?? 0) * ROW_H });

  const links: Layout['links'] = [];
  for (const t of techs) {
    const to = pos.get(t.id)!;
    for (const r of t.requires) {
      const from = pos.get(r);
      if (!from) continue;
      const x1 = from.x + NODE_W;
      const y1 = from.y + NODE_H / 2;
      const x2 = to.x;
      const y2 = to.y + NODE_H / 2;
      const bend = Math.max(18, Math.min(70, (x2 - x1) / 2));
      links.push({ from: r, to: t.id, d: `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` });
    }
  }
  return { pos, eras: bands, links, width: cx - ERA_GAP + PAD, height: HEAD_H + PAD * 2 + rows * ROW_H - (ROW_H - NODE_H) };
}

/** Every technology that must be known before `id` can be researched. */
function ancestorsOf(id: TechId, byId: Map<TechId, TechDef>): Set<TechId> {
  const out = new Set<TechId>();
  const visit = (t: TechId): void => {
    for (const r of byId.get(t)?.requires ?? []) {
      if (out.has(r)) continue;
      out.add(r);
      visit(r);
    }
  };
  visit(id);
  return out;
}

/* ------------------------------------------------------------------ tree */

function Tree(props: {
  techs: TechView[];
  eras: readonly EraDef[];
  currentEra: string;
  selectedId: TechId | null;
  /** Technology to scroll into view (a link from another panel); null = the current research. */
  reveal: TechId | null;
  domain: TechDomain | null;
  onSelect: (id: TechId) => void;
  onResearch: (id: TechId) => void;
}) {
  const { techs, selectedId } = props;
  const defs = useMemo(() => techs.map((t) => t.def), [techs.length]);
  const layout = useMemo(() => layoutTree(defs, props.eras), [defs, props.eras]);
  const byId = useMemo(() => new Map(defs.map((d) => [d.id, d])), [defs]);
  const status = new Map(techs.map((t) => [t.def.id, t.status]));
  const path = selectedId ? ancestorsOf(selectedId, byId) : new Set<TechId>();
  if (selectedId) path.add(selectedId);

  const view = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean; id: number } | null>(null);

  // Open on a linked technology, else the current research (or the first thing that can be researched).
  useEffect(() => {
    const el = view.current;
    const focus = (props.reveal ? techs.find((t) => t.def.id === props.reveal) : undefined)
      ?? techs.find((t) => t.status === 'active') ?? techs.find((t) => t.status === 'available');
    const p = focus && layout.pos.get(focus.def.id);
    if (el && p) {
      el.scrollLeft = Math.max(0, p.x - el.clientWidth * 0.35);
      el.scrollTop = Math.max(0, p.y - el.clientHeight * 0.45);
    }
  }, [props.reveal]);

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
      // The click that ends a pan must not select what happens to be under the pointer.
      const swallow = (ev: Event): void => { ev.stopPropagation(); ev.preventDefault(); };
      el.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 0);
    }
    drag.current = null;
  };
  // The tree is a timeline: a plain mouse wheel moves along it (Shift or a trackpad's sideways
  // gesture keep their native meaning). Registered by hand because the handler must not be passive.
  useEffect(() => {
    const el = view.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent): void => {
      if (e.shiftKey || e.ctrlKey || e.deltaX !== 0 || e.deltaY === 0) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div
      class="gx-tt__view" ref={view} role="group" aria-label="Technology tree"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
    >
      <div class="gx-tt__canvas" style={{ width: `${layout.width}px`, height: `${layout.height}px` }}>
        {layout.eras.map((band) => (
          <div key={band.era.id} class={`gx-tt__era${band.era.id === props.currentEra ? ' is-now' : ''}`} style={{ left: `${band.x}px`, width: `${band.width}px` }}>
            <span class="gx-tt__eraname">{band.era.name}</span>
            <span class="gx-dim">{band.count}</span>
          </div>
        ))}
        <svg class={`gx-tt__links${props.domain ? ' is-filtered' : ''}`} width={layout.width} height={layout.height} aria-hidden="true">
          {layout.links.map((l) => {
            const from = status.get(l.from);
            const to = status.get(l.to);
            const kind = to === 'completed' ? 'is-done' : from === 'completed' ? 'is-open' : 'is-locked';
            const onPath = path.has(l.to) && path.has(l.from);
            return <path key={`${l.from}>${l.to}`} d={l.d} class={`${kind}${onPath ? ' is-path' : ''}`} />;
          })}
        </svg>
        {techs.map((t) => {
          const p = layout.pos.get(t.def.id)!;
          const dim = props.domain !== null && t.def.domain !== props.domain;
          const selected = t.def.id === selectedId;
          return (
            <div
              key={t.def.id} data-tech={t.def.id}
              class={`gx-tech gx-node is-${t.status} is-${t.def.domain}${t.def.major ? ' is-major' : ''}${selected ? ' is-selected' : ''}${dim ? ' is-dim' : ''}${path.has(t.def.id) && !selected ? ' is-path' : ''}`}
              style={{ left: `${p.x}px`, top: `${p.y}px` }}
            >
              <button type="button" class="gx-node__main" aria-pressed={selected} aria-label={`${t.def.name} — ${STATUS[t.status]}`} title={t.def.description} onClick={() => props.onSelect(t.def.id)}>
                <span class="gx-node__icon"><Icon id={t.status === 'completed' ? 'check' : t.status === 'locked' ? 'lock' : t.def.icon} size={14} /></span>
                <span class="gx-node__name">{t.def.name}</span>
                {t.queuePosition !== null && <span class="gx-node__queue" title={`Queued, position ${t.queuePosition + 1}`}>{t.queuePosition + 1}</span>}
              </button>
              {t.status === 'available' && (
                <button type="button" class="gx-btn is-primary gx-node__go" aria-label={`Research ${t.def.name}`} title={`Research ${t.def.name} now`} onClick={() => props.onResearch(t.def.id)}>
                  <Icon id="play" size={11} />
                </button>
              )}
              {t.progress > 0 && t.status !== 'completed' && <i class="gx-node__progress" style={{ width: `${Math.max(2, t.progress * 100)}%` }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ side pane */

function Detail(props: {
  t: TechView;
  eraName: string;
  nameOf: (id: TechId) => string;
  needs: TechView[];
  rate: number;
  onSelect: (id: TechId) => void;
  onResearch: (id: TechId) => void;
  onQueue: (id: TechId) => void;
  onUnqueue: (id: TechId) => void;
}) {
  const { t } = props;
  const queued = t.queuePosition !== null;
  // Everything still to be researched before this one, plus the technology itself.
  const pathCost = props.needs.reduce((sum, n) => sum + n.def.cost * (1 - n.progress), 0) + t.def.cost * (1 - t.progress);
  return (
    <article class={`gx-techd is-${t.status}`} data-detail={t.def.id}>
      <div class="gx-tech__head">
        <span class="gx-tech__icon"><Icon id={t.def.icon} size={17} /></span>
        <div class="gx-tech__title">
          <h3>{t.def.name}</h3>
          <span class="gx-dim">{DOMAIN[t.def.domain]} · {props.eraName}{t.def.advancesEra ? ' · era breakthrough' : t.def.major ? ' · major' : ''}</span>
        </div>
        <span class={`gx-techd__status is-${t.status}`}>{STATUS[t.status]}</span>
      </div>
      <p class="gx-tech__desc">{t.def.description}</p>

      {t.status !== 'completed' && (
        <div class="gx-tech__progress">
          {(t.status === 'active' || t.progress > 0) && <Bar value={t.progress} tone={t.status === 'active' ? 'grad' : undefined} tall={t.status === 'active'} label={`${t.def.name} progress`} />}
          <div class="gx-kv"><span>Cost</span><strong>{formatNumber(t.def.cost, 'short')} research pts</strong></div>
          <div class="gx-kv"><span>Progress</span><strong>{formatPercent(t.progress, { digits: 3 })}</strong></div>
          {t.status !== 'locked' ? (
            <div class="gx-kv">
              <span>{t.status === 'active' ? 'Time left' : 'Time needed'}</span>
              <strong>{t.etaYears !== null ? formatDuration(t.etaYears) : 'No research flowing'}</strong>
            </div>
          ) : (
            <div class="gx-kv">
              <span>At today's research rate, with the {props.needs.length} {props.needs.length === 1 ? 'discovery' : 'discoveries'} it still needs</span>
              <strong>{props.rate > 0 ? `about ${formatDuration(pathCost / props.rate)}` : '—'}</strong>
            </div>
          )}
        </div>
      )}

      {t.missing.length > 0 && (
        <div class="gx-techd__needs">
          <span class="gx-tech__missing"><Icon id="lock" size={13} />Requires</span>
          <div class="gx-techd__chips">
            {t.missing.map((id) => <button key={id} type="button" class="gx-chip" onClick={() => props.onSelect(id)}>{props.nameOf(id)}</button>)}
          </div>
        </div>
      )}

      <div class="gx-techd__block">
        <span class="gx-label">{t.status === 'completed' ? 'Effects in force' : 'Effects when discovered'}</span>
        <EffectList effects={t.effects} />
      </div>
      {t.unlocks.length > 0 && (
        <div class="gx-techd__block">
          <span class="gx-label">Unlocks</span>
          <ul class="gx-unlocks">
            {t.unlocks.map((u, i) => <li key={i}><Icon id="chevron" size={11} /><span>{u}</span></li>)}
          </ul>
        </div>
      )}

      {t.status !== 'completed' && (
        <div class="gx-techd__actions">
          {t.status === 'available' && <button type="button" class="gx-btn is-primary" onClick={() => props.onResearch(t.def.id)}>Research now</button>}
          {t.status !== 'active' && !queued && <button type="button" class="gx-btn" onClick={() => props.onQueue(t.def.id)}><Icon id="plus" size={13} />Add to queue</button>}
          {queued && <button type="button" class="gx-btn" onClick={() => props.onUnqueue(t.def.id)}>Remove from queue</button>}
        </div>
      )}
      {t.status === 'locked' && !queued && <p class="gx-dim gx-hint">Queued while locked, its missing prerequisites are researched first.</p>}
    </article>
  );
}

export function TechnologyPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  const app = useApp();
  const [picked, setPicked] = useState<TechId | null>(() => techFocus.peek());
  const [reveal, setReveal] = useState<TechId | null>(() => techFocus.peek());
  const [domain, setDomain] = useState<TechDomain | null>(null);
  // A link from another panel (e.g. a suitability factor) picks that technology, also while the panel is open.
  const linked = techFocus.value;
  useEffect(() => {
    if (linked === null) return;
    setPicked(linked);
    setReveal(linked);
    techFocus.value = null;
  }, [linked]);
  if (!g) return null;
  const { state, civ } = g;
  const sim = app.sim;
  const techs = sim.techViews(state, civ.id);
  const byId = new Map(techs.map((t) => [t.def.id, t]));
  const eraName = (id: string): string => sim.eras.find((e) => e.id === id)?.name ?? id;
  const nameOf = (id: TechId): string => byId.get(id)?.def.name ?? id;
  const active = techs.find((t) => t.status === 'active');
  const selected = (picked && byId.get(picked)) || active || techs.find((t) => t.status === 'available') || techs[techs.length - 1];
  const queue = civ.research.queue.map((id) => byId.get(id)).filter((t): t is TechView => !!t);
  const done = techs.filter((t) => t.status === 'completed').length;

  const run = (cmd: Parameters<typeof app.dispatch>[0], fallback: string): void => {
    const r = app.dispatch(cmd);
    if (!r.ok) app.pushNotice('error', r.error ?? fallback);
  };
  const research = (id: TechId): void => { setPicked(id); run({ type: 'research.select', civId: civ.id, techId: id }, 'Could not select this technology.'); };
  const setQueue = (ids: TechId[]): void => run({ type: 'research.queue', civId: civ.id, queue: ids }, 'Could not change the research queue.');
  const enqueue = (id: TechId): void => setQueue([...civ.research.queue, id]);
  const unqueue = (id: TechId): void => setQueue(civ.research.queue.filter((q) => q !== id));
  const promote = (i: number): void => {
    const next = [...civ.research.queue];
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    setQueue(next);
  };
  // Undiscovered prerequisites (all the way down) of the selected technology, in catalog order.
  const defs = new Map(techs.map((t) => [t.def.id, t.def]));
  const needIds = selected ? ancestorsOf(selected.def.id, defs) : new Set<TechId>();
  const needs = techs.filter((t) => needIds.has(t.def.id) && t.status !== 'completed');

  return (
    <>
      <PanelHeader icon="flask" kicker={`${formatNumber(civ.derived.researchRate, 'short')} research pts / yr · ${done} of ${techs.length} discovered`} title="Technology" onClose={onClose} />
      <div class="gx-tt">
        <div class="gx-tt__main">
          <div class="gx-tt__bar">
            <div class="gx-tt__filters" role="group" aria-label="Highlight a domain">
              <button type="button" class="gx-chip" aria-pressed={domain === null} onClick={() => setDomain(null)}>All</button>
              {DOMAINS.map((d) => (
                <button key={d} type="button" class={`gx-chip is-${d}`} aria-pressed={domain === d} onClick={() => setDomain(d)}>
                  <i class="gx-tt__dot" />{DOMAIN[d]}
                </button>
              ))}
            </div>
            <ul class="gx-tt__legend" aria-label="Status colours">
              <li class="is-completed">Discovered</li>
              <li class="is-active">In research</li>
              <li class="is-available">Available</li>
              <li class="is-locked">Locked</li>
            </ul>
          </div>
          <Tree techs={techs} eras={sim.eras} currentEra={civ.era} selectedId={selected?.def.id ?? null} reveal={reveal} domain={domain} onSelect={setPicked} onResearch={research} />
          <p class="gx-tt__hint gx-dim">Drag, or turn the wheel, to move along the timeline · select a technology for details · ▶ starts research at once</p>
        </div>

        <aside class="gx-tt__side gx-scroll">
          <Section title="Current research">
            {active ? (
              <button type="button" class="gx-mini gx-tt__current" aria-pressed={selected?.def.id === active.def.id} onClick={() => setPicked(active.def.id)}>
                <span class="gx-mini__icon"><Icon id={active.def.icon} size={16} /></span>
                <div class="gx-mini__body">
                  <div class="gx-kv"><span>{active.def.name}</span><strong>{active.etaYears !== null ? formatDuration(active.etaYears) : '—'}</strong></div>
                  <Bar value={active.progress} tone="grad" label={`${active.def.name} progress`} />
                </div>
              </button>
            ) : (
              <p class="gx-empty">{techs.some((t) => t.status === 'available') ? 'No project selected. The queue is taken up next; with an empty queue, scholars choose for themselves.' : 'Every technology has been discovered.'}</p>
            )}
          </Section>

          <Section title={`Queue · ${queue.length}`} aside={queue.length > 0 ? <button type="button" class="gx-btn is-small is-ghost" onClick={() => setQueue([])}>Clear</button> : undefined}>
            {queue.length === 0 ? (
              <p class="gx-empty">Nothing queued. Add technologies to research them in order after the current project.</p>
            ) : (
              <ol class="gx-queue">
                {queue.map((t, i) => (
                  <li key={t.def.id} class={`is-${t.status}`}>
                    <span class="gx-queue__n">{i + 1}</span>
                    <button type="button" class="gx-queue__name" aria-pressed={selected?.def.id === t.def.id} onClick={() => setPicked(t.def.id)}>
                      <span>{t.def.name}</span>
                      <small class="gx-dim">{t.status === 'locked' ? `needs ${t.missing.map(nameOf).join(', ')} first` : t.etaYears !== null ? formatDuration(t.etaYears) : STATUS[t.status]}</small>
                    </button>
                    <button type="button" class="gx-btn is-small is-ghost is-icon" aria-label={`Move ${t.def.name} up`} disabled={i === 0} onClick={() => promote(i)}><Icon id="chevron" size={12} class="gx-up-arrow" /></button>
                    <button type="button" class="gx-btn is-small is-ghost is-icon" aria-label={`Remove ${t.def.name} from the queue`} onClick={() => unqueue(t.def.id)}><Icon id="close" size={12} /></button>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          {selected && (
            <Section title="Selected">
              <Detail
                t={selected} eraName={eraName(selected.def.era)} nameOf={nameOf} needs={needs} rate={civ.derived.researchRate}
                onSelect={setPicked} onResearch={research} onQueue={enqueue} onUnqueue={unqueue}
              />
            </Section>
          )}
        </aside>
      </div>
    </>
  );
}
