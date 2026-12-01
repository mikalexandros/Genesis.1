/**
 * Nearby stars from real catalogues (names, spectral types, distances, masses, luminosities,
 * radii, temperatures and ages rounded from published values; ages are uncertain). Their PLANETS
 * are procedural (universe/generator.ts) — they are not the real known exoplanets of these stars.
 * Directions come from right ascension / declination; the frame is equatorial, centred on Sol.
 */

export interface CatalogStar {
  /** System id (no ':'). */
  id: string;
  name: string;
  spectralClass: string;
  distanceLy: number;
  raDeg: number;
  decDeg: number;
  massSolar: number;
  luminositySolar: number;
  radiusSolar: number;
  temperatureK: number;
  ageGyr: number;
  /** [Fe/H] in dex (0 = solar). */
  metallicity: number;
  /** Outermost stable planetary orbit, AU (a close stellar companion truncates the disc). */
  maxOrbitAu?: number;
}

export const NEARBY_STARS: readonly CatalogStar[] = [
  { id: 'proxima-centauri', name: 'Proxima Centauri', spectralClass: 'M5.5Ve', distanceLy: 4.246, raDeg: 217.43, decDeg: -62.68, massSolar: 0.122, luminositySolar: 0.0017, radiusSolar: 0.154, temperatureK: 3042, ageGyr: 4.85, metallicity: 0.2 },
  { id: 'alpha-centauri-a', name: 'Alpha Centauri A', spectralClass: 'G2V', distanceLy: 4.367, raDeg: 219.90, decDeg: -60.83, massSolar: 1.079, luminositySolar: 1.519, radiusSolar: 1.2175, temperatureK: 5790, ageGyr: 5.3, metallicity: 0.2, maxOrbitAu: 2.8 },
  { id: 'alpha-centauri-b', name: 'Alpha Centauri B', spectralClass: 'K1V', distanceLy: 4.367, raDeg: 219.90, decDeg: -60.84, massSolar: 0.909, luminositySolar: 0.5, radiusSolar: 0.8591, temperatureK: 5260, ageGyr: 5.3, metallicity: 0.23, maxOrbitAu: 2.5 },
  { id: 'barnards-star', name: "Barnard's Star", spectralClass: 'M4.0V', distanceLy: 5.96, raDeg: 269.45, decDeg: 4.69, massSolar: 0.144, luminositySolar: 0.0035, radiusSolar: 0.196, temperatureK: 3134, ageGyr: 10, metallicity: -0.4 },
  { id: 'wolf-359', name: 'Wolf 359', spectralClass: 'M6.0V', distanceLy: 7.86, raDeg: 164.12, decDeg: 7.01, massSolar: 0.11, luminositySolar: 0.0014, radiusSolar: 0.144, temperatureK: 2800, ageGyr: 0.3, metallicity: 0 },
  { id: 'lalande-21185', name: 'Lalande 21185', spectralClass: 'M2.0V', distanceLy: 8.31, raDeg: 165.83, decDeg: 35.97, massSolar: 0.39, luminositySolar: 0.022, radiusSolar: 0.392, temperatureK: 3547, ageGyr: 8, metallicity: -0.2 },
  { id: 'sirius', name: 'Sirius A', spectralClass: 'A1V', distanceLy: 8.6, raDeg: 101.29, decDeg: -16.72, massSolar: 2.063, luminositySolar: 25.4, radiusSolar: 1.711, temperatureK: 9940, ageGyr: 0.24, metallicity: 0.5, maxOrbitAu: 2.5 },
  { id: 'ross-154', name: 'Ross 154', spectralClass: 'M3.5V', distanceLy: 9.69, raDeg: 282.46, decDeg: -23.84, massSolar: 0.17, luminositySolar: 0.0038, radiusSolar: 0.24, temperatureK: 3248, ageGyr: 0.9, metallicity: -0.1 },
  { id: 'ross-248', name: 'Ross 248', spectralClass: 'M6.0V', distanceLy: 10.3, raDeg: 355.48, decDeg: 44.18, massSolar: 0.136, luminositySolar: 0.0018, radiusSolar: 0.16, temperatureK: 2799, ageGyr: 3, metallicity: 0 },
  { id: 'epsilon-eridani', name: 'Epsilon Eridani', spectralClass: 'K2V', distanceLy: 10.47, raDeg: 53.23, decDeg: -9.46, massSolar: 0.82, luminositySolar: 0.34, radiusSolar: 0.735, temperatureK: 5084, ageGyr: 0.6, metallicity: -0.09 },
  { id: 'lacaille-9352', name: 'Lacaille 9352', spectralClass: 'M0.5V', distanceLy: 10.72, raDeg: 346.47, decDeg: -35.85, massSolar: 0.479, luminositySolar: 0.033, radiusSolar: 0.474, temperatureK: 3672, ageGyr: 4.6, metallicity: -0.1 },
  { id: 'ross-128', name: 'Ross 128', spectralClass: 'M4.0V', distanceLy: 11.0, raDeg: 176.94, decDeg: 0.8, massSolar: 0.168, luminositySolar: 0.0036, radiusSolar: 0.197, temperatureK: 3192, ageGyr: 9.5, metallicity: 0 },
  { id: '61-cygni-a', name: '61 Cygni A', spectralClass: 'K5V', distanceLy: 11.40, raDeg: 316.73, decDeg: 38.75, massSolar: 0.7, luminositySolar: 0.153, radiusSolar: 0.665, temperatureK: 4526, ageGyr: 6.1, metallicity: -0.3, maxOrbitAu: 25 },
  { id: '61-cygni-b', name: '61 Cygni B', spectralClass: 'K7V', distanceLy: 11.40, raDeg: 316.75, decDeg: 38.74, massSolar: 0.63, luminositySolar: 0.085, radiusSolar: 0.595, temperatureK: 4077, ageGyr: 6.1, metallicity: -0.3, maxOrbitAu: 25 },
  { id: 'procyon', name: 'Procyon A', spectralClass: 'F5IV-V', distanceLy: 11.46, raDeg: 114.83, decDeg: 5.22, massSolar: 1.499, luminositySolar: 6.93, radiusSolar: 2.048, temperatureK: 6530, ageGyr: 1.87, metallicity: 0, maxOrbitAu: 3 },
  { id: 'epsilon-indi', name: 'Epsilon Indi A', spectralClass: 'K5V', distanceLy: 11.87, raDeg: 330.84, decDeg: -56.79, massSolar: 0.76, luminositySolar: 0.22, radiusSolar: 0.711, temperatureK: 4630, ageGyr: 3.5, metallicity: -0.2 },
  { id: 'tau-ceti', name: 'Tau Ceti', spectralClass: 'G8V', distanceLy: 11.91, raDeg: 26.02, decDeg: -15.94, massSolar: 0.783, luminositySolar: 0.52, radiusSolar: 0.793, temperatureK: 5344, ageGyr: 5.8, metallicity: -0.5 },
  { id: 'kapteyns-star', name: "Kapteyn's Star", spectralClass: 'sdM1', distanceLy: 12.83, raDeg: 77.92, decDeg: -45.02, massSolar: 0.281, luminositySolar: 0.012, radiusSolar: 0.291, temperatureK: 3570, ageGyr: 11.5, metallicity: -0.86 },
  { id: '40-eridani', name: '40 Eridani A', spectralClass: 'K0.5V', distanceLy: 16.3, raDeg: 63.82, decDeg: -7.65, massSolar: 0.84, luminositySolar: 0.457, radiusSolar: 0.81, temperatureK: 5072, ageGyr: 5.6, metallicity: -0.3, maxOrbitAu: 40 },
  { id: 'altair', name: 'Altair', spectralClass: 'A7V', distanceLy: 16.73, raDeg: 297.70, decDeg: 8.87, massSolar: 1.86, luminositySolar: 10.6, radiusSolar: 1.79, temperatureK: 7670, ageGyr: 0.1, metallicity: -0.2 },
  { id: 'eta-cassiopeiae', name: 'Eta Cassiopeiae A', spectralClass: 'G0V', distanceLy: 19.42, raDeg: 12.28, decDeg: 57.82, massSolar: 0.97, luminositySolar: 1.23, radiusSolar: 1.04, temperatureK: 5973, ageGyr: 5.4, metallicity: -0.3, maxOrbitAu: 12 },
  { id: '82-eridani', name: '82 Eridani', spectralClass: 'G8V', distanceLy: 19.71, raDeg: 49.98, decDeg: -43.07, massSolar: 0.85, luminositySolar: 0.69, radiusSolar: 0.92, temperatureK: 5401, ageGyr: 6.1, metallicity: -0.4 },
  { id: 'delta-pavonis', name: 'Delta Pavonis', spectralClass: 'G8IV', distanceLy: 19.92, raDeg: 302.18, decDeg: -66.18, massSolar: 0.99, luminositySolar: 1.22, radiusSolar: 1.22, temperatureK: 5604, ageGyr: 7, metallicity: 0.33 },
  { id: 'vega', name: 'Vega', spectralClass: 'A0V', distanceLy: 25.04, raDeg: 279.23, decDeg: 38.78, massSolar: 2.14, luminositySolar: 40.1, radiusSolar: 2.36, temperatureK: 9602, ageGyr: 0.455, metallicity: -0.5 },
];
