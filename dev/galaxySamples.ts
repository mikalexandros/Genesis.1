/**
 * Phase 7 harness data: a synthetic GalaxyMapView (the contract shape of `sim.galaxyMap`) — Sol, a handful of named
 * nearby stars and ~3,000 seeded systems within 300 ly with a realistic spectral mix, plus territories, the player's
 * range, routes and an event. Only for dev/engine.html?galaxy=demo and the render tools; the game uses the sim.
 */
import {
  GALAXY_FLAG_ACCESSIBLE, GALAXY_FLAG_CATALOG, GALAXY_FLAG_CIV, GALAXY_FLAG_EVENT, GALAXY_FLAG_HOME, GALAXY_FLAG_LIFE,
  GALAXY_FLAG_MISSION_TARGET, GALAXY_FLAG_PLANETS_KNOWN, GALAXY_FLAG_PLAYER_COLONY, GALAXY_FLAG_RUINS, GALAXY_FLAG_VISITED,
  GALAXY_FLAG_ALIEN_TERRITORY, type GalaxyMapView,
} from '@/sim/types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Spectral classes: share of listed systems, absolute magnitude range, linear RGB. */
const CLASSES: { cls: string; share: number; mag: [number, number]; color: [number, number, number] }[] = [
  { cls: 'B', share: 0.004, mag: [-2.5, 0.2], color: [0.55, 0.68, 1.0] },
  { cls: 'A', share: 0.012, mag: [0.6, 2.4], color: [0.75, 0.83, 1.0] },
  { cls: 'F', share: 0.035, mag: [2.4, 4.0], color: [1.0, 0.96, 0.9] },
  { cls: 'G', share: 0.075, mag: [4.0, 5.8], color: [1.0, 0.88, 0.68] },
  { cls: 'K', share: 0.12, mag: [5.8, 8.5], color: [1.0, 0.7, 0.42] },
  { cls: 'M', share: 0.7, mag: [8.5, 15.5], color: [1.0, 0.48, 0.24] },
  { cls: 'D', share: 0.05, mag: [10.5, 14.5], color: [0.82, 0.88, 1.0] },
  { cls: 'gK', share: 0.004, mag: [-0.8, 1.2], color: [1.0, 0.66, 0.36] },
];

/** Real nearby stars (approximate galactic-frame offsets, ly), coloured as above. */
const NAMED: { id: string; name: string; p: [number, number, number]; cls: string; mag: number; flags: number }[] = [
  { id: 'alpha-centauri', name: 'Alpha Centauri', p: [3.13, -0.05, -3.05], cls: 'G', mag: 4.4, flags: GALAXY_FLAG_PLAYER_COLONY | GALAXY_FLAG_VISITED | GALAXY_FLAG_PLANETS_KNOWN },
  { id: 'barnards-star', name: "Barnard's Star", p: [2.9, 1.4, 4.9], cls: 'M', mag: 13.2, flags: GALAXY_FLAG_PLANETS_KNOWN | GALAXY_FLAG_MISSION_TARGET },
  { id: 'wolf-359', name: 'Wolf 359', p: [-1.9, 6.5, -3.9], cls: 'M', mag: 16.6, flags: 0 },
  { id: 'sirius', name: 'Sirius', p: [-5.8, -1.2, -5.8], cls: 'A', mag: 1.42, flags: GALAXY_FLAG_PLANETS_KNOWN },
  { id: 'epsilon-eridani', name: 'Epsilon Eridani', p: [-6.4, -7.9, -2.1], cls: 'K', mag: 6.2, flags: GALAXY_FLAG_PLANETS_KNOWN | GALAXY_FLAG_LIFE },
  { id: 'tau-ceti', name: 'Tau Ceti', p: [-2.6, -11.5, 0.6], cls: 'G', mag: 5.7, flags: GALAXY_FLAG_PLANETS_KNOWN | GALAXY_FLAG_RUINS },
  { id: '61-cygni', name: '61 Cygni', p: [1.5, -0.6, 11.3], cls: 'K', mag: 7.5, flags: GALAXY_FLAG_PLANETS_KNOWN | GALAXY_FLAG_CIV | GALAXY_FLAG_LIFE },
  { id: 'procyon', name: 'Procyon', p: [-9.8, 2.6, -5.8], cls: 'F', mag: 2.66, flags: GALAXY_FLAG_PLANETS_KNOWN },
  { id: 'altair', name: 'Altair', p: [12.9, -1.6, 9.7], cls: 'A', mag: 2.2, flags: 0 },
  { id: 'vega', name: 'Vega', p: [3.5, 7.9, 23.6], cls: 'A', mag: 0.58, flags: 0 },
  { id: 'arcturus', name: 'Arcturus', p: [5.3, 34.7, 7.0], cls: 'gK', mag: -0.3, flags: 0 },
  { id: 'gliese-581', name: 'Gliese 581', p: [17.3, 7.9, -1.5], cls: 'M', mag: 11.6, flags: GALAXY_FLAG_PLANETS_KNOWN | GALAXY_FLAG_LIFE },
  { id: 'kepler-442', name: 'Kepler-442', p: [-118, 32, 1180], cls: 'K', mag: 6.3, flags: 0 },
  { id: 'rigel', name: 'Rigel', p: [-700, -240, -420], cls: 'B', mag: -7.8, flags: 0 },
  { id: 'betelgeuse', name: 'Betelgeuse', p: [-540, -100, -10], cls: 'gK', mag: -5.8, flags: GALAXY_FLAG_EVENT },
];

export function makeDemoGalaxyMap(count = 3000, seed = 7): GalaxyMapView {
  const rand = mulberry32(seed);
  const n = count;
  const ids: string[] = [], names: string[] = [];
  const positions = new Float32Array(n * 3), colors = new Float32Array(n * 3), absMag = new Float32Array(n);
  const knowledge = new Uint8Array(n), flags = new Uint16Array(n);
  const put = (i: number, id: string, name: string, p: [number, number, number], cls: string, mag: number, f: number, k: number): void => {
    const c = CLASSES.find((x) => x.cls === cls)!;
    ids[i] = id;
    names[i] = name;
    positions.set(p, i * 3);
    colors.set(c.color, i * 3);
    absMag[i] = mag;
    flags[i] = f;
    knowledge[i] = k;
  };
  put(0, 'sol', 'Sol', [0, 0, 0], 'G', 4.83, GALAXY_FLAG_HOME | GALAXY_FLAG_CATALOG | GALAXY_FLAG_PLANETS_KNOWN | GALAXY_FLAG_VISITED | GALAXY_FLAG_ACCESSIBLE, 3);
  NAMED.forEach((s, j) => {
    const d = Math.hypot(...s.p);
    put(j + 1, s.id, s.name, s.p, s.cls, s.mag, s.flags | GALAXY_FLAG_CATALOG | (d < 12 ? GALAXY_FLAG_ACCESSIBLE : 0) | (d < 14 && d > 9 ? GALAXY_FLAG_ALIEN_TERRITORY : 0), s.flags & GALAXY_FLAG_PLANETS_KNOWN ? 2 : 1);
  });
  const cum: number[] = [];
  CLASSES.reduce((a, c) => (cum.push(a + c.share), a + c.share), 0);
  for (let i = NAMED.length + 1; i < n; i++) {
    // Uniform density in a 300 ly ball, flattened slightly toward the disc (scale height ~ 900 ly ⇒ mild).
    let x = 0, y = 0, z = 0;
    for (;;) {
      x = rand() * 2 - 1; y = rand() * 2 - 1; z = rand() * 2 - 1;
      if (x * x + y * y + z * z <= 1 && rand() < Math.exp(-Math.abs(y) * 0.35)) break;
    }
    const r = 300;
    const u = rand() * cum[cum.length - 1]!;
    const c = CLASSES[cum.findIndex((v) => u <= v)] ?? CLASSES[5]!;
    const mag = c.mag[0] + (c.mag[1] - c.mag[0]) * rand();
    const d = Math.hypot(x, y, z) * r;
    const k = d < 25 ? 2 : d < 80 && mag < 8 ? 1 : 0;
    let f = d < 12 ? GALAXY_FLAG_ACCESSIBLE : 0;
    if (rand() < 0.002) f |= GALAXY_FLAG_LIFE;
    put(i, `gx-${i}`, `${c.cls === 'gK' ? 'HD' : 'GJ'} ${1000 + i}`, [x * r, y * r, z * r], c.cls, mag, f, k);
  }
  // A far advanced civilization with a large sphere, and a ruin world.
  flags[60] |= GALAXY_FLAG_CIV;
  knowledge[60] = 2;
  names[60] = 'Vaelor';
  flags[61] |= GALAXY_FLAG_RUINS;
  knowledge[61] = 2;
  const p60: [number, number, number] = [positions[180]!, positions[181]!, positions[182]!];
  const cyg = NAMED.findIndex((s) => s.id === '61-cygni') + 1;
  const pc: [number, number, number] = [positions[cyg * 3]!, positions[cyg * 3 + 1]!, positions[cyg * 3 + 2]!];
  const cen: [number, number, number] = [positions[3]!, positions[4]!, positions[5]!];
  const betel = NAMED.findIndex((s) => s.id === 'betelgeuse') + 1;
  return {
    info: {
      name: 'Milky Way', solRadiusLy: 26_000, armName: 'Orion Spur', coreDirection: [-1, 0, 0], radiusLy: 300,
      systemCount: n, starsPerSystem: 12,
    },
    revision: 1,
    count: n,
    ids, names, positions, colors, absMag, knowledge, flags,
    territories: [
      { owner: 'player', alienCivId: null, name: 'Terran space', centerLy: [1.6, 0, -1.5], radiusLy: 6, systemIds: ['sol', 'alpha-centauri'], color: [0.3, 0.75, 1.0], tension: 0, estimated: false },
      { owner: 'alien', alienCivId: 'alien:poxo', name: 'Poxo', centerLy: pc, radiusLy: 5.5, systemIds: ['61-cygni'], color: [1.0, 0.38, 0.62], tension: 0.35, estimated: false },
      { owner: 'alien', alienCivId: 'alien:vaelor', name: 'Vaelor Hegemony', centerLy: p60, radiusLy: 38, systemIds: [ids[60]!], color: [0.72, 0.5, 1.0], tension: 0.1, estimated: true },
    ],
    playerRange: {
      tierId: 'fusion-pulse', speedC: 0.05, rangeLy: 12, accessibleCount: 9,
      bases: [{ systemId: 'sol', centerLy: [0, 0, 0] }, { systemId: 'alpha-centauri', centerLy: cen }],
    },
    routes: [
      { missionId: 1, owner: 'player', alienCivId: null, fromSystemId: 'sol', toSystemId: 'barnards-star', progress: 0.42, kind: 'survey', arriveAge: 0 },
      { missionId: 2, owner: 'player', alienCivId: null, fromSystemId: 'alpha-centauri', toSystemId: 'epsilon-eridani', progress: 0.15, kind: 'colony', arriveAge: 0 },
      { missionId: null, owner: 'alien', alienCivId: 'alien:poxo', fromSystemId: '61-cygni', toSystemId: 'vega', progress: 0.6, kind: 'colony', arriveAge: 0 },
    ],
    events: [
      { eventId: 1, kind: 'supernova', centerLy: [positions[betel * 3]!, positions[betel * 3 + 1]!, positions[betel * 3 + 2]!], radiusLy: 60, status: 'active' },
    ],
  };
}
