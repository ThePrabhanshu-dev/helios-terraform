import {
  BASELINE_CH4_PPB,
  BASELINE_CO2_PPM,
  CELL_COUNT,
  CELL_AREA_WEIGHT,
  ELEVATION_METERS_PER_UNIT,
  GRID_H,
  GRID_W,
  LayerMode,
  PRE_INDUSTRIAL_TEMP_C,
  angularDistanceDeg,
  cellIndex,
  cellLatDeg,
  cellLonDeg,
  clamp,
  hashUnit,
  latLonToCell,
  lerp,
  smoothstep,
} from './types';
import type {
  BrushMarker,
  BrushTool,
  GlobalForcingParams,
  GlobalTelemetry,
  GridBuffers,
  HistoryPoint,
  SimEvent,
  SurfaceCellTelemetry,
} from './types';
import { generateWorld } from './WorldGenerator';
import type { GeneratedWorld } from './WorldGenerator';
import { forcingFromScenario, getScenario } from './Scenarios';
import type { ScenarioDef, ScenarioId } from './Scenarios';

export type SnapshotListener = (telemetry: GlobalTelemetry, history: HistoryPoint[], events: SimEvent[]) => void;

interface UndoSnapshot {
  buffers: GridBuffers;
  mirrorMask: Float32Array;
  co2Ppm: number;
  ch4Ppb: number;
  anomalyC: number;
  forcingWm2: number;
  year: number;
  params: GlobalForcingParams;
  planetaryAlbedo: number;
  iceCoverPct: number;
  biomassIndex: number;
  seaLevelM: number;
  stericLagM: number;
  initialIcePct: number;
  aerosolMean: number;
  stormAge: Float32Array;
  markers: BrushMarker[];
  history: HistoryPoint[];
  events: SimEvent[];
  fired: string[];
  nextEventId: number;
  nextMarkerId: number;
  lastNetFlux: number;
  telemetry: GlobalTelemetry;
}

const MAX_HISTORY = 200;
const MAX_EVENTS = 80;
const MAX_MARKERS = 96;
const MAX_UNDO = 12;
const LAMBDA = 0.62;
const PREINDUSTRIAL_ALBEDO = 0.30;
const ALBEDO_FEEDBACK_SCALE = 0.22;
// Cloud radiative coupling. Cloud cover is a diagnostic of moisture, precipitation,
// storm activity and the circulation belts. Clouds reflect more shortwave than the
// surface below them, so cloud changes alter planetary albedo and the energy balance.
const CLOUD_RADIATIVE_EFFICIENCY = 0.50;
const CLOUD_BASE_REFLECTANCE = 0.52;
const CLOUD_BIAS_REFLECTANCE = 0.14;
const CLOUD_BIAS_COVER = 0.30;
const PREINDUSTRIAL_CLOUD_COVER = 0.37;
const CLOUD_FORCING_LIMIT_WM2 = 8;
// Local cloud shading: a cell with more cloud than the global mean is cooler than
// the zonal baseline, and a clearer cell is warmer. This term is zero-mean over the
// globe, so it shapes the local climate without changing the global energy balance.
const CLOUD_LOCAL_COUPLING_C = 3.0;
const CLOUD_LOCAL_LIMIT_C = 2.5;
// Water-vapour feedback: a warmer atmosphere holds more water vapour, which adds
// greenhouse forcing. Capped so the feedback stays bounded in extreme states.
const WATER_VAPOUR_FEEDBACK_WM2_PER_K = 0.45;
const WATER_VAPOUR_FEEDBACK_LIMIT_WM2 = 5;
// Land has a thinner mixed layer than the ocean, so land cells adjust faster.
const LAND_THERMAL_RESPONSE = 0.66;
const OCEAN_THERMAL_RESPONSE = 0.24;
// Cyclones drift downwind with the steering flow (grid cells per simulated year).
const STORM_DRIFT_CELLS = 4.2;
const STORM_DRIFT_OCEAN_RETENTION = 0.95;
const STORM_DRIFT_LAND_RETENTION = 0.55;

function ageTooOld(age: number, maxLife: number): boolean {
  return age > maxLife;
}

function createBuffers(): GridBuffers {
  return {
    elevation: new Float32Array(CELL_COUNT),
    temperature: new Float32Array(CELL_COUNT),
    moisture: new Float32Array(CELL_COUNT),
    precipitation: new Float32Array(CELL_COUNT),
    vegetation: new Float32Array(CELL_COUNT),
    ice: new Float32Array(CELL_COUNT),
    population: new Float32Array(CELL_COUNT),
    carbonFlux: new Float32Array(CELL_COUNT),
    windU: new Float32Array(CELL_COUNT),
    windV: new Float32Array(CELL_COUNT),
    stormEnergy: new Float32Array(CELL_COUNT),
    fire: new Float32Array(CELL_COUNT),
    albedo: new Float32Array(CELL_COUNT),
    cloud: new Float32Array(CELL_COUNT),
    aerosol: new Float32Array(CELL_COUNT),
    dacMask: new Float32Array(CELL_COUNT),
  };
}

function cloneBuffers(source: GridBuffers): GridBuffers {
  const copy = {} as Record<keyof GridBuffers, Float32Array>;
  for (const key of Object.keys(source) as (keyof GridBuffers)[]) copy[key] = source[key].slice();
  return copy as GridBuffers;
}

function defaultTelemetry(): GlobalTelemetry {
  return {
    year: 2026,
    globalMeanTempC: PRE_INDUSTRIAL_TEMP_C + 1.2,
    tempAnomalyC: 1.2,
    co2Ppm: 424,
    ch4Ppb: 1920,
    radiativeForcingWm2: 0,
    planetaryAlbedo: 0.3,
    iceCoverPct: 0,
    seaLevelAnomalyM: 0.22,
    globalBiomassIndex: 50,
    oceanPh: 8.05,
    activeStormCount: 0,
    activeFireCount: 0,
    simFrameMs: 16.6,
  };
}

/**
 * Coupled, deterministic Earth-system model on a 160 x 80 equirectangular lattice.
 * All physical fields are contiguous Float32Arrays; every visual, audio and UI readout
 * derives from these buffers and the scalar budgets below.
 */
export class SimulationEngine {
  readonly buffers: GridBuffers = createBuffers();

  params: GlobalForcingParams = {
    emissionsGtCPerYr: 10.5,
    solarMultiplier: 1.0,
    cloudAlbedoBias: 0.0,
    oceanHeatUptake: 0.65,
  };

  telemetry: GlobalTelemetry = defaultTelemetry();
  year = 2026;
  scenarioId: ScenarioId = 'current';
  seed = 20261230;
  scenario: ScenarioDef = getScenario('current');
  history: HistoryPoint[] = [];
  events: SimEvent[] = [];
  markers: BrushMarker[] = [];
  playing = true;
  speed = 1;
  dataVersion = 0;
  markerVersion = 0;

  private snapshotListener: SnapshotListener | null = null;
  private fireNext = new Float32Array(CELL_COUNT);
  private moistNext = new Float32Array(CELL_COUNT);
  private stormNextBuf = new Float32Array(CELL_COUNT);
  private stormAdvectBuf = new Float32Array(CELL_COUNT);
  private mirrorMask = new Float32Array(CELL_COUNT);
  private stormAge = new Float32Array(CELL_COUNT);
  private fertility = new Float32Array(CELL_COUNT);
  private undoStack: UndoSnapshot[] = [];
  private fired = new Set<string>();

  private co2Ppm = 424;
  private ch4Ppb = 1920;
  private anomalyC = 1.2;
  private forcingWm2 = 0;
  private planetaryAlbedo = 0.3;
  private meanSurfaceAlbedo = 0.3;
  private meanCloudAlbedoAnomaly = 0;
  private meanCloudCover = PREINDUSTRIAL_CLOUD_COVER;
  private meanAerosol = 0.03;
  private meanVegetation = 0.12;
  private iceCoverPct = 0;
  private initialIcePct = 0;
  private biomassIndex = 50;
  private seaLevelM = 0.22;
  private stericLagM = 0.42;
  private lastNetFluxGtC = 0;
  private nextEventId = 1;
  private nextMarkerId = 1;
  private frameMsEma = 16.6;

  private emitAccumulator = 0;
  private lastEmitAt = 0;
  private lastStepWall = 0;

  constructor(seed = 20261230) {
    this.loadScenario('current', seed);
  }

  // ---------------------------------------------------------------------------
  // Public subscription / frame interface
  // ---------------------------------------------------------------------------

  setSnapshotListener(listener: SnapshotListener | null): void {
    this.snapshotListener = listener;
  }

  markDirty(): void {
    this.dataVersion += 1;
  }

  undoDepth(): number {
    return this.undoStack.length;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Real-time tick called by the renderer loop. Fixed one-year sub-steps are decoupled from rendering. */
  tick(realDtSeconds: number): void {
    const now = performance.now();
    if (this.lastStepWall === 0) this.lastStepWall = now;
    const wallDt = clamp((now - this.lastStepWall) / 1000, 0, 0.5);
    this.lastStepWall = now;
    const frameMs = clamp(wallDt * 1000, 1, 200);
    this.frameMsEma = this.frameMsEma * 0.9 + frameMs * 0.1;
    this.telemetry.simFrameMs = this.frameMsEma;

    if (this.playing) {
      const rate = 0.45 * this.speed; // simulated years per real second at 1x
      this.emitAccumulator += Math.min(realDtSeconds, 0.25) * rate;
      let steps = 0;
      while (this.emitAccumulator >= 1 && steps < 6) {
        this.stepYear(1);
        this.emitAccumulator -= 1;
        steps += 1;
      }
      if (steps > 0) this.markDirty();
    }
    this.maybeEmit(now);
  }

  private maybeEmit(now: number): void {
    if (!this.snapshotListener) return;
    if (now - this.lastEmitAt < 100) return;
    this.lastEmitAt = now;
    this.emitNow();
  }

  emitNow(): void {
    if (!this.snapshotListener) return;
    this.lastEmitAt = performance.now();
    this.snapshotListener(this.telemetry, this.history.slice(-MAX_HISTORY), this.events.slice());
  }

  // ---------------------------------------------------------------------------
  // Scenario initialisation and seeking
  // ---------------------------------------------------------------------------

  loadScenario(
    scenarioId: ScenarioId,
    seed = this.seed,
    overrideForcing?: GlobalForcingParams,
    targetYear?: number,
  ): void {
    const scenario = getScenario(scenarioId);
    this.scenario = scenario;
    this.scenarioId = scenario.id;
    this.seed = seed >>> 0;
    this.params = overrideForcing ? { ...overrideForcing } : forcingFromScenario(scenario);
    this.year = scenario.year;
    this.co2Ppm = scenario.co2Ppm;
    this.ch4Ppb = scenario.ch4Ppb;
    this.anomalyC = scenario.anomalyC;
    this.stericLagM = 0.35 * scenario.anomalyC;
    this.forcingWm2 = 0;
    this.undoStack = [];
    this.fired.clear();
    this.markers = [];
    this.nextEventId = 1;
    this.nextMarkerId = 1;
    this.markerVersion += 1;
    this.lastNetFluxGtC = 0;
    this.events = [];
    this.history = [];
    this.mirrorMask.fill(0);
    this.stormAge.fill(0);

    const world = generateWorld(this.seed);
    this.buffers.elevation.set(world.elevation);
    this.fertility.set(world.fertility);
    this.initialiseFields(scenario, world);
    this.recomputeAggregates();
    this.forcingWm2 = this.computeForcing();
    this.iceCoverPct = this.iceCoverNow();
    this.initialIcePct = this.iceCoverPct;
    this.seaLevelM = this.computeSeaLevel();
    this.updateTelemetryScalars();
    this.telemetry.activeStormCount = this.countAbove(this.buffers.stormEnergy, 0.35);
    this.telemetry.activeFireCount = this.countAbove(this.buffers.fire, 0.05);

    this.pushHistory();
    this.pushEvent('info', `SCENARIO INITIALISED · ${scenario.shortName}`, 0, 0);

    if (targetYear !== undefined && targetYear > scenario.year) {
      const steps = Math.min(650, Math.round(targetYear - scenario.year));
      for (let s = 0; s < steps; s += 1) this.stepYear(1);
      this.year = Math.min(targetYear, scenario.year + steps);
    }
    this.telemetry.year = this.year;
    this.markDirty();
    this.emitNow();
  }

  /** Scrub to a target year by resetting to the current scenario start and fast-forwarding. */
  seekYear(targetYear: number): void {
    const target = clamp(Math.round(targetYear), this.scenario.year, this.scenario.year + 650);
    this.loadScenario(this.scenarioId, this.seed, { ...this.params }, target);
  }

  private initialiseFields(scenario: ScenarioDef, world: GeneratedWorld): void {
    const b = this.buffers;
    const rng = (i: number, salt: number): number => hashUnit(i, salt, this.seed);
    const aerosol = clamp(scenario.aerosol, 0, 1);

    for (let gy = 0; gy < GRID_H; gy += 1) {
      const lat = ((gy + 0.5) / GRID_H) * Math.PI - Math.PI * 0.5;
      const latDeg = (lat * 180) / Math.PI;
      const absLat = Math.abs(latDeg);
      const sin2 = Math.sin(lat) ** 2;
      for (let gx = 0; gx < GRID_W; gx += 1) {
        const i = gy * GRID_W + gx;
        const elev = world.elevation[i]!;
        const isOcean = elev <= 0;
        const fert = world.fertility[i]!;
        const lapse = 6.5 * Math.max(0, elev) * (ELEVATION_METERS_PER_UNIT / 1000);
        const baseTemp = 27.5 - 49 * sin2 + scenario.anomalyC - lapse;

        // Zonal moisture: ITCZ, subtropical dry belts, mid-latitude storm tracks.
        const itcz = Math.exp(-((latDeg / 9) ** 2));
        const dryBelt = Math.exp(-(((absLat - 25) / 9) ** 2));
        const stormTrack = Math.exp(-(((absLat - 49) / 15) ** 2));
        let moisture =
          0.22 +
          0.5 * itcz +
          0.34 * stormTrack -
          0.2 * dryBelt +
          0.2 * (fert - 0.5) +
          (isOcean ? 0.08 : -0.02);
        moisture = clamp(moisture, 0.02, 1);

        // Coastal / fertile-valley population warm start.
        let pop = 0;
        if (!isOcean) {
          let coastal = false;
          const west = b.elevation[cellIndex(gx - 1, gy)] ?? 0;
          const east = b.elevation[cellIndex(gx + 1, gy)] ?? 0;
          const north = b.elevation[cellIndex(gx, gy + 1)] ?? 0;
          const south = b.elevation[cellIndex(gx, gy - 1)] ?? 0;
          if (west <= 0.02 || east <= 0.02 || north <= 0.02 || south <= 0.02) coastal = true;
          const habitable =
            elev > 0.01 && elev < 0.26 && absLat < 58 && moisture > 0.25 && baseTemp >= 4 && baseTemp <= 28;
          if (habitable) {
            const cluster = smoothstep(0.5, 0.82, fert);
            pop = 0.1 + 0.22 * fert + (coastal ? 0.2 : 0.04) + cluster * 0.28 * (0.55 + 0.45 * rng(i, 7));
            if (fert > 0.72 && rng(i, 11) > 0.4) pop += 0.16;
          } else {
            pop = 0.006 + 0.012 * fert;
          }
          pop = clamp(pop, 0, 0.92);
        }

        // Self-consistent ice / albedo / vegetation / temperature fixed point.
        const iceThreshold = isOcean ? -1.8 : 0.0;
        let temp = baseTemp;
        let ice = 0;
        let albedo = 0.15;
        let veg = 0;
        for (let iter = 0; iter < 4; iter += 1) {
          let iceTarget = clamp((iceThreshold + 0.6 - temp) / 4.2 + scenario.iceBoost, 0, 1);
          if (scenario.iceFloor > 0) {
            iceTarget = Math.max(iceTarget, scenario.iceFloor * (0.86 + 0.14 * fert));
          }
          ice = iter === 0 ? iceTarget : ice + (iceTarget - ice) * 0.72;
          const vegCap = isOcean
            ? 0
            : smoothstep(0.12, 0.52, moisture) *
              smoothstep(-8, 5, temp) *
              (1 - 0.5 * smoothstep(33, 46, temp)) *
              (1 - 0.94 * ice);
          veg = isOcean ? 0 : clamp(vegCap * (0.78 + 0.32 * fert), 0, 1);
          albedo = this.computeAlbedoFor(elev, ice, veg, moisture, 0);
          temp = baseTemp + 2.4 * pop - 7 * Math.max(0, albedo - 0.3) - 6 * aerosol;
          temp = clamp(temp, -75, 65);
        }

        b.temperature[i] = temp;
        b.moisture[i] = moisture;
        b.ice[i] = ice;
        b.vegetation[i] = veg;
        b.albedo[i] = albedo;
        b.population[i] = pop;
        b.aerosol[i] = aerosol;
        b.dacMask[i] = 0;
        b.fire[i] = 0;

        // Zonal wind bands.
        let u: number;
        let v: number;
        if (absLat < 30) {
          u = -0.5 * Math.cos((latDeg / 30) * Math.PI * 0.5);
          v = -Math.sign(latDeg) * 0.24 * (absLat / 30);
        } else if (absLat < 60) {
          u = 0.62 * Math.sin(((absLat - 30) / 30) * Math.PI);
          v = Math.sign(latDeg) * 0.13;
        } else {
          u = -0.42;
          v = -Math.sign(latDeg) * 0.12;
        }
        // Keep each component in [-1, 1]; magnitude carries the local wind speed.
        const mag = Math.hypot(u, v) || 1;
        const windScale = mag > 1 ? 1 / mag : 1;
        b.windU[i] = u * windScale;
        b.windV[i] = v * windScale;

        // Sparse cyclogenesis seeds only in warm, moist tropical ocean cells.
        const warmSeed = smoothstep(26.4, 29.2, temp) * smoothstep(0.52, 0.82, moisture);
        const stormSeed =
          isOcean && warmSeed > 0.3 && hashUnit(gx, gy, this.seed + 977) > 0.975
            ? clamp(0.32 + 0.55 * warmSeed + scenario.stormBias * 0.35, 0, 0.9)
            : 0;
        b.stormEnergy[i] = stormSeed;
        b.precipitation[i] = clamp(
          smoothstep(0.55, 0.9, moisture) * 0.5 + stormSeed * 0.35 + (isOcean ? 0.05 : 0),
          0,
          1,
        );
        b.cloud[i] = this.computeCloudCover(latDeg, moisture, b.precipitation[i]!, stormSeed);
        b.carbonFlux[i] = clamp(
          isOcean ? -0.03 - 0.0002 * Math.max(0, scenario.co2Ppm - 280) : -veg * 0.02 + pop * 0.03,
          -1,
          1,
        );
      }
    }
  }

  private cloudReflectance(): number {
    return clamp(CLOUD_BASE_REFLECTANCE + CLOUD_BIAS_REFLECTANCE * this.params.cloudAlbedoBias, 0.42, 0.62);
  }

  private computeCloudCover(latDeg: number, moisture: number, precip: number, storm: number): number {
    const absLat = Math.abs(latDeg);
    const itcz = Math.exp(-((latDeg / 10) ** 2));
    const stormTrack = Math.exp(-(((absLat - 52) / 18) ** 2));
    const humid = smoothstep(0.18, 0.9, moisture);
    const rain = clamp(precip, 0, 1);
    const raw =
      0.26 +
      0.18 * itcz +
      0.10 * stormTrack +
      0.08 * humid +
      0.12 * rain +
      0.40 * clamp(storm, 0, 1);
    const biasScale = clamp(1 + CLOUD_BIAS_COVER * this.params.cloudAlbedoBias, 0.9, 1.1);
    return clamp(raw * biasScale, 0.02, 0.95);
  }

  private computeAlbedoFor(elev: number, ice: number, veg: number, moisture: number, mirror: number): number {
    const isOcean = elev <= 0;
    let base: number;
    if (isOcean) {
      const shelf = clamp(1 - Math.abs(elev) * 9, 0, 1);
      base = 0.065 + 0.055 * shelf;
    } else {
      base = 0.385 - 0.25 * veg - 0.04 * moisture;
    }
    let a = lerp(base, 0.82, clamp(ice, 0, 1));
    if (mirror > 0) a = lerp(a, 0.86, clamp(mirror, 0, 1));
    return clamp(a, 0.05, 0.9);
  }

  private computeAlbedoAt(i: number): number {
    const b = this.buffers;
    return this.computeAlbedoFor(
      b.elevation[i]!,
      b.ice[i]!,
      b.vegetation[i]!,
      b.moisture[i]!,
      this.mirrorMask[i]!,
    );
  }

  // ---------------------------------------------------------------------------
  // Aggregates, radiative forcing and budgets
  // ---------------------------------------------------------------------------

  private recomputeAggregates(): void {
    const b = this.buffers;
    let total = 0;
    let surfaceAlbedoSum = 0;
    let toaAlbedoSum = 0;
    let cloudAnomalySum = 0;
    let cloudCoverSum = 0;
    let iceSum = 0;
    let aerosolSum = 0;
    let vegSum = 0;
    const cloudReflect = this.cloudReflectance();
    const refCloudEffect = PREINDUSTRIAL_CLOUD_COVER * CLOUD_RADIATIVE_EFFICIENCY;
    for (let gy = 0; gy < GRID_H; gy += 1) {
      const w = CELL_AREA_WEIGHT[gy]!;
      const row = gy * GRID_W;
      for (let gx = 0; gx < GRID_W; gx += 1) {
        const i = row + gx;
        total += w;
        const surfaceAlbedo = b.albedo[i]!;
        const cloud = clamp(b.cloud[i]!, 0, 1);
        cloudCoverSum += w * cloud;
        // Effective cloud fraction: cloud cover times its radiative efficiency.
        const cloudEffect = cloud * CLOUD_RADIATIVE_EFFICIENCY;
        // Two-layer shortwave albedo: cloud reflects over the surface below it.
        const toaAlbedo = surfaceAlbedo * (1 - cloudEffect) + cloudReflect * cloudEffect;
        // Cloud shortwave anomaly compared with the pre-industrial cloud state
        // (fixed cover and reflectance). Surface-albedo changes alone cancel out.
        const cloudAnomaly =
          cloudEffect * cloudReflect -
          refCloudEffect * CLOUD_BASE_REFLECTANCE -
          surfaceAlbedo * (cloudEffect - refCloudEffect);
        surfaceAlbedoSum += w * surfaceAlbedo;
        toaAlbedoSum += w * toaAlbedo;
        cloudAnomalySum += w * cloudAnomaly;
        iceSum += w * b.ice[i]!;
        aerosolSum += w * b.aerosol[i]!;
        vegSum += w * b.vegetation[i]!;
      }
    }
    const inv = total > 0 ? 1 / total : 0;
    this.meanSurfaceAlbedo = surfaceAlbedoSum * inv;
    this.planetaryAlbedo = toaAlbedoSum * inv;
    this.meanCloudAlbedoAnomaly = cloudAnomalySum * inv;
    this.meanCloudCover = cloudCoverSum * inv;
    this.iceCoverPct = iceSum * inv * 100;
    this.meanAerosol = aerosolSum * inv;
    this.meanVegetation = vegSum * inv;
    this.biomassIndex = clamp((this.meanVegetation / 0.22) * 100, 0, 100);
  }

  private computeForcing(): number {
    const fCo2 = 5.35 * Math.log(this.co2Ppm / BASELINE_CO2_PPM);
    const fCh4 = 0.036 * (Math.sqrt(this.ch4Ppb) - Math.sqrt(BASELINE_CH4_PPB));
    const fSolar = 340 * (1 - this.planetaryAlbedo) * (this.params.solarMultiplier - 1);
    // Cloud albedo bias acts through cloud cover and cloud reflectance in the
    // shortwave balance (see stepYear), so it is not double-counted here.
    const fAero = -4.2 * this.meanAerosol;
    const fWaterVapour = clamp(
      WATER_VAPOUR_FEEDBACK_WM2_PER_K * this.anomalyC,
      -WATER_VAPOUR_FEEDBACK_LIMIT_WM2,
      WATER_VAPOUR_FEEDBACK_LIMIT_WM2,
    );
    return fCo2 + fCh4 + fSolar + fAero + fWaterVapour;
  }

  private computeSeaLevel(): number {
    return this.scenario.seaLevelOffsetM + this.stericLagM + 0.12 * (this.iceCoverPct - this.initialIcePct);
  }

  private iceCoverNow(): number {
    return this.iceCoverPct;
  }

  private countAbove(field: Float32Array, threshold: number): number {
    let n = 0;
    for (let i = 0; i < CELL_COUNT; i += 1) if (field[i]! > threshold) n += 1;
    return n;
  }

  private updateTelemetryScalars(): void {
    this.telemetry.year = this.year;
    this.telemetry.globalMeanTempC = PRE_INDUSTRIAL_TEMP_C + this.anomalyC;
    this.telemetry.tempAnomalyC = this.anomalyC;
    this.telemetry.co2Ppm = this.co2Ppm;
    this.telemetry.ch4Ppb = this.ch4Ppb;
    this.telemetry.radiativeForcingWm2 = this.forcingWm2;
    this.telemetry.planetaryAlbedo = this.planetaryAlbedo;
    this.telemetry.iceCoverPct = this.iceCoverPct;
    this.telemetry.seaLevelAnomalyM = this.seaLevelM;
    this.telemetry.globalBiomassIndex = this.biomassIndex;
    this.telemetry.oceanPh = clamp(8.21 - 0.34 * Math.log10(this.co2Ppm / BASELINE_CO2_PPM), 7.4, 8.6);
  }

  // ---------------------------------------------------------------------------
  // Coupled yearly step
  // ---------------------------------------------------------------------------

  private stepYear(dt: number): void {
    const b = this.buffers;
    this.recomputeAggregates();
    this.forcingWm2 = this.computeForcing();
    // Ice-albedo feedback on the global energy balance: bright ice reflects shortwave
    // energy (cooling), dark ocean/land absorbs it (warming). The reference surface
    // albedo is the pre-industrial 0.30, so a snowball world stays cold and a warm
    // world darkens.
    const albedoFeedbackWm2 = clamp(
      -ALBEDO_FEEDBACK_SCALE * 340 * (this.meanSurfaceAlbedo - PREINDUSTRIAL_ALBEDO),
      -5,
      5,
    );
    // Cloud shortwave forcing: cloud cover and reflectance changes relative to the
    // pre-industrial cloud state. More cloud cover (or brighter clouds) raises
    // planetary albedo and cools the planet; less cloud cover warms it. This is a
    // direct radiative term, not only a feedback.
    const cloudForcingWm2 = clamp(
      -340 * this.meanCloudAlbedoAnomaly,
      -CLOUD_FORCING_LIMIT_WM2,
      CLOUD_FORCING_LIMIT_WM2,
    );
    const fNet = this.forcingWm2 + albedoFeedbackWm2 + cloudForcingWm2;

    // Global thermal inertia with ocean mixed-layer damping.
    const tauOcean = 18 / Math.max(0.25, this.params.oceanHeatUptake);
    const prevAnomaly = this.anomalyC;
    const relax = 1 - Math.exp(-dt / tauOcean);
    this.anomalyC = clamp(this.anomalyC + (LAMBDA * fNet - this.anomalyC) * relax, -40, 30);
    const dAnomaly = this.anomalyC - prevAnomaly;

    // Lagged steric sea-level response.
    this.stericLagM += (0.35 * this.anomalyC - this.stericLagM) * (1 - Math.exp(-dt / 25));

    // Carbon budget: natural / anthropogenic land + ocean exchange, DAC drawdown.
    let weightedFlux = 0;
    let totalWeight = 0;
    for (let gy = 0; gy < GRID_H; gy += 1) {
      const w = CELL_AREA_WEIGHT[gy]!;
      const row = gy * GRID_W;
      for (let gx = 0; gx < GRID_W; gx += 1) {
        totalWeight += w;
        weightedFlux += w * b.carbonFlux[row + gx]!;
      }
    }
    const meanFlux = weightedFlux / Math.max(1e-6, totalWeight);
    const netFluxGtC = this.params.emissionsGtCPerYr + meanFlux * 140;
    this.lastNetFluxGtC = netFluxGtC;
    this.co2Ppm = clamp(this.co2Ppm + (netFluxGtC / 2.12) * dt, 150, 2000);

    let thawWeighted = 0;
    let stormCount = 0;
    let fireCount = 0;
    const aerosolDecay = Math.exp(-dt / 3.4);
    const iceBoost = this.scenario.iceBoost;
    const co2Sink = -0.035 - 0.00025 * Math.max(0, this.co2Ppm - BASELINE_CO2_PPM);
    // CO2 fertilisation: land photosynthesis responds to the logarithm of CO2, with
    // nutrient limitation kept inside the fertility factor per cell.
    const co2Fert = clamp(1 + 1.15 * Math.log(this.co2Ppm / BASELINE_CO2_PPM), 0.55, 2.2);
    const yearKey = Math.floor(this.year);

    for (let gy = 0; gy < GRID_H; gy += 1) {
      const lat = ((gy + 0.5) / GRID_H) * Math.PI - Math.PI * 0.5;
      const latDeg = (lat * 180) / Math.PI;
      const absLat = Math.abs(latDeg);
      const sin2 = Math.sin(lat) ** 2;
      const latBase = 27.5 - 49 * sin2;
      const areaW = CELL_AREA_WEIGHT[gy]!;
      const row = gy * GRID_W;

      for (let gx = 0; gx < GRID_W; gx += 1) {
        const i = row + gx;
        const elev = b.elevation[i]!;
        const isOcean = elev <= 0;
        const prevVeg = b.vegetation[i]!;
        const dac = b.dacMask[i]!;
        const pop = b.population[i]!;
        const mirror = this.mirrorMask[i]!;

        // Aerosol veil decay.
        const aer = b.aerosol[i]! * aerosolDecay;
        b.aerosol[i] = aer;

        // Temperature: global anomaly shift, latitude, lapse rate, UHI, albedo and aerosol suppression.
        const lapse = 6.5 * Math.max(0, elev) * (ELEVATION_METERS_PER_UNIT / 1000);
        let temp = b.temperature[i]! + dAnomaly;
        // Polar amplification: high latitudes warm faster than the tropics as the
        // anomaly grows, and cool more slowly when the planet is in a cold state.
        const polarAmp = 1 + 1.15 * smoothstep(42, 78, absLat) * (this.anomalyC >= 0 ? 1 : 0.5);
        // Cloud shading relative to the global mean cloud cover (zero-mean).
        const cloudShade = clamp(
          -CLOUD_LOCAL_COUPLING_C * (clamp(b.cloud[i]!, 0, 1) - this.meanCloudCover),
          -CLOUD_LOCAL_LIMIT_C,
          CLOUD_LOCAL_LIMIT_C,
        );
        const localTarget =
          latBase + this.anomalyC * polarAmp - lapse + 2.4 * pop - 7 * Math.max(0, b.albedo[i]! - 0.3) - 6 * aer + cloudShade;
        const thermalResponse = isOcean ? OCEAN_THERMAL_RESPONSE : LAND_THERMAL_RESPONSE;
        temp += (localTarget - temp) * clamp(thermalResponse * dt, 0, 1);

        // Cryosphere growth / melt.
        const threshold = isOcean ? -1.8 : 0.0;
        let iceTarget = clamp((threshold + 0.6 - temp) / 4.2 + iceBoost, 0, 1);
        if (this.scenario.iceFloor > 0) {
          iceTarget = Math.max(iceTarget, this.scenario.iceFloor * 0.55 * smoothstep(-8, 2, temp));
        }
        const iceNow = b.ice[i]!;
        const iceRate = iceTarget > iceNow ? 0.17 : 0.21;
        const ice = clamp(iceNow + (iceTarget - iceNow) * clamp(iceRate * dt, 0, 1), 0, 1);

        // Fire ignition, spread and decay (uses the previous year's fuel state).
        let fire = b.fire[i]!;
        if (isOcean) {
          fire = 0;
        } else {
          if (fire > 0.02) {
            const nW = b.fire[cellIndex(gx - 1, gy)]!;
            const nE = b.fire[cellIndex(gx + 1, gy)]!;
            const nN = b.fire[cellIndex(gx, gy + 1)]!;
            const nS = b.fire[cellIndex(gx, gy - 1)]!;
            const neighbour = Math.max(nW, nE, nN, nS);
            const spread = 0.24 + 0.32 * (1 - b.moisture[i]!);
            if (neighbour > 0.08 && prevVeg > 0.18) fire = Math.max(fire, neighbour * spread);
            fire = Math.max(0, fire - (0.3 + 0.25 * (1 - prevVeg)) * dt);
          }
          const fuel = prevVeg;
          const dry = 1 - smoothstep(0.16, 0.42, b.moisture[i]!);
          if (fuel > 0.3 && dry > 0.25 && temp > 14) {
            const p = 0.0011 * dry * smoothstep(0.3, 0.65, fuel) * smoothstep(14, 32, temp);
            if (hashUnit(gx, gy, yearKey) < p) {
              fire = Math.max(fire, 0.55 + 0.3 * hashUnit(gx, gy, yearKey + 1));
            }
          }
          fire = clamp(fire, 0, 1);
        }
        this.fireNext[i] = fire;

        // Wind: Hadley / Ferrel / Polar bands plus gradient-driven cyclonic swirl.
        let u: number;
        let v: number;
        if (absLat < 30) {
          u = -0.5 * Math.cos((latDeg / 30) * Math.PI * 0.5);
          v = -Math.sign(latDeg) * 0.24 * (absLat / 30);
        } else if (absLat < 60) {
          u = 0.62 * Math.sin(((absLat - 30) / 30) * Math.PI);
          v = Math.sign(latDeg) * 0.13;
        } else {
          u = -0.42;
          v = -Math.sign(latDeg) * 0.12;
        }
        const eastW = b.stormEnergy[cellIndex(gx + 1, gy)]!;
        const westE = b.stormEnergy[cellIndex(gx - 1, gy)]!;
        const northS = b.stormEnergy[cellIndex(gx, gy + 1)]!;
        const southN = b.stormEnergy[cellIndex(gx, gy - 1)]!;
        const hemi = lat >= 0 ? 1 : -1;
        const dEx = (eastW - westE) * 0.5;
        const dEy = (northS - southN) * 0.5;
        u += -dEy * 5.2 * hemi;
        v += dEx * 5.2 * hemi;
        const windMag = Math.hypot(u, v) || 1;
        if (windMag > 1) {
          u /= windMag;
          v /= windMag;
        }
        b.windU[i] = u;
        b.windV[i] = v;

        // Moisture advection, Clausius-Clapeyron evaporation, orographic rain.
        const srcGx = gx - u * 2.15;
        const srcGy = gy - v * 2.15;
        let advected = this.sampleMoisture(srcGx, srcGy) * 0.93;
        if (isOcean) {
          advected += 0.085 * Math.exp(0.068 * (temp - 15));
        } else {
          advected += 0.03 * prevVeg * Math.exp(0.05 * (temp - 10)) * b.moisture[i]!;
        }
        advected = Math.min(advected, 1.45);

        const upwindElev = this.sampleElevation(srcGx, srcGy);
        const rise = Math.max(0, elev - upwindElev);
        const orographic = clamp(rise * 0.55, 0, 0.34) * (0.4 + 0.6 * Math.hypot(u, v));
        const capacity = 0.5 + 0.3 * smoothstep(0, 32, temp);
        const excess = Math.max(0, advected - capacity);
        const storm = b.stormEnergy[i]!;
        const rain = excess * 0.62 + orographic + storm * 0.035;
        const moistureNext = clamp(advected - rain * 0.86 - fire * 0.2, 0, 1);
        const precip = clamp(rain * 1.55 + storm * 0.55 + smoothstep(0.86, 1.0, advected) * 0.12, 0, 1);
        this.moistNext[i] = moistureNext;

        // Tropical cyclogenesis on warm, moist oceans; each system has a finite lifecycle and decays after landfall.
        let stormNext = storm;
        let stormAge = this.stormAge[i]!;
        if (isOcean) {
          const warm = smoothstep(26.6, 29.2, temp);
          const wet = smoothstep(0.55, 0.85, moistureNext);
          const potential = warm * (0.42 + 0.58 * wet) + this.scenario.stormBias * 0.18;
          if (storm > 0.04) {
            const maxLife = 4 + 5 * hashUnit(gx, gy, this.seed + 31);
            if (ageTooOld(stormAge, maxLife)) {
              stormNext = Math.max(0, storm - 0.42 * dt);
            } else if (potential > 0.38 && temp > 25.5) {
              stormNext = clamp(storm + (potential * 0.95 - storm) * 0.24 * dt + 0.008, 0, 1);
            } else {
              stormNext = Math.max(0, storm - 0.18 * dt);
            }
            if (stormNext > 0.5 && temp < 24) stormNext = Math.max(0, stormNext - 0.22 * dt);
            stormAge = stormNext > 0.06 ? stormAge + dt : 0;
          } else if (potential > 0.42) {
            // Rare spontaneous cyclogenesis keeps storm counts realistic.
            const ignite = 0.00022 * warm * wet;
            if (hashUnit(gx, gy, yearKey + 613) < ignite) {
              stormNext = 0.24 + 0.12 * hashUnit(gx, gy, yearKey + 614);
              stormAge = 0;
            }
          } else {
            stormAge = 0;
          }
        } else {
          if (storm > 0.01) stormNext = Math.max(0, storm - 0.38 * dt);
          stormAge = 0;
        }
        this.stormAge[i] = stormAge;
        this.stormNextBuf[i] = stormNext;

        // Vegetation: logistic growth toward moisture / temperature carrying capacity.
        let veg = prevVeg;
        if (!isOcean) {
          const cap =
            smoothstep(0.12, 0.52, moistureNext) *
            smoothstep(-8, 5, temp) *
            (1 - 0.5 * smoothstep(33, 46, temp)) *
            (1 - 0.92 * ice);
          if (cap > 0.01) {
            const growthRate = 0.085 * veg + 0.014 * cap + 0.0025;
            const growth = growthRate * (1 - veg / Math.max(cap, 0.01)) * dt;
            veg = clamp(veg + growth - veg * (fire > 0.08 ? fire * 0.62 * dt : 0) - ice * 0.06 * dt, 0, 1);
          } else {
            veg = Math.max(0, veg - veg * 0.12 * dt - ice * 0.1 * dt);
          }
        } else {
          veg = 0;
        }

        // Urban land: slow growth in habitable zones, attrition under ice/heat/fire.
        let popNext = pop;
        if (isOcean) {
          popNext = 0;
        } else if (ice < 0.6 && temp > -15 && temp < 50) {
          popNext = clamp(pop + (0.006 * pop * (1 - pop) + 0.00016) * dt - fire * 0.1 * pop * dt, 0, 1);
        } else {
          popNext = pop * Math.exp(-0.035 * dt);
        }

        // Surface albedo responds to vegetation, cryosphere, mirror arrays.
        const albedo = this.computeAlbedoFor(elev, ice, veg, moistureNext, mirror);

        // Gridded carbon flux: growth sink, dieback/fire source, DAC drawdown, ocean uptake.
        let flux: number;
        if (isOcean) {
          flux = co2Sink * (1 + 0.25 * (1 - stormNext));
        } else {
          const dVeg = veg - prevVeg;
          const growthFlux = dVeg > 0 ? -dVeg * 0.55 : -dVeg * 0.4;
          // Gross primary production (CO2 + water + thermal niche + fertility) minus
          // autotrophic/soil respiration (increases with temperature and dryness).
          const fert = this.fertility[i]!;
          const gpp =
            0.17 *
            prevVeg *
            (0.45 + 0.55 * fert) *
            co2Fert *
            smoothstep(0.08, 0.5, moistureNext) *
            smoothstep(-8, 8, temp) *
            (1 - 0.45 * smoothstep(32, 44, temp));
          const respiration =
            0.09 *
              prevVeg *
              Math.exp(0.032 * clamp(temp - 15, -25, 25)) *
              (0.72 + 0.55 * (1 - moistureNext)) +
            0.001;
          flux = growthFlux + fire * 0.85 - ice * 0.002 - gpp + respiration;
        }

        // Permafrost thaw releases both CO2 and CH4 from high-latitude soils once the
        // local mean temperature rises above freezing.
        if (!isOcean && elev > 0.015 && absLat > 50) {
          const thaw = smoothstep(-2, 3, temp) * (0.35 + 0.65 * moistureNext);
          thawWeighted += thaw * areaW;
          flux += thaw * 0.006;
        }

        flux -= dac * 0.8;
        flux = clamp(flux, -1, 1);

        if (stormNext > 0.35) stormCount += 1;
        if (fire > 0.05) fireCount += 1;

        b.temperature[i] = clamp(temp, -80, 70);
        b.ice[i] = ice;
        b.vegetation[i] = veg;
        b.population[i] = popNext;
        b.albedo[i] = albedo;
        b.carbonFlux[i] = flux;
        b.precipitation[i] = precip;
        b.cloud[i] = this.computeCloudCover(latDeg, moistureNext, precip, stormNext);
      }
    }

    // Steer the freshly updated storm field downwind as a whole, so cyclones travel
    // with the flow instead of staying on one cell. Retaining most of the energy over
    // ocean and less over land keeps the storm count bounded.
    this.advectStorms();

    // Swap the advected fields into the public buffer references (no full-array copies).
    this.finishFieldSwap();

    // Methane: source proportional to emissions and thawing permafrost, ~12-year sink.
    const thawMean = thawWeighted / Math.max(1e-6, this.areaWeightTotal());
    const methaneSource = 0.5 + 9.6 * Math.max(0, this.params.emissionsGtCPerYr) + 70 * thawMean;
    this.ch4Ppb = clamp(this.ch4Ppb + (methaneSource - (this.ch4Ppb - BASELINE_CH4_PPB) / 12) * dt, 500, 6000);
    if (thawMean > 0.0005 && !this.fired.has('permafrost-thaw')) {
      this.fired.add('permafrost-thaw');
      this.pushEvent('warning', `PERMAFROST THAW FEEDBACK · HIGH-LATITUDE CARBON MOBILISING · THAW INDEX ${thawMean.toFixed(2)}`);
    }

    this.year += dt;
    this.recomputeAggregates();
    this.forcingWm2 = this.computeForcing();
    this.seaLevelM = this.computeSeaLevel();
    this.telemetry.activeStormCount = stormCount;
    this.telemetry.activeFireCount = fireCount;
    this.updateTelemetryScalars();
    this.pushHistory();
    this.checkEvents();
  }

  /** Translates the updated storm field one downwind step (semi-Lagrangian). */
  private advectStorms(): void {
    const src = this.stormNextBuf;
    const b = this.buffers;
    for (let gy = 0; gy < GRID_H; gy += 1) {
      for (let gx = 0; gx < GRID_W; gx += 1) {
        const i = gy * GRID_W + gx;
        const u = b.windU[i]!;
        const v = b.windV[i]!;
        let s = this.samplePeriodic(src, gx - u * STORM_DRIFT_CELLS, gy - v * STORM_DRIFT_CELLS);
        if (s > 0.01) {
          s *= b.elevation[i]! > 0 ? STORM_DRIFT_LAND_RETENTION : STORM_DRIFT_OCEAN_RETENTION;
          s = Math.max(0, s - 0.005);
        }
        this.stormAdvectBuf[i] = s;
      }
    }
    this.stormNextBuf.set(this.stormAdvectBuf);
  }

  /** Finalises buffer swaps after every cell has been written. */
  private finishFieldSwap(): void {
    const b = this.buffers;

    const oldFire = b.fire;
    b.fire = this.fireNext;
    this.fireNext = oldFire;

    const oldMoisture = b.moisture;
    b.moisture = this.moistNext;
    this.moistNext = oldMoisture;

    const oldStorm = b.stormEnergy;
    b.stormEnergy = this.stormNextBuf;
    this.stormNextBuf = oldStorm;
  }

  private areaWeightTotalHelper(): number {
    let total = 0;
    for (let gy = 0; gy < GRID_H; gy += 1) total += CELL_AREA_WEIGHT[gy]! * GRID_W;
    return total;
  }

  private areaWeightTotal(): number {
    return this.areaWeightTotalHelper();
  }

  private sampleMoisture(gx: number, gy: number): number {
    return this.samplePeriodic(this.buffers.moisture, gx, gy);
  }

  private sampleElevation(gx: number, gy: number): number {
    return this.samplePeriodic(this.buffers.elevation, gx, gy);
  }


  private samplePeriodic(field: Float32Array, gx: number, gy: number): number {
    const wrappedX = ((gx % GRID_W) + GRID_W) % GRID_W;
    const clampedY = clamp(gy, 0, GRID_H - 1.0001);
    const x0 = Math.floor(wrappedX);
    const y0 = Math.floor(clampedY);
    const x1 = (x0 + 1) % GRID_W;
    const y1 = Math.min(GRID_H - 1, y0 + 1);
    const tx = wrappedX - x0;
    const ty = clampedY - y0;
    const a = field[y0 * GRID_W + x0]! * (1 - tx) + field[y0 * GRID_W + x1]! * tx;
    const b = field[y1 * GRID_W + x0]! * (1 - tx) + field[y1 * GRID_W + x1]! * tx;
    return a * (1 - ty) + b * ty;
  }

  // ---------------------------------------------------------------------------
  // History and tipping-point events
  // ---------------------------------------------------------------------------

  private pushHistory(): void {
    this.history.push({
      year: Math.round(this.year * 100) / 100,
      tempAnomalyC: this.anomalyC,
      co2Ppm: this.co2Ppm,
      iceCoverPct: this.iceCoverPct,
      seaLevelM: this.seaLevelM,
      radiativeForcingWm2: this.forcingWm2,
      planetaryAlbedo: this.planetaryAlbedo,
    });
    if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
  }

  private hotspot(field: Float32Array): { latDeg: number; lonDeg: number; value: number } {
    let best = 0;
    let bestI = 0;
    for (let i = 0; i < CELL_COUNT; i += 1) {
      const v = field[i]!;
      if (v > best) {
        best = v;
        bestI = i;
      }
    }
    return { latDeg: cellLatDeg(Math.floor(bestI / GRID_W)), lonDeg: cellLonDeg(bestI % GRID_W), value: best };
  }

  private pushEvent(severity: SimEvent['severity'], label: string, latDeg?: number, lonDeg?: number): void {
    const ev: SimEvent = { id: this.nextEventId, year: Math.round(this.year * 100) / 100, severity, label };
    this.nextEventId += 1;
    if (latDeg !== undefined && lonDeg !== undefined) {
      ev.latDeg = latDeg;
      ev.lonDeg = lonDeg;
    }
    this.events.unshift(ev);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
  }

  private arcticIceFraction(): number {
    let sum = 0;
    let weight = 0;
    for (let gy = 0; gy < GRID_H; gy += 1) {
      const latDeg = cellLatDeg(gy);
      if (latDeg < 68) continue;
      const w = CELL_AREA_WEIGHT[gy]!;
      const row = gy * GRID_W;
      for (let gx = 0; gx < GRID_W; gx += 1) {
        sum += w * this.buffers.ice[row + gx]!;
        weight += w;
      }
    }
    return weight > 0 ? sum / weight : 0;
  }

  private checkEvents(): void {
    const temp = this.anomalyC;
    const thresholds: Array<[number, SimEvent['severity']]> = [
      [1.5, 'warning'],
      [2.0, 'warning'],
      [3.0, 'critical'],
    ];
    for (const [t, sev] of thresholds) {
      const key = `temp-${t.toFixed(1)}`;
      if (temp >= t && !this.fired.has(key)) {
        this.fired.add(key);
        const hot = this.hotspot(this.buffers.temperature);
        this.pushEvent(
          sev,
          `+${t.toFixed(1)} C THRESHOLD CROSSED · GLOBAL MEAN ${(PRE_INDUSTRIAL_TEMP_C + temp).toFixed(2)} C`,
          hot.latDeg,
          hot.lonDeg,
        );
      }
    }

    if (this.anomalyC < 0.6 && temp <= -8 && !this.fired.has('glaciation')) {
      this.fired.add('glaciation');
      this.pushEvent('critical', `GLACIATION FEEDBACK ENGAGED · ANOMALY ${temp.toFixed(1)} C`, 72, -30);
    }

    const arctic = this.arcticIceFraction();
    if (arctic < 0.12 && !this.fired.has('arctic-ice')) {
      this.fired.add('arctic-ice');
      this.pushEvent('critical', `ARCTIC SUMMER ICE BELOW 12% · ${(arctic * 100).toFixed(1)}% COVER`, 84, -30);
    }

    if (this.telemetry.activeFireCount >= 8) {
      const bucket = Math.floor(this.year / 10);
      const key = `fire-${bucket}`;
      if (!this.fired.has(key)) {
        this.fired.add(key);
        const hot = this.hotspot(this.buffers.fire);
        this.pushEvent('warning', `WILDFIRE OUTBREAK · ${this.telemetry.activeFireCount} ACTIVE FRONTS`, hot.latDeg, hot.lonDeg);
      }
    }

    if (this.telemetry.activeStormCount > 0) {
      const hot = this.hotspot(this.buffers.stormEnergy);
      if (hot.value > 0.82) {
        const bucket = Math.floor(this.year / 5);
        const key = `cyclone-${bucket}`;
        if (!this.fired.has(key)) {
          this.fired.add(key);
          const category = clamp(Math.round((hot.value - 0.72) * 17), 1, 5);
          this.pushEvent('critical', `MAJOR TROPICAL CYCLONE · CATEGORY ${category} · ENERGY ${hot.value.toFixed(2)}`, hot.latDeg, hot.lonDeg);
        }
      }
    }

    if (this.meanAerosol > 0.25 && !this.fired.has('aerosol-peak')) {
      this.fired.add('aerosol-peak');
      const hot = this.hotspot(this.buffers.aerosol);
      this.pushEvent('warning', `VOLCANIC VEIL PEAK · MEAN AOD ${this.meanAerosol.toFixed(2)}`, hot.latDeg, hot.lonDeg);
    }

    if (this.lastNetFluxGtC < -0.5 && !this.fired.has('net-negative')) {
      this.fired.add('net-negative');
      const hot = this.hotspot(this.buffers.dacMask);
      this.pushEvent('info', `NET-NEGATIVE CARBON FLUX · ${this.lastNetFluxGtC.toFixed(1)} GtC/YR`, hot.latDeg, hot.lonDeg);
    }

    if (this.co2Ppm >= 500 && !this.fired.has('co2-500')) {
      this.fired.add('co2-500');
      this.pushEvent('warning', `COLUMN CO2 ABOVE 500 PPM · ${this.co2Ppm.toFixed(0)} PPM`, undefined, undefined);
    }
  }

  // ---------------------------------------------------------------------------
  // Raycasted intervention brushes
  // ---------------------------------------------------------------------------

  applyBrush(tool: BrushTool, latDeg: number, lonDeg: number, radiusDeg: number, intensity: number): boolean {
    if (tool === 'inspect') return false;
    this.undoStack.push(this.snapshotForUndo());
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();

    const b = this.buffers;
    const strength = clamp(intensity, 0.2, 1);
    const radius = clamp(radiusDeg, 1, 60);
    const latSpan = Math.min(90, radius + 2);
    const cosLat = Math.max(0.2, Math.cos((latDeg * Math.PI) / 180));
    const lonSpan = Math.min(180, radius / cosLat + 2);
    const coreStart = radius * 0.25;

    for (let gy = 0; gy < GRID_H; gy += 1) {
      const cLat = cellLatDeg(gy);
      if (Math.abs(cLat - latDeg) > latSpan) continue;
      for (let gx = 0; gx < GRID_W; gx += 1) {
        const cLon = cellLonDeg(gx);
        let dLon = cLon - lonDeg;
        if (dLon > 180) dLon -= 360;
        if (dLon < -180) dLon += 360;
        if (Math.abs(dLon) > lonSpan) continue;
        const dist = angularDistanceDeg(latDeg, lonDeg, cLat, cLon);
        if (dist > radius) continue;
        const weight = 1 - smoothstep(coreStart, radius, dist);
        const amount = weight * strength;
        if (amount <= 0.001) continue;
        const i = gy * GRID_W + gx;
        const elev = b.elevation[i]!;
        const isOcean = elev <= 0;

        switch (tool) {
          case 'reforest': {
            const before = b.vegetation[i]!;
            b.vegetation[i] = clamp(before + (1 - before) * Math.min(1, amount * 0.95), 0, 1);
            b.moisture[i] = clamp(b.moisture[i]! + 0.16 * amount, 0, 1);
            b.fire[i] = Math.max(0, b.fire[i]! * (1 - amount * 0.8));
            b.ice[i] = Math.max(0, b.ice[i]! * (1 - amount * 0.35));
            b.albedo[i] = this.computeAlbedoAt(i);
            break;
          }
          case 'dac': {
            b.dacMask[i] = clamp(Math.max(b.dacMask[i]!, amount), 0, 1);
            b.carbonFlux[i] = clamp(b.carbonFlux[i]! - 0.7 * amount, -1, 1);
            break;
          }
          case 'ice_seed': {
            b.ice[i] = clamp(Math.max(b.ice[i]!, amount * (0.85 + 0.15 * weight)), 0, 1);
            b.temperature[i] = clamp(b.temperature[i]! - 8 * amount, -80, 70);
            b.albedo[i] = this.computeAlbedoAt(i);
            break;
          }
          case 'solar_mirror': {
            this.mirrorMask[i] = clamp(Math.max(this.mirrorMask[i]!, amount), 0, 1);
            b.aerosol[i] = clamp(b.aerosol[i]! + 0.16 * amount, 0, 1);
            b.temperature[i] = clamp(b.temperature[i]! - 9 * amount, -80, 70);
            b.albedo[i] = this.computeAlbedoAt(i);
            break;
          }
          case 'urbanize': {
            if (!isOcean) {
              b.population[i] = clamp(Math.max(b.population[i]!, amount), 0, 1);
              b.vegetation[i] = clamp(b.vegetation[i]! * (1 - 0.65 * amount), 0, 1);
              b.temperature[i] = clamp(b.temperature[i]! + 1.8 * amount, -80, 70);
              b.carbonFlux[i] = clamp(b.carbonFlux[i]! + 0.22 * amount, -1, 1);
              b.albedo[i] = this.computeAlbedoAt(i);
            }
            break;
          }
          case 'wildfire': {
            if (!isOcean) {
              b.fire[i] = clamp(Math.max(b.fire[i]!, amount), 0, 1);
              b.moisture[i] = clamp(b.moisture[i]! - 0.22 * amount, 0, 1);
            }
            break;
          }
          case 'cyclone': {
            if (isOcean) {
              b.stormEnergy[i] = clamp(Math.max(b.stormEnergy[i]!, amount), 0, 1);
              if (b.stormEnergy[i]! > 0.35) this.stormAge[i] = 0;
              b.moisture[i] = clamp(Math.max(b.moisture[i]!, 0.6 + 0.3 * amount), 0, 1);
              b.precipitation[i] = clamp(Math.max(b.precipitation[i]!, 0.45 + 0.45 * amount), 0, 1);
            } else {
              b.stormEnergy[i] = clamp(Math.max(b.stormEnergy[i]!, amount * 0.55), 0, 1);
            }
            break;
          }
          case 'volcano': {
            b.aerosol[i] = clamp(Math.max(b.aerosol[i]!, amount * 0.95), 0, 1);
            b.temperature[i] = clamp(b.temperature[i]! - 5 * amount, -80, 70);
            break;
          }
        }
      }
    }

    this.addMarker(tool, latDeg, lonDeg, strength, radius);
    const anchor = latLonToCell(latDeg, lonDeg);
    this.pushEvent(
      'info',
      `INTERVENTION · ${tool.replace('_', ' ').toUpperCase()} · GX ${String(anchor.gx).padStart(3, '0')} / GY ${String(anchor.gy).padStart(2, '0')}`,
    );
    this.markerVersion += 1;
    this.refreshAfterBrush();
    this.markDirty();
    this.emitNow();
    return true;
  }

  private addMarker(
    type: Exclude<BrushTool, 'inspect'>,
    latDeg: number,
    lonDeg: number,
    strength: number,
    radiusDeg: number,
  ): void {
    this.markers.push({
      id: this.nextMarkerId,
      type,
      latDeg,
      lonDeg,
      strength,
      radiusDeg,
      placedYear: this.year,
    });
    this.nextMarkerId += 1;
    if (this.markers.length > MAX_MARKERS) this.markers.splice(0, this.markers.length - MAX_MARKERS);
  }

  private refreshAfterBrush(): void {
    const b = this.buffers;
    for (let i = 0; i < CELL_COUNT; i += 1) {
      b.albedo[i] = this.computeAlbedoAt(i);
    }
    this.recomputeAggregates();
    this.forcingWm2 = this.computeForcing();
    this.seaLevelM = this.computeSeaLevel();
    this.telemetry.activeStormCount = this.countAbove(b.stormEnergy, 0.25);
    this.telemetry.activeFireCount = this.countAbove(b.fire, 0.05);
    this.updateTelemetryScalars();
  }

  clearMarkers(): void {
    this.undoStack.push(this.snapshotForUndo());
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    const b = this.buffers;
    const baselineAerosol = this.scenario.aerosol;
    for (let i = 0; i < CELL_COUNT; i += 1) {
      b.dacMask[i] = 0;
      this.mirrorMask[i] = 0;
      b.stormEnergy[i] = 0;
      this.stormAge[i] = 0;
      b.fire[i] = 0;
      if (b.aerosol[i]! > baselineAerosol) b.aerosol[i] = baselineAerosol;
      b.albedo[i] = this.computeAlbedoAt(i);
    }
    this.markers = [];
    this.markerVersion += 1;
    this.refreshAfterBrush();
    this.markDirty();
    this.emitNow();
  }

  private snapshotForUndo(): UndoSnapshot {
    return {
      buffers: cloneBuffers(this.buffers),
      mirrorMask: this.mirrorMask.slice(),
      co2Ppm: this.co2Ppm,
      ch4Ppb: this.ch4Ppb,
      anomalyC: this.anomalyC,
      forcingWm2: this.forcingWm2,
      year: this.year,
      params: { ...this.params },
      planetaryAlbedo: this.planetaryAlbedo,
      iceCoverPct: this.iceCoverPct,
      biomassIndex: this.biomassIndex,
      seaLevelM: this.seaLevelM,
      stericLagM: this.stericLagM,
      initialIcePct: this.initialIcePct,
      aerosolMean: this.meanAerosol,
      stormAge: this.stormAge.slice(),
      markers: this.markers.map((m) => ({ ...m })),
      history: this.history.map((h) => ({ ...h })),
      events: this.events.map((e) => ({ ...e })),
      fired: Array.from(this.fired),
      nextEventId: this.nextEventId,
      nextMarkerId: this.nextMarkerId,
      lastNetFlux: this.lastNetFluxGtC,
      telemetry: { ...this.telemetry },
    };
  }

  undo(): boolean {
    const snap = this.undoStack.pop();
    if (!snap) return false;
    for (const key of Object.keys(this.buffers) as (keyof GridBuffers)[]) {
      this.buffers[key].set(snap.buffers[key]);
    }
    this.mirrorMask.set(snap.mirrorMask);
    this.stormAge.set(snap.stormAge);
    this.co2Ppm = snap.co2Ppm;
    this.ch4Ppb = snap.ch4Ppb;
    this.anomalyC = snap.anomalyC;
    this.forcingWm2 = snap.forcingWm2;
    this.year = snap.year;
    this.params = { ...snap.params };
    this.planetaryAlbedo = snap.planetaryAlbedo;
    this.iceCoverPct = snap.iceCoverPct;
    this.biomassIndex = snap.biomassIndex;
    this.seaLevelM = snap.seaLevelM;
    this.stericLagM = snap.stericLagM;
    this.initialIcePct = snap.initialIcePct;
    this.meanAerosol = snap.aerosolMean;
    this.markers = snap.markers.map((m) => ({ ...m }));
    this.history = snap.history.map((h) => ({ ...h }));
    this.events = snap.events.map((e) => ({ ...e }));
    this.fired = new Set(snap.fired);
    this.nextEventId = snap.nextEventId;
    this.nextMarkerId = snap.nextMarkerId;
    this.lastNetFluxGtC = snap.lastNetFlux;
    this.telemetry = { ...snap.telemetry };
    this.markerVersion += 1;
    this.markDirty();
    this.emitNow();
    return true;
  }

  // ---------------------------------------------------------------------------
  // Inspection and external state application
  // ---------------------------------------------------------------------------

  getCellTelemetry(gx: number, gy: number): SurfaceCellTelemetry {
    const ix = ((gx % GRID_W) + GRID_W) % GRID_W;
    const iy = clamp(gy, 0, GRID_H - 1);
    const i = iy * GRID_W + ix;
    const b = this.buffers;
    const latDeg = cellLatDeg(iy);
    const lonDeg = cellLonDeg(ix);
    const elev = b.elevation[i]!;
    const temp = b.temperature[i]!;
    const moisture = b.moisture[i]!;
    const ice = b.ice[i]!;
    const veg = b.vegetation[i]!;
    const pop = b.population[i]!;
    const u = b.windU[i]!;
    const v = b.windV[i]!;
    const isOcean = elev <= 0;
    return {
      gx: ix,
      gy: iy,
      latDeg,
      lonDeg,
      biome: this.biomeLabel(ix, iy),
      elevationM: elev * ELEVATION_METERS_PER_UNIT,
      temperatureC: temp,
      moisturePct: moisture * 100,
      precipitationPct: b.precipitation[i]! * 100,
      vegetationPct: veg * 100,
      icePct: ice * 100,
      albedo: b.albedo[i]!,
      windSpeedKmh: Math.hypot(u, v) * 95,
      windBearingDeg: (Math.atan2(u, v) * 180) / Math.PI < 0
        ? (Math.atan2(u, v) * 180) / Math.PI + 360
        : (Math.atan2(u, v) * 180) / Math.PI,
      carbonFlux: b.carbonFlux[i]!,
      population: pop,
      isOcean,
    };
  }

  biomeLabel(gx: number, gy: number): string {
    const b = this.buffers;
    const i = clamp(gy, 0, GRID_H - 1) * GRID_W + (((gx % GRID_W) + GRID_W) % GRID_W);
    const elev = b.elevation[i]!;
    const temp = b.temperature[i]!;
    const moisture = b.moisture[i]!;
    const ice = b.ice[i]!;
    const veg = b.vegetation[i]!;
    const pop = b.population[i]!;
    const fire = b.fire[i]!;
    const isOcean = elev <= 0;
    if (isOcean) return ice > 0.45 ? 'Sea Ice' : 'Ocean';
    if (fire > 0.15) return 'Active Wildfire';
    if (ice > 0.7) return 'Ice Sheet';
    if (temp < -4) return 'Polar Tundra';
    if (pop > 0.62) return 'Urban Corridor';
    if (elev > 0.58 && temp < 7) return 'Alpine Rock';
    if (veg > 0.62) return temp > 21 ? 'Tropical Rainforest' : 'Temperate Rainforest';
    if (veg > 0.42) return temp < 7 ? 'Boreal Forest' : 'Temperate Forest';
    if (veg > 0.2) return temp > 20 && moisture < 0.45 ? 'Savanna' : 'Grassland';
    if (moisture < 0.22) return 'Arid Desert';
    return 'Scrubland';
  }

  /** Called by the inspector when the user clicks the globe with the INSPECT tool. */
  inspect(latDeg: number, lonDeg: number): { gx: number; gy: number } {
    return latLonToCell(latDeg, lonDeg);
  }

  setForcing<K extends keyof GlobalForcingParams>(key: K, value: GlobalForcingParams[K]): void {
    const limits: Record<keyof GlobalForcingParams, [number, number]> = {
      emissionsGtCPerYr: [-10, 30],
      solarMultiplier: [0.9, 1.1],
      cloudAlbedoBias: [-0.15, 0.15],
      oceanHeatUptake: [0.2, 1.0],
    };
    const [lo, hi] = limits[key];
    this.params[key] = clamp(value, lo, hi) as GlobalForcingParams[K];
    this.forcingWm2 = this.computeForcing();
    this.telemetry.radiativeForcingWm2 = this.forcingWm2;
    this.emitNow();
  }

  setSpeed(speed: number): void {
    this.speed = clamp(speed, 1, 20);
  }

  stepYears(years: number): void {
    const steps = clamp(Math.round(years), 1, 25);
    for (let s = 0; s < steps; s += 1) this.stepYear(1);
    this.markDirty();
    this.emitNow();
  }

  layerName(layer: LayerMode): string {
    switch (layer) {
      case LayerMode.Natural:
        return 'natural';
      case LayerMode.Thermal:
        return 'thermal';
      case LayerMode.Wind:
        return 'wind';
      case LayerMode.Precipitation:
        return 'precipitation';
      case LayerMode.Biosphere:
        return 'biosphere';
      case LayerMode.Topography:
        return 'topography';
      case LayerMode.CarbonFlux:
        return 'carbon-flux';
      default:
        return 'natural';
    }
  }
}
