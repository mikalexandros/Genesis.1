import type { BodyDescriptor, PlanetClass } from '@/sim/types';

/** Representative linear-RGB colour per planet class: marker dots and the stand-in planet views use it. */
const CLASS_TINT: Record<PlanetClass, [number, number, number]> = {
  terran: [0.22, 0.42, 0.85],
  ocean: [0.1, 0.34, 0.8],
  forest: [0.2, 0.5, 0.24],
  desert: [0.78, 0.4, 0.2],
  ice: [0.72, 0.85, 0.95],
  lava: [0.9, 0.28, 0.08],
  toxic: [0.86, 0.72, 0.42],
  barren: [0.52, 0.5, 0.47],
  gasGiant: [0.8, 0.64, 0.45],
  iceGiant: [0.42, 0.68, 0.85],
  volcanic: [0.85, 0.62, 0.22],
  tundra: [0.55, 0.62, 0.6],
};

export function classTint(body: BodyDescriptor): [number, number, number] {
  return CLASS_TINT[body.class] ?? CLASS_TINT.barren;
}
