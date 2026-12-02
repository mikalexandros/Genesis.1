/**
 * Dutch translations, keyed by the English text used in the code. Missing keys fall back to English.
 * `NL_PATTERNS` translate text made by the simulation that carries names or numbers.
 */
import { NL_SHELL } from './nlShell';
import { NL_EMPIRE, NL_EMPIRE_PATTERNS } from './nlEmpire';

export const NL: Readonly<Record<string, string>> = { ...NL_SHELL, ...NL_EMPIRE };

/** Regex on the English text → Dutch, with the captured parts already translated. */
export const NL_PATTERNS: readonly (readonly [RegExp, (g: string[]) => string])[] = NL_EMPIRE_PATTERNS;
