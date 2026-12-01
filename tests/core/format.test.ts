import { describe, expect, it } from 'vitest';
import {
  calendarYear, formatCalendar, formatCalendarYear, formatDelta, formatDuration, formatInteger, formatMoney,
  formatNumber, formatPercent, formatPower, formatSigned, formatTemperature, formatUniverseAge,
} from '../../src/core/format';
import { CE_EPOCH_AGE } from '../../src/sim/types';

describe('formatNumber', () => {
  it('long style', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(950)).toBe('950');
    expect(formatNumber(12_400)).toBe('12,400');
    expect(formatNumber(8.2e9)).toBe('8.2 billion');
    expect(formatNumber(1.1e14)).toBe('110 trillion');
    expect(formatNumber(-2.5e6)).toBe('−2.5 million');
  });
  it('short style', () => {
    expect(formatNumber(12_400, 'short')).toBe('12.4K');
    expect(formatNumber(8.2e9, 'short')).toBe('8.2B');
    expect(formatNumber(999_999, 'short')).toBe('1M');
    expect(formatNumber(3.21e25, 'short')).toBe('3.21e25');
  });
  it('never prints NaN or Infinity', () => {
    expect(formatNumber(NaN)).toBe('—');
    expect(formatMoney(Infinity)).toBe('—');
    expect(formatPower(NaN)).toBe('—');
    expect(formatDuration(NaN)).toBe('—');
  });
  it('integers', () => {
    expect(formatInteger(8_200_000)).toBe('8,200,000');
    expect(formatInteger(-1234.4)).toBe('−1,234');
  });
});

describe('money, power, percent', () => {
  it('money carries the credit sign', () => {
    expect(formatMoney(1.1e14)).toBe('¤110T');
    expect(formatMoney(1.1e14, 'long')).toBe('¤110 trillion');
    expect(formatMoney(-2.4e12)).toBe('−¤2.4T');
    expect(formatMoney(0)).toBe('¤0');
  });
  it('power scales from W to TW and beyond', () => {
    expect(formatPower(850)).toBe('850 W');
    expect(formatPower(2500)).toBe('2.5 kW');
    expect(formatPower(4.2e7)).toBe('42 MW');
    expect(formatPower(3e9)).toBe('3 GW');
    expect(formatPower(1.95e13)).toBe('19.5 TW');
    expect(formatPower(3.8e26)).toBe('380 YW');
    expect(formatPower(3.8e28)).toBe('3.8 × 10^28 W');
  });
  it('percent', () => {
    expect(formatPercent(0.12)).toBe('12%');
    expect(formatPercent(0.0085, { signed: true })).toBe('+0.85%');
    expect(formatPercent(-0.07, { signed: true })).toBe('−7%');
    expect(formatPercent(0)).toBe('0%');
  });
  it('signed values and deltas', () => {
    expect(formatSigned(3)).toBe('+3');
    expect(formatSigned(-2.5)).toBe('−2.5');
    expect(formatSigned(0)).toBe('0');
    expect(formatDelta(8.1e7)).toBe('+81 million');
    expect(formatDelta(-1.2e6, 'short')).toBe('−1.2M');
  });
  it('temperature', () => {
    expect(formatTemperature(14.9)).toBe('14.9 °C');
    expect(formatTemperature(1.3, { signed: true })).toBe('+1.3 °C');
    expect(formatTemperature(-3.25, { decimals: 2 })).toBe('−3.25 °C');
    expect(formatTemperature(0, { signed: true })).toBe('0.0 °C');
  });
});

describe('time', () => {
  it('durations', () => {
    expect(formatDuration(3)).toBe('3 years');
    expect(formatDuration(1)).toBe('1 year');
    expect(formatDuration(2 / 3)).toBe('8 months');
    expect(formatDuration(0.2)).toBe('73 days');
    expect(formatDuration(48_000)).toBe('48,000 years');
    expect(formatDuration(2.4e6)).toBe('2.4 million years');
    expect(formatDuration(4.54e9)).toBe('4.54 billion years');
  });
  it('calendar years from universe age', () => {
    expect(calendarYear(CE_EPOCH_AGE + 2026)).toBe(2026);
    expect(formatCalendar(CE_EPOCH_AGE + 2026)).toBe('Year 2026');
    expect(formatCalendar(CE_EPOCH_AGE + 2026.9)).toBe('Year 2026');
    expect(formatCalendar(CE_EPOCH_AGE - 3199)).toBe('3200 BCE');
    expect(formatCalendar(CE_EPOCH_AGE - 47_999)).toBe('48,000 BCE');
    expect(formatCalendarYear(1)).toBe('Year 1');
    expect(formatCalendarYear(0)).toBe('1 BCE');
    expect(formatCalendarYear(-49_950, 100)).toBe('50,000 BCE');
  });
  it('universe age', () => {
    expect(formatUniverseAge(13_787_000_000)).toBe('13.787 billion years');
    expect(formatUniverseAge(380_000)).toBe('380,000 years');
    expect(formatUniverseAge(0)).toBe('0 years');
  });
});
