/** Galaxy map chrome (Phase 7): system labels from the renderer and the hover tooltip. Shown only in galaxy mode. */
import { useEffect, useRef } from 'preact/hooks';
import { GALAXY_FLAG_ACCESSIBLE, GALAXY_FLAG_CIV, GALAXY_FLAG_HOME, GALAXY_FLAG_LIFE, GALAXY_FLAG_PLAYER_COLONY, GALAXY_FLAG_RUINS, type GalaxyKnowledge } from '@/sim/types';
import { useApp } from '../ctx';
import { GALAXY_KNOW_LABEL, ly } from '../galaxy/common';

/** Positions DOM nodes straight from `renderer.getGalaxyLabels()` every animation frame (the renderer declutters). */
export function GalaxyLabels() {
  const app = useApp();
  const show = app.settings.value.showLabels;
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || !show) return;
    const nodes = new Map<string, HTMLSpanElement>();
    let raf = 0;
    const loop = (): void => {
      raf = requestAnimationFrame(loop);
      const labels = app.renderer.getGalaxyLabels();
      const live = new Set<string>();
      const origin = el.getBoundingClientRect();
      const glass: [number, number, number, number][] = [];
      for (const g of document.querySelectorAll<HTMLElement>('.gx-glass')) {
        // Only panels that are actually shown occlude labels (closed popovers stay in the DOM, hidden).
        if (g.closest('[aria-hidden="true"]')) continue;
        const cs = getComputedStyle(g);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
        const r = g.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) glass.push([r.left - origin.left, r.top - origin.top, r.right - origin.left, r.bottom - origin.top]);
      }
      for (const l of labels) {
        live.add(l.id);
        let node = nodes.get(l.id);
        if (!node) {
          node = document.createElement('span');
          node.className = 'gx-bodylabel is-galaxy';
          node.dataset.system = l.id;
          node.textContent = l.name;
          el.append(node);
          nodes.set(l.id, node);
        }
        const x = Math.round(l.x + 8), y = Math.round(l.y - 6);
        const under = glass.some((t) => x < t[2] && x + 80 > t[0] && y - 12 < t[3] && y > t[1]);
        if (!l.visible || l.emphasis <= 0.01 || under) {
          if (node.style.display !== 'none') node.style.display = 'none';
          continue;
        }
        if (node.style.display === 'none') node.style.display = '';
        node.style.opacity = Math.min(1, l.emphasis).toFixed(2);
        node.style.transform = `translate3d(${x}px, ${y}px, 0) translateY(-100%)`;
      }
      for (const [id, n] of nodes) if (!live.has(id)) { n.remove(); nodes.delete(id); }
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); el.textContent = ''; };
  }, [show, app]);
  return <div ref={host} class="gx-labels is-galaxy" aria-hidden="true" />;
}

/** Name, distance, knowledge and what is known there, for the star under the pointer. */
export function GalaxyTooltip() {
  const app = useApp();
  const h = app.galaxyHover.value;
  const map = app.galaxyMap.value;
  if (!h || !map) return null;
  const i = map.ids.indexOf(h.id);
  if (i < 0) return null;
  const d = Math.hypot(map.positions[3 * i], map.positions[3 * i + 1], map.positions[3 * i + 2]);
  const f = map.flags[i];
  const what = [
    f & GALAXY_FLAG_HOME ? 'home' : '', f & GALAXY_FLAG_PLAYER_COLONY ? 'our colony' : '', f & GALAXY_FLAG_CIV ? 'civilization' : '',
    f & GALAXY_FLAG_RUINS ? 'ruins' : '', f & GALAXY_FLAG_LIFE && !(f & GALAXY_FLAG_CIV) ? 'life' : '', f & GALAXY_FLAG_ACCESSIBLE ? 'in reach' : '',
  ].filter(Boolean);
  const flip = h.x > (app.renderer.canvas.clientWidth || 1280) - 260;
  return (
    <div class="gx-maptip gx-glass gx-galtip" role="status" data-system={h.id} style={{ transform: `translate3d(${Math.round(h.x + (flip ? -14 : 14))}px, ${Math.round(h.y + 16)}px, 0)${flip ? ' translateX(-100%)' : ''}` }}>
      <strong>{map.names[i]}</strong>
      <span>{f & GALAXY_FLAG_HOME ? 'Home' : ly(d)} · {GALAXY_KNOW_LABEL[map.knowledge[i] as GalaxyKnowledge]}</span>
      {what.length > 0 && <span>{what.join(' · ')}</span>}
    </div>
  );
}
