/**
 * Language choice (English / Dutch) for the interface.
 *
 * Text in the code stays English and doubles as the key: `t('Money')` shows "Geld" in Dutch. A string
 * without a Dutch entry simply stays English, so new features never break — they just wait for a
 * translation in `i18n/nl.ts`. Text made by the simulation (event titles, reasons, goals) is stored in
 * English in the save; `tr()` translates it on display, by exact match first and then by pattern.
 */
import { signal } from '@preact/signals';
import { NL, NL_PATTERNS } from './i18n/nl';

export type Lang = 'en' | 'nl';

const KEY = 'genesis.lang';

function initialLang(): Lang {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '').get('lang');
    if (q === 'en' || q === 'nl') return q;
    const stored = globalThis.localStorage?.getItem(KEY);
    if (stored === 'en' || stored === 'nl') return stored;
  } catch { /* storage unavailable */ }
  const nav = (globalThis.navigator?.language ?? 'en').toLowerCase();
  return nav.startsWith('nl') ? 'nl' : 'en';
}

/** The interface language. Components that call `t()` re-render when it changes. */
export const lang = signal<Lang>(initialLang());

export function setLang(l: Lang): void {
  lang.value = l;
  try { globalThis.localStorage?.setItem(KEY, l); } catch { /* storage unavailable */ }
  try { document.documentElement.lang = l; } catch { /* no DOM */ }
}

/** Locale for numbers and dates. */
export function locale(): string {
  return lang.value === 'nl' ? 'nl-NL' : 'en-US';
}

function fill(s: string, vars?: Record<string, string | number>): string {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Translate a fixed interface string (English source), with `{name}` placeholders. */
export function t(en: string, vars?: Record<string, string | number>): string {
  const src = lang.value === 'nl' ? NL[en] ?? en : en;
  return fill(src, vars);
}

/** Translate free text that came from the simulation (event titles and texts, reasons, goals, names). */
export function tr(text: string | null | undefined): string {
  if (!text) return text ?? '';
  if (lang.value !== 'nl') return text;
  const hit = NL[text];
  if (hit !== undefined) return hit;
  for (const [re, make] of NL_PATTERNS) {
    const m = re.exec(text);
    if (m) return make(m.slice(1).map((g) => (g === undefined ? '' : tr(g))));
  }
  return text;
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_NL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const MONTHS_NL_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/** "3 March 2026" → "3 maart 2026" (also short month names). */
export function trDate(text: string): string {
  if (lang.value !== 'nl') return text;
  return text.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (m) => {
    const i = MONTHS_EN.findIndex((x) => x === m || x.slice(0, 3) === m);
    return i < 0 ? m : m.length === 3 && m !== 'May' ? MONTHS_NL_SHORT[i] : MONTHS_NL[i];
  });
}
