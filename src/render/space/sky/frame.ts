/**
 * Orientation of the galaxy on the sky, and the seeded catalogue of small sky objects.
 *
 * Galactic frame (sim/types.ts): centre at the origin, disc in the XZ plane, +Y = galactic north.
 * Sky frame = the system's ecliptic frame used by every render pass.
 */
import * as THREE from 'three';
import { eclipticDir, mulberry32 } from '../shared';

export interface SkyFrame {
  /** Rotates a sky-frame direction into the galactic frame. */
  galFromSky: THREE.Matrix3;
  skyFromGal: THREE.Matrix3;
  /** Observer position in the galactic frame, thousands of light-years. */
  observerKly: THREE.Vector3;
  /** Unit directions in the sky frame. */
  coreDir: THREE.Vector3;
  northDir: THREE.Vector3;
}

export function makeSkyFrame(seed: number, galacticPositionLy: [number, number, number]): SkyFrame {
  const [px, py, pz] = galacticPositionLy;
  const observerKly = new THREE.Vector3(px / 1000, py / 1000, pz / 1000);

  // Where the galactic north pole and the centre sit in the system's ecliptic frame.
  let north: THREE.Vector3;
  let core: THREE.Vector3;
  const atSol = Math.abs(px - 26_000) < 1 && Math.abs(pz) < 1 && Math.abs(py - 55) < 1;
  if (atSol) {
    // Real sky: north galactic pole at ecliptic (180.0°, +29.8°), centre at (266.8°, −5.5°) —
    // the galactic plane is inclined about 60° to the ecliptic.
    north = eclipticDir(180.02, 29.81);
    core = eclipticDir(266.84, -5.54);
  } else {
    const rand = mulberry32(seed ^ 0x51a7);
    const y = rand() * 2 - 1, a = rand() * Math.PI * 2, s = Math.sqrt(1 - y * y);
    north = new THREE.Vector3(s * Math.cos(a), y, s * Math.sin(a));
    const b = rand() * Math.PI * 2;
    const t1 = new THREE.Vector3(0.31, 0.77, -0.55).cross(north).normalize();
    const t2 = new THREE.Vector3().crossVectors(north, t1);
    core = t1.multiplyScalar(Math.cos(b)).addScaledVector(t2, Math.sin(b));
  }
  core.addScaledVector(north, -core.dot(north)).normalize();
  const west = new THREE.Vector3().crossVectors(core, north);

  // The same triad in the galactic frame: horizontal direction to the centre, north, and their cross product.
  const hLen = Math.hypot(px, pz);
  const h = hLen > 1e-6 ? new THREE.Vector3(-px / hLen, 0, -pz / hLen) : new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const w = new THREE.Vector3().crossVectors(h, up);

  // galFromSky = [h up w] · [core north west]ᵀ
  const G = new THREE.Matrix3().set(h.x, up.x, w.x, h.y, up.y, w.y, h.z, up.z, w.z);
  const St = new THREE.Matrix3().set(core.x, core.y, core.z, north.x, north.y, north.z, west.x, west.y, west.z);
  const galFromSky = new THREE.Matrix3().multiplyMatrices(G, St);
  const skyFromGal = galFromSky.clone().transpose();

  // The true direction to the centre includes the observer's height above the disc.
  const coreDir = observerKly.lengthSq() > 1e-12
    ? observerKly.clone().multiplyScalar(-1).normalize().applyMatrix3(skyFromGal)
    : core.clone();
  return { galFromSky, skyFromGal, observerKly, coreDir, northDir: north.clone() };
}

export const NEBULA_COUNT = 7;
export const GALAXY_COUNT = 9;

export interface SkyObjects {
  /** xyz = sky-frame direction, w = angular radius (radians). */
  nebulaPos: THREE.Vector4[];
  /** rgb = linear HDR colour. */
  nebulaColor: THREE.Vector3[];
  galaxyPos: THREE.Vector4[];
  /** xy = ellipse axis ratio and position angle, z = brightness. */
  galaxyShape: THREE.Vector3[];
}

function galDir(lon: number, lat: number, frame: SkyFrame): THREE.Vector3 {
  // Longitude measured from the direction of the galactic centre.
  const o = frame.observerKly;
  const hl = Math.hypot(o.x, o.z);
  const hx = hl > 1e-6 ? -o.x / hl : 1, hz = hl > 1e-6 ? -o.z / hl : 0;
  const c = Math.cos(lat), cl = Math.cos(lon), sl = Math.sin(lon);
  // (h, w) span the plane; w = h × up.
  const wx = -hz, wz = hx;
  return new THREE.Vector3(c * (cl * hx + sl * wx), Math.sin(lat), c * (cl * hz + sl * wz)).applyMatrix3(frame.skyFromGal).normalize();
}

export function makeSkyObjects(seed: number, frame: SkyFrame): SkyObjects {
  const rand = mulberry32(seed ^ 0x7e11a);
  const DEG = Math.PI / 180;
  const palette: [number, number, number][] = [
    [1.0, 0.22, 0.34], // hydrogen-alpha rose
    [1.0, 0.3, 0.3],
    [0.22, 0.62, 0.8], // doubly ionised oxygen teal
    [0.3, 0.42, 1.0], // reflection blue
    [0.95, 0.3, 0.55],
  ];
  const nebulaPos: THREE.Vector4[] = [];
  const nebulaColor: THREE.Vector3[] = [];
  for (let i = 0; i < NEBULA_COUNT; i++) {
    // Spread around the plane, a little off it so they are not swallowed by the dust lane.
    const lon = ((i + rand()) / NEBULA_COUNT) * Math.PI * 2;
    const lat = (rand() < 0.5 ? -1 : 1) * (2 + rand() * 9) * DEG;
    const d = galDir(lon, lat, frame);
    const radius = (2.2 + rand() * 4.5) * DEG;
    const c = palette[Math.floor(rand() * palette.length)];
    const gain = 0.05 + rand() * 0.07;
    nebulaPos.push(new THREE.Vector4(d.x, d.y, d.z, radius));
    nebulaColor.push(new THREE.Vector3(c[0] * gain, c[1] * gain, c[2] * gain));
  }
  const galaxyPos: THREE.Vector4[] = [];
  const galaxyShape: THREE.Vector3[] = [];
  for (let i = 0; i < GALAXY_COUNT; i++) {
    const lon = rand() * Math.PI * 2;
    const lat = (rand() < 0.5 ? -1 : 1) * (22 + rand() * 60) * DEG;
    const d = galDir(lon, lat, frame);
    const radius = (0.16 + Math.pow(rand(), 2.5) * 0.75) * DEG;
    galaxyPos.push(new THREE.Vector4(d.x, d.y, d.z, radius));
    galaxyShape.push(new THREE.Vector3(0.25 + rand() * 0.6, rand() * Math.PI, 0.1 + rand() * 0.16));
  }
  return { nebulaPos, nebulaColor, galaxyPos, galaxyShape };
}

export { galDir };
