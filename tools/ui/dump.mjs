// Prints sample view models from the simulation (development aid for the UI).
import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', cacheDir: 'node_modules/.vite-ui-dump', logLevel: 'error' });
const { sim } = await server.ssrLoadModule('/src/sim/index.ts');
const s = sim.createGame({ scenarioId: 'modern' });
const civ = sim.playerCiv(s);
console.log(JSON.stringify(sim.clock(s, 2)));
console.log(JSON.stringify({ ...civ, upgrades: Object.keys(civ.upgrades).length, research: { ...civ.research, completed: civ.research.completed.length } }, null, 0));
const uv = sim.upgradeViews(s, civ.id);
console.log(JSON.stringify(uv.slice(0, 2), null, 1));
console.log(uv.map((u) => `${u.def.category}/${u.def.id}/${u.def.icon} L${u.level}/${u.levelCap}/${u.def.maxLevel} ${u.canStart} ${u.lockedReason}`).join('\n'));
const tv = sim.techViews(s, civ.id);
console.log(tv.map((t) => `${t.def.id}/${t.def.domain}/${t.def.era}/${t.def.icon} ${t.status} ${t.progress.toFixed(2)} eta=${t.etaYears} miss=${t.missing} unl=${JSON.stringify(t.unlocks)} eff=${t.effects.map((e) => e.label + ' ' + e.valueText + (e.good ? '' : '!')).join('; ')}`).join('\n'));
console.log(JSON.stringify(s.log.slice(-3), null, 1), s.log.length, s.history.ages.length);
const ev = sim.advance(s, 30);
console.log(JSON.stringify(ev.slice(0, 6), null, 1));
console.log(JSON.stringify(sim.bodyInfo(s, 'sol:earth'), null, 0));
console.log(sim.system(s, 'sol').bodies.map((b) => b.id + ':' + b.kind + ':' + b.class).join(' '), JSON.stringify(sim.system(s,'sol').star));
console.log(JSON.stringify(sim.scenarios, null, 0));
for (const id of ['prehistoric', 'civilization', 'future']) { const g = sim.createGame({ scenarioId: id }); console.log(id, JSON.stringify(sim.clock(g, 2)), g.history.ages.length, g.log.length); }
await server.close();
