/**
 * GameApp — the hub that owns the session: simulation state, the frame loop, time control,
 * saves and the reactive values the UI renders from. It is the only place where the
 * simulation, the renderer and the UI meet.
 *
 *   UI ──commands──▶ GameApp ──▶ sim.applyCommand / sim.advance (mutates GameState)
 *   UI ◀──signals─── GameApp ──▶ renderer.frame(read-only view of the state)
 */
import { signal } from '@preact/signals';
import { sim } from '@/sim';
import type { GalaxyFrameInput, RenderHost, RendererOptions, ViewInfo, ViewLevel } from '@/render/api';
import type {
  GalaxyMapView, AlienCivId, AnomalyId, BodyId, SpaceVisualState, BodyVisualState, Command, SpeciesId, KnowledgeLevel, SystemId, CommandResult, GameEvent, GameState, GeoMapView, NationId, NewGameOptions, SpeedLevel, TerritoryId, TerritoryView,
} from '@/sim/types';
import { buildMapOverlay, type MapMode } from './mapOverlay';
import { AUTOSAVE_SLOT, SaveStore, type LoadedSave, type SaveMeta, type SessionState } from './save';
import { loadSettings, storeSettings, type Settings } from './settings';
import { MultiplayerSession, type ChatLine, type ConnectionInfo, type MultiplayerIdentity } from './net/session';
import type { NetRole, RejectCode, ServerMessage } from '@/net/protocol';
import { CoopGuest, CoopHost, type ActionResult, type CoopInfo, type EmpireAction } from './net/coop';
import type { CivId, PlayerProposalView } from '@/sim/types';

/** 'lobby' = connected to a multiplayer server, before the game view opens. */
export type Screen = 'menu' | 'lobby' | 'game';

/** Chat lines kept on the client. */
const CHAT_KEEP = 100;

/** Phase 6: the player's presence drawn on one body (BodyVisualState fields). */
type Presence = Pick<BodyVisualState, 'satellites' | 'stations' | 'colonyLights' | 'colonyDomes'>;

export interface Notice {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

/** How often (ms) UI-facing signals are refreshed from the running simulation. */
const UI_INTERVAL_MS = 125;
/** How often (ms) the world map on the globe is refreshed from the running simulation. */
const MAP_INTERVAL_MS = 500;
/** Visual motion rate used behind the main menu so the backdrop world keeps turning. */
const MENU_VISUAL_RATE = 1;
/** Scenario shown behind the main menu. */
const BACKDROP_SCENARIO = 'modern';

export class GameApp {
  /**
   * The game being played, or null on the main menu. The simulation mutates it in place;
   * UI code must re-read it whenever `tick` changes and must never write to it.
   */
  state: GameState | null = null;

  readonly renderer: RenderHost;
  readonly saves = new SaveStore();
  /** The simulation facade (same object as `import { sim } from '@/sim'`), exposed for tools and tests. */
  readonly sim = sim;

  /* ---- reactive values for the UI ---- */
  readonly screen = signal<Screen>('menu');
  /** Increments (throttled) whenever the simulation state changed. */
  readonly tick = signal(0);
  readonly speed = signal<SpeedLevel>(0);
  readonly view = signal<ViewInfo>({ level: 'planet', focusId: null, distanceKm: 0, altitudeKm: 0, transitioning: false });
  readonly selection = signal<BodyId | null>(null);
  /** The body the player last clicked in the 3D view (not set by code-driven focus changes). */
  readonly picked = signal<{ id: BodyId | null; n: number }>({ id: null, n: 0 });
  /** True while the renderer is baking / loading. */
  readonly busy = signal(false);
  /** Major events waiting for their cinematic presentation, oldest first. */
  readonly majorEvents = signal<GameEvent[]>([]);
  readonly settings = signal<Settings>(loadSettings());
  readonly saveList = signal<SaveMeta[]>([]);
  /** Latest transient message (save confirmations, errors). */
  readonly notice = signal<Notice | null>(null);

  /* ---- world map (view state: not saved) ---- */
  /** What the globe is coloured by ('none' = the Earth as it is). */
  readonly mapMode = signal<MapMode>('none');
  /** The nation the player is looking at (outlined on the globe, shown in the Nation panel). */
  readonly selectedNation = signal<NationId | null>(null);
  /** The nation under the pointer on the globe. */
  readonly hoveredNation = signal<NationId | null>(null);
  /** Tooltip for the territory under the pointer: canvas position (CSS px), nation and the map mode's text. */
  readonly mapHover = signal<{ x: number; y: number; title: string; text: string } | null>(null);
  /** The data the globe currently shows (null in mode 'none' or while geopolitics is locked); refreshed with the map. */
  readonly mapView = signal<GeoMapView | null>(null);

  /* ---- viewed star system (view state: not saved) — Phase 4 ---- */
  /**
   * The star system shown in the 3D view (default: the home system). Changed only by `viewSystem`;
   * reset to the home system on new game / load / quit. The UI builder owns the rest of the wiring
   * (focus on arrival, knowledge-gated rendering via FrameInput.knowledge, selection, saves).
   */
  readonly viewedSystem = signal<SystemId>('sol');

  /* ---- alien life (view state: not saved) — Phase 5 ---- */
  /** The species / alien civilization the player is looking at (Life panel). null = none. UI builder owns the wiring. */
  readonly selectedSpecies = signal<SpeciesId | null>(null);
  readonly selectedAlienCiv = signal<AlienCivId | null>(null);

  /* ---- space exploration (view state: not saved) — Phase 6 ---- */
  /** Mission / settlement / anomaly the player is looking at (exploration UI). null = none. UI builder owns the wiring. */
  readonly selectedMission = signal<number | null>(null);
  readonly selectedSettlement = signal<number | null>(null);
  readonly selectedAnomaly = signal<AnomalyId | null>(null);

  /* ---- galactic civilizations (view state: not saved) — Phase 7 ---- */
  /**
   * What the 3D view shows: the viewed star system (default) or the galaxy map (FrameInput.mode). UI builder owns the
   * wiring: FrameInput.galaxy from a cached `sim.galaxyMap` (UI rate, by revision), galaxy picking → selectedGalaxySystem,
   * "Show system" (viewSystem + back to 'system'). `selectedAlienCiv` (Phase 5) doubles as the diplomacy selection.
   */
  readonly viewMode = signal<'system' | 'galaxy'>('system');
  readonly selectedGalaxySystem = signal<SystemId | null>(null);
  /** The system under the pointer on the galaxy map (null = none) and where (canvas CSS px) for the tooltip. */
  readonly hoveredGalaxySystem = signal<SystemId | null>(null);
  readonly galaxyHover = signal<{ id: SystemId; x: number; y: number } | null>(null);
  /** The galaxy map the 3D view draws (cached `sim.galaxyMap`, replaced only when its revision changes; null until first needed). */
  readonly galaxyMap = signal<GalaxyMapView | null>(null);

  /* ---- multiplayer (Phase 8) — UI builder owns the wiring (src/app/net/session.ts has the sync contract) ---- */
  /** 'single' = everything as before; 'multi' = the state comes from a server, time and commands go through it. */
  readonly sessionMode = signal<'single' | 'multi'>('single');
  /** Connection indicator (null in singleplayer). */
  readonly connection = signal<ConnectionInfo | null>(null);
  /** Latest lobby / world info from the server (players, slots, rules). */
  readonly lobby = signal<Extract<ServerMessage, { t: 'lobby' }> | null>(null);
  readonly chat = signal<ChatLine[]>([]);
  /** The active server session (multi only). */
  net: MultiplayerSession | null = null;
  /** Who this client is on the server (player id, role, slot, world, phase); null in singleplayer. */
  readonly mpIdentity = signal<MultiplayerIdentity | null>(null);
  /** Open proposals addressed to this player's civilization (players panel badge / notifications). */
  readonly mpInbox = signal<PlayerProposalView[]>([]);
  /** Last command refusal from the server (shown in the players panel and as a notice). */
  readonly mpLastReject = signal<{ type: string; code: RejectCode; error: string; at: number } | null>(null);
  private seenProposalId = 0;

  /* ---- co-op "play together" (peer-to-peer, Empire mode): several people run one Earth (src/app/net/coop.ts) ---- */
  /** Room info while sharing or joined (null otherwise). */
  readonly coop = signal<CoopInfo | null>(null);
  private coopHost: CoopHost | null = null;
  private coopGuest: CoopGuest | null = null;
  /** performance.now() of the last snapshot a guest received (visual time runs on between snapshots). */
  private coopSnapAt = 0;

  private lastGalaxyMap = 0;
  private galaxyMapState: GameState | null = null;
  private readonly galaxyInput: GalaxyFrameInput = { map: null as unknown as GalaxyMapView, selectedId: null, hoveredId: null };
  /** Phase 7: FrameInput.galaxy — the cached map plus selection / hover (no allocation per frame). */
  private readonly galaxyOf = (): GalaxyFrameInput | null => {
    const map = this.galaxyMap.peek();
    if (!map) return null;
    const g = this.galaxyInput;
    g.map = map;
    g.selectedId = this.selectedGalaxySystem.peek();
    g.hoveredId = this.hoveredGalaxySystem.peek();
    return g;
  };

  private mapTerritories: TerritoryView[] = [];
  private mapIndex = new Map<TerritoryId, number>();
  private mapCount = 0;
  private mapDirty = false;
  private lastMap = 0;

  private backdrop: GameState;
  private raf = 0;
  private running = false;
  private lastFrame = 0;
  private lastUi = 0;
  private simDirty = false;
  private playtimeSec = 0;
  private sinceAutosave = 0;
  private lastRunningSpeed: SpeedLevel = 2;
  private speedBeforeEvent: SpeedLevel | null = null;
  private noticeId = 0;
  /** Phase 6: the player's own presence per body (satellites, stations, colony lights / domes), refreshed with the UI. */
  private presence = new Map<BodyId, Presence>();
  private presenceKey = '';
  private readonly merged = new Map<BodyId, { base: BodyVisualState; p: Presence; visual: BodyVisualState }>();
  /** Phase 5: what the player observes (home system: exactly `bodyVisual`); Phase 6 adds the player's presence. */
  private readonly visualOf = (id: BodyId): BodyVisualState => {
    const base = sim.observedVisual(this.displayState, id);
    const p = this.presence.get(id);
    if (!p) return base;
    const hit = this.merged.get(id);
    if (hit && hit.base === base && hit.p === p) return hit.visual;
    const visual = { ...base, ...p };
    this.merged.set(id, { base, p, visual });
    return visual;
  };
  /** Phase 6: the player's craft in the viewed system. */
  private readonly spaceOf = (): SpaceVisualState => sim.spaceVisual(this.displayState, this.viewedSystem.peek());
  /**
   * What the renderer may draw of a body. The home system keeps its full look (as before Phase 4:
   * the player lives there); other systems are drawn as far as the player's observation reaches.
   */
  private readonly knowledgeOf = (id: BodyId): KnowledgeLevel => {
    const s = this.displayState;
    // Empire mode: only what the telescopes have found is drawn (in every system, the home system too).
    if (s.empire) return sim.empire.knowledge(s, id);
    if (this.viewedSystem.peek() === s.player.homeSystemId) return 3;
    return sim.knowledgeLevel(s, id);
  };

  /**
   * @param makeRenderer injected so tools and tests can run the app with a different renderer
   *                     (production passes `createRenderer` from src/render).
   */
  constructor(canvas: HTMLCanvasElement, makeRenderer: (opts: RendererOptions) => RenderHost) {
    this.backdrop = sim.createGame({ scenarioId: this.backdropScenarioId() });
    this.viewedSystem.value = this.backdrop.player.homeSystemId;
    this.renderer = makeRenderer({ canvas, quality: this.settings.peek().quality });
    if (this.settings.peek().toneMapping === 'agx') this.renderer.setToneMapping('agx');
    this.renderer.onPick((id) => {
      if (this.screen.peek() !== 'game') return;
      this.selection.value = id;
      this.picked.value = { id, n: this.picked.peek().n + 1 };
    });
    this.renderer.onMapPointer((e) => this.onMapPointer(e.type, e.territory, e.x, e.y));
    this.renderer.onGalaxyPick((id) => {
      if (this.screen.peek() === 'game' && this.viewMode.peek() === 'galaxy') this.selectedGalaxySystem.value = id;
    });
    canvas.addEventListener('pointermove', (e) => this.onGalaxyPointer(canvas, e));
    canvas.addEventListener('pointerleave', () => this.clearGalaxyHover());
    const home = this.backdrop.player.homeBodyId;
    if (home) this.renderer.focus(home, { instant: true });
    this.syncMap();
    this.saveList.value = this.saves.list();

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.autosave();
    });
    window.addEventListener('pagehide', () => this.autosave());
  }

  private backdropScenarioId(): string {
    const list = sim.scenarios.filter((s) => s.available);
    return (list.find((s) => s.id === BACKDROP_SCENARIO) ?? list[0] ?? sim.scenarios[0]).id;
  }

  /** The state currently on screen: the active game, or the menu backdrop. */
  get displayState(): GameState {
    return this.state ?? this.backdrop;
  }

  /* ------------------------------------------------------------------ loop */

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;

    const playing = this.state !== null && this.screen.peek() === 'game';
    const s = this.displayState;
    let rate = MENU_VISUAL_RATE;

    if (playing) {
      rate = 0;
      const speed = this.speed.peek();
      // Multiplayer: the server's ticks advance the state (MultiplayerSession); no local clock.
      if (speed > 0 && this.sessionMode.peek() === 'single' && !this.coopGuest) {
        try {
          rate = sim.timeRate(s, speed);
          const events = sim.advance(s, rate * dt);
          this.simDirty = true;
          if (events.length) this.handleEvents(events);
        } catch (err) {
          console.error('[genesis] simulation error', err);
          rate = 0;
          this.speed.value = 0;
          this.pushNotice('error', `Simulation error — time has been paused. ${(err as Error)?.message ?? ''}`.trim());
        }
      }
      // Multiplayer: the state moves in server ticks (4 per second); visuals run on at the measured rate in between.
      if (this.sessionMode.peek() === 'multi' && this.net && this.connection.peek()?.status === 'synced') rate = this.net.yearsPerSecond;
      // Co-op guest: the host's snapshots move the state; visuals run on at the host's speed in between.
      if (this.coopGuest && speed > 0) rate = sim.timeRate(s, speed);
      this.playtimeSec += dt;
      this.sinceAutosave += dt;
    }

    let age = s.age;
    if (playing && rate > 0 && this.sessionMode.peek() === 'multi' && this.net) {
      age += rate * Math.min(0.5, Math.max(0, (now - this.net.lastTickAt) / 1000));
    }
    if (playing && rate > 0 && this.coopGuest) age += rate * Math.min(1.5, Math.max(0, (now - this.coopSnapAt) / 1000));

    this.renderer.resize();
    this.renderer.frame({
      dtReal: dt,
      simRate: rate,
      realTime: !!s.empire,
      age,
      system: sim.system(s, this.viewedSystem.peek()),
      visual: this.visualOf,
      knowledge: this.knowledgeOf,
      space: this.spaceOf,
      mode: this.viewMode.peek(),
      galaxy: this.galaxyOf,
    });

    if (now - this.lastUi >= UI_INTERVAL_MS) {
      this.lastUi = now;
      this.refreshUi();
      const every = this.settings.peek().autosaveSec;
      if (playing && every > 0 && this.sinceAutosave >= every && this.sessionMode.peek() === 'single') this.autosave();
    }
  };

  /**
   * Phase 6: what of the player's space programme is drawn on each body, from the stored state and the
   * settlement views (BodyVisualState satellites / stations / colonyLights / colonyDomes). Cheap; runs with the UI.
   */
  private refreshPresence(): void {
    const s = this.displayState;
    const space = s.space;
    const civId = s.player.civId;
    const next = new Map<BodyId, Presence>();
    const at = (id: BodyId): Presence => {
      let p = next.get(id);
      if (!p) next.set(id, (p = { satellites: 0, stations: 0, colonyLights: 0, colonyDomes: 0 }));
      return p;
    };
    if (space) {
      for (const u of space.infrastructure) {
        if (u.civId !== civId || (u.retiresAge !== null && u.retiresAge <= s.age)) continue;
        if (u.defId === 'space-station' || u.defId === 'orbital-shipyard') at(u.bodyId).stations!++;
        else at(u.bodyId).satellites!++;
      }
      const people = new Map<BodyId, number>();
      for (const st of space.settlements) {
        if (st.civId !== civId || st.status !== 'active' || st.population <= 0) continue;
        const p = at(st.bodyId);
        const n = (people.get(st.bodyId) ?? 0) + st.population;
        people.set(st.bodyId, n);
        // 1 ≈ a 10-million colony (BodyVisualState.colonyLights); rounded so the key changes only visibly.
        p.colonyLights = Math.round(Math.min(1, Math.log10(1 + n) / 7) * 100) / 100;
        const habitat = sim.settlementView(s, st.id)?.habitat ?? 'sealed-habitats';
        const domes = habitat === 'sealed-habitats' ? 1 : habitat === 'protective-gear' ? 0.5 : 0;
        p.colonyDomes = Math.round(Math.max(p.colonyDomes ?? 0, domes * Math.min(1, 0.35 + Math.log10(1 + st.population) / 5)) * 100) / 100;
      }
    }
    const key = JSON.stringify([...next]);
    if (key === this.presenceKey) return;
    this.presenceKey = key;
    this.presence = next;
    this.merged.clear();
  }

  private refreshUi(): void {
    this.refreshPresence();
    if (this.sessionMode.peek() === 'multi' && this.simDirty) this.refreshInbox();
    if (this.viewMode.peek() === 'galaxy') this.refreshGalaxyMap(false);
    if (this.simDirty) {
      this.simDirty = false;
      this.mapDirty = true;
      this.simDirtySinceMap = true;
      this.tick.value++;
    }
    const now = performance.now();
    if (this.mapDirty && now - this.lastMap >= MAP_INTERVAL_MS) this.refreshMap();
    const v = this.renderer.getView();
    const cur = this.view.peek();
    if (
      v.level !== cur.level || v.focusId !== cur.focusId || v.transitioning !== cur.transitioning ||
      Math.abs(v.distanceKm - cur.distanceKm) > Math.max(1, cur.distanceKm) * 0.01
    ) {
      this.view.value = { ...v };
    }
    const busy = this.renderer.isBusy();
    if (busy !== this.busy.peek()) this.busy.value = busy;
    // Multiplayer, a home world in another system: that system was built during the jump, before its clock had the game's
    // age, so the sun-facing arrival was computed for the wrong orbital position. Once it runs, frame the day side again.
    const home = this.refocusHome;
    if (home && !busy && v.focusId === home && !v.transitioning) {
      this.refocusHome = null;
      this.renderer.focus(home, { instant: true });
    }
  }

  private refocusHome: BodyId | null = null;

  private handleEvents(events: GameEvent[]): void {
    const major = events.filter((e) => e.severity === 'major' && this.eventVisible(e));
    if (!major.length) return;
    this.coopHost?.events(major);
    this.majorEvents.value = [...this.majorEvents.peek(), ...major];
    // Multiplayer: time belongs to the server; a major event never pauses it.
    if (this.sessionMode.peek() === 'single' && !this.coopGuest && this.settings.peek().pauseOnMajorEvent && this.speed.peek() > 0) {
      this.speedBeforeEvent = this.speed.peek();
      this.speed.value = 0;
    }
  }

  /* ------------------------------------------------------------------ session */

  newGame(opts: NewGameOptions): void {
    const scenario = sim.scenarios.find((s) => s.id === opts.scenarioId);
    if (!scenario || !scenario.available) {
      this.pushNotice('error', 'That starting period is not playable yet.');
      return;
    }
    this.endCoop();
    this.enterGame(sim.createGame(opts), { speed: 2, playtimeSec: 0, camera: null });
  }

  private enterGame(state: GameState, session: SessionState): void {
    this.state = state;
    this.playtimeSec = session.playtimeSec;
    this.sinceAutosave = 0;
    this.speedBeforeEvent = null;
    this.majorEvents.value = [];
    this.selectedNation.value = null;
    this.hoveredNation.value = null;
    this.mapHover.value = null;
    this.selectedSpecies.value = null;
    this.selectedAlienCiv.value = null;
    this.selectedMission.value = null;
    this.selectedSettlement.value = null;
    this.selectedAnomaly.value = null;
    this.resetGalaxyView();
    this.speed.value = session.speed;
    if (session.speed > 0) this.lastRunningSpeed = session.speed;
    this.viewedSystem.value = state.player.homeSystemId;
    this.screen.value = 'game';
    const home = state.player.homeBodyId;
    this.selection.value = home;
    if (session.camera) this.renderer.setCameraState(session.camera);
    else if (home) this.renderer.focus(home, { instant: true });
    this.syncMap();
    this.tick.value++;
  }

  private session(): SessionState {
    // The viewed system is not saved (a load opens at home), so a camera placed in another system is not either.
    const home = this.viewedSystem.peek() === this.state?.player.homeSystemId;
    return { speed: this.speed.peek(), playtimeSec: this.playtimeSec, camera: home ? this.renderer.getCameraState() : null };
  }

  quitToMenu(): void {
    if (this.sessionMode.peek() === 'multi') {
      this.leaveMultiplayer();
      return;
    }
    this.autosave();
    this.endCoop();
    this.state = null;
    this.speed.value = 0;
    this.majorEvents.value = [];
    this.selection.value = null;
    this.selectedNation.value = null;
    this.hoveredNation.value = null;
    this.mapHover.value = null;
    this.selectedSpecies.value = null;
    this.selectedAlienCiv.value = null;
    this.selectedMission.value = null;
    this.selectedSettlement.value = null;
    this.selectedAnomaly.value = null;
    this.resetGalaxyView();
    this.viewedSystem.value = this.backdrop.player.homeSystemId;
    this.screen.value = 'menu';
    const home = this.backdrop.player.homeBodyId;
    if (home) this.renderer.focus(home, { instant: true });
    this.syncMap();
    this.tick.value++;
  }

  /* ------------------------------------------------------------------ commands & time */

  /** Send a command to the simulation. The UI updates immediately on success. */
  dispatch(cmd: Command): CommandResult {
    if (!this.state) return { ok: false, error: 'No game in progress.' };
    // Multiplayer: the server decides; the verdict arrives as an ack, the effect in a tick.
    if (this.sessionMode.peek() === 'multi') {
      if (!this.net) return { ok: false, error: 'Not connected to a server.' };
      if (this.mpIdentity.peek()?.role === 'spectator') return { ok: false, error: 'Spectators cannot give orders.' };
      return this.net.sendCommand(cmd) > 0 ? { ok: true, pending: true } : { ok: false, error: 'Not connected to the server.' };
    }
    let result: CommandResult;
    try {
      result = sim.applyCommand(this.state, cmd);
    } catch (err) {
      console.error('[genesis] command failed', cmd, err);
      result = { ok: false, error: (err as Error)?.message ?? 'Command failed.' };
    }
    if (result.ok) {
      this.simDirtySinceMap = true;
      this.tick.value++;
      if (cmd.type.startsWith('geo.')) this.refreshMap();
    }
    return result;
  }

  /**
   * Empire mode: run one of the `sim.empire` actions on the live state. Failures become an error notice
   * (and are returned); success refreshes the UI and shows the action's message.
   */
  empireAct(fn: (state: GameState) => { ok: boolean; error?: string; message?: string }, quiet = false): boolean {
    const s = this.state;
    if (!s?.empire || this.sessionMode.peek() !== 'single') return false;
    if (this.coopGuest) {
      this.pushNotice('error', 'In a shared game, use the game buttons (this action cannot be sent to the host).');
      return false;
    }
    let r: { ok: boolean; error?: string; message?: string };
    try {
      r = fn(s);
    } catch (err) {
      console.error('[genesis] empire action failed', err);
      r = { ok: false, error: (err as Error)?.message ?? 'Action failed.' };
    }
    if (!r.ok) {
      this.pushNotice('error', r.error ?? 'That is not possible right now.');
      return false;
    }
    this.simDirty = true;
    this.tick.value++;
    if (r.message && !quiet) this.pushNotice('success', r.message);
    this.coopHost?.push();
    return true;
  }

  /**
   * Empire mode: one player action as data. Runs it here, or (co-op guest) sends it to the host, whose answer comes
   * back as a notice. This is what the Empire buttons call, so actions work the same alone and together.
   */
  empireDo(a: EmpireAction, quiet = false): boolean {
    const s = this.state;
    if (!s?.empire || this.sessionMode.peek() !== 'single') return false;
    if (this.coopGuest) {
      if (!this.coopGuest.act(a)) this.pushNotice('error', 'Not connected to the shared game.');
      return true;
    }
    return this.empireAct((st) => GameApp.runEmpireAction(st, a), quiet);
  }

  private static runEmpireAction(s: GameState, a: EmpireAction): ActionResult {
    switch (a.k) {
      case 'build': return sim.empire.build(s, a.id as Parameters<typeof sim.empire.build>[1]);
      case 'buildSite': return sim.empire.buildSite(s, a.body, a.id as Parameters<typeof sim.empire.buildSite>[2]);
      case 'research': return sim.empire.startResearch(s, a.id);
      case 'colonize': return sim.empire.colonize(s, a.id as Parameters<typeof sim.empire.colonize>[1]);
      case 'attack': return sim.empire.attack(s, a.id as Parameters<typeof sim.empire.attack>[1]);
      case 'survey': return sim.empire.survey(s, a.id as Parameters<typeof sim.empire.survey>[1]);
      case 'mine': return sim.empire.startMining(s, a.id as Parameters<typeof sim.empire.startMining>[1]);
      case 'stopMine': return sim.empire.stopMining(s, a.id as Parameters<typeof sim.empire.stopMining>[1]);
      case 'emigrate': return sim.empire.emigrate(s, a.id as Parameters<typeof sim.empire.emigrate>[1]);
      default: return { ok: false, error: 'Unknown action.' };
    }
  }

  /* ------------------------------------------------------------------ co-op (play together) */

  /** Host: share the running Empire game; resolves with the room code (null + notice on failure). */
  async startSharing(): Promise<string | null> {
    const s = this.state;
    if (!s?.empire || this.sessionMode.peek() !== 'single' || this.coopGuest) return null;
    if (this.coopHost) return this.coopHost.info.code || null;
    const host = new CoopHost({
      action: (a) => {
        const st = this.state;
        if (!st?.empire || this.coopHost !== host) return { ok: false, error: 'The game is not running.' };
        let r: ActionResult;
        try { r = GameApp.runEmpireAction(st, a); } catch (err) { r = { ok: false, error: (err as Error)?.message ?? 'Action failed.' }; }
        if (r.ok) {
          this.simDirty = true;
          this.tick.value++;
          if (r.message) this.pushNotice('info', `Teammate: ${r.message}`);
        }
        return r;
      },
      speed: (level) => {
        if (this.coopHost !== host) return;
        this.speedBeforeEvent = null;
        if (level > 0) this.lastRunningSpeed = level;
        this.speed.value = level;
      },
      snapshot: () => ({ text: sim.serialize(this.state!), speed: this.speed.peek() }),
      info: (info) => { if (this.coopHost === host) this.coop.value = info; },
    });
    this.coopHost = host;
    this.coop.value = { ...host.info };
    try {
      return await host.open();
    } catch (err) {
      if (this.coopHost === host) {
        this.coopHost = null;
        this.coop.value = null;
        this.pushNotice('error', (err as Error)?.message ?? 'Could not start sharing.');
      }
      return null;
    }
  }

  /** Guest: join a friend's shared Earth by room code. Resolves false with an error text on failure. */
  async joinCoop(code: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.sessionMode.peek() === 'multi') this.closeMultiplayer();
    if (this.state) this.quitToMenu();
    this.endCoop();
    const guest = new CoopGuest(code, {
      state: (text, speed) => {
        if (this.coopGuest !== guest) return;
        let next: GameState;
        try { next = sim.deserialize(text); } catch (err) { console.warn('[genesis] co-op snapshot unreadable', err); return; }
        this.coopSnapAt = performance.now();
        if (this.speed.peek() !== speed) this.speed.value = speed;
        if (this.state && this.screen.peek() === 'game') {
          this.state = next;
          this.simDirty = true;
          this.galaxyMapState = null;
          this.syncMap();
          this.tick.value++;
        } else {
          this.enterGame(next, { speed, playtimeSec: 0, camera: null });
        }
      },
      events: (events) => { if (this.coopGuest === guest) this.handleEvents(events); },
      result: (r) => {
        if (this.coopGuest !== guest) return;
        if (!r.ok) this.pushNotice('error', r.error ?? 'That is not possible right now.');
        else if (r.message) this.pushNotice('success', r.message);
      },
      info: (info) => { if (this.coopGuest === guest) this.coop.value = info; },
      ended: (reason) => {
        if (this.coopGuest !== guest) return;
        // quitToMenu skips the autosave while coopGuest is set (the host's world is not this player's save).
        if (this.state) this.quitToMenu();
        this.endCoop();
        this.pushNotice('info', reason);
      },
    });
    this.coopGuest = guest;
    this.coop.value = { ...guest.info };
    try {
      await guest.join();
      return { ok: true };
    } catch (err) {
      if (this.coopGuest === guest) { this.coopGuest = null; this.coop.value = null; }
      return { ok: false, error: (err as Error)?.message ?? 'Could not join.' };
    }
  }

  /** Stop sharing (host) or leave the shared game (guest; also returns to the menu). */
  leaveCoop(): void {
    if (this.coopGuest) { this.quitToMenu(); return; }
    this.endCoop();
  }

  private endCoop(): void {
    const host = this.coopHost;
    const guest = this.coopGuest;
    this.coopHost = null;
    this.coopGuest = null;
    host?.close();
    guest?.close();
    if (host || guest) this.coop.value = null;
  }

  /** Game years per real second at the current speed (0 = paused); in multiplayer the server's speed. */
  yearsPerRealSecond(): number {
    if (!this.state) return 0;
    const speed = this.sessionMode.peek() === 'multi' ? this.connection.peek()?.speed ?? 0 : this.speed.peek();
    return sim.timeRate(this.state, speed);
  }

  setSpeed(level: SpeedLevel): void {
    // Multiplayer: a request / vote; the server's speed comes back in `connection.speed`.
    if (this.sessionMode.peek() === 'multi') {
      this.net?.voteSpeed(level);
      return;
    }
    // Co-op guest: the host owns time; its new speed comes back with the next snapshot.
    if (this.coopGuest) {
      if (level > 0) this.lastRunningSpeed = level;
      this.coopGuest.speed(level);
      return;
    }
    this.speedBeforeEvent = null;
    if (level > 0) this.lastRunningSpeed = level;
    this.speed.value = level;
    this.coopHost?.push();
  }

  togglePause(): void {
    this.setSpeed(this.speed.peek() > 0 ? 0 : this.lastRunningSpeed);
  }

  /** Close the cinematic panel of a major event; resumes time if it was auto-paused. */
  dismissMajorEvent(id: number): void {
    const rest = this.majorEvents.peek().filter((e) => e.id !== id);
    this.majorEvents.value = rest;
    if (rest.length === 0 && this.speedBeforeEvent !== null) {
      this.speed.value = this.speedBeforeEvent;
      this.speedBeforeEvent = null;
    }
  }

  /* ------------------------------------------------------------------ camera */

  select(bodyId: BodyId | null): void {
    this.selection.value = bodyId;
  }

  /** Select a body and fly to it; a body of another star system switches the view to that system first. */
  focusBody(bodyId: BodyId): void {
    if (this.state?.empire && sim.empire.knowledge(this.state, bodyId) === 0) return;
    const sys = bodyId.split(':')[0];
    if (sys && sys !== this.viewedSystem.peek() && this.viewSystem(sys)) {
      this.selection.value = bodyId;
      this.renderer.focus(bodyId, { instant: true });
      return;
    }
    this.selection.value = bodyId;
    this.renderer.focus(bodyId);
  }

  zoomToLevel(level: ViewLevel): void {
    this.renderer.zoomToLevel(level);
  }

  /** Phase 5: select a discovered species (null clears). Also selects its civilization when one is known. */
  selectSpecies(id: SpeciesId | null): void {
    this.selectedSpecies.value = id;
    const view = id ? sim.speciesView(this.displayState, id) : null;
    this.selectedAlienCiv.value = view?.civId ?? null;
  }

  /** Phase 5: select a discovered alien civilization (null clears), with its species. */
  selectAlienCiv(id: AlienCivId | null): void {
    this.selectedAlienCiv.value = id;
    const view = id ? sim.alienCivView(this.displayState, id) : null;
    this.selectedSpecies.value = view?.speciesId ?? null;
  }

  /**
   * Show another star system (any id of `sim.systemViews`). Returns false (and changes nothing)
   * for an unknown id. The renderer rebuilds the scene on the next frame.
   */
  viewSystem(id: SystemId): boolean {
    try {
      sim.system(this.displayState, id);
    } catch {
      return false;
    }
    if (id === this.viewedSystem.peek()) return true;
    // Empire mode: only star systems where something was discovered.
    const st = this.state;
    if (st?.empire && !sim.empire.viewableSystems(st).includes(id)) return false;
    this.viewedSystem.value = id;
    this.selection.value = null;
    // Back home: open on the home world (the renderer applies the focus when the system arrives).
    // Elsewhere the renderer frames the whole system.
    const s = this.displayState;
    if (id === s.player.homeSystemId && s.player.homeBodyId) {
      this.selection.value = s.player.homeBodyId;
      this.renderer.focus(s.player.homeBodyId, { instant: true });
    }
    this.mapHover.value = null;
    return true;
  }

  /** Show the home system again (focused on the home world). */
  viewHome(): void {
    this.viewSystem(this.displayState.player.homeSystemId);
  }

  /** True when the 3D view shows the player's home system. */
  get viewingHome(): boolean {
    return this.viewedSystem.peek() === this.displayState.player.homeSystemId;
  }

  /* ------------------------------------------------------------------ galaxy map (Phase 7) */

  private resetGalaxyView(): void {
    this.viewMode.value = 'system';
    this.selectedGalaxySystem.value = null;
    this.hoveredGalaxySystem.value = null;
    this.galaxyHover.value = null;
    this.galaxyMap.value = null;
    this.galaxyMapState = null;
  }

  /**
   * Re-query `sim.galaxyMap` (at most every MAP_INTERVAL_MS unless forced) and keep the previous object when
   * its revision did not change, so the renderer re-uploads buffers only on real changes.
   */
  refreshGalaxyMap(force = true): GalaxyMapView | null {
    const s = this.state;
    if (!s) return null;
    const now = performance.now();
    const cur = this.galaxyMap.peek();
    if (!force && cur && this.galaxyMapState === s && now - this.lastGalaxyMap < MAP_INTERVAL_MS) return cur;
    if (!force && cur && this.galaxyMapState === s && !this.simDirtySinceMap) return cur;
    this.lastGalaxyMap = now;
    this.simDirtySinceMap = false;
    const next = sim.galaxyMap(s);
    if (!cur || this.galaxyMapState !== s || next.revision !== cur.revision) {
      this.galaxyMapState = s;
      this.galaxyMap.value = next;
      return next;
    }
    return cur;
  }

  /** Show the galaxy map (or the star system again). Entering the map frames the selected system (or the viewed one). */
  setViewMode(mode: 'system' | 'galaxy'): void {
    if (!this.state || this.screen.peek() !== 'game') return;
    if (mode === this.viewMode.peek()) return;
    // Empire mode has no galaxy map: stars appear in the Planets panel as they are discovered.
    if (mode === 'galaxy' && this.state.empire) return;
    if (mode === 'galaxy') {
      this.refreshGalaxyMap(true);
      // Frame the selected system, else the one the 3D view showed (without selecting it).
      this.renderer.focusGalaxy(this.selectedGalaxySystem.peek() ?? this.viewedSystem.peek(), { instant: true, radiusLy: 30 });
    } else {
      this.clearGalaxyHover();
    }
    this.viewMode.value = mode;
    this.mapHover.value = null;
  }

  /** Select a system of the neighbourhood (null clears); unknown ids are ignored. */
  selectGalaxySystem(id: SystemId | null): void {
    if (id !== null && (!this.state || !sim.galaxySystem(this.state, id))) return;
    this.selectedGalaxySystem.value = id;
  }

  /** Open the galaxy map on a system (selected and flown to). */
  showInGalaxy(id: SystemId): void {
    if (!this.state) return;
    this.selectGalaxySystem(id);
    if (this.viewMode.peek() !== 'galaxy') {
      this.setViewMode('galaxy');
      this.renderer.focusGalaxy(id, { instant: true, radiusLy: 30 });
    } else {
      this.renderer.focusGalaxy(id);
    }
  }

  /** Leave the galaxy map into a star system (the 3D view switches to it). Returns false for an unknown system. */
  enterSystem(id: SystemId): boolean {
    if (!this.viewSystem(id)) return false;
    this.setViewMode('system');
    return true;
  }

  private galaxyRaf = 0;
  private galaxyPointer: { x: number; y: number } | null = null;
  private simDirtySinceMap = true;

  private onGalaxyPointer(canvas: HTMLCanvasElement, e: PointerEvent): void {
    if (this.viewMode.peek() !== 'galaxy' || this.screen.peek() !== 'game') return;
    const r = canvas.getBoundingClientRect();
    this.galaxyPointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (this.galaxyRaf) return;
    this.galaxyRaf = requestAnimationFrame(() => {
      this.galaxyRaf = 0;
      const p = this.galaxyPointer;
      if (!p || this.viewMode.peek() !== 'galaxy') return;
      const id = this.renderer.galaxySystemAt(p.x, p.y);
      if (id !== this.hoveredGalaxySystem.peek()) this.hoveredGalaxySystem.value = id;
      const prev = this.galaxyHover.peek();
      if (!id) { if (prev) this.galaxyHover.value = null; return; }
      if (!prev || prev.id !== id || Math.abs(prev.x - p.x) + Math.abs(prev.y - p.y) >= 2) this.galaxyHover.value = { id, x: p.x, y: p.y };
    });
  }

  private clearGalaxyHover(): void {
    this.galaxyPointer = null;
    if (this.hoveredGalaxySystem.peek() !== null) this.hoveredGalaxySystem.value = null;
    if (this.galaxyHover.peek() !== null) this.galaxyHover.value = null;
  }

  /* ------------------------------------------------------------------ world map */

  /** Colour the globe by a map mode ('none' = off). */
  setMapMode(mode: MapMode): void {
    if (mode !== 'none' && !sim.geoMapModes.includes(mode)) return;
    this.mapMode.value = mode;
    this.refreshMap();
  }

  /** Select a nation (null = none). Unknown ids are ignored. */
  selectNation(id: NationId | null): void {
    if (id !== null && (!this.state || !sim.nationView(this.state, id))) return;
    if (id === this.selectedNation.peek()) return;
    this.selectedNation.value = id;
    this.refreshMap();
  }

  /**
   * Tell the renderer which body carries the map and what its territories are. Cheap when nothing
   * changed; a game without states yet (prehistory) keeps the map that is already loaded.
   */
  private syncMap(): void {
    const s = this.displayState;
    if (!this.isEarthCiv || s.empire) {
      // Empire mode: no political map. Multiplayer, a civilization founded on another world: Earth's political map is not theirs to draw.
      this.renderer.setMap(null, []);
      this.refreshMap();
      return;
    }
    const territories = sim.territories(s);
    if (territories.length > 0) {
      this.mapTerritories = territories;
      this.mapIndex = new Map(territories.map((t, i) => [t.id, i]));
      this.mapCount = territories.length;
      this.renderer.setMap(s.player.homeBodyId, territories);
    }
    this.refreshMap();
  }

  /** Recompute what the globe shows: one cheap sim query and one small texture upload. */
  private refreshMap(): void {
    this.mapDirty = false;
    this.lastMap = performance.now();
    const s = this.state;
    if (!s || this.screen.peek() !== 'game' || !this.isEarthCiv || s.empire || sim.geoStatus(s).phase === 'locked') {
      this.renderer.setMapOverlay(null);
      if (this.mapView.peek() !== null) this.mapView.value = null;
      if (this.mapHover.peek() !== null) this.mapHover.value = null;
      if (this.hoveredNation.peek() !== null) this.hoveredNation.value = null;
      return;
    }
    let selected = this.selectedNation.peek();
    if (selected !== null && !sim.nationView(s, selected)) {
      // The nation is gone (absorbed): drop the selection.
      selected = null;
      this.selectedNation.value = null;
    }
    const mode = this.mapMode.peek();
    const view = mode === 'none' ? null : sim.geoMap(s, mode, selected);
    const territories = view ? view.cells.map((c) => c.territory) : sim.territories(s);
    this.mapTerritories = territories;
    this.mapView.value = view;
    this.renderer.setMapOverlay(buildMapOverlay(territories, this.mapIndex, this.mapCount, view, selected, this.hoveredNation.peek()));
  }

  private onMapPointer(type: 'hover' | 'click', territory: number, x: number, y: number): void {
    const view = this.mapView.peek();
    if (!view || this.screen.peek() !== 'game') return;
    const cell = territory >= 0 ? view.cells.find((c) => this.mapIndex.get(c.territory.id) === territory) ?? null : null;
    const nationId = cell?.territory.nationId ?? null;
    if (type === 'click') {
      if (nationId) this.selectNation(nationId);
      return;
    }
    if (nationId !== this.hoveredNation.peek()) {
      this.hoveredNation.value = nationId;
      this.renderer.setMapOverlay(buildMapOverlay(this.mapTerritories, this.mapIndex, this.mapCount, view, this.selectedNation.peek(), nationId));
    }
    const prev = this.mapHover.peek();
    if (!cell || !nationId) {
      if (prev !== null) this.mapHover.value = null;
    } else if (!prev || Math.abs(prev.x - x) + Math.abs(prev.y - y) >= 2 || prev.text !== cell.text || prev.title !== (cell.nationName ?? '')) {
      this.mapHover.value = { x, y, title: cell.nationName ?? cell.territory.name, text: cell.text };
    }
  }

  /* ------------------------------------------------------------------ saves */

  private autosave(): void {
    // Multiplayer worlds are saved by the server only.
    if (!this.state || this.screen.peek() !== 'game' || this.sessionMode.peek() === 'multi' || this.coopGuest) return;
    this.sinceAutosave = 0;
    try {
      this.saves.write(AUTOSAVE_SLOT, this.state, this.session(), 'Autosave');
      this.saveList.value = this.saves.list();
    } catch (err) {
      console.warn('[genesis] autosave failed', err);
    }
  }

  /** Save to a slot (a new one when omitted). Returns the metadata, or null on failure. */
  saveGame(slot?: string, name?: string): SaveMeta | null {
    if (!this.state) return null;
    if (this.sessionMode.peek() === 'multi') {
      this.pushNotice('info', 'Multiplayer worlds are saved by the server.');
      return null;
    }
    try {
      const meta = this.saves.write(slot ?? this.saves.newSlotId(), this.state, this.session(), name);
      this.saveList.value = this.saves.list();
      this.pushNotice(
        this.saves.persistent ? 'success' : 'info',
        this.saves.persistent ? `Saved “${meta.name}”.` : 'Saved for this session only — browser storage is unavailable. Use Export to keep a file.',
      );
      return meta;
    } catch (err) {
      this.pushNotice('error', `Could not save: ${(err as Error)?.message ?? 'unknown error'}`);
      return null;
    }
  }

  private applyLoaded(loaded: LoadedSave): void {
    if (this.sessionMode.peek() === 'multi') this.closeMultiplayer();
    this.endCoop();
    // Loaded games always resume paused so the player can orient themselves.
    this.enterGame(loaded.state, { ...loaded.session, speed: 0 });
    if (loaded.session.speed > 0) this.lastRunningSpeed = loaded.session.speed;
  }

  loadGame(slot: string): boolean {
    try {
      this.applyLoaded(this.saves.read(slot));
      this.pushNotice('success', 'Game loaded.');
      return true;
    } catch (err) {
      this.pushNotice('error', `Could not load: ${(err as Error)?.message ?? 'unknown error'}`);
      return false;
    }
  }

  deleteSave(slot: string): void {
    this.saves.remove(slot);
    this.saveList.value = this.saves.list();
  }

  /** Portable save file contents for the current game, or null when no game is running. */
  exportSave(): { filename: string; text: string } | null {
    if (!this.state || this.sessionMode.peek() === 'multi') return null;
    const clock = sim.clock(this.state, this.speed.peek()).primary.replace(/[^\w-]+/g, '_');
    return {
      filename: `genesis_${clock}.genesis.json`,
      text: this.saves.exportText(this.state, this.session(), `Export — ${clock}`),
    };
  }

  importSave(text: string): boolean {
    try {
      this.applyLoaded(this.saves.importText(text));
      this.pushNotice('success', 'Save file imported.');
      return true;
    } catch (err) {
      this.pushNotice('error', `Could not import: ${(err as Error)?.message ?? 'unknown error'}`);
      return false;
    }
  }


  /* ------------------------------------------------------------------ multiplayer (Phase 8) */

  /** The civilization this client plays (multi); null in singleplayer or before a slot is claimed. */
  get myCivId(): CivId | null {
    if (this.sessionMode.peek() !== 'multi') return this.state?.player.civId ?? null;
    const real = this.net?.state;
    const slotId = this.mpIdentity.peek()?.slotId;
    if (!real?.multiplayer || !slotId) return null;
    return real.multiplayer.slots.find((x) => x.id === slotId)?.civId ?? null;
  }

  /** False only in multiplayer for a civilization founded on another world (Earth's nations / alien search stay with slot 1). */
  get isEarthCiv(): boolean {
    if (this.sessionMode.peek() !== 'multi') return true;
    const real = this.net?.state;
    return !real || !this.state || this.state.player.civId === real.player.civId;
  }

  /** Whether an event concerns this player (multiplayer shares one log; singleplayer: always). */
  eventVisible(e: GameEvent): boolean {
    if (this.sessionMode.peek() !== 'multi') return true;
    const mine = this.state?.player.civId;
    const ref = e.ref;
    if (!ref?.civId || !mine) return true;
    return ref.civId === mine || ref.otherCivId === mine;
  }

  /**
   * Connect to a GENESIS server (ws:// URL). Resolves false (with a notice) when it cannot be reached. On success the
   * lobby opens; the game view opens once the world is running and this client has a civilization (or spectates).
   */
  async connectMultiplayer(url: string, name: string, role: NetRole = 'player'): Promise<boolean> {
    if (this.state && this.sessionMode.peek() === 'single') this.quitToMenu();
    this.closeMultiplayer();
    const session = new MultiplayerSession(url, name, role, {
      message: (m) => this.onServerMessage(m),
      state: () => this.onServerState(),
      tick: (events) => {
        this.simDirty = true;
        if (events.length) this.handleEvents(events);
      },
      rejected: (cmd, code, error) => {
        this.mpLastReject.value = { type: cmd?.type ?? 'command', code, error, at: Date.now() };
        this.pushNotice('error', `The server refused the order: ${error}`);
      },
      accepted: (cmd) => {
        if (cmd?.type.startsWith('mp.')) this.pushNotice('success', 'The server accepted the order.');
        this.simDirty = true;
      },
      info: (info) => {
        if (this.net !== session) return;
        this.connection.value = info;
        if (this.speed.peek() !== info.speed) this.speed.value = info.speed;
      },
    });
    this.net = session;
    this.sessionMode.value = 'multi';
    this.chat.value = [];
    this.lobby.value = null;
    this.mpIdentity.value = null;
    this.mpInbox.value = [];
    this.mpLastReject.value = null;
    this.seenProposalId = 0;
    this.connection.value = { ...session.info };
    try {
      await session.connect();
    } catch (err) {
      if (this.net === session) this.closeMultiplayer();
      this.pushNotice('error', (err as Error)?.message ?? `Could not connect to ${url}.`);
      return false;
    }
    if (this.net !== session) return false;
    this.screen.value = 'lobby';
    return true;
  }

  private onServerMessage(m: ServerMessage): void {
    const net = this.net;
    if (!net) return;
    switch (m.t) {
      case 'welcome':
      case 'lobby':
        if (m.t === 'lobby') this.lobby.value = m;
        this.mpIdentity.value = net.identity ? { ...net.identity } : null;
        this.maybeEnterMultiplayerGame();
        break;
      case 'presence': {
        const cur = this.lobby.peek();
        if (cur) this.lobby.value = { ...cur, players: m.players };
        break;
      }
      case 'chat': {
        const list = this.chat.peek();
        if (list.some((l) => l.id === m.id)) break;
        this.chat.value = [...list, { id: m.id, from: m.from, name: m.name, text: m.text, at: m.at }].slice(-CHAT_KEEP);
        break;
      }
      case 'error':
        // A rate-limited resync is retried by the session; the connection indicator shows it.
        if (!(m.code === 'rate-limited' && /resync/i.test(m.message))) this.pushNotice('error', m.message);
        break;
      default:
        break;
    }
  }

  /** A snapshot replaced the replica: re-point the view (same camera / panels) or enter the game. */
  private onServerState(): void {
    const real = this.net?.state;
    if (!real) return;
    this.simDirty = true;
    if (this.state && this.screen.peek() === 'game') {
      const civ = this.myCivId ?? real.player.civId;
      this.state = civ ? sim.viewerState(real, civ) : real;
      this.galaxyMapState = null;
      this.syncMap();
      this.tick.value++;
      return;
    }
    this.maybeEnterMultiplayerGame();
  }

  private maybeEnterMultiplayerGame(): void {
    const net = this.net;
    const id = this.mpIdentity.peek();
    const real = net?.state;
    if (!net || !id || !real || this.screen.peek() === 'game') return;
    if (id.phase === 'lobby') return;
    const civ = id.role === 'spectator' ? real.player.civId : this.myCivId;
    if (!civ) return;
    const view = sim.viewerState(real, civ);
    this.enterGame(view, { speed: this.connection.peek()?.speed ?? 0, playtimeSec: 0, camera: null });
    if (view.player.homeSystemId !== this.backdrop.player.homeSystemId) this.refocusHome = view.player.homeBodyId;
    this.speed.value = this.connection.peek()?.speed ?? 0;
    this.seenProposalId = Math.max(0, ...(real.multiplayer?.proposals.map((p) => p.id) ?? [0]));
    this.refreshInbox();
  }

  /** New proposals to this player: notice + inbox (badge). Runs with the UI refresh. */
  private refreshInbox(): void {
    const s = this.state;
    const mine = this.myCivId;
    if (!s || !mine || !s.multiplayer || this.sessionMode.peek() !== 'multi') return;
    const views = sim.playerProposalViews(s, mine).filter((p) => p.status === 'open' && p.to === mine);
    const cur = this.mpInbox.peek();
    if (views.length !== cur.length || views.some((v, i) => v.id !== cur[i].id || v.canAccept !== cur[i].canAccept)) this.mpInbox.value = views;
    for (const v of views) {
      if (v.id <= this.seenProposalId) continue;
      this.seenProposalId = v.id;
      this.pushNotice('info', `${v.fromName} proposes: ${v.summary.replace(/\.$/, '')}. Answer in the Players panel.`);
    }
  }

  /** Lobby: claim a slot / ready / start (host) / chat. Returns false when not connected. */
  mpJoin(slotId: string): boolean { return this.net?.join(slotId) ?? false; }
  mpReady(ready: boolean): boolean { return this.net?.ready(ready) ?? false; }
  mpStart(): boolean { return this.net?.start() ?? false; }
  mpChat(text: string): boolean {
    const t = text.trim();
    return t ? this.net?.chat(t) ?? false : false;
  }

  /** Reconnect now (connection indicator). */
  mpReconnect(): void {
    void this.net?.reconnectNow();
  }

  /**
   * Leave the server and return to the main menu (the world stays on the server; the token resumes it). `release` gives
   * up the civilization: the slot becomes free and the civ is run by the AI. In the lobby, leaving always frees the slot.
   */
  leaveMultiplayer(opts: { release?: boolean } = {}): void {
    this.closeMultiplayer(opts.release ?? false);
    this.state = null;
    this.speed.value = 0;
    this.majorEvents.value = [];
    this.selection.value = null;
    this.selectedNation.value = null;
    this.selectedAlienCiv.value = null;
    this.selectedSpecies.value = null;
    this.selectedMission.value = null;
    this.selectedSettlement.value = null;
    this.selectedAnomaly.value = null;
    this.resetGalaxyView();
    this.viewedSystem.value = this.backdrop.player.homeSystemId;
    this.screen.value = 'menu';
    const home = this.backdrop.player.homeBodyId;
    if (home) this.renderer.focus(home, { instant: true });
    this.syncMap();
    this.tick.value++;
  }

  private closeMultiplayer(release = false): void {
    const net = this.net;
    this.net = null;
    net?.close(release);
    this.sessionMode.value = 'single';
    this.connection.value = null;
    this.lobby.value = null;
    this.mpIdentity.value = null;
    this.mpInbox.value = [];
  }

  /* ------------------------------------------------------------------ settings & notices */

  updateSettings(patch: Partial<Settings>): void {
    const next = { ...this.settings.peek(), ...patch };
    this.settings.value = next;
    storeSettings(next);
    if (patch.quality) this.renderer.setQuality(next.quality);
    if (patch.toneMapping) this.renderer.setToneMapping(next.toneMapping);
  }

  pushNotice(kind: Notice['kind'], text: string): void {
    this.notice.value = { id: ++this.noticeId, kind, text };
  }

  clearNotice(id: number): void {
    if (this.notice.peek()?.id === id) this.notice.value = null;
  }

  /** Real seconds played in the current session (for save metadata / statistics). */
  get playtime(): number {
    return this.playtimeSec;
  }
}
