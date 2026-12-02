/**
 * Empire mode: every ship under way drawn on the 3D map — a dashed line from Earth to where it is going and a
 * dot that shows how far it got. Positioned straight from the renderer's label anchors every animation frame.
 */
import { useEffect, useRef } from 'preact/hooks';
import type { LabelAnchor } from '@/render/api';
import { useApp } from '../ctx';

const HOME = 'sol:earth';
const NS = 'http://www.w3.org/2000/svg';

export function EmpireFlights() {
  const app = useApp();
  const host = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = host.current;
    if (!svg) return;
    const nodes = new Map<string, { g: SVGGElement; line: SVGLineElement; ship: SVGCircleElement; end: SVGCircleElement }>();
    let raf = 0;
    const loop = (): void => {
      raf = requestAnimationFrame(loop);
      const emp = app.state?.empire;
      // Every ship as (where it goes, how far from Earth it is 0..1): missions, then cargo ships of mining outposts.
      const ships: { key: string; kind: string; target: string; at: number }[] = [];
      if (emp) {
        for (const m of emp.missions) ships.push({ key: `m${m.id}`, kind: m.kind, target: m.target, at: (emp.day - m.departDay) / Math.max(1, m.arriveDay - m.departDay) });
        for (const [id, pl] of Object.entries(emp.planets)) {
          const mi = (pl as { mining?: { leg: 'out' | 'back'; legStart: number; legEnd: number } }).mining;
          if (!mi) continue;
          const f = (emp.day - mi.legStart) / Math.max(1, mi.legEnd - mi.legStart);
          ships.push({ key: `c${id}`, kind: 'cargo', target: id, at: mi.leg === 'out' ? f : 1 - f });
        }
      }
      const live = new Set<string>();
      if (ships.length) {
        const w = svg.clientWidth, h = svg.clientHeight;
        const byId = new Map<string, LabelAnchor>();
        for (const l of app.renderer.getLabels()) byId.set(l.id, l);
        const onScreen = (l: LabelAnchor | undefined): l is LabelAnchor => !!l && (l.visible || (l.x > -40 && l.x < w + 40 && l.y > -40 && l.y < h + 40 && (l.x !== 0 || l.y !== 0)));
        const from = byId.get(HOME);
        for (const m of ships) {
          const to = byId.get(m.target);
          // The target may be off screen: the line then runs to the edge, which still shows the direction.
          const far = (l: LabelAnchor | undefined): l is LabelAnchor => !!l && (l.x !== 0 || l.y !== 0) && Math.abs(l.x) < 20 * w && Math.abs(l.y) < 20 * h;
          if (!onScreen(from) || !far(to)) continue;
          live.add(m.key);
          let n = nodes.get(m.key);
          if (!n) {
            const g = document.createElementNS(NS, 'g');
            g.setAttribute('class', `is-${m.kind}`);
            const line = document.createElementNS(NS, 'line');
            line.setAttribute('class', `is-${m.kind}`);
            const end = document.createElementNS(NS, 'circle');
            end.setAttribute('class', `is-${m.kind}`);
            end.setAttribute('r', '4');
            end.setAttribute('fill-opacity', '0.25');
            const ship = document.createElementNS(NS, 'circle');
            ship.setAttribute('class', `is-${m.kind} is-ship`);
            ship.setAttribute('r', '5');
            g.append(line, end, ship);
            svg.append(g);
            n = { g, line, ship, end };
            nodes.set(m.key, n);
          }
          // Close worlds (Earth and the Moon seen from far away) overlap: stretch the line so it can be seen.
          let tx = to.x, ty = to.y;
          const dx = tx - from.x, dy = ty - from.y, d = Math.hypot(dx, dy);
          if (d < 60) {
            const ux = d > 0.5 ? dx / d : 0.7071, uy = d > 0.5 ? dy / d : -0.7071;
            tx = from.x + ux * 60; ty = from.y + uy * 60;
          }
          const p = Math.max(0, Math.min(1, m.at));
          n.line.setAttribute('x1', from.x.toFixed(1));
          n.line.setAttribute('y1', from.y.toFixed(1));
          n.line.setAttribute('x2', tx.toFixed(1));
          n.line.setAttribute('y2', ty.toFixed(1));
          n.end.setAttribute('cx', tx.toFixed(1));
          n.end.setAttribute('cy', ty.toFixed(1));
          n.ship.setAttribute('cx', (from.x + (tx - from.x) * p).toFixed(1));
          n.ship.setAttribute('cy', (from.y + (ty - from.y) * p).toFixed(1));
        }
      }
      for (const [id, n] of nodes) if (!live.has(id)) { n.g.remove(); nodes.delete(id); }
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); svg.textContent = ''; };
  }, [app]);

  return <svg ref={host} class="gx-flights" aria-hidden="true" />;
}
