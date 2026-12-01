/**
 * Phase 8 network protocol — shared by server/ and the client (src/app/net). Pure types + validators; no DOM, no Node.
 * Dependency rule: net → sim (types) + core. The simulation never imports net.
 *
 * Transport: one WebSocket per client, JSON text frames, one message per frame.
 * Sync: the server owns the GameState. Each server tick it applies the queued commands (players', caretaker / AI and presence
 * ones) and advances by dt, then broadcasts ONE `tick` message {cmds, dt}. Clients replay exactly that (applyCommand in
 * order, then advance(dt)) — the sim is deterministic, so they stay identical; every `HASH_EVERY_TICKS` ticks the message
 * carries the server's state hash and a client whose own hash differs asks for a `resync` and gets a `snapshot`.
 * A snapshot always wins. A client never applies its own commands locally before the server confirms them in a tick.
 * Commands: `cmd` carries a per-player sequence number (strictly increasing; a resumed session continues the count),
 * answered by `ack`. Anti-cheat: schema check (validateCommand strips unknown fields), civId must be the sender's slot
 * civ, server-only commands are refused, rate limits (rules.budget), spectators cannot command, time is server-side.
 */
import type {
  Command, CommandResult, GameEvent, MultiplayerRules, PlayerSlotId, SpeedLevel, Years,
} from '../sim/types';

export const PROTOCOL_VERSION = 1;
/** Largest client frame the server reads (bytes of UTF-16 text length, checked before JSON.parse). */
export const MAX_CLIENT_MESSAGE = 16 * 1024;
export const MAX_NAME_LENGTH = 24;
export const MAX_CHAT_LENGTH = 280;
/** A tick message carries the state hash every N ticks. */
export const HASH_EVERY_TICKS = 10;
/** Default server port (`npm run server`; env PORT overrides). */
export const DEFAULT_PORT = 8787;

export type PlayerId = string;
export type NetRole = 'player' | 'spectator';
export type WorldPhase = 'lobby' | 'running' | 'ended';

/* ------------------------------------------------------------------ client → server */

export type ClientMessage =
  /** First message. `token` resumes an earlier session (same player, slot and seq counter). */
  | { t: 'hello'; v: number; name: string; token: string | null; role: NetRole }
  /** Claim a slot (lobby, or late join while running if the rules allow). */
  | { t: 'join'; slotId: PlayerSlotId }
  | { t: 'ready'; ready: boolean }
  /** Host only: lobby → running. */
  | { t: 'start' }
  | { t: 'cmd'; seq: number; cmd: Command }
  | { t: 'chat'; text: string }
  /** Speed request: the host's choice ('host' policy) or this player's vote ('vote'); ignored with 'fixed'. */
  | { t: 'speed'; level: SpeedLevel }
  | { t: 'ping'; id: number; at: number }
  /** Ask for a full snapshot (hash mismatch, missed tick, or first sync). */
  | { t: 'resync'; reason: 'hash' | 'gap' | 'initial' }
  /** Leave the server. `release` = give up the civilization (its slot becomes free; the civ is run by the AI). */
  | { t: 'leave'; release?: boolean };

/* ------------------------------------------------------------------ server → client */

export interface PlayerPresence {
  playerId: PlayerId;
  name: string;
  role: NetRole;
  slotId: PlayerSlotId | null;
  online: boolean;
  ready: boolean;
  isHost: boolean;
  latencyMs: number | null;
}

/**
 * A command the server passed to the sim in a tick (players' and server-issued caretaker / admin commands alike), in
 * order. Refused ones are listed too: replaying them refuses them the same way on every replica.
 */
export interface AppliedCommand {
  cmd: Command;
  /** null for server-issued commands. */
  playerId: PlayerId | null;
  seq: number | null;
}

export type RejectCode =
  | 'malformed' | 'unknown-command' | 'server-only' | 'not-your-civ' | 'spectator' | 'not-running'
  | 'replay' | 'rate-limited' | 'sim-rejected' | 'version' | 'slot-taken' | 'not-host' | 'full' | 'not-ready';

export type ServerMessage =
  | {
      t: 'welcome'; v: number; playerId: PlayerId; token: string; role: NetRole; slotId: PlayerSlotId | null;
      worldId: string; phase: WorldPhase; serverTime: number;
      /** Highest seq the server has seen from this player (resume: continue above it). */
      lastSeq: number;
    }
  | {
      t: 'lobby'; phase: WorldPhase; worldId: string; worldName: string; scenarioId: string; rules: MultiplayerRules;
      hostId: PlayerId | null; players: PlayerPresence[];
      /** Slots of the world: id, civ name (if founded), claimed by. */
      slots: { slotId: PlayerSlotId; civName: string | null; playerId: PlayerId | null; controller: 'human' | 'caretaker' | 'ai' }[];
    }
  /** Full authoritative state (`sim.serialize`), at tick `tick` (after it). */
  | { t: 'snapshot'; tick: number; age: Years; hash: string; speed: SpeedLevel; state: string }
  /** Apply `cmds` in order, then `advance(dt)`; afterwards the age must equal `age` and (when present) the hash `hash`. */
  | { t: 'tick'; tick: number; cmds: AppliedCommand[]; dt: Years; age: Years; hash: string | null; speed: SpeedLevel }
  | { t: 'ack'; seq: number; ok: true; tick: number }
  | { t: 'ack'; seq: number; ok: false; code: RejectCode; error: string }
  /** Major events of a tick (notifications for clients that are resyncing or spectating without a local sim). */
  | { t: 'events'; tick: number; events: GameEvent[] }
  | { t: 'chat'; id: number; from: PlayerId | null; name: string; text: string; at: number }
  | { t: 'presence'; players: PlayerPresence[] }
  | { t: 'speed'; level: SpeedLevel; policy: MultiplayerRules['speed']['policy']; votes: Record<PlayerId, SpeedLevel> }
  | { t: 'pong'; id: number; at: number; serverTime: number }
  | { t: 'error'; code: RejectCode | 'internal'; message: string; fatal: boolean };

/* ------------------------------------------------------------------ validation */

/** A failed parse of a `cmd` frame with a valid sequence number carries it, so the server answers with an `ack`. */
export type Parsed<T> = { ok: true; value: T } | { ok: false; code: RejectCode; error: string; seq?: number };
const no = <T>(code: RejectCode, error: string): Parsed<T> => ({ ok: false, code, error });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 128): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSpeed = (v: unknown): v is SpeedLevel => v === 0 || v === 1 || v === 2 || v === 3 || v === 4;

/** Control characters out, whitespace collapsed, trimmed, cut to `max`. Empty → null. */
export function sanitizeText(text: unknown, max: number): string | null {
  if (typeof text !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, max) : null;
}

/* Field specs of every command type: the exhaustive Record makes a new Command type a compile error here. */
type Field =
  | 'str' | 'str?' | 'int' | 'bool' | 'num' | 'share' | 'amount' | 'strs' | 'target' | 'terms'
  | { oneOf: readonly string[] }
  | { optional: Field };
type CommandType = Command['type'];

const SCHEMAS: Record<CommandType, Record<string, Field>> = {
  'upgrade.start': { upgradeId: 'str' },
  'upgrade.cancel': { upgradeId: 'str' },
  'research.select': { techId: 'str?' },
  'research.queue': { queue: 'strs' },
  'policy.set': { policy: 'str', share: 'share' },
  'policy.reset': {},
  'life.observe': { systemId: 'str?' },
  'geo.home': { nationId: 'str?' },
  'geo.trade': { a: 'str', b: 'str' },
  'geo.science': { a: 'str', b: 'str' },
  'geo.end': { what: { oneOf: ['trade', 'science'] }, a: 'str', b: 'str' },
  'geo.alliance.form': { a: 'str', b: 'str' },
  'geo.alliance.join': { nationId: 'str', blocId: 'int' },
  'geo.alliance.leave': { nationId: 'str', blocId: 'int' },
  'geo.mediate': { a: 'str', b: 'str' },
  'geo.negotiate': { a: 'str', b: 'str' },
  'geo.sanction': { nationId: 'str', on: 'bool' },
  'geo.support': { warId: 'int', side: { oneOf: ['attacker', 'defender'] } },
  'geo.invest': { nationId: 'str' },
  'mission.launch': { mission: 'str', target: 'target', payload: { optional: 'str?' }, settlers: { optional: 'amount' } },
  'mission.cancel': { missionId: 'int' },
  'settlement.supply': { settlementId: 'int', priority: { oneOf: ['minimal', 'normal', 'high'] } },
  'settlement.abandon': { settlementId: 'int' },
  'alien.message': { alienCivId: 'str' },
  'alien.propose': { alienCivId: 'str', treaty: 'str' },
  'alien.revoke': { alienCivId: 'str', treaty: 'str' },
  'alien.exchange': { alienCivId: 'str', kind: { oneOf: ['science', 'culture', 'star-maps'] } },
  'alien.trade': { alienCivId: 'str', give: { oneOf: ['research', 'treasury', 'materials'] }, get: { oneOf: ['research', 'treasury', 'materials'] }, amount: 'amount' },
  'alien.demand': { alienCivId: 'str', demand: { oneOf: ['tribute', 'withdraw', 'knowledge'] }, threaten: 'bool' },
  'alien.close': { alienCivId: 'str' },
  'colony.charter': { settlementId: 'int', charter: { oneOf: ['directed', 'chartered', 'self-governing'] } },
  'mp.propose': { to: 'str', terms: 'terms' },
  'mp.respond': { proposalId: 'int', accept: 'bool' },
  'mp.withdraw': { proposalId: 'int' },
  'mp.treaty.revoke': { other: 'str', treaty: { oneOf: ['non-aggression', 'trade-pact', 'research-pact', 'alliance'] } },
  'mp.war.declare': { target: 'str' },
  'mp.admin.claim': { slotId: 'str', playerName: 'str' },
  'mp.admin.release': { slotId: 'str' },
  'mp.admin.control': { slotId: 'str', controller: { oneOf: ['human', 'caretaker', 'ai'] } },
};

/** Commands only the server may issue (presence, slots). Refused from any client with code 'server-only'. */
export const SERVER_ONLY_COMMANDS: ReadonlySet<CommandType> = new Set(['mp.admin.claim', 'mp.admin.release', 'mp.admin.control']);
/** Largest credits / research amount in one command (sanity bound; the sim checks what the civ can actually pay). */
export const MAX_AMOUNT = 1e30;

function bundle(v: unknown): unknown {
  if (!isObj(v)) return undefined;
  const { credits, research, techs } = v;
  if (!isNum(credits) || credits < 0 || credits > MAX_AMOUNT) return undefined;
  if (!isNum(research) || research < 0 || research > MAX_AMOUNT) return undefined;
  if (!Array.isArray(techs) || techs.length > 16 || !techs.every((x) => isStr(x, 64))) return undefined;
  return { credits, research, techs: [...techs] };
}

function terms(v: unknown): unknown {
  if (!isObj(v)) return undefined;
  if (v.kind === 'peace') return { kind: 'peace' };
  if (v.kind === 'treaty') return isStr(v.treaty, 32) ? { kind: 'treaty', treaty: v.treaty } : undefined;
  if (v.kind === 'trade') {
    const give = bundle(v.give);
    const get = bundle(v.get);
    return give && get ? { kind: 'trade', give, get } : undefined;
  }
  return undefined;
}

const INVALID = Symbol('invalid');
function field(spec: Field, v: unknown): unknown {
  if (typeof spec === 'object') {
    if ('optional' in spec) return v === undefined ? undefined : field(spec.optional, v);
    return typeof v === 'string' && spec.oneOf.includes(v) ? v : INVALID;
  }
  switch (spec) {
    case 'str': return isStr(v) ? v : INVALID;
    case 'str?': return v === null || isStr(v) ? v : INVALID;
    case 'int': return isInt(v) ? v : INVALID;
    case 'bool': return typeof v === 'boolean' ? v : INVALID;
    case 'num': return isNum(v) ? v : INVALID;
    case 'share': return isNum(v) && v >= 0 && v <= 1 ? v : INVALID;
    case 'amount': return isNum(v) && v >= 0 && v <= MAX_AMOUNT ? v : INVALID;
    case 'strs': return Array.isArray(v) && v.length <= 256 && v.every((x) => isStr(x)) ? [...v] : INVALID;
    case 'target': return isObj(v) && isStr(v.systemId) && (v.bodyId === null || isStr(v.bodyId)) ? { systemId: v.systemId, bodyId: v.bodyId } : INVALID;
    case 'terms': return terms(v) ?? INVALID;
  }
}

/**
 * Shape check of a command from the network: known type, `civId` a string, every field of the right type and range.
 * Returns a NEW object with only the known fields (unknown keys are dropped). Ownership, server-only and the sim's own
 * rules are checked separately (`checkCommandAuthority`, then `sim.applyCommand`).
 */
export function validateCommand(raw: unknown): Parsed<Command> {
  if (!isObj(raw) || typeof raw.type !== 'string') return no('malformed', 'A command must be an object with a type.');
  const schema = (SCHEMAS as Record<string, Record<string, Field>>)[raw.type];
  if (!schema || !Object.prototype.hasOwnProperty.call(SCHEMAS, raw.type)) return no('unknown-command', `Unknown command "${raw.type.slice(0, 40)}".`);
  if (!isStr(raw.civId, 64)) return no('malformed', 'A command must name its civilization.');
  const out: Record<string, unknown> = { type: raw.type, civId: raw.civId };
  for (const [key, spec] of Object.entries(schema)) {
    const v = field(spec, raw[key]);
    if (v === INVALID) return no('malformed', `${raw.type}: field "${key}" is missing or invalid.`);
    if (v !== undefined) out[key] = v;
  }
  return { ok: true, value: out as unknown as Command };
}

/** The server's authority check for a validated command from a player whose slot civ is `ownCivId` (null = spectator). */
export function checkCommandAuthority(cmd: Command, ownCivId: string | null): { code: RejectCode; error: string } | null {
  if (SERVER_ONLY_COMMANDS.has(cmd.type)) return { code: 'server-only', error: 'That command can only be issued by the server.' };
  if (ownCivId === null) return { code: 'spectator', error: 'Spectators cannot give orders.' };
  if (cmd.civId !== ownCivId) return { code: 'not-your-civ', error: 'You can only command your own civilization.' };
  return null;
}

/** Parse one client frame. Never throws. */
export function parseClientMessage(text: unknown): Parsed<ClientMessage> {
  if (typeof text !== 'string') return no('malformed', 'Expected a text frame.');
  if (text.length > MAX_CLIENT_MESSAGE) return no('malformed', 'Message too large.');
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return no('malformed', 'Message is not valid JSON.');
  }
  if (!isObj(m) || typeof m.t !== 'string') return no('malformed', 'Message must be an object with a type.');
  switch (m.t) {
    case 'hello': {
      if (!isInt(m.v)) return no('malformed', 'hello: protocol version missing.');
      if (m.v !== PROTOCOL_VERSION) return no('version', `Protocol version ${m.v} is not supported (server speaks ${PROTOCOL_VERSION}).`);
      const name = sanitizeText(m.name, MAX_NAME_LENGTH);
      if (!name) return no('malformed', 'hello: a player name is required.');
      if (m.token !== null && !isStr(m.token, 128)) return no('malformed', 'hello: malformed token.');
      const role = m.role === 'spectator' ? 'spectator' : 'player';
      return { ok: true, value: { t: 'hello', v: m.v, name, token: (m.token as string | null) ?? null, role } };
    }
    case 'join':
      return isStr(m.slotId, 8) ? { ok: true, value: { t: 'join', slotId: m.slotId } } : no('malformed', 'join: slot missing.');
    case 'ready':
      return typeof m.ready === 'boolean' ? { ok: true, value: { t: 'ready', ready: m.ready } } : no('malformed', 'ready: boolean expected.');
    case 'start':
      return { ok: true, value: { t: 'start' } };
    case 'leave':
      return { ok: true, value: m.release === true ? { t: 'leave', release: true } : { t: 'leave' } };
    case 'cmd': {
      if (!isInt(m.seq) || m.seq === 0) return no('malformed', 'cmd: sequence number missing.');
      const cmd = validateCommand(m.cmd);
      return cmd.ok ? { ok: true, value: { t: 'cmd', seq: m.seq, cmd: cmd.value } } : { ok: false, code: cmd.code, error: cmd.error, seq: m.seq };
    }
    case 'chat': {
      const text = sanitizeText(m.text, MAX_CHAT_LENGTH);
      return text ? { ok: true, value: { t: 'chat', text } } : no('malformed', 'chat: empty message.');
    }
    case 'speed':
      return isSpeed(m.level) ? { ok: true, value: { t: 'speed', level: m.level } } : no('malformed', 'speed: level 0..4 expected.');
    case 'ping':
      return isInt(m.id) && isNum(m.at) ? { ok: true, value: { t: 'ping', id: m.id, at: m.at } } : no('malformed', 'ping: id and time expected.');
    case 'resync': {
      const reason = m.reason === 'hash' || m.reason === 'gap' ? m.reason : 'initial';
      return { ok: true, value: { t: 'resync', reason } };
    }
    default:
      return no('malformed', `Unknown message type "${m.t.slice(0, 20)}".`);
  }
}

/** Parse one server frame on the client (the server is trusted for content; this only guards the shape). Never throws. */
export function parseServerMessage(text: unknown): ServerMessage | null {
  if (typeof text !== 'string') return null;
  try {
    const m = JSON.parse(text) as unknown;
    return isObj(m) && typeof m.t === 'string' ? (m as unknown as ServerMessage) : null;
  } catch {
    return null;
  }
}

export const encode = (m: ClientMessage | ServerMessage): string => JSON.stringify(m);

/** The sim's verdict as an ack (helper for the server). */
export const ackOf = (seq: number, tick: number, r: CommandResult): ServerMessage =>
  r.ok ? { t: 'ack', seq, ok: true, tick } : { t: 'ack', seq, ok: false, code: 'sim-rejected', error: r.error ?? 'Refused.' };
