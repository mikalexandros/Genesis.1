import { describe, expect, it } from 'vitest';
import { normalizeServerUrl } from '@/app/net/url';

describe('multiplayer server address', () => {
  it('accepts ws URLs, http URLs and bare hosts; adds the default port', () => {
    expect(normalizeServerUrl('ws://example.org:9000')).toBe('ws://example.org:9000');
    expect(normalizeServerUrl('localhost')).toBe('ws://localhost:8787');
    expect(normalizeServerUrl('http://10.0.0.2:8787/')).toBe('ws://10.0.0.2:8787');
    expect(normalizeServerUrl('wss://genesis.example.org')).toBe('wss://genesis.example.org');
  });
  it('rejects empty or broken input', () => {
    expect(normalizeServerUrl('   ')).toBeNull();
    expect(normalizeServerUrl('ws://')).toBeNull();
  });
});
