# GENESIS — architecture

One page. Read this before touching code.

## Layers

```
src/core/     pure helpers shared by everything (math, rng, formatting, orbits, spherical conventions)
src/sim/      the simulation — pure, deterministic, serializable. No DOM, no three.js.
src/render/   three.js renderer — READS simulation data, never mutates it.
src/ui/       Preact HUD — renders from GameApp signals, sends Commands.
src/app/      GameApp: the hub (frame loop, time control, saves, settings).
tests/        vitest unit tests (simulation, core)
tools/        node scripts (e2e, screenshots)
dev/          standalone harness pages for developing one module in isolation
```

Dependency direction: `ui → app → sim`, `app → render → sim (types + pure queries only)`, everything `→ core`.
`sim` imports nothing but `core`. `render` and `ui` never import each other.

## Contracts (do not change without updating every consumer)

| File | What it fixes |
| --- | --- |
| `src/sim/types.ts` | GameState, descriptors, commands, view models |
| `src/sim/api.ts` | `SimApi` facade — the only door into the simulation (`src/sim/index.ts` exports `sim`) |
| `src/render/api.ts` | `RenderHost` — the only door into the renderer (`src/render/index.ts` exports `createRenderer`) |
| `src/render/internal.ts` | engine ↔ planet ↔ space sub-module contracts, scaled-space units |
| `src/core/geo.ts`, `src/core/orbits.ts` | body-fixed frame, equirect mapping, ecliptic frame, Kepler ephemeris |
| `src/app/GameApp.ts` | signals + methods the UI uses (`src/ui/index.tsx` exports `mountUI(root, app)`) |

## Simulation rules

- State is plain JSON (`GameState`). It changes only through `sim.advance(state, dtYears)` and
  `sim.applyCommand(state, cmd)`. That is what makes saves, tests and a future authoritative
  multiplayer server possible — the same code runs headless in Node.
- All randomness goes through `state.rng`. Same seed + same commands ⇒ same history.
- Time is years (float64); `state.age` = years since the Big Bang. Eras define a `paceYears`
  timescale; durations, costs and time controls scale with it so every era plays at a sane tempo.
- Formulas must be stable for any step size (exponential relaxations / closed forms, internal sub-steps).
- The universe is described by immutable *descriptors* regenerated from the seed; only what changed is stored.
- Content is data: upgrades, technologies, eras and scenarios are catalog entries with numeric
  `EffectDef`s. UI text about benefits/consequences is generated from those effects — never hand-written claims.
- Aggregate, don't enumerate: populations, economies and biospheres are statistical quantities.

## Rendering rules

- Three scaled-space passes share one camera orientation (see `src/render/internal.ts`):
  BACKGROUND (sky) → SYSTEM (1 unit = 1,000,000 km) → LOCAL (1 unit = 1,000 km), depth cleared in between.
- Linear HDR workflow; tone mapping + sRGB happen once at the end of the frame.
- Planet surfaces are baked on the GPU into cube maps once, then shaded at runtime so the look
  responds to `BodyVisualState` (ice, vegetation, sea level, city lights, haze) without re-baking.
- Visual motion (spin, orbits, clouds) runs on a *visual clock* derived from `FrameInput.simRate`
  and capped so the picture stays calm even when a million years pass per second. Paused ⇒ frozen.
- Only the focused body gets hero detail; everything else is low detail or a marker. Quality presets
  (`low | medium | high | ultra`) scale bake sizes, sample counts and pixel ratio.

## UI rules

- The 3D view owns the screen; panels are layered glass on top and never cover it by default.
- Nothing decorative: a control exists only if it does something; a number exists only if the
  simulation produces it. Sections appear when their systems exist.
- UI re-reads state when `app.tick` changes (≈8 Hz), never per frame — except the label layer,
  which positions DOM nodes directly from `renderer.getLabels()`.

## Commands

```
npm run dev          # game at http://127.0.0.1:5173
npm run build        # production build in dist/
npm run typecheck    # tsc --noEmit
npm test             # vitest (simulation + core)
npm run e2e          # headless end-to-end smoke test (needs a build)
```

Dev URL parameters: `?quality=low|medium|high|ultra`.
The game is handed to tests as `window.__genesis` (the GameApp).

## Development phases

1. Playable foundation (this build) · 2. Civilization simulation · 3. Earth & geopolitics ·
4. Planetary diversity · 5. Alien life · 6. Space exploration · 7. Galactic civilizations · 8. Multiplayer

## World map and geopolitics interface (Phase 3 presentation)

**Map data → id grid.** `src/core/worldMap.ts` (pure, DOM-free, unit-tested) decodes the Natural
Earth TopoJSON (`public/assets/world/countries-50m.json`; arcs are delta-decoded, transformed, and
joined, `~i` = reversed) and rasterises the features that match `sim.territories()` into an
equirectangular `Uint8Array` of *territory index + 1* (0 = none) with an even-odd scanline fill
sampled at cell centres — no antialiasing, so every cell holds exactly one id. Rings are unwrapped
in longitude and written modulo the width (antimeridian); holes work through the even-odd rule;
sub-cell polygons claim one cell. Conventions are those of `core/geo.ts`
(`u = (lon+180)/360`, row 0 = north).

**Renderer.** `render/planet/mapLayer.ts` owns the layer for one body (`RenderContext.map`):
the id grid as a 4096×2048 R8 nearest texture (baked once per distinct territory list, ~75 ms) with
its CPU copy for picking, and a 256×2 RGBA data texture — row 0 fill colour + opacity per territory,
row 1 selected / hovered / owner. The hero surface shader (`glsl/surface.ts`, `HAS_GEO`) samples
both: the four texels around a point vote with bilinear weights, the winner fills and the line where
its share drops to one half is the border (smooth and one pixel wide when magnified); once the grid
is finer than the screen it compares neighbouring *pixels* instead, and ordinary borders fade with
distance. Borders are drawn only between different owners, so the cultures phase and conquests need
no new raster. Fills replace the land albedo (water is untouched), get a faint unlit floor on the
night side, dim the city lights and thin the clouds. Updating the overlay is one 2 KB upload.

**RenderHost additions** (`render/api.ts`): `setMap(bodyId, territories)`, `setMapOverlay(overlay)`,
`territoryAt(x, y)`, `onMapPointer(cb)`. Picking = view ray ∩ body sphere → body-fixed frame
(`bodyRotation`) → lat/lon → id grid. `Controls` reports hover and click positions; a drag is never
a click, and body picking is unchanged.

**App.** `GameApp` holds the view state (not saved): `mapMode`, `selectedNation`, `hoveredNation`,
`mapHover`, `mapView`, with `setMapMode` / `selectNation`. `app/mapOverlay.ts` turns
`sim.geoMap(state, mode, selected)` into overlay bytes (categorical colours from the nation hue,
one sequential ramp per mode, a diverging ramp for relations). The overlay is rebuilt on mode,
selection and hover changes, after `geo.*` commands, and at most every 500 ms while time runs.

**UI.** `ui/hud/MapBar.tsx` (switcher + legend, shown when geopolitics is unlocked and the home
world is in view; tooltip), `ui/panels/World.tsx` (status, sortable nation list, blocs, news),
`ui/panels/Nation.tsx` (NationDetailView, relation detail, actions), `ui/panels/Wars.tsx`. Shared
pieces live in `ui/geo/common.tsx`: `useGeo` re-renders a panel at most once a second while time
runs (and at once after a command), `ActionList` renders `GeoActionView`s and dispatches their
`command` unchanged. Selecting a nation anywhere opens the Nation panel (an effect in `ui/index.tsx`).
`tools/e2e/geo.cjs` exercises all of it on the built game.

## Planetary diversity (Phase 4 contracts)

**Data.** `BodyDescriptor` gained `geophysics` (albedo, greenhouse, heat transport, tidal lock,
tectonics, water inventory, seismicity), `life` and `recipe` (`SurfaceRecipe`: terrain, cover
fractions, ocean liquid, mineralogy, pigment, clouds, haze, giant bands, glow — physical inputs, no
colours). `StarDescriptor.distanceLy`, `SystemDescriptor.origin` (catalogue vs procedural; UI labels
procedural planets as such). Classes `volcanic`, `tundra`; gases `CO`, `H2S`. Catalogs: planet
classes, resources, biomes, environmental hazards (`src/sim/planetary/catalogs.ts`).
Sol bodies currently pass through `withPhase4Placeholders` (universe/defaults.ts) — to be replaced.

**Knowledge.** `KnowledgeLevel` 0..3 (unknown / detected / surveyed / explored; table in types.ts).
Effective level = max(stored `state.bodies[id].knowledge`, reach derived from researched techs via
stats `observeDetectLy` / `observeSurveyLy` / `observeExploreLy`). No new state: `STATE_VERSION`
unchanged. Unknown values are `null` (`Known<T>`), absent things are 0 / [].

**SimApi.** `planetClasses`, `resourceDefs`, `biomeDefs`, `envHazardDefs`, `systemViews`,
`systemView`, `knowledge`, `knowledgeLevel`, `observation`, `bodyConditions`, `climateView`,
`biomeView`, `resourceView`, `envHazards`, `speciesProfile`, `suitabilityView(state, body, {profile, civId})`.
Suitability: score = clamp(100 − Σ factor penalties); adaptation techs act through `AdaptationStat`
effects (fraction of a factor's penalty removed). Stubs live in `src/sim/planetary/views.ts`;
`tests/sim/planetary.contract.test.ts` pins the gating invariants.

**Render.** Another system is shown by passing it as `FrameInput.system` (scene rebuilds on id change).
`FrameInput.knowledge` / `PlanetViewOptions.knowledge` limit what is drawn (0 hidden … 3 full look);
`derivePlanetLook(body, star?)` maps the recipe. **App.** `GameApp.viewedSystem` + `viewSystem(id)`.

**Ownership.** Sim builder: `src/sim/**` + `tests/**` (generator for the nearby catalogue stars and
seeded systems, Sol values, climate / biomes / resources / hazards / suitability models, observation
and adaptation techs). Render builder: `src/render/**`, `dev/**`, `tools/render-*` (recipe → look,
knowledge-limited drawing). UI builder: `src/ui/**`, `src/app/**`, `tools/e2e/**` (system browser,
conditions / suitability panels, viewed-system wiring, `knowledge` frame input).

### Phase 4 render notes
`planet/recipeLook.ts` maps a `SurfaceRecipe` to bake/shading parameters (mineral palette, vegetation
pigment, cloud material, band style, lava glow); bodies with a hand-tuned preset (the nine Sol bodies in
`look.ts`) keep it. `limitLook(look, body, knowledge)` turns a look into what the player may see
(level 1: grey sphere; level 2: disc-averaged colour, atmosphere, deck, rings; no bake for 'flat').
The engine keeps the app's system as given and draws only bodies with knowledge ≥ 1 (a hidden set change
rebuilds the scene and keeps the camera; a level change re-creates the views). `OrbitViewFactory` takes
`knowledge` (no class tint below 2). Harnesses: `dev/planet.html?sheet=samples|sol|gen`, `dev/engine.html?real=1&system=epseri`;
captures: `tools/render-planet/phase4.cjs`, `tools/render-engine/phase4-system.cjs` → `test-output/phase4/`.

## Planetary diversity (Phase 4 sim)

**Universe.** `universe/stars.ts` (24 real nearby stars; planets are procedural), `universe/generator.ts`
(disc solids → orbits → giants/moons → per body: size, spin/locking, atmosphere retention, water,
grey-atmosphere greenhouse + carbonate–silicate thermostat, hydrosphere, interior, radiation, life,
class, resources, recipe), `universe/index.ts` (lookup + per-seed cache; `gx-<n>` ids give any number
of further procedural systems). Sol is authored (`universe/sol.ts`, now with Io, Europa, Ganymede,
Callisto, Titan); its greenhouse offsets are derived from the measured means.
**Models** (`planetary/model.ts`, pure): 36-band climate (insolation geometry × heat transport, ice
albedo, moisture, weather), biomes, hazards, biosphere potential. `planetary/derive.ts` fills the
recipe's cover / cloud fractions from the same models; `planetary/derived.ts` caches per descriptor.
**Knowledge** (`planetary/knowledge.ts`): home system = stored levels (plus what researched `reveals`
technologies imply); other systems = reach stats `observe*Ly` (moons and bodies < 2,000 km need survey
reach). **Suitability** (`planetary/suitability.ts`): 9 factors with fixed maxima; adaptation stats remove
their share, at 30 % efficiency for conditions beyond the survivable limit; no solid surface = 100.
**Techs**: `data/techsPlanetary.ts` (5 observation + 11 adaptation techs, extra adapt/observe effects
on existing ones); stat kinds `reach` / `mitigation` in `data/stats.ts`. Costs recalibrated.

## Planetary diversity (Phase 4 UI)

**App.** `GameApp.viewedSystem` feeds `FrameInput.system`; `FrameInput.knowledge` = `sim.knowledgeLevel`
for other systems, 3 for the home system (its look is unchanged). `viewSystem(id)` / `viewHome()`
(home re-focuses the home world); `focusBody` of a body of another system switches to it first. The
viewed system is not saved: a save made away from home stores no camera, a load opens at home.
**UI.** `ui/panels/Systems.tsx` (rail "Stars & worlds": observation reach, nearby systems from
`sim.systemViews`, the viewed system's known worlds), `ui/panels/Planet.tsx` (any body of the viewed
system, all values from the gated views; unknowns name the techs that reveal them),
`ui/planetary/` (conditions sections, suitability card; tech links set `ctx.techFocus`, which the
Technology panel opens on; Research / Queue buttons send the existing `research.*` commands).
HUD: a "Viewing … · Back to Sol" chip; the map bar only for Earth in the home system.
`tools/e2e/worlds.cjs` exercises it on the built game (screenshots in `test-output/worlds/`).

## Phase 4 review fixes (contract changes)

**Hydrosphere.** `surface.waterCoverage` (open liquid) and `surface.iceCoverage` are disjoint shares
(sum ≤ 1); the generator fills them from the climate bands (liquid between −2 °C and boiling, ice
where colder), so oceans never sit in frozen or boiling zones. Runaway hothouses come in three
archetypes (acid deck, sulfur haze, dry CO-haze with an open sky).
**Suitability.** Temperature is scored on the climate zones too (best zone, area-weighted deviation);
the grade is capped by the settlement (sealed habitats ≤ Marginal, only `impossible` is Uninhabitable);
`SuitabilityView.minScore` / `SystemBodySummary.suitabilityMin` give the worst case while partly
known (lists show a range). `suitabilityScore` caches list scores per (civ techs, level, anomaly).
**Settlements.** `TechSpec.settlement` (Lunar Base, Mars Outpost): the tech's non-adaptation effects
are scaled in the modifier pipeline by `settlementEfficiency` (suitability with the civ's adaptations,
15 % at score 0 → 100 % from 70): adaptation research has a real yield. **Scenarios.**
`ScenarioSetup.extraTechs` / `knownBodies` (modern: JWST-era spectroscopy, mapped Mars/Venus/moons);
naked-eye planets have no measured size until a technology reveals the system (`sizeKnown`).
**Render.** Planet views are lit with `displayIrradiance` (eye adaptation: I^0.3 below Earth's
level, floor 0.3, soft roll-off to 1.6 above) and `adaptedLight` (partial white balance, 35 % of the
star's tint relative to the Sun's). Labels are decluttered in the HUD (star > planets > moons; none
under `.gx-glass` cards).

## Alien life (Phase 5 contracts)

**Truth vs observation.** Pre-intelligent life is a pure function of (seed, body, age): `life/model.ts`
`lifeHistory` (abiogenesis or never, stage dates 1..9, end), `biosphere`, `speciesOfBody` /
`speciesDescriptor` (body plan, size, intelligence, lifespan, reproduction, social, communication,
adaptability, tech potential, temperament, `SpeciesProfile` from the home world, portrait parameters).
Not stored. From stage 5 a species becomes an `AlienCivState` in `GameState.life.civs` (aggregate model:
population, stage + progress, energy, stability, status, settled bodies, dated milestones, a `trail` of
past samples for light-delayed viewing), stepped by `stepLife` on the fixed grid `life.nextTickAge`.
`BodyDescriptor.life` stays the present-epoch summary and must agree with the history at 2026. Earth /
humanity are untouched. Only systems of `sim.systemViews` get civilizations; `gx-*` systems feed `lifeStats`.
`STATE_VERSION` 4: `migrate3to4` builds `life` on load with `createLife` (like geo in 3).

**Detection.** `SIGNATURE_DEFS` (data/life.ts): biosignatures need knowledge ≥ 2; technosignatures need the
reach stats `SignatureStat` (`detectRadioLy`, `detectOpticalLy`, `detectSpectraLy`, `detectInfraredLy` — part
of `StatId`; registry entries + SETI / radio-astronomy / interferometry techs are the sim builder's) × `reachScale`,
evaluated against the civilization as it was `distanceLy` years ago. Each detection is a `LifeDiscovery`
(once) plus one major `GameEvent` (kind 'discovery', `ref.bodyId/speciesId/alienCivId/discoveryId`).
Command `life.observe` (targeted programme, ×`LIFE_TARGET_REACH` toward one system, signal decoding →
`SpeciesView.insight` 'decoded') — must have this real effect or be removed.

**SimApi.** `lifeStages`, `signatureDefs`, `lifeView`, `speciesViews` / `speciesView`, `alienCivViews` /
`alienCivView`, `discoveries`, `lifeStats` (sample, labelled), `observedVisual` (renderer input; home system
= `bodyVisual`). `speciesProfile(state, alienSpeciesId)` must return the species' profile.
Stubs: `life/model.ts`, `life/views.ts`, the `life.observe` case in `commands.ts`; invariants in
`tests/sim/life.contract.test.ts`. **Render.** `BodyVisualState` optional `cityLightsTint`, `orbitalActivity`,
`megastructure`, `ruins` (already observation-gated; see `render/internal.ts`). **App.** `visualOf` uses
`sim.observedVisual`; `selectedSpecies` / `selectedAlienCiv` + `selectSpecies` / `selectAlienCiv`.

**Ownership.** Sim builder: `src/sim/**` + `tests/**` (histories, species, civ model wired into `advance`,
detection + events, techs/stats, views, default-seed guarantees and seed statistics). Render builder:
`src/render/**`, `dev/**`, `tools/render-*` (lights tint, orbital activity, megastructures, ruins, alien
vegetation). UI builder: `src/ui/**`, `src/app/**`, `tools/e2e/**` (life section in the Planet panel,
species / civilizations / discoveries panel with portraits, life stats, programme control, selection reset on load).

### Phase 5 render notes
Procedural solid worlds bake a settlement-potential mask into map B alpha (`DERIVE_B_FRAG` `PROC_SETTLEMENTS`:
flat ice-free coastal plains / lowland valleys, clustered cities); alien `cityLights` grow on it from the best
sites outward, tinted by `cityLightsTint` (no sodium fringe), and `ruins` darken the same sites (dead street grid
at close range, no lights). Surface variant `PROC_LIFE` (never Earth): vegetation recedes spatially with
`vegetation`, microbial blooms / mats from `SurfaceLook.bloom` (descriptor `life`, pigment-tinted, knowledge 3).
Unresolved discs (knowledge < 3) show detected lights as a faint night-side glow. `planet/orbitals.ts` (hero
only): instanced orbital traffic (`orbitalActivity`, one Points draw) and the segmented `'orbital-ring'`.
`space/star/swarm.ts`: statite / Dyson swarms owned by the SceneManager (scan of `visual()` every 30 frames),
dimming the star via `StarView.update({ dimming })`; all disposed with the view / scene. Harnesses:
`dev/planet.html?sheet=life|case=<key>` (`dev/lifeSamples.ts`), `dev/engine.html?real=1&system=epseri&mega=…`;
captures: `tools/render-planet/phase5.cjs`, `tools/render-engine/phase5-system.cjs` → `test-output/phase5/`.

### Phase 5 sim notes
**Histories.** The generator records a `LifeBasis` per body (`life/prehistory.ts`: solvent water / subsurface /
hydrocarbon, habitability = biosphere potential without its time factor, shares, star) and draws stages 1..5
(Earth-like medians, log-normal spread, environment caps, two filters: multicellularity, intelligence).
`BodyDescriptor.life` = `lifeLevelOf` at 2026 (O2 added for land life, trace CH4 for microbial seas; the
Phase 4 rng draws are kept, so a system changes only after a body whose life level changed). `life/history.ts` adds the nominal civilization
trajectory (stage dates 5..9, end, `ruinsUntil`) and the **neighbourhood**: for every seed, among nearby
bodies with land life in 2026, the intelligence dates are redrawn (deterministically) so there is one living
young civilization (industrial now ± a century, else pre-industrial) and one exceptional case (alive for
millions of years, or recent ruins). Default seed: Alpha Centauri A f — industrial; 61 Cygni B d — spacefaring,
4.1 Myr, Dyson swarm; 14 other bodies with microbial life.
**Civilizations** (`life/civ.ts`): created from the nominal trajectory at game start / emergence, then stepped
on a 2-year grid (`LIFE_TICK_YEARS`) with relaxations and hazards drawn from `LifeState.rng` (own stream, so
`advance` slicing never reorders `state.rng`); trail = one sample per tick over the light delay + 6 years.
**Detection** (`life/detect.ts`): per tick against the trail sample at `age − d`; biosignatures once a century or
on a reach change. Techs `data/techsLife.ts` (radio astronomy, SETI, SKA arrays, waste-heat surveys,
technosignature spectroscopy, far-side observatory + `LIFE_EXTRA_EFFECTS`). `life.observe` needs SETI; decoding
= 2 (beacon) / 10 (leakage) years of targeted listening → `LifeState.decoded`.
**Contract additions.** `LifeState.decoded`, `LifeState.rng`; technosignature `'settlements'` (knowledge 3,
civilizations without radio); beacon `reachScale` 5; `defaultBodyVisual(body, vegetation?)`.

### Phase 5 UI notes
**App.** The renderer draws other systems from `sim.observedVisual` (light-delayed, detection-gated);
`selectedSpecies` / `selectedAlienCiv` reset on new game / load / quit. **UI.** `ui/panels/Life.tsx` (rail
"Life & species": discoveries + targeted search `life.observe`, species cards with `ui/life/Portrait.tsx` — an SVG
per body plan from `SpeciesPortrait`, shown only once decoded — and suitability of their home world / Earth for
their profile, civilization cards as observed with the history timeline, `lifeStats` labelled as an estimate);
`ui/life/LifeSection.tsx` (Planet panel: stage ladder, observed epoch, biosphere, how it was found, what would
reveal more). Discovery events: the major-event card links to the world and the Life panel. Contract additions:
`SimApi.lifeProgramme` (tech, reach factor, effect text), `AlienMilestoneView.stage`; `SpeciesView.profile.name`
is the designation until decoded. Harness `dev/portraits.html`; e2e `tools/e2e/life.cjs` → `test-output/life/`.

### Phase 5 review fixes (contract changes)
`AlienCivSample` carries `status` and `settled` (the first `settled` bodies of the settlement order — settled
worlds are always a prefix of it); observed views (`alienCivView` status / settled worlds, `observedVisual` of
settled bodies) read only the light-delayed sample, never `AlienCivState.status` / `settledBodyIds`. Early v4 saves
get both derived on load; `validateLife` now rejects unknown bodies, stages and signature kinds. `LifeView.stageIsMinimum`
marks a stage inferred from biosignatures (a lower bound; the UI says "At least"). `SpeciesView` adds decoded-only
`generationYears`, `offspring`, `temperament`. The civ model's progress is normalised by the expected stability
(target − mean shock loss), so its expected pace is the nominal one. `history.ts` `biosphereArrangement` gives the
nearby systems a complex (stage 3) and a primitive (stage 1) biosphere when they lack one (descriptor-neutral:
stages 1..3 are all 'microbial'). Detection cost: `DetectCtx` skips civilizations nothing could see and re-checks
biosignatures only per century or when the set of well-known bodies changes; non-detection techs keep the context.

## Space exploration (Phase 6 contracts)

**State.** `STATE_VERSION` 5: `GameState.space: SpaceState` (missions, infrastructure units, settlements, discovered
anomalies, `prospected`, `contacted`, `stageAges`, own `rng`, fixed tick grid `nextTickAge`). `migrate4to5` builds it on
load with `createSpace` (space/model.ts), like life in 4. Missions are stored entities with a lifecycle
planned → launched → in-transit → arrived → completed | failed (types.ts block comment); only `mission.launch` starts
one (the advisor `ExplorationView.suggestions` never acts). Commands: `mission.launch` (applies exactly `missionPlan`,
which is a query), `mission.cancel` (planned only), `settlement.supply`, `settlement.abandon`. Infrastructure has no
build command: satellite / station missions deploy it (`MissionTypeDef.builds`, payload field); its `EffectDef`s
per active unit go through the modifier pipeline. Targets: `MissionTarget {systemId, bodyId|null}` in ranges
orbit / moon / planets / interstellar, only bodies with knowledge ≥ 1. Transfers: `core/orbits.ts` `hohmannYears`,
`synodicYears`, `hohmannPhaseRad`, `transferArcPosition` (sim time t = calendar year − 2000; the renderer's orbit clock
is visual). Mission outcomes raise STORED knowledge (any system). New stats `SpaceStat` (`launchCost`, `missionRisk`,
`probeSpeedC`, `lifeSupport`, `launchCapacity`) are in `StatId`; registry entries + techs using them: sim builder
(scenarios.test requires every registered stat to be used). Catalogs `data/space.ts` (ids fixed; numbers calibrated by
the sim builder). Anomalies: seeded `anomaliesOfSystem(seed, systemId)` (space/anomalies.ts, never stored), noticed at
`AnomalyDef.noticeLevel`, rewards (`AnomalyReward`) applied once on investigation by a listed mission type.
**Population.** `CivState.population` stays the home-world population; settlements hold the off-world one;
`populationSplit` / `ExplorationView.population` give home / off-world / total (UI shows the total honestly).
**Lunar Base / Mars Outpost (decision).** They stay technologies. Completing one founds an outpost
(`SettlementState.origin.techId`) on `TechSpec.settlement` — at research, at game creation (the future scenario has
both) and on migration of v4 saves. The technology's scaled non-adaptation effects leave the modifier pipeline: the
settlement yields instead (same `settlementEfficiency`, calibrated so a fresh tech outpost ≈ the old tech yield);
adaptation effects stay on the tech. They are also prerequisites: `outpost-ship` needs 'lunar-base' (and
'mars-outpost' beyond the Moon). Abandoning a tech outpost is permanent. This is "what existing upgrades imply".
**Contact.** `SpeciesInsight` gains 'contacted' (`SpaceState.contacted`, `AlienCivView.contact`): a probe on station
reports the present state (product decision; return light delay ignored). Consequences = knowledge + one major
'space' event; Phase 7 diplomacy hooks on `contacted`. `EventKind` gains 'space'; `GameEvent.ref` gains
`missionId` / `settlementId` / `anomalyId` / `systemId`.
**SimApi.** `missionTypes`, `infrastructureDefs`, `anomalyDefs`, `spaceStages`, `missionTargets`, `missionPlan`,
`missionViews` / `missionView`, `infrastructureViews`, `settlementViews` / `settlementView`, `populationSplit`,
`anomalyViews` / `anomalyView`, `spaceProgress`, `explorationView`, `spaceVisual` (per frame). Stubs:
`space/{model,views,commands,anomalies}.ts`; invariants in `tests/sim/space.contract.test.ts` (+ `it.todo` obligations).
**Render.** `BodyVisualState` optional `satellites`, `stations`, `colonyLights`, `colonyDomes` (player presence);
`FrameInput.space()` → `SpaceVisualState.crafts` (`CraftVisual`: status, `progress`, `arc: TransferArc`, interstellar
`direction`); `internal.ts` `SpaceTrafficView` / factory (SceneManager-owned, SYSTEM pass). **App.** `space: spaceOf`
in the frame input; `selectedMission` / `selectedSettlement` / `selectedAnomaly` reset on new game / load / quit.
**Ownership.** Sim builder: `src/sim/**` + `tests/**` (mission model and risks, windows, outcomes, infrastructure
effects, settlements, tech outposts + migration, anomalies, stages, contact, views, stats/techs, perf budget).
Render builder: `src/render/**`, `dev/**`, `tools/render-*` (craft and arcs, satellite swarms / stations, colony
lights / domes). UI builder: `src/ui/**`, `src/app/**`, `tools/e2e/**` (exploration interface, mission planner +
launch, missions / settlements / infrastructure / anomalies panels, stage ladder, advisor suggestions, 'contacted'
in the Life panel, population split, Statistics 'space' events).

### Phase 6 render notes
`space/traffic/trafficView.ts` (`createSpaceTrafficView`, optional `EngineFactories.createSpaceTrafficView`; SceneManager-owned,
SYSTEM pass, rebuilt/disposed with the scene): one LineSegments (arcs: bright trail behind the craft, dashed path ahead) + one
Points draw (ringed craft markers, ascent glow, parking orbit, interstellar streak to 1.25 × the outer orbit) for ≤ 48 craft,
fixed buffers filled in place. Arcs are anchored on the target's VISUAL position (departure longitude = target − π, smooth end
correction), `progress` is only the fraction along them. Planet hero view: `planet/orbitals.ts` feeds `satellites` into the
low-orbit swarm (`satelliteCount`, log scale, brighter glints, fade beyond ~14 radii); `planet/stations.ts` instanced procedural
stations (spine, turning habitat ring, truss, solar wings, radiators; size ~1° on screen, true-ish at close range) + glints;
`planet/colonies.ts` one Points draw of night lights / dome glints / pad beacons at hand-placed Sol sites (Moon: Tranquillitatis,
Mars: Jezero) or seeded ones, threshold-grown with `colonyLights` / `colonyDomes`. Not drawn: low-detail (system-zoom) views,
gas-deck bodies, knowledge < 3. No mission picking (RenderHost has no API for it). Harnesses: `dev/engine.html?real=1&missions=demo
&space=demo` (`dev/spaceSamples.ts`), `dev/planet.html?sats=&stations=&colony=&domes=&station=<i>`; captures:
`tools/render-planet/phase6.cjs`, `tools/render-engine/phase6-system.cjs` → `test-output/phase6/`; tests `tests/render/space.test.ts`.

### Phase 6 sim notes
**Step.** `space/model.ts` `stepSpace` runs after each sub-step on a 0.5-year grid (`SPACE_TICK_YEARS`; settlements every
second tick, counted from `startAge`), own stream `SpaceState.rng`; idle stretches are skipped. Missions advance by due ages
(planned → launched → in-transit → arrived → completed | failed); the failure probability `1 − successChance` is split over the
phases (launch 0.4, transit 0.2, arrival 0.25, operations 0.15). Arrival: stored knowledge, assays (`prospected`), in-situ life
search (a `LifeDiscovery` with emittedAge = age), anomaly scans, contact, settling, infrastructure. Completion: investigations
(rewards once), sample-return results, stage checks. **Effects contract change:** `CivExt.space = {effects, upkeep, income}`
(written by sim/space only, replaced when it moves > 2 %): `stats/modifiers.ts` applies its effects like `ext.world`;
`systems/conditions.ts` adds `upkeep` to the budget upkeep and `income` to the gross income. Settlement technologies keep only
their adaptation and space-stat effects; the outpost yields the rest × efficiency × √(P / 40) (= the old yield at founding).
**Plan** (`space/plan.ts`, shared by `missionPlan` and `mission.launch`): Hohmann time between heliocentric orbits (moons of other
planets: their planet's, + capture), window = next phase match (mean motion, ephemeris t = year − 2000), fusion drive = 15 % of the
time and no window; interstellar = d / probeSpeedC + 1 yr (generation ships × 0.3). Cost = base × launchCost × distance (+ settlers).
Risk = base × missionRisk × experience × distance × (no relay beyond 2.6 × home orbit ×1.3) × (lethal surface ×2.5) × (crew ×0.85).
**Settlements** (`space/settlements.ts`, formulas in its header): capacity, logistic growth, self-sufficiency, upkeep, incidents
and loss from efficiency (Phase 4 `settlementEfficiency`, other systems: of the suitability score), habitat, `lifeSupport` and supply.
Settlers leave `CivState.population` at launch (return on cancel / abort / evacuation). **Anomalies** (`space/anomalies.ts`): per body
14 % (home system, at least one) / 6 % elsewhere, plus ruins of extinct Phase 5 civilizations, microfossils of dead biospheres and a
derelict probe near every civilization that reached spaceflight; other systems are noticed by observation reach, the home system only
by missions. **Stats** `data/stats.ts` kinds `count` / `speed`; tech effects in `data/techsSpace.ts`; costs recalibrated.
**Tests** `tests/sim/space.test.ts`, contract todos done; the Phase 6 budget case is in `robustness.test.ts`.

### Phase 6 UI notes
**App.** `GameApp.refreshPresence` (UI rate) derives the player's presence per body from `state.space` (active infrastructure
units → `satellites` / `stations`, active settlements → `colonyLights` log-scaled, `colonyDomes` from the habitat) and merges it
into what `visual` returns to the renderer (cached per base object; `sim.observedVisual` itself does not fill these fields).
**UI.** Rail "Space programme" (`ui/panels/Space.tsx`, tabs Programme / Missions / Plan mission / Exploration): stage ladder,
launch capability + drivers, population split, infrastructure (Deploy → planner with payload), settlements; mission cards
(`ui/space/common.tsx`, status, dates, outcome / failure, cancel); planner = `sim.missionPlan` for the chosen type / target /
payload / settlers (targets from `missionTargets`, cached ≤ 1 s), Launch dispatches `mission.launch` and is disabled with the
plan's reasons; exploration = `explorationView` (advisor suggestions, systems, life signatures, anomalies, discovered / unknown
worlds) with Show / Plan on every entry. Planet panel `ui/space/SpaceSection.tsx` (settlement card with supply / abandon /
upgrade, anomalies, missions, "Plan mission here"). Overview: stage + top advisor suggestions. Life panel: 'contacted'.
Major 'space' events link to the world / mission / Space programme. **Sim additions (review):** launch events (first launch of
a type = major), arrival events for missions that then operate, completion events 'notable'; `InfrastructureView.perUnit`.
e2e `tools/e2e/space.cjs` → `test-output/space/`.

### Phase 6 review fixes (contract changes)
**State.** `SpaceState.experience` (per mission type: `launched`, `completed`; lifetime, never trimmed) drives experience and
the 'first launch' event; saves without it rebuild it from their missions on load (no version bump). Cross-type experience
counts a lower-stage mission half per stage below. **Upkeep.** Settlement upkeep is a share of GDP / era pace
(`CivExt.space.upkeepShare`, optional; `conditions.ts` charges `share × gdp / pace` like development upkeep; infrastructure
stays in ¤ `upkeep`); unpaid = net income < 0 and the treasury cannot cover a year of it (people then return home).
**Population** is conserved: settlers landing beyond the capacity, people over capacity and those leaving unpaid settlements
return to `CivState.population`. **Settlement technologies (amends the Lunar Base / Mars Outpost decision):** a tech outpost
counts its body as assayed; when it is lost or abandoned, an outpost ship landing on its body re-founds it with
`origin = {techId, missionId}` (the technology's yield returns). The future start (any start with 'lunar-base') seeds one
unit of each infrastructure its technologies allow (creation / v4 migration only). Colony ships to other stars need
knowledge ≥ 2. All anomaly kinds list 'interstellar-probe'; `AnomalyView.investigate.missionTypes` lists only types that can
reach the anomaly's range. **Visuals.** `spaceVisual` derives each craft's phase from the mission ages (launch / ascent /
transit / on station while operating; never behind the stored status); an interstellar probe on station is drawn only in
its target system, parked at its body or the star (`trafficView` never parks interstellar craft at their origin).
**UI.** Top-bar population = `populationSplit.total` (home / off-world rows); the planner keeps a chosen target a type
cannot reach and shows the plan's reasons. **Perf tests** take two untimed warm-up runs (bound unchanged).

## Galactic civilizations (Phase 7 contracts)

**State.** `STATE_VERSION` 6: `GameState.galaxy: GalaxyState` (per-system records `systems` {knowledge, visits, accessibleAge},
alien `relations` with light-delayed `messages` and `treaties`, alien `territories`, observed large-scale `events`, own `rng`,
fixed grid `nextTickAge`). `migrate5to6` builds it on load with `createGalaxy` (galaxy/model.ts), like space in 5.
`SettlementState` gains optional `charter` / `loyalty` / `pendingOrders` and status 'independent'. `SpaceStage` gains 10
(galactic expansion; `SpaceProgressView.drive` / `.galaxy`). `EventKind` gains 'galaxy'; `GameEvent.ref` gains
`galacticEventId` / `messageId` / `treatyId`. Block comment "galactic civilizations" in types.ts fixes the semantics
(knowledge levels, travel = d / speedC + 2 × accelYears, accessibility, message delays, expansion, events).
**Galaxy.** Ids: 'sol', catalogue ids, `gx-<index>` (the existing procedural star scheme; the sim builder re-places them into
the neighbourhood and lists them in `galaxy/catalog.ts`, never stored). `GalaxyInfo.starsPerSystem` states honestly how
many real stars a listed system stands for. Planets of any listed system come lazily from `sim.system`.
**Catalogs** `data/galaxy.ts`: `DRIVE_TIERS`, `TREATY_DEFS`, `COLONY_CHARTERS`, `GALACTIC_EVENT_DEFS` (ids fixed; numbers,
technologies and effects calibrated by the sim builder). **Commands** `alien.message|propose|revoke|exchange|trade|demand|close`,
`colony.charter` (`GalaxyCommand`; routed to `galaxy/commands.ts`). `AlienActionView.command` is the exact command to dispatch.
**SimApi.** `driveTiers`, `treatyDefs`, `colonyCharters`, `galacticEventDefs`, `galaxyInfo`, `galaxyMap(state, query?)`
(typed arrays + flags `GALAXY_FLAG_*`, territories, `playerRange`, routes, event markers, `revision`), `galaxySystem`,
`worldsView`, `alienDiplomacyViews` / `alienDiplomacyView`, `galacticEventViews` / `galacticEventView`.
Stubs: `galaxy/{catalog,model,views,commands}.ts` (`stepGalaxy` not wired into advance yet); invariants + todos in
`tests/sim/galaxy.contract.test.ts`.
**Render.** `QualityPreference` ('auto' | level) in `RendererOptions` / `setQuality`; `RenderHost.qualityInfo()` (level, `PostFxInfo`
tone mapping ACES/AgX, exposure, bloom, glare). `FrameInput.mode` ('system' | 'galaxy') and `FrameInput.galaxy()` →
`GalaxyFrameInput` {map, selectedId, hoveredId}; `getGalaxyLabels`, `galaxySystemAt`, `onGalaxyPick`, `focusGalaxy` (engine
stubs). `internal.ts`: `GalaxyView` / `GalaxyViewFactory` (1 unit = 1 ly, origin Sol), `PostFxSettings`, sky factory option
`galaxy`. `engine/quality.ts` `resolveAutoQuality` (stub → 'medium'), `postFxOf`.
**App.** `viewMode` ('system' | 'galaxy'), `selectedGalaxySystem` (reset on new game / load / quit); `selectedAlienCiv` is the
diplomacy selection; `Settings.quality` accepts 'auto' (`?quality=auto`); default unchanged ('high') until auto exists.
**Ownership.** Sim builder: `src/sim/**`, `src/core/**`, `tests/**` (neighbourhood, knowledge, drives + stage 10, interstellar
survey / colony missions, accessibility, worlds + delay / charter / loyalty / independence, diplomacy, expansion, events, perf
budget; update `space.contract` stage list to 1..10). Render builder: `src/render/**`, `dev/**`, `tools/render-*` (galaxy view,
Milky Way sky, post-fx / glare / AgX, quality auto, LOD markers for stations / satellites / craft / colony lights, night lights).
UI builder: `src/ui/**`, `src/app/**`, `tools/e2e/**` (galaxy map mode + system panel, Worlds overview with jump-to, diplomacy
panel, galactic events, stage 10, quality 'auto' setting; e2e may select `?quality=low`).

### Phase 7 sim notes
**Neighbourhood** (`galaxy/catalog.ts`): Sol + 24 catalogue stars + 4,000 `gx-<i>` stars, uniform in volume 10–200 ly
(`universe/generator.ts` `neighbourhoodPosition`, hashed; the star's own draws are unchanged, so `gx` planets are too);
`starsPerSystem` = real stars (0.1 / pc³) ÷ listed ≈ 24. A cheap core (ids, offsets) is built per seed; full descriptors
lazily. **Life** (`life/history.ts` `galacticLifeSystems` / `galacticArrangement`): 48 old F/G/K candidates are generated
and arranged like the catalogue neighbourhood (two civilizations spacefaring ≥ 10⁴ years, one young, two ruins, one
emigrated); they join `life.civs` once the player has radio (`life/model.ts` `widened`), nearest first at a game start.
**Grid** `GALAXY_TICK_YEARS` = 2, own stream; `stepGalaxy` returns true when `CivExt.galaxy` (treaties + active
events, contract addition; applied in `stats/modifiers.ts` like `space`) changed. **Drives** (`galaxy/drive.ts`, techs
`data/techsGalactic.ts`: interstellar colonization → antimatter starships → beamed propulsion → relativistic flight,
calibrated): crewed ships (survey: now interstellar + system target + contact; colony) use the tier from the nearest
base (Sol or a colony system; `MissionState.fromSystemId`), probes keep `probeSpeedC`. Stage 10 = the technology + a
colony founded in another system; it gates charters other than 'directed' and the alliance (`CHARTER_MIN_STAGE`,
`TREATY_MIN_STAGE`). **Worlds** (`galaxy/colonies.ts`, formulas in its header): orders (`colony.charter`, remote
`settlement.supply`) arrive after the delay; yearly `SettlementState.reports` (contract addition) give what home sees;
charter factors in `settlementModel`; loyalty closed form; independence draw. **Diplomacy** (`galaxy/diplomacy.ts`,
rules in its header; the views show the same acceptance numbers): relations open by probe contact, a greeting to a
decoded civilization, their own first message (they notice our first interstellar launch, `GalaxyState.beaconAge`,
contract addition) or a frontier reaching a colony. **Expansion** (`galaxy/territory.ts`): closed form of the age
(radius = v × (age − start of the present wave), ≤ trait max, only systems no closer to Sol than home), contested systems,
border pressure → tension → incidents (pressure, blockade, loss). **Events** (`galaxy/events.ts`): natural ones drawn per tick at the summed
catalogue rate; state-driven ones stored at their source and announced when their light arrives (magnitude 0 = silent).
`planetary/knowledge.ts` `knowledgeRevision` (stored knowledge changes) keys the detection context. Perf: step modules
bind imports at load (`advance.ts`, `systems/conditions.ts`, `life/detect.ts`, `galaxy/model.ts`); `finish` folds world
effects once; detection skips civilizations beyond every reach. Tests: `tests/sim/galaxy.test.ts`.

### Phase 7 render notes
Galaxy map: `engine/galaxyMode.ts` (GALAXY pass replacing SYSTEM / LOCAL while `FrameInput.mode === 'galaxy'`; the system scene
and its camera stay alive; Sol's sky is the backdrop near Sol, turned into the galactic frame via `SkyViewExtras.galFromSky`,
fading out by ~3,000 ly), `engine/galaxyCamera.ts` (orbit camera in ly, 0.4 ly … 180,000 ly, `flyTo` / `jumpTo`; Controls drive
whichever camera is active through `DragTarget`), `space/galaxy/galaxyView.ts` (`EngineFactories.createGalaxyView`; ≤ 9 draws:
systems as ONE Points draw with apparent brightness from absMag, flag rings and gl_VertexID selection / hover, glare sprites,
territory / reach / event shells as ONE InstancedMesh, dashed routes + craft / event markers, a fading distance grid) and
`space/galaxy/milkyWay.ts` (disc texture baked once, bulge, seeded disc stars; fades in with zoom). Buffers are rebuilt per
`map.revision` (routes per map object), never per frame; the view lives until quality changes or the engine is disposed.
Labels: notable systems by flag priority (≤ 48 + selection / hover), decluttered; `galaxySystemAt` = view-ray pick (12 px).
Quality: `'auto'` probes the GPU (software rasteriser ⇒ low, small GPU ⇒ low, touch ⇒ medium, else high) and steps down one
level after 4 s of > 45 ms frames (never up); `QualitySettings.toneMapping` ('aces' default; 'agx' chosen in Settings → Tone mapping,
`RenderHost.setToneMapping`, `?tone=agx`) and `.glare` (off on low); low blooms at quarter size. LOD: player satellites / station glints are HDR so they bloom at
the default zoom; colony pads become day-visible site beacons as the camera pulls away; night city lights have whiter HDR
cores and glow through thin cloud. Harness: `dev/engine.html?real=1&galaxy=demo` (`dev/galaxySamples.ts`, key `g`); captures
`tools/render-engine/phase7.cjs` → `test-output/phase7/` (also checks labels, picking and GPU memory over mode switches).

### Phase 7 UI notes
**App.** `GameApp.galaxyMap` (cached `sim.galaxyMap`, replaced only when `revision` changes; refreshed at UI rate while the
map is shown, or by `refreshGalaxyMap()`), `hoveredGalaxySystem` / `galaxyHover` (canvas pointer → `renderer.galaxySystemAt`,
once per animation frame), `setViewMode`, `selectGalaxySystem`, `showInGalaxy`, `enterSystem`; FrameInput gets `mode` and
`galaxy` (one reused object). `onGalaxyPick` → `selectedGalaxySystem`. Settings default quality is now 'auto' (persisted in
localStorage; the form shows `renderer.qualityInfo()`: level in use, tone mapping, bloom, glare, auto's reason).
**SimApi addition:** `colonyCharterBlock(state, civId, settlementId, charter)` = the exact check of 'colony.charter'
(galaxy/commands.ts `charterBlock`), so the Worlds panel disables charters with the reason (tests/sim/galaxy.ui.test.ts).
**UI.** Rail: Galaxy (`panels/Galaxy.tsx`: Neighbourhood = galaxy context, drive, filterable / searchable system list from the
map arrays; System = `sim.galaxySystem` with knowledge-gated facts, travel with the current drive, accessibility, life signs,
civilizations, planets, settlements, events, Enter system / Plan <type>; Events = `galacticEventViews` + catalogue), Worlds
(`panels/Worlds.tsx`: `worldsView`, report age, loyalty / independence drivers, pending orders, light-delayed charter orders,
Show world), Alien diplomacy (`panels/Diplomacy.tsx`: `alienDiplomacyViews`, species summary, tech lead, attitude / trust /
tension with drivers, treaties with effects, every action with reasons / cost / reply ETA / acceptance / expected / risks,
dispatching `AlienActionView.command`; demands, revoke and close ask again). Opening Galaxy switches the view to the map;
picking a star opens its System tab; key `G` and a Galaxy button in the view bar toggle the map; galaxy labels / tooltip
(`hud/GalaxyHud.tsx`) replace body labels and the geo map bar there. Major events / feed of kind 'galaxy' link to the map,
diplomacy, worlds or the event; Phase 6 first contact also offers Diplomacy once standing is open. Rail buttons are compact on
screens ≤ 860 px high (16 sections). e2e `tools/e2e/galaxy.cjs` → `test-output/galaxy/`.

### Phase 7 review fixes
**Diplomacy** (`galaxy/diplomacy.ts` header): science given away costs research from the active project (refunded on a
refusal; `payload.trade.points`), the treasury can never be received, trades add trust only to 0.5; demands depend on
attitude, trust and `AlienRelationState.resentment` (optional, τ = 50 y), knowledge only from a civilization ahead (≤ the
gap), tribute from their economy; one message of a kind stays pending until its answer arrives; science exchanges ∝ 1/(1+n)²;
greetings / exchanges warm less each time (`greetings`, optional); hostile ignoring is folded into `acceptChance`
(one draw: ignore share, then the read chance), so views and sim agree; resentful or hostile civilizations send warnings
(condition 'alien-threat'). Tick code stamps with the tick age (`startCondition(…, at)`, `updateGalaxyEffects(…, age)`).
**Traits** (`common.ts` `attitudeParts`): aggression, xenophobia by social structure and dominance (far ahead + aggressive)
make ~4 % of civilizations start hostile. **Frontiers** grow in a present wave (`frontierStart`: max(spacefaring since,
NOW − lag − baseR / v)), outward only; civilizations meet when home distance ≤ both radii + `SCOUT_LY` (25); meetings
existing at creation are recorded silently. Stage-9 collapse hazard in `life/civ.ts` raised to 1 / 40,000 per year (× the
stability factor). **Scenario** 'interstellar' (Year 3000, `ScenarioSetup.colonies`): the galactic technologies and a
colony at the nearest suitable star, so stage 10 is playable (the 'future' civilization researches ~15× slower than the
calibration reference, so the galactic techs take millennia from 2500). Tests: `tests/sim/galaxy.review.test.ts`.
**Render / UI**: station glints carry a cyan diamond outline, player satellites a cyan tint; colony pads show an 18 px
pulsing amber site marker from ~1.2 radii out (day-visible); named (catalogue) systems keep a minimum size on the map;
the neighbourhood's outer shell (150–200 ly) thins out; dust lanes are soft-edged (≤ 72 %); the Settings tone-mapping
choice (ACES / AgX) flows to `QualitySettings.toneMapping`; galaxy labels are occluded only by glass that is shown.


## Multiplayer (Phase 8 contracts)

**Design.** One authoritative `GameState` on a Node server (`server/`, `npm run server`; env PORT=8787, DATA_DIR, WORLD,
MODE, SCENARIO, SEED) that imports the same `src/sim`. Player civilizations are ordinary `CivState`s in `state.civs`
(`advance` already steps every civ's economy / research / environment): slot `p1` = the Earth civ (`state.player.civId`,
which keeps the home-world systems that are global in the sim: geo nations, alien search, alien diplomacy); slots `p2..`
found a civ on a distinct habitable world of a nearby system (seeded, existing generator + suitability; era of the weakest
active player civ). Missions / infrastructure / settlements already carry `civId`. Knowledge is one shared pool
(`rules.sharedKnowledge`, said in the lobby). Chosen because it reuses every system unchanged and keeps singleplayer
bit-for-bit identical; a per-civ geo / knowledge split would rewrite Phases 3–7.
**State.** `STATE_VERSION` 7: `GameState.multiplayer: MultiplayerState | null` (null = singleplayer; `migrate6to7`).
Block comment "multiplayer" in types.ts fixes semantics: slots + controllers (human / caretaker / ai), `MultiplayerRules`
(mode shared | competitive | cooperative | persistent, speed policy, caretaker, catch-up bounds, action budgets, victory),
player relations (tension, trust, treaties, abstract war), proposals (trade of credits / research / techs, treaty, peace;
goods checked at acceptance), victory. `CivExt.multiplayer` (treaties + catch-up; modifier pipeline like `galaxy`).
**Commands** `mp.propose|respond|withdraw|treaty.revoke|war.declare` (players) and `mp.admin.claim|release|control`
(server-only). Catalogs `data/multiplayer.ts` (`PLAYER_TREATY_DEFS`, `VICTORY_CONDITION_DEFS`, `defaultRules(mode)`,
`MP_TICK_YEARS`). **SimApi** `playerTreatyDefs`, `victoryConditionDefs`, `defaultRules`, `createMultiplayerGame`,
`viewerState(state, civId)` (Proxy: same state, `player` = that slot — every existing view works for any player; never
serialize it), `caretakerCommands` (pure; the server applies them as commands), `leaderboard`, `playerCivViews`,
`playerProposalViews`. Stubs in `sim/multiplayer/*` (`stepMultiplayer` not wired into advance yet, `foundPlayerCiv`);
invariants + todos in `tests/sim/multiplayer.contract.test.ts`.
**Protocol** `src/net/` (pure; net → sim types, sim never imports net): `protocol.ts` (messages, `validateCommand` — schema
per command type, strips unknown keys —, `checkCommandAuthority`, `SERVER_ONLY_COMMANDS`, `parseClientMessage`), `hash.ts`
(`stateHash` over `sim.serialize`), `rateLimit.ts`, `rules.ts` (`describeRules`: lobby text generated from the rules).
Sync = deterministic replay: each server tick broadcasts `tick {cmds, dt, age, hash every 10 ticks}`; clients apply cmds then
`advance(dt)`; gap or hash mismatch → `resync` → `snapshot` (always wins). Clients never apply their own commands before the
server's tick; `cmd.seq` strictly increasing per player (replay protection, resumes with the token). Time is server-only.
**Server** `server/src/{main,world,storage}.ts`: hello / welcome / lobby / ping work, worlds saved atomically to
`DATA_DIR/worlds/<id>.json` (envelope `format` 1 + `sim.serialize` text, so save migrations apply); the rest is stubbed.
**Client** `src/app/net/{client,session}.ts` (`NetClient` WebSocket + latency, `MultiplayerSession` skeleton with the sync
contract). `GameApp.sessionMode` ('single' | 'multi'), `connection`, `lobby`, `chat`, `net`; in 'multi' `dispatch` sends and
returns `{ok, pending}`, `setSpeed` votes, the frame loop does not advance and autosave is off. Singleplayer unchanged.
**Assets** `src/render/assets/registry.ts` (`MODEL_ASSETS`: id → `public/models/<id>.glb`, Blender source, procedural
fallback, `minQuality`, budget; `craftModel(kind, missionType)`) and `loader.ts` (GLTFLoader, cached, never throws or blocks;
null → fallback; low quality never loads). Regenerate assets: `/tmp/claude-0/bpyenv/bin/python tools/blender/<name>.py`
(Blender 5.3 as the `bpy` module; each script writes its `.glb` into `public/models/`; `--preview` also renders
`test-output/blender/<id>.png`; shared materials / procedural textures / KHR_mesh_quantization in `genesis_kit.py`).
Render side (Phase 8, built): `assets/modelData.ts` flattens a GLB into ONE geometry (material slots + name hints
window / nav / strobe / engine / glass, `spin*` parts), `assets/modelBatch.ts` draws it instanced with one shader (GGX,
planet shadow + shine in planet frames, point star in the system pass); users: stations (`planet/stations.ts`),
satellites (`planet/satelliteModels.ts`), Moon / Mars outposts (`planet/outpost.ts`), craft icons with engine flare
(`space/traffic/craftModels.ts`); low quality / no model → the earlier procedural meshes and markers. Galaxy territories
are blobs around settled systems (`territoryBlobs`). Gallery: `dev/models.html`; captures `tools/render-engine/phase8.cjs`.
**Ownership.** Server/sim builder: `src/sim/**`, `src/net/**`, `server/**`, `tests/**` (founding, proposals, treaties, war,
catch-up, caretaker, victory, step wiring + perf budget, server loop / slots / rate limits / resume / saves / speed policy,
Phase 7 sim leftovers: Earth population vs capacity in 'interstellar', contact wording). Render builder: `src/render/**`,
`tools/blender/**`, `public/models/**`, `dev/**` (GLB assets + fallbacks, alien territory from settled systems, craft /
outpost / station readability). UI builder: `src/ui/**`, `src/app/**`, `tools/e2e/**` (menu entry, host / join, lobby with
rules / players / chat, players panel + proposals + notifications, connection indicator, server speed, diplomacy number
formatting, multiplayer e2e, 'interstellar' scenario e2e).
**Phase 8 sim / server (as built).** Founding (`multiplayer/model.ts`): the most Earth-like planet (descriptor ground
truth, knowledge-independent) of a nearby system without native life, alien civilization, player home or settlement;
civ id `civ:<slot>`, technologies / era copied from the weakest founded player civ. `isHomeCiv` (slot p1) — never
`state.player`, which `viewerState` swaps — owns `SpaceState.stageAges` / mission experience; other player civs record
stages in `PlayerSlotState.stageAges` (`space/model.ts stageAgesOf`), run their own missions / outposts (settlement techs
map to local bodies) and remote colonies (`commsDelay` from the owner's home). `alien.*` commands are p1-only in
multiplayer. `stepMultiplayer` (wired in `advance`, skipped when `multiplayer === null`): proposal expiry (newest 40
resolved kept), tension / trust drift, abstract war (`WAR`: strength = GDP × (0.5 + stability) + ½ allies; capitulation
→ reparations, peace proposal, armistice after 30 y), `CivExt.multiplayer` = treaties + war weariness + catch-up
(`score.ts catchUpOf`, whole percents), victory. Rules / blockers shared by commands, caretaker and views in
`multiplayer/rules.ts`. `GameEvent.ref.proposalId / otherCivId` added; multiplayer events use kinds 'society' /
'economy'. Server: `server/src/server.ts createGameServer(opts)` (in-process for tests; `main.ts` = env + signals). A
`tick`'s `cmds` lists every command the server passed to the sim, refused ones included (a refused command changes the
same thing on every replica). Presence → `mp.admin.control` in the stream; caretaker / AI orders every 4 ticks; roster
capped at 64 stored players. Run: `npm run server` (PORT, DATA_DIR, WORLD, MODE, SCENARIO, SEED).
**Phase 8 client / UI (as built).** `src/app/net/session.ts` `MultiplayerSession`: hello with the resume token
(localStorage `genesis.mp.token.<url>` and `<worldId>@<url>`), `resync('initial')`, snapshot → `sim.deserialize`, ticks
replayed in order (gap → resync; ignored while a snapshot is pending; rate-limited resyncs retried), ack / reject per seq,
automatic reconnect with backoff (fatal server errors stop it). `stateHash` (`src/net/hash.ts`) compares numbers at 9
significant digits (`quantizeForHash`): Node and Chromium differ in the last bit of some Math functions, so bit-exact
hashes desynced every few seconds; the quantized hash detects real divergence and the snapshot still wins.
`GameApp`: screen `'lobby'`; `connectMultiplayer / mpJoin / mpReady / mpStart / mpChat / mpReconnect / leaveMultiplayer`;
signals `mpIdentity`, `mpInbox` (open proposals to me → notice + rail badge), `mpLastReject`; in game `state =
sim.viewerState(replica, myCivId)` (spectators see slot 1); visuals interpolate between ticks at the measured rate; no
autosave / save / export; major events never pause; events of other civs are filtered (`eventVisible`); a civ on another
world gets no Earth map / World / Wars / Alien diplomacy sections (`isEarthCiv`). UI: `ui/multiplayer/{Lobby,common}.tsx`
(connect form + host instructions, lobby: slots, players, ready, start, rules from `describeRules`, chat; `NetStatus`
connection indicator), `ui/panels/Players.tsx` (leaderboard + victory, civilizations with treaties / war / trade form,
proposals accept / decline / withdraw, chat, rules); time controls send votes and lock per the speed policy.
e2e: `tools/e2e/multiplayer.cjs` (real server + 3 browsers), `tools/e2e/interstellar.cjs`.
**Phase 8 review fixes (contracts).** Rules: `proposalMinRealSeconds` (a proposal lives max(ttl years, that many real
seconds at `speed.maxLevel` in p1's era), `transferCap` (competitive: net trade inflow ≤ 10 % of the receiver's yearly
output per game year, tracked in `PlayerSlotState.tradeInflow`; bounds multi-identity feeding), `caretaker.releaseAfterHours`;
`sharedKnowledge` is fixed `true` (fact, not an option). Research 'system' reveals use the researching civ's home system
in multiplayer. Homeworlds need 0.15–6 × Earth's starlight. Server: socket `error` handlers + process guard (save on
crash), fatal errors close the socket, hello timeout, connection caps (total / per address), roster eviction of the
longest-unseen slotless identity (online spectators included), host = a slot holder (migrates after `hostGraceMs`),
`start` needs every other online slot holder ready (`not-ready`), `leave {release}` / lobby leave / drive-by claims free
the slot (`mp.admin.release` in the stream), unique names, chat budget per address too, presence coalesced per tick,
speed vote median rounds up the two middle votes, invalid `cmd` frames get an `ack`. Assets: `finalize(..., ao=True)`
bakes ambient occlusion with Cycles (second UV set 'AO' → glTF occlusionTexture, TEXCOORD_1) for the station, colony /
survey / outpost ships and the habitat dome; `ModelData.ao` + `uv1`, sampled by the model shader.
