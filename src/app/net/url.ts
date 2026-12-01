/** Phase 8: the server address as typed in the connect form → a ws:// URL (http(s) URLs and bare host[:port] accepted). */
import { DEFAULT_PORT } from '@/net/protocol';

export function normalizeServerUrl(input: string): string | null {
  let t = input.trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) t = t.replace(/^http/i, 'ws');
  if (!/^wss?:\/\//i.test(t)) t = `ws://${t}`;
  try {
    const u = new URL(t);
    if (!u.hostname) return null;
    if (!u.port && u.protocol === 'ws:') u.port = String(DEFAULT_PORT);
    return u.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}
