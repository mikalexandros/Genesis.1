import { describe, expect, it } from 'vitest';
import { CODE_LENGTH, gunzipText, gzipText, makeRoomCode, normalizeRoomCode } from '@/app/net/coop';

describe('co-op room codes', () => {
  it('makes readable codes that normalize to themselves', () => {
    for (let i = 0; i < 50; i++) {
      const c = makeRoomCode();
      expect(c).toHaveLength(CODE_LENGTH);
      expect(c).not.toMatch(/[01OIL]/);
      expect(normalizeRoomCode(c)).toBe(c);
    }
  });
  it('accepts lower case, spaces and dashes; rejects bad codes', () => {
    expect(normalizeRoomCode(' abc-234 ')).toBe('ABC234');
    expect(normalizeRoomCode('ABC23')).toBeNull();
    expect(normalizeRoomCode('ABC2O4')).toBeNull();
  });
  it('round-trips snapshots through gzip', async () => {
    const text = JSON.stringify({ a: 'x'.repeat(10000), b: [1, 2, 3] });
    const z = gzipText(text);
    expect(z.length).toBeLessThan(text.length / 10);
    expect(gunzipText(z)).toBe(text);
  });
});
