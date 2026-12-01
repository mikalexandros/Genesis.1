/**
 * The simulation facade. `src/sim/index.ts` must export `sim: SimApi`.
 *
 * The app, the UI and (later) the authoritative multiplayer server talk to the simulation
 * exclusively through this interface, so a remote implementation can replace the local one.
 */
import type {
  BodyDescriptor, BodyId, BodyInfoView, BodyVisualState, CivId, CivState, ClockView, Command,
  CommandResult, EconomyView, EraDef, GameEvent, GameState, NewGameOptions, ScenarioDef, SpeedLevel,
  PolicyDef, SocietyView, SystemDescriptor, SystemId, TechDef, TechView, UpgradeDef, UpgradeView, Years,
  BiomeDef, BiomeView, BodyConditionsView, ClimateView, EnvHazardDef, EnvHazardView, KnowledgeView, ObservationView,
  KnowledgeLevel, PlanetClassDef, ResourceAbundanceView, ResourceDef, SpeciesId, SpeciesProfile, StarSystemView, SuitabilityOptions, SuitabilityView,
  AlienCivId, TechId, AlienCivView, DiscoveryView, LifeStageDef, LifeStatsOptions, LifeStatsView, LifeView, SignatureDef, SpeciesView,
  AnomalyDef, AnomalyId, AnomalyView, ExplorationView, InfrastructureDef, InfrastructureView, MissionPlanOptions, MissionPlanView,
  MissionTarget, MissionTargetOption, MissionTypeDef, MissionTypeId, MissionView, PopulationSplitView, SettlementView,
  SpaceProgressView, SpaceStageDef, SpaceVisualState,
  AlienDiplomacyView, ColonyCharter, ColonyCharterDef, DriveTierDef, GalacticEventDef, GalacticEventView, GalaxyInfo, GalaxyMapView, GalaxyQuery,
  GalaxySystemView, TreatyDef, WorldsView,
  LeaderboardView, MultiplayerMode, MultiplayerRules, PlayerCivView, PlayerProposalView, PlayerTreatyDef, VictoryConditionDef,
  BlocView, GeoMapMode, GeoMapView, GeoStatusView, NationDetailView, NationId, NationSummaryView, RelationView, TerritoryView, WarView,
} from './types';

export interface SimApi {
  /* ---- static, data-driven catalogs ---- */
  readonly scenarios: readonly ScenarioDef[];
  readonly eras: readonly EraDef[];
  readonly upgrades: readonly UpgradeDef[];
  readonly techs: readonly TechDef[];
  readonly policies: readonly PolicyDef[];
  /** Empire mode (the simple game): actions and views on `state.empire`. */
  readonly empire: import('./empire').EmpireApi;

  /* ---- lifecycle ---- */
  /** Create a fresh game. Deterministic for a given (scenarioId, seed). */
  createGame(opts: NewGameOptions): GameState;
  /**
   * Advance the simulation by `dtYears` (≥ 0). Mutates `state` in place, sub-stepping internally so
   * results are stable for any dt. Returns the events emitted during this call (also appended to state.log).
   */
  advance(state: GameState, dtYears: Years): GameEvent[];
  /** Validate and apply a player/AI command. Mutates `state` only when the result is ok. */
  applyCommand(state: GameState, cmd: Command): CommandResult;

  /* ---- time ---- */
  /** Simulated years per real second for a speed level, adapted to the current era. 0 when paused. */
  timeRate(state: GameState, speed: SpeedLevel): number;
  clock(state: GameState, speed: SpeedLevel): ClockView;

  /* ---- universe (static descriptors, cached per seed) ---- */
  system(state: GameState, id: SystemId): SystemDescriptor;
  body(state: GameState, id: BodyId): BodyDescriptor;

  /* ---- queries (pure, cheap — may be called every frame) ---- */
  bodyVisual(state: GameState, id: BodyId): BodyVisualState;
  bodyInfo(state: GameState, id: BodyId): BodyInfoView;
  playerCiv(state: GameState): CivState | null;
  upgradeViews(state: GameState, civId: CivId): UpgradeView[];
  techViews(state: GameState, civId: CivId): TechView[];
  /** Sectors, resources, budget and policies. null for an unknown civilization. */
  economyView(state: GameState, civId: CivId): EconomyView | null;
  /** Population, society indices and what drives them. null for an unknown civilization. */
  societyView(state: GameState, civId: CivId): SocietyView | null;

  /* ---- geopolitics (the nations of the home world; see "geopolitics" in types.ts) ----
   * Pure queries. Before geopolitics exists (`state.geo === null`) lists are empty, single views
   * are null and `geoStatus` says why. Commands are the `geo.*` members of `Command`. */
  /** The map modes `geoMap` supports. */
  readonly geoMapModes: readonly GeoMapMode[];
  /** Whether geopolitics exists, its phase, world aggregates and their effect on the civilization. */
  geoStatus(state: GameState): GeoStatusView;
  /** Geopolitical events, newest first (bounded; see GeoState.news), optionally only those involving one nation. */
  geoNews(state: GameState, nationId?: NationId | null): GameEvent[];
  /** Every map cell (territory) with the keys to match it to a TopoJSON feature, and its present owner. */
  territories(state: GameState): TerritoryView[];
  /** Every nation, largest economy first. */
  nationViews(state: GameState): NationSummaryView[];
  /** One nation in full: economy, society, forces, resources, environment, relations and available actions. */
  nationView(state: GameState, id: NationId): NationDetailView | null;
  /** How two nations stand with each other, why, and what the player can do about it. */
  relationView(state: GameState, a: NationId, b: NationId): RelationView | null;
  blocViews(state: GameState): BlocView[];
  /** Wars in progress (newest first), then finished wars (most recent first). */
  warViews(state: GameState): WarView[];
  warView(state: GameState, warId: number): WarView | null;
  /**
   * Per-territory values for a map mode ('relations' is relative to `selectedId`, default the
   * home nation). Well under a millisecond: fine a few times per second, do not call it per frame.
   */
  geoMap(state: GameState, mode: GeoMapMode, selectedId?: NationId | null): GeoMapView;

  /* ---- planetary diversity (Phase 4; see "planetary diversity" in types.ts) ----
   * Pure queries, cheap enough for UI refreshes (not per frame unless stated). Unknown ids throw like
   * `body()`. Everything is gated by the player's knowledge (KNOWLEDGE RULE): a view that needs a
   * higher level than the player has returns null; fields inside views are `Known<T>`. */
  readonly planetClasses: readonly PlanetClassDef[];
  readonly resourceDefs: readonly ResourceDef[];
  readonly biomeDefs: readonly BiomeDef[];
  readonly envHazardDefs: readonly EnvHazardDef[];
  /** The home system and every nearby system the game offers, nearest first (home first). */
  systemViews(state: GameState): StarSystemView[];
  systemView(state: GameState, id: SystemId): StarSystemView;
  /** The player's knowledge of a system (best of its bodies; the star is always known) or of one body. */
  knowledge(state: GameState, id: SystemId | BodyId): KnowledgeView;
  /** Player's knowledge level of a body (0..3). Cheap: may be called every frame (renderer input). */
  knowledgeLevel(state: GameState, id: BodyId): KnowledgeLevel;
  /** The player's observation reach (from researched technologies). */
  observation(state: GameState): ObservationView;
  bodyConditions(state: GameState, id: BodyId): BodyConditionsView;
  /** null while knowledge < 2. */
  climateView(state: GameState, id: BodyId): ClimateView | null;
  /** null while knowledge < 3. */
  biomeView(state: GameState, id: BodyId): BiomeView | null;
  /** Largest abundance first. null while knowledge < 3. */
  resourceView(state: GameState, id: BodyId): ResourceAbundanceView[] | null;
  /** Most severe first. null while knowledge < 2. */
  envHazards(state: GameState, id: BodyId): EnvHazardView[] | null;
  /** Environmental profile of a species (default: the player civilization's species; humans are derived from Earth). */
  speciesProfile(state: GameState, speciesId?: SpeciesId): SpeciesProfile;
  /** Suitability of a body for a species, with the factor breakdown and what would improve it. */
  suitabilityView(state: GameState, bodyId: BodyId, opts?: SuitabilityOptions): SuitabilityView;

  /* ---- alien life (Phase 5; see "alien life" in types.ts) ----
   * Everything is OBSERVED: light-delayed (a body d ly away is seen as it was d years ago) and gated
   * by knowledge and detections; unknown = null. Only discovered species / civilizations are listed.
   * Pure queries for UI refreshes (not per frame, except `observedVisual`). Unknown ids: single views
   * return null; `lifeView` throws for an unknown body like `body()`. */
  readonly lifeStages: readonly LifeStageDef[];
  readonly signatureDefs: readonly SignatureDef[];
  /** The targeted search programme (command 'life.observe'): required technology, reach multiplier toward the target, one sentence. */
  readonly lifeProgramme: { readonly techId: TechId; readonly reachFactor: number; readonly effect: string };
  /** Life on one body as the player knows it. */
  lifeView(state: GameState, bodyId: BodyId): LifeView;
  /** Discovered intelligent species, in order of discovery. */
  speciesViews(state: GameState): SpeciesView[];
  speciesView(state: GameState, id: SpeciesId): SpeciesView | null;
  /** Discovered alien civilizations (as observed), in order of discovery. */
  alienCivViews(state: GameState): AlienCivView[];
  alienCivView(state: GameState, id: AlienCivId): AlienCivView | null;
  /** The player's life discoveries, newest first. */
  discoveries(state: GameState): DiscoveryView[];
  /** Model statistics over a sample of generated systems at the present age (a prediction, not observations). */
  lifeStats(state: GameState, opts?: LifeStatsOptions): LifeStatsView;
  /**
   * The body's appearance as the player observes it (renderer input; cheap, may be called every frame).
   * Home system: exactly `bodyVisual`. Other systems: the light-delayed biosphere / civilization,
   * showing only features the player's knowledge and detections allow (see BodyVisualState Phase 5 fields).
   */
  observedVisual(state: GameState, id: BodyId): BodyVisualState;

  /* ---- space exploration (Phase 6; see "space exploration" in types.ts) ----
   * Pure queries for UI refreshes (not per frame, except `spaceVisual`). Commands: `mission.*`, `settlement.*`.
   * Unknown ids: single views return null. Undiscovered anomalies / life are never revealed. */
  readonly missionTypes: readonly MissionTypeDef[];
  readonly infrastructureDefs: readonly InfrastructureDef[];
  readonly anomalyDefs: readonly AnomalyDef[];
  readonly spaceStages: readonly SpaceStageDef[];
  /** Every target the type could aim at (knowledge ≥ 1), with feasibility; nearest first. */
  missionTargets(state: GameState, civId: CivId, type: MissionTypeId): MissionTargetOption[];
  /** The plan for one type + target (QUERY: changes nothing). 'mission.launch' applies exactly this plan. */
  missionPlan(state: GameState, civId: CivId, type: MissionTypeId, target: MissionTarget, opts?: MissionPlanOptions): MissionPlanView;
  /** Running missions first (soonest event first), then finished ones, newest first. Default civ: all. */
  missionViews(state: GameState, civId?: CivId): MissionView[];
  missionView(state: GameState, id: number): MissionView | null;
  /** One entry per InfrastructureDef (also with 0 units). */
  infrastructureViews(state: GameState, civId: CivId): InfrastructureView[];
  /** Active settlements first (largest first), then abandoned / lost. */
  settlementViews(state: GameState, civId?: CivId): SettlementView[];
  settlementView(state: GameState, id: number): SettlementView | null;
  /** Home-world vs off-world population. */
  populationSplit(state: GameState, civId: CivId): PopulationSplitView;
  /** Discovered anomalies, newest first. */
  anomalyViews(state: GameState): AnomalyView[];
  anomalyView(state: GameState, id: AnomalyId): AnomalyView | null;
  /** Space stage 1..10 (derived from technologies + completed missions) and what the next one unlocks. */
  spaceProgress(state: GameState, civId: CivId): SpaceProgressView;
  /** Aggregate for the exploration interface (player civilization). */
  explorationView(state: GameState): ExplorationView;
  /** Renderer input: the player's craft in one system (cheap; may be called every frame). */
  spaceVisual(state: GameState, systemId: SystemId): SpaceVisualState;

  /* ---- galactic civilizations (Phase 7; see "galactic civilizations" in types.ts) ----
   * Pure queries for UI refreshes (not per frame). Commands: `alien.*`, `colony.charter`. Unknown ids: single views
   * return null. Undetected civilizations, territories and events are never revealed. */
  readonly driveTiers: readonly DriveTierDef[];
  readonly treatyDefs: readonly TreatyDef[];
  readonly colonyCharters: readonly ColonyCharterDef[];
  readonly galacticEventDefs: readonly GalacticEventDef[];
  /** The galaxy context and neighbourhood size (static per seed). */
  galaxyInfo(state: GameState): GalaxyInfo;
  /**
   * The galaxy map: LOD-friendly typed arrays over thousands of systems + territory spheres, the player's range,
   * interstellar routes and event markers. A few ms: call at UI rate when `revision` may have changed, never per frame.
   */
  galaxyMap(state: GameState, query?: GalaxyQuery): GalaxyMapView;
  /** One system of the neighbourhood (any listed id, incl. `gx-<n>`); null for an unknown id. */
  galaxySystem(state: GameState, id: SystemId): GalaxySystemView | null;
  /** Every world of the civilization (home + settlements in all systems) with light delay, loyalty, risks. */
  worldsView(state: GameState, civId: CivId): WorldsView;
  /** Why `colony.charter` would be refused now (null = it would be accepted). Same check as the command. */
  colonyCharterBlock(state: GameState, civId: CivId, settlementId: number, charter: ColonyCharter): string | null;
  /** Discovered alien civilizations as diplomatic actors (with standing 'none' until contact), nearest first. */
  alienDiplomacyViews(state: GameState): AlienDiplomacyView[];
  alienDiplomacyView(state: GameState, id: AlienCivId): AlienDiplomacyView | null;
  /** Observed large-scale events, newest first (incoming ones only when the player could know). */
  galacticEventViews(state: GameState): GalacticEventView[];
  galacticEventView(state: GameState, id: number): GalacticEventView | null;

  /* ---- multiplayer (Phase 8; see "multiplayer" in types.ts). All null / [] in singleplayer. ---- */
  readonly playerTreatyDefs: readonly PlayerTreatyDef[];
  readonly victoryConditionDefs: readonly VictoryConditionDef[];
  /** Rule presets per mode. */
  defaultRules(mode: MultiplayerMode): MultiplayerRules;
  /** createGame + multiplayer state (slot p1 = the Earth civilization; other slots unclaimed). Deterministic. */
  createMultiplayerGame(opts: NewGameOptions, rules: MultiplayerRules): GameState;
  /** The same state seen from `civId` (state.player replaced; reads and writes go through). For views only. */
  viewerState(state: GameState, civId: CivId): GameState;
  /** Commands the server applies for a civ without an active human (caretaker / AI policy). Pure. */
  caretakerCommands(state: GameState, civId: CivId): Command[];
  leaderboard(state: GameState): LeaderboardView | null;
  playerCivViews(state: GameState, viewer: CivId): PlayerCivView[];
  playerProposalViews(state: GameState, civId: CivId): PlayerProposalView[];

  /* ---- persistence ---- */
  /** JSON text of the state (includes `version`). */
  serialize(state: GameState): string;
  /** Parse + validate + migrate older versions. Throws an Error with a readable message on bad input. */
  deserialize(text: string): GameState;
}
