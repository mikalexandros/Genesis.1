/**
 * Phase 8: browser WebSocket transport (one connection to a GENESIS server). Thin: encodes / parses protocol messages,
 * measures latency with ping / pong. Game logic lives in MultiplayerSession.
 */
import { encode, parseServerMessage, type ClientMessage, type ServerMessage } from '@/net/protocol';

export const PING_INTERVAL_MS = 2000;

export class NetClient {
  private ws: WebSocket | null = null;
  private pingId = 0;
  private pingTimer = 0;
  /** Smoothed round-trip time, ms (null until the first pong). */
  latencyMs: number | null = null;

  constructor(
    readonly url: string,
    private readonly onMessage: (m: ServerMessage) => void,
    private readonly onClose: (reason: string) => void,
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(this.url);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      this.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        this.pingTimer = window.setInterval(() => this.send({ t: 'ping', id: ++this.pingId, at: performance.now() }), PING_INTERVAL_MS);
        resolve();
      };
      ws.onmessage = (ev) => {
        const m = parseServerMessage(ev.data);
        if (!m) return;
        if (m.t === 'pong') {
          const rtt = performance.now() - m.at;
          this.latencyMs = this.latencyMs === null ? rtt : this.latencyMs * 0.7 + rtt * 0.3;
        }
        this.onMessage(m);
      };
      ws.onclose = (ev) => {
        window.clearInterval(this.pingTimer);
        this.ws = null;
        if (!opened) reject(new Error(`Could not connect to ${this.url}.`));
        else this.onClose(ev.reason || 'Connection closed.');
      };
    });
  }

  send(m: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(encode(m));
    return true;
  }

  /** Closes the socket without reporting it through onClose (the caller decides what a deliberate close means). */
  close(): void {
    window.clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.onclose = null;
    ws.onmessage = null;
    ws.close(1000, 'leave');
  }
}
