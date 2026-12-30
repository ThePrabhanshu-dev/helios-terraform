# HELIOS // TERRAFORM

Browser-native 3D planetary climate, radiative-balance and biosphere sandbox.

A single procedural planet is simulated with a deterministic Earth-system engine and rendered with WebGL2. The interface is an instrument, not a landing page: the globe fills the viewport, every readout comes from the same simulation buffers, and every control mutates the live model.

- **Live site:** https://helios-terraform-dudfxj.freebuff.site
- **Repository:** https://github.com/ThePrabhanshu-dev/helios-terraform

## Run locally

Requires Node.js 20+ and a WebGL2-capable browser.

```bash
npm install
npm run dev        # http://localhost:3001
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server on `0.0.0.0:3001` |
| `npm run build` | TypeScript project build and production bundle in `dist/` |
| `npm run preview` | Serve the production build on `0.0.0.0:4173` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint over the repository |
| `npm run sim:check` | Deterministic engine checks with `tsx` |

## Controls and shortcuts

| Input | Action |
| --- | --- |
| `Space` | Run / pause the simulation |
| `1` – `7` | Select optical layer: Natural, Thermal, Wind, Precipitation, Biosphere, Topography, Carbon Flux |
| `B` | Cycle the active brush |
| `I` `R` `D` `V` `U` `F` `T` `O` | Inspect, Reforest, DAC Array, Solar Mirror, Urbanize, Wildfire, Cyclone, Volcano |
| `Shift+C` / `Shift+R` | Select Ice Seed / Reforest (`C` and `R` stay reserved for cutaway and camera reset) |
| `M` | Toggle procedural Web Audio |
| `S` | Save annotated PNG postcard |
| `C` | Open / close the 3D surface cutaway |
| `R` | Reset the orbital camera |
| `Esc` | Close the cutaway, or release a locked inspector reticle |

Mouse: drag to orbit, wheel / pinch to zoom, move to track a cell, click to inspect or paint with the active brush. On touch screens, tap the same way.

## What is in the model

### Engine

`src/core/SimulationEngine.ts` owns all state in typed arrays. The planetary lattice is `160 × 80` (`12,800` cells, `2.25°` resolution) with 16 `Float32Array(12800)` buffers in `GridBuffers`:

`elevation`, `temperature`, `moisture`, `aerosol`, `ice`, `vegetation`, `cloud`, `precipitation`, `windU`, `windV`, `albedo`, `carbonFlux`, `population`, `stormEnergy`, `fire`, `dacMask`.

The engine evolves the planet year by year with:

- a radiative-balance core: greenhouse forcing from CO₂ / CH₄, solar and aerosol forcing, a **water-vapour feedback** (+0.45 W/m² per K of global anomaly, capped at ±5 W/m²), Planck response, a lagged ocean heat term, a **global surface ice-albedo feedback** referenced to the pre-industrial surface albedo of 0.30 (capped at ±5 W/m² so a snowball state stays cold and a warm world darkens), and a **cloud shortwave term**;
- **cloud–radiation coupling**: cloud cover is a diagnostic of moisture, precipitation, storm activity and the ITCZ / storm-track circulation belts. Each cell uses a two-layer shortwave albedo (cloud over surface), and the global **planetary albedo** is the area-weighted top-of-atmosphere albedo. Cloud cover and cloud reflectance changes, compared with the pre-industrial cloud state (cover 0.37, reflectance 0.52), enter the energy balance as a direct shortwave forcing (capped at ±8 W/m²). More cloud raises planetary albedo and cools the planet; less cloud warms it. The `cloudAlbedoBias` control changes both cloud cover and cloud reflectance, and is no longer counted a second time in aerosol forcing. Each cell's local temperature target also includes a **local cloud shading** term relative to the global mean cloud cover (about 3 °C per unit cover, capped at ±2.5 °C); it has zero global mean, so it shapes the local climate without changing the global energy balance;
- **polar amplification**: high latitudes warm faster than the tropics as the anomaly grows, with a weaker polar response in cold states;
- a calibrated thermal field with surface albedo, elevation/latitude lapse rates, urban heat islands, aerosol veiling, seasonal solar geometry and diurnal shading; each cell relaxes faster over land (`0.66/yr`) than over ocean (`0.24/yr`), so land warms faster than the sea;
- a hydrological cycle with Clausius–Clapeyron moisture capacity, orographic rain shadows, precipitation, storms and soil moisture;
- a **carbon cycle with explicit land physiology**: gross primary production responds to CO₂ fertilisation, local fertility, moisture and temperature; respiration rises with temperature and dryness; growth and dieback, wildfire release, ocean uptake, direct air capture and **permafrost CO₂ / CH₄ release** complete the budget; ocean pH and sea level respond (steric lag + ice melt);
- a biosphere layer with biome classification, vegetation growth limits, wildfire spread, urban heat and land-use change;
- stochastic but deterministic cyclogenesis and a storm life-cycle, seeded from the planet seed, with a one-time permafrost thaw warning event when high-latitude carbon mobilises; existing storms drift downwind with the steering flow (up to 4.2 grid cells per year), weaken over land and lose strength as they age;
- 7 scenario presets: Holocene, Current State, 2050 High Emissions, Hothouse, Snowball, Volcanic Winter, Rewilded 2060, covering 1850–2300.

Every metric in the UI — KPI tiles, sparklines, event ledger, inspector, cutaway callouts and postcard footer — is computed from those buffers. The engine runs deterministic fixed sub-steps with capped per-frame catch-up so the same seed, scenario and inputs evolve identically in the browser and in `npm run sim:check`.

### Optical layers

`src/three/GlobeShaders.ts` packs the dynamic fields into three filtered RGBA8 `DataTexture`s and samples them in the planet shader. Seven layer modes are rendered in GLSL:

1. **Natural** — oceans, hypsometric land, snow/ice, vegetation, clouds, fire glow, night-side settlements, ocean glints.
2. **Thermal** — cold ultramarine → glacial cyan → neutral stone → ochre → hot vermilion, with a crisp 0 °C isotherm and faint 10 °C contours.
3. **Wind** — vector field derived from the wind buffers, with animated particle streamlines (2,400 trails).
4. **Precipitation** — rain bands, dry regions and cyclone eyewalls.
5. **Biosphere** — canopy density, NDVI-style green ramp, burn scars and ice.
6. **Topography** — hypsometric tints, bathymetry and elevation contours.
7. **Carbon Flux** — green sinks, iron-red emitters and neutral flux.

The scene also includes an atmospheric rim shell, a cloud shell with storm systems, a star field, a wind particle layer, and geodesic reticles and event markers drawn in 3D. Clouds are built from layered 3D noise plus circulation bands; cyclone cloud bands and eyes are anchored to the local storm-field gradient in each storm cell rather than to the planet's rotation axis. Ocean glints are broken up by animated surface noise.

### Rendering performance

- **Adaptive resolution:** the scene tracks a smoothed frame time and adjusts the render scale between `0.7` and `1.0` of the device pixel ratio (capped at 2). It steps down when the smoothed frame exceeds 26 ms and recovers when it falls below 13 ms, with hysteresis so it does not oscillate. The UI stays at native DOM resolution.
- **No drawing-buffer readback copy:** the WebGL context runs with `preserveDrawingBuffer: false`. PNG export calls a fresh `renderNow()` and composites the frame in the same JS task.
- **Bounded work:** texture packing runs at most once per frame, simulation catch-up is capped, particle counts and marker geometry are fixed, and rendering stops while the tab is hidden.
- **Inspection:** `PlanetScene.getDebugState()` (exposed on the dev-only `window.__HELIOS__` handle) reports `renderScale`, `pixelRatio` and `frameMsEma` alongside camera and marker state. The production build omits that handle.

### Interaction surface

- **9 raycast brushes:** Inspect, Reforest, DAC Array, Ice Seed, Solar Mirror, Urbanize, Wildfire, Cyclone, Volcano. Each brush edits cells within a geodesic radius, enters the ledger and marker layer, and is reversible (multi-level undo backed by a snapshot stack).
- **Brush parameters:** three radius classes (`S 8°`, `M 16°`, `L 28°`) and an intensity slider; global forcing sliders for emissions, methane, aerosols and cloud albedo bias.
- **Timeline:** play/pause, `1× / 5× / 20×` speed, `+1 YR`, reset, and a 1850–2300 scrubber that re-simulates deterministically to the requested epoch.
- **Surface inspector:** hover-tracked reticle that locks on click and shows elevation, temperature, moisture, wind, carbon flux, albedo, biomass and cryosphere for the selected cell.
- **3D cutaway:** opens an isolated geological block for the selected land or ocean cell with a water table, canopy, soil/bathymetry strata and leader-line callouts. Simulation pauses while the cutaway is open and resumes the prior play state on close.
- **Procedural audio:** Web Audio graph driven by live telemetry (ice / wind bed, ocean surf, rain, forest pad); click sounds on discrete changes; graph is created only on the first user gesture and suspended on mute.
- **Serialization:** deterministic seed/scenario/forcing/year/layer share links (`#state=...`), JSON state export/import with validation, and an annotated 1600 px PNG postcard with a telemetry footer.
- **Fallback:** if WebGL2 fails or the context is lost, the app switches to an interactive CPU-rendered equirectangular map over the same engine; hover, inspect and brushes still work.

### Interface

Strict industrial cartographic layout: 0–2 px radii, hairline rules, 14 px blurred rails, mono numeric readouts, and a restrained palette of ink, bone, ochre and signal colours. The layout adapts from 1440×900 desktop to 390×844 mobile:

- desktop: full-viewport globe, left inspector, bottom timeline + brush dock, collapsible right telemetry rail;
- narrow/mobile: top bar with scenario picker and all seven layer tabs, fit-to-width globe, stacked controls, slide-up telemetry rail and a scrollable brush strip;
- first launch shows a dismissible control legend; the legend is positioned so it does not cover the rail, dock or inspector.

## Architecture

```
index.html
src/
  main.tsx, App.tsx          React shell, WebGL mount, fallback switch
  core/
    types.ts                 shared types, grid constants, math helpers
    WorldGenerator.ts        deterministic terrain / climate base world
    Scenarios.ts             7 scenario presets
    SeedCodec.ts             share hash + JSON export validation
    SimulationEngine.ts      deterministic Earth-system engine
    AudioEngine.ts           procedural Web Audio graph
  three/
    PlanetScene.ts           imperative WebGL2 scene, camera, loop, raycast
    GlobeShaders.ts          planet + atmosphere + cloud GLSL, 7 layer modes
    AtmosphereLayer.ts, CloudLayer.ts, Starfield.ts, WindParticles.ts,
    EventMarkers.ts, CutawayDiorama.ts
  hooks/
    useSimulation.ts         engine singleton, Zustand store, actions, bridge
    useKeyboard.ts           global keyboard shortcuts
  components/
    TopBar.tsx, TelemetryRail.tsx, TimelineBar.tsx, BrushDock.tsx,
    SurfaceInspector.tsx, CutawayModal.tsx, SnapshotExporter.ts,
    OnboardingHint.tsx, WebGLFallback.tsx
  styles/tokens.css, index.css
scripts/sim-check.ts         headless deterministic engine checks
worker.js                    static-assets Worker entry for Sites
sites.manifest.json          Cloudflare Sites deploy manifest
```

React owns the interface and store; Three.js owns its canvas and animation loop outside React reconciliation. The Zustand store receives throttled engine snapshots at 10 Hz and calls scene actions through `sceneBridge`/`attachPlanetScene`.

## Quality checks

```bash
npm run typecheck
npm run lint
npm run build
npm run sim:check
```

`sim:check` verifies high-emissions 100-year finiteness and warming, ice-loss direction, sea-level and CO₂ response, storm life-cycle bounds, history caps, event generation, timeline seeking to 2300, all scenarios, share-link round trip, and rejection of malformed seeds/JSON. It also checks that CO₂ fertilisation strengthens the land sink, that the permafrost thaw event fires under the hothouse preset, and that the snowball preset stays cold under the albedo feedback. For the cloud coupling it checks that cloud cover is populated, that clouds raise planetary albedo above the surface albedo, and that a controlled high-cloud versus low-cloud experiment shows more cloud cover, higher planetary albedo and a cooler temperature, with cloud cover kept in `0..1`.

Browser checks completed on the development build:

- 1440×900 and 390×844 layouts: no horizontal overflow; planet fully visible and sunlit in both; all seven layer tabs fit on mobile.
- All 7 optical layers render non-black frames with distinct palettes; no shader or console errors.
- Keyboard shortcuts, brush placement (reforest, wildfire, cyclone, volcano), undo, clear and event logging.
- 2050 High Emissions at 20×: epoch advances, telemetry stays finite, sparklines and event ledger update.
- 3D cutaway on land and ocean cells; pause/resume state preserved.
- Audio graph starts, reaches master gain, and suspends on mute.
- Share link reload restores scenario, seed, year, layer and forcing; JSON export → import round-trips; invalid JSON is rejected; PNG postcard composes at 1600×1128 with telemetry footer.
- WebGL context loss switches to the CPU fallback; hover and brush placement work there.
- Follow-up QA (adaptive quality and cloud shader): the shader compiled without console errors, layer switching and brush input still worked, PNG capture succeeded with `preserveDrawingBuffer: false` (1600×1128, correct filename), and the render scale stepped down from 1.0 to 0.70 under the software renderer as designed.
- Follow-up QA (local cloud shading, water vapour, land-ocean contrast, storm drift): `sim:check` verifies cool cloudy cells, capped water-vapour forcing, faster land warming than ocean warming, and downwind cyclone drift. `docs/real-gpu-qa.md` gives the real-GPU benchmark and acceptance plan.
- Known environment note: the cloud QA browser renders WebGL in software, so its “frame time” readout is around 160–200 ms. That is a headless renderer limit, not a measured GPU frame time. A real-GPU run is still needed to confirm the target frame rate and the adaptive scale behavior on actual hardware; no GPU claim is made from this environment.

## Deployment

The production build is a static bundle in `dist/`. The repository includes a static-assets Worker (`worker.js`) and a `sites.manifest.json` so it deploys to Cloudflare Workers/Sites without a server:

```bash
npm run build
# deploy with the Sites tool using sites.manifest.json, or serve dist/ from any static host
```

`vite.config.ts` uses `base: './'`, so the same build works from a sub-path such as GitHub Pages, Cloudflare Pages or a Workers static-assets binding. Share links encode state in the URL hash, so they work on any static host without server routing.

The current public deployment (Cloudflare Workers via Freebuff Sites) was published from this workspace and checked after its build was uploaded.
