/**
 * Shared spherical conventions. Used by the simulation, the renderer and map overlays —
 * do not re-derive these elsewhere.
 *
 * Body-fixed frame (right-handed, Y up):
 *   +Y  = north pole
 *   lon = 0°, lat = 0°  →  +X
 *   lon = 90° E         →  −Z      (longitude increases eastward, counter-clockwise seen from north)
 *
 * Equirectangular maps:  u = (lon + 180) / 360,  v = (90 − lat) / 180   (v = 0 at the north pole)
 */

export type Vec3 = [number, number, number];

const DEG = Math.PI / 180;

/** Unit direction in the body-fixed frame for a latitude/longitude in degrees. */
export function latLonToDir(latDeg: number, lonDeg: number): Vec3 {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const c = Math.cos(lat);
  return [c * Math.cos(lon), Math.sin(lat), -c * Math.sin(lon)];
}

/** Inverse of latLonToDir. `dir` need not be normalised. */
export function dirToLatLon(dir: Vec3): { latDeg: number; lonDeg: number } {
  const [x, y, z] = dir;
  const len = Math.hypot(x, y, z) || 1;
  return {
    latDeg: Math.asin(Math.max(-1, Math.min(1, y / len))) / DEG,
    lonDeg: Math.atan2(-z, x) / DEG,
  };
}

/** Equirectangular UV for a body-fixed direction. */
export function dirToEquirectUV(dir: Vec3): [number, number] {
  const { latDeg, lonDeg } = dirToLatLon(dir);
  return [(lonDeg + 180) / 360, (90 - latDeg) / 180];
}

/**
 * Spin-axis direction in the ecliptic frame (ecliptic = XZ plane, +Y = ecliptic north,
 * ecliptic longitude λ measured from +X toward −Z, matching core/orbits.ts).
 * `axisAzimuthDeg` is the ecliptic longitude toward which the north pole leans.
 */
export function axisDirection(axialTiltDeg: number, axisAzimuthDeg: number): Vec3 {
  const t = axialTiltDeg * DEG;
  const l = axisAzimuthDeg * DEG;
  const s = Math.sin(t);
  return [s * Math.cos(l), Math.cos(t), -s * Math.sin(l)];
}

/** Great-circle distance in degrees between two lat/lon points. */
export function angularDistanceDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a = latLonToDir(lat1, lon1);
  const b = latLonToDir(lat2, lon2);
  const d = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return Math.acos(d) / DEG;
}
