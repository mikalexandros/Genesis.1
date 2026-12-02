/**
 * Shared text formatters. The simulation uses them for event texts and view models, the UI for
 * every number it shows — so a quantity always reads the same wherever it appears.
 *
 * Conventions: a real minus sign (U+2212) for negative values, a thin set of units, and at most
 * three significant figures unless a caller asks for more.
 */
import { CE_EPOCH_AGE } from '../sim/types';

export const MINUS = '−';
/** Currency sign of the abstract "credit". */
export const CREDIT = '¤';

export type NumberStyle = 'long' | 'short';

const GROUP = /\B(?=(\d{3})+(?!\d))/g;

function sign(n: number): string {
  return n < 0 ? MINUS : '';
}

/** `x` rounded to `digits` significant figures, without trailing zeros or exponent (for |x| in sane ranges). */
function sig(x: number, digits: number): string {
  if (x === 0) return '0';
  const rounded = Number(x.toPrecision(digits));
  return String(rounded);
}

/** Round |n| to `digits` significant figures (so unit selection happens after rounding). */
function roundAbs(n: number, digits: number): number {
  return Number(Math.abs(n).toPrecision(digits));
}

/** Whole number with thousands separators: 8200000 → "8,200,000". */
export function formatInteger(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const r = Math.round(Math.abs(n));
  return (n < 0 && r !== 0 ? MINUS : '') + String(r).replace(GROUP, ',');
}

const LONG_UNITS: readonly [number, string][] = [
  [1e18, 'quintillion'],
  [1e15, 'quadrillion'],
  [1e12, 'trillion'],
  [1e9, 'billion'],
  [1e6, 'million'],
];
const SHORT_UNITS: readonly [number, string][] = [
  [1e18, 'Qi'],
  [1e15, 'Qa'],
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

/**
 * Compact number. Long style: "950", "12,400", "8.2 billion". Short style: "950", "12.4K", "8.2B".
 * `digits` = significant figures (default 3).
 */
export function formatNumber(n: number, style: NumberStyle = 'long', digits = 3): string {
  if (!Number.isFinite(n)) return '—';
  const a = roundAbs(n, digits);
  if (a === 0) return '0';
  const s = sign(n);
  if (a >= 1e21) {
    const exp = Math.floor(Math.log10(a));
    const mant = sig(a / Math.pow(10, exp), digits);
    return style === 'long' ? `${s}${mant} × 10^${exp}` : `${s}${mant}e${exp}`;
  }
  const units = style === 'long' ? LONG_UNITS : SHORT_UNITS;
  for (const [size, name] of units) {
    if (a >= size) return `${s}${sig(a / size, digits)}${style === 'long' ? ' ' : ''}${name}`;
  }
  if (a >= 1000) return s + String(Math.round(a)).replace(GROUP, ',');
  return s + sig(a, digits);
}

/** Money in credits: "¤110T" (short, default) or "¤110 trillion" (long). */
export function formatMoney(n: number, style: NumberStyle = 'short', digits = 3): string {
  if (!Number.isFinite(n)) return '—';
  const body = formatNumber(Math.abs(n), style, digits);
  return (n < 0 && body !== '0' ? MINUS : '') + CREDIT + body;
}

const POWER_UNITS: readonly [number, string][] = [
  [1e24, 'YW'],
  [1e21, 'ZW'],
  [1e18, 'EW'],
  [1e15, 'PW'],
  [1e12, 'TW'],
  [1e9, 'GW'],
  [1e6, 'MW'],
  [1e3, 'kW'],
];

/** Power from watts: "850 W", "19.5 TW", "3.8 × 10^26 W". */
export function formatPower(watts: number, digits = 3): string {
  if (!Number.isFinite(watts)) return '—';
  const a = roundAbs(watts, digits);
  const s = sign(watts);
  if (a === 0) return '0 W';
  if (a >= 1e27) {
    const exp = Math.floor(Math.log10(a));
    return `${s}${sig(a / Math.pow(10, exp), digits)} × 10^${exp} W`;
  }
  for (const [size, name] of POWER_UNITS) {
    if (a >= size) return `${s}${sig(a / size, digits)} ${name}`;
  }
  return `${s}${sig(a, digits)} W`;
}

function plural(value: string, unit: string): string {
  return `${value} ${unit}${value === '1' ? '' : 's'}`;
}

/**
 * A length of time given in years: "2.4 million years", "48,000 years", "3 years", "8 months",
 * "73 days". Months are used from a quarter of a year upward, days below that.
 */
export function formatDuration(years: number): string {
  if (!Number.isFinite(years)) return '—';
  const y = Math.max(0, years);
  if (y >= 999_500_000) return `${sig(y / 1e9, 3)} billion years`;
  if (y >= 999_500) return `${sig(y / 1e6, 3)} million years`;
  if (y >= 9.95) return plural(String(Math.round(roundAbs(y, 3))).replace(GROUP, ','), 'year');
  if (y >= 0.96) return plural(sig(y, 2), 'year');
  if (y >= 0.25) {
    const months = Math.round(y * 12);
    return plural(String(months), 'month');
  }
  const days = y * 365.25;
  if (days >= 0.96) return plural(String(Math.round(days)), 'day');
  const hours = Math.round(days * 24);
  return hours >= 1 ? plural(String(hours), 'hour') : 'under an hour';
}

/**
 * Calendar year for a universe age: an integer where 1 = 1 CE and 0 = 1 BCE (astronomical
 * numbering), e.g. the age of the Modern scenario gives 2026.
 */
export function calendarYear(age: number): number {
  return Math.floor(age - CE_EPOCH_AGE);
}

/**
 * Label for a calendar year in astronomical numbering: "Year 2026", "3200 BCE", "48,000 BCE".
 * `resolutionYears` rounds the label (useful when centuries pass per second).
 */
export function formatCalendarYear(year: number, resolutionYears = 1): string {
  if (!Number.isFinite(year)) return '—';
  const step = Math.max(1, Math.round(resolutionYears));
  const y = Math.floor(year);
  const group = (n: number): string => (n >= 10_000 ? String(n).replace(GROUP, ',') : String(n));
  if (y >= 1) {
    const shown = step > 1 ? Math.max(step, Math.round(y / step) * step) : y;
    return `Year ${group(shown)}`;
  }
  const bce = 1 - y;
  if (bce >= 1_000_000) return `${formatNumber(bce, 'long', 3)} years ago`;
  const shown = step > 1 ? Math.max(step, Math.round(bce / step) * step) : bce;
  return `${group(shown)} BCE`;
}

/** Calendar label straight from a universe age (years since the Big Bang). */
export function formatCalendar(age: number, resolutionYears = 1): string {
  return formatCalendarYear(calendarYear(age), resolutionYears);
}

/** Universe age as text: "13.787 billion years", "380,000 years". */
export function formatUniverseAge(age: number, digits = 5): string {
  if (!Number.isFinite(age)) return '—';
  const a = Math.max(0, age);
  if (a < 1) return '0 years';
  return `${formatNumber(a, 'long', digits)} years`;
}

export interface PercentOptions {
  /** Significant figures (default 3). */
  digits?: number;
  /** Prefix positive values with "+". */
  signed?: boolean;
}

/** Fraction as a percentage: 0.12 → "12%", 0.0085 → "0.85%", signed: "+0.85%". */
export function formatPercent(fraction: number, opts: PercentOptions = {}): string {
  if (!Number.isFinite(fraction)) return '—';
  const digits = opts.digits ?? 3;
  const pct = fraction * 100;
  let a = roundAbs(pct, digits);
  // Percentages are never shown finer than a thousandth of a percent.
  a = Math.round(a * 1000) / 1000;
  if (a === 0) return '0%';
  const body = a >= 1000 ? String(Math.round(a)).replace(GROUP, ',') : String(a);
  return `${pct < 0 ? MINUS : opts.signed ? '+' : ''}${body}%`;
}

/** Signed plain number: "+3", "−2.5", "0". */
export function formatSigned(n: number, digits = 3): string {
  if (!Number.isFinite(n)) return '—';
  const a = roundAbs(n, digits);
  if (a === 0) return '0';
  const body = a >= 1000 ? formatNumber(a, 'short', digits) : sig(a, digits);
  return (n < 0 ? MINUS : '+') + body;
}

/** Signed compact change, e.g. a yearly delta: "+81 million", "−¤2.4T" is built by the caller. */
export function formatDelta(n: number, style: NumberStyle = 'long', digits = 3): string {
  if (!Number.isFinite(n)) return '—';
  const body = formatNumber(Math.abs(n), style, digits);
  if (body === '0') return '0';
  return (n < 0 ? MINUS : '+') + body;
}

export interface TemperatureOptions {
  /** Prefix positive values with "+" (for anomalies). */
  signed?: boolean;
  /** Decimal places (default 1). */
  decimals?: number;
}

/** Temperature in degrees Celsius: "14.9 °C", signed anomaly: "+1.3 °C". */
export function formatTemperature(celsius: number, opts: TemperatureOptions = {}): string {
  if (!Number.isFinite(celsius)) return '—';
  const decimals = opts.decimals ?? 1;
  const scale = Math.pow(10, decimals);
  const a = Math.round(Math.abs(celsius) * scale) / scale;
  const s = a === 0 ? '' : celsius < 0 ? MINUS : opts.signed ? '+' : '';
  return `${s}${a.toFixed(decimals)} °C`;
}

/**
 * Real-world dollars from an amount in billions (Empire mode keeps money in $ billions):
 * "$3T", "$2.95T", "$50B", "$2.5B", "$400M". Dutch: "$3 bln", "$2,95 bln", "$50 mld", "$2,5 mld", "$400 mln".
 */
export function formatUsdBillions(billions: number, nl = false): string {
  if (!Number.isFinite(billions)) return '—';
  const a = Math.abs(billions);
  let v: number;
  let unit: string;
  if (a >= 999.5) { v = a / 1000; unit = nl ? ' bln' : 'T'; }
  else if (a >= 0.9995) { v = a; unit = nl ? ' mld' : 'B'; }
  else { v = a * 1000; unit = nl ? ' mln' : 'M'; }
  const digits = v < 10 ? 2 : v < 100 ? 1 : 0;
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  if (r === 0) return '$0';
  const body = r.toLocaleString(nl ? 'nl-NL' : 'en-US', { maximumFractionDigits: digits });
  return `${billions < 0 ? MINUS : ''}$${body}${unit}`;
}
