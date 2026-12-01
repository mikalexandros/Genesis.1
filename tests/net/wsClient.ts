/** Phase 8 tests: a WebSocket test client with a local replica that follows the protocol's sync contract. */
import WebSocket from 'ws';
import { sim } from '../../src/sim';
import type { Command, GameState } from '../../src/sim/types';
import { PROTOCOL_VERSION, stateHash, type ServerMessage } from '../../src/net';

/** A test client with a local replica that follows the protocol's sync contract. */
export class Client {
  ws!: WebSocket;
  msgs: ServerMessage[] = [];
  state: GameState | null = null;
  tick = -1;
  hashChecks = 0;
  hashMismatches = 0;
  token: string | null = null;
  playerId = '';
  seq = 0;
  private waiters: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];

  constructor(readonly port: number, readonly name: string, readonly role: 'player' | 'spectator' = 'player') {}

  async connect(token: string | null = null): Promise<Extract<ServerMessage, { t: 'welcome' }>> {
    this.ws = new WebSocket(`ws://127.0.0.1:${this.port}`);
    this.ws.on('message', (d) => this.onMessage(JSON.parse(d.toString()) as ServerMessage));
    await new Promise<void>((res, rej) => { this.ws.once('open', () => res()); this.ws.once('error', rej); });
    const welcome = this.wait((m) => m.t === 'welcome');
    this.send({ t: 'hello', v: PROTOCOL_VERSION, name: this.name, token, role: this.role });
    const w = (await welcome) as Extract<ServerMessage, { t: 'welcome' }>;
    this.token = w.token;
    this.playerId = w.playerId;
    this.seq = w.lastSeq;
    return w;
  }

  private onMessage(m: ServerMessage): void {
    this.msgs.push(m);
    if (m.t === 'snapshot') {
      this.state = sim.deserialize(m.state);
      this.tick = m.tick;
    } else if (m.t === 'tick' && this.state) {
      if (m.tick <= this.tick) return;
      if (m.tick !== this.tick + 1) {
        this.state = null;
        this.send({ t: 'resync', reason: 'gap' });
      } else {
        for (const c of m.cmds) sim.applyCommand(this.state, c.cmd);
        if (m.dt > 0) sim.advance(this.state, m.dt);
        this.tick = m.tick;
        if (m.hash) {
          this.hashChecks++;
          if (stateHash(this.state) !== m.hash) {
            this.hashMismatches++;
            this.state = null;
            this.send({ t: 'resync', reason: 'hash' });
          }
        }
      }
    }
    this.waiters = this.waiters.filter((w) => (w.pred(m) ? (w.resolve(m), false) : true));
  }

  send(m: unknown): void {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }

  wait(pred: (m: ServerMessage) => boolean, ms = 8000): Promise<ServerMessage> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${this.name}: timed out`)), ms);
      this.waiters.push({ pred, resolve: (m) => { clearTimeout(t); resolve(m); } });
    });
  }

  /** Sends an order and waits for its ack. */
  async order(cmd: Command, seq = ++this.seq): Promise<Extract<ServerMessage, { t: 'ack' }>> {
    const ack = this.wait((m) => m.t === 'ack' && m.seq === seq);
    this.send({ t: 'cmd', seq, cmd });
    return (await ack) as Extract<ServerMessage, { t: 'ack' }>;
  }

  close(): Promise<void> {
    return new Promise((res) => { this.ws.once('close', () => res()); this.ws.close(); });
  }
}

