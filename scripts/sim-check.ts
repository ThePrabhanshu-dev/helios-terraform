import { SimulationEngine } from '../src/core/SimulationEngine';
import { SCENARIOS } from '../src/core/Scenarios';
import { CELL_COUNT, GRID_W, LayerMode, latLonToCell } from '../src/core/types';
import type { BrushTool } from '../src/core/types';
import { buildShareUrl, decodeSeedState, makeExport, parseStateFromHash, validateExport } from '../src/core/SeedCodec';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (!cond) {
    failures += 1;
    console.error('FAIL', label);
  } else {
    console.log('ok  ', label);
  }
}

function finiteBuffers(engine: SimulationEngine): boolean {
  for (const key of Object.keys(engine.buffers) as Array<keyof typeof engine.buffers>) {
    const arr = engine.buffers[key];
    for (let i = 0; i < CELL_COUNT; i += 1) {
      if (!Number.isFinite(arr[i]!)) {
        console.error('non-finite', key, i, arr[i]);
        return false;
      }
    }
  }
  return true;
}

function finiteTelemetry(engine: SimulationEngine): boolean {
  return Object.values(engine.telemetry).every((v) => typeof v === 'number' && Number.isFinite(v));
}

const engine = new SimulationEngine(20261230);
console.log('CURRENT', engine.telemetry);
check(finiteBuffers(engine), 'initial buffers finite');
check(finiteTelemetry(engine), 'initial telemetry finite');
check(engine.telemetry.year === 2026 && Math.abs(engine.telemetry.co2Ppm - 424) < 1e-6, '2026 starting state');

let land = { gx: 0, gy: 0 };
let ocean = { gx: 0, gy: 0 };
for (let i = 0; i < CELL_COUNT; i += 1) {
  const gy = Math.floor(i / GRID_W);
  const gx = i % GRID_W;
  if (engine.buffers.elevation[i]! > 0.2 && Math.abs(gy - 40) < 8) { land = { gx, gy }; break; }
}
for (let i = 0; i < CELL_COUNT; i += 1) {
  const gy = Math.floor(i / GRID_W);
  const gx = i % GRID_W;
  if (engine.buffers.elevation[i]! < -0.4 && Math.abs(gy - 38) < 6) { ocean = { gx, gy }; break; }
}
console.log('land', latLonToCell((land.gy + 0.5) * 2.25 - 90, (land.gx / GRID_W) * 360 - 180), 'ocean', ocean);

// Brush + undo on land and ocean cells.
const landLat = ((land.gy + 0.5) / 80) * 180 - 90;
const landLon = (land.gx / 160) * 360 - 180;
const oceanLat = ((ocean.gy + 0.5) / 80) * 180 - 90;
const oceanLon = (ocean.gx / 160) * 360 - 180;
const beforeVeg = engine.buffers.vegetation[land.gy * GRID_W + land.gx]!;
check(engine.applyBrush('reforest' as BrushTool, landLat, landLon, 8, 1), 'reforest brush applies');
check(engine.buffers.vegetation[land.gy * GRID_W + land.gx]! > beforeVeg, 'reforest increases vegetation');
check(engine.applyBrush('cyclone', oceanLat, oceanLon, 8, 1), 'cyclone brush applies');
check(engine.buffers.stormEnergy[ocean.gy * GRID_W + ocean.gx]! > 0.5, 'cyclone energises ocean cell');
const co2BeforeDac = engine.telemetry.co2Ppm;
check(engine.applyBrush('dac', landLat, landLon, 16, 1), 'DAC brush applies');
engine.stepYears(5);
check(engine.telemetry.co2Ppm < co2BeforeDac + 4.2, 'DAC drawdown visible after steps');
check(engine.applyBrush('volcano', oceanLat, oceanLon, 8, 1), 'volcano brush applies');
check(engine.applyBrush('wildfire', landLat, landLon, 8, 1), 'wildfire brush applies');
check(engine.applyBrush('solar_mirror', landLat, landLon, 8, 1), 'mirror brush applies');
check(engine.applyBrush('urbanize', landLat, landLon, 8, 1), 'urbanize brush applies');
check(engine.applyBrush('ice_seed', landLat, landLon, 8, 1), 'ice seed brush applies');
check(engine.markers.length === 8, 'eight markers recorded');
const markerCount = engine.markers.length;
check(engine.undo() && engine.markers.length === markerCount - 1, 'undo removes last marker');
engine.clearMarkers();
check(engine.markers.length === 0, 'clear markers empties markers');
engine.loadScenario('current', 20261230);

// Carbon-cycle structure: CO2 fertilisation must strengthen the land sink, and the
// albedo feedback must keep a snowball world cold while amplifying a warm world.
function weightedLandFlux(e: SimulationEngine): number {
  let sum = 0;
  let weight = 0;
  for (let gy = 0; gy < 80; gy += 1) {
    const w = Math.cos((((gy + 0.5) / 80) * 180 - 90) * Math.PI / 180);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      const i = gy * GRID_W + gx;
      if (e.buffers.elevation[i]! > 0) {
        sum += e.buffers.carbonFlux[i]! * w;
        weight += w;
      }
    }
  }
  return sum / Math.max(1e-6, weight);
}
function weightedAreaMean(field: Float32Array): number {
  let sum = 0;
  let weight = 0;
  for (let gy = 0; gy < 80; gy += 1) {
    const w = Math.cos((((gy + 0.5) / 80) * 180 - 90) * Math.PI / 180);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      sum += field[gy * GRID_W + gx]! * w;
      weight += w;
    }
  }
  return sum / Math.max(1e-6, weight);
}
engine.loadScenario('holocene', 20261230);
const holoceneCloud = weightedAreaMean(engine.buffers.cloud);
const holoceneSurfaceAlbedo = weightedAreaMean(engine.buffers.albedo);
check(holoceneCloud > 0.2 && holoceneCloud < 0.8, 'cloud cover field is populated');
check(
  engine.telemetry.planetaryAlbedo > holoceneSurfaceAlbedo + 0.01,
  'clouds raise planetary albedo above the surface albedo',
);
const holoceneLandFlux = weightedLandFlux(engine);
engine.loadScenario('high2050', 20261230);
const highLandFlux = weightedLandFlux(engine);
console.log('land carbon flux', { holocene: +holoceneLandFlux.toFixed(4), high2050: +highLandFlux.toFixed(4) });
check(highLandFlux < holoceneLandFlux, 'CO2 fertilisation strengthens the land carbon sink');
engine.loadScenario('hothouse', 20261230);
for (let k = 0; k < 4; k += 1) engine.stepYears(25);
check(engine.events.some((ev) => ev.label.includes('PERMAFROST')), 'permafrost thaw feedback event fires under hothouse');
engine.loadScenario('snowball', 20261230);
const snowStartTemp = engine.telemetry.tempAnomalyC;
engine.stepYears(40);
check(engine.telemetry.tempAnomalyC < 0 && engine.telemetry.tempAnomalyC < snowStartTemp + 2.0, 'snowball world stays cold under albedo feedback');

// Cloud-radiation coupling: the same planet and emissions, with lower vs higher cloud
// cover (through cloudAlbedoBias), must show higher albedo and a cooler climate.
const cloudBaseForcing = {
  emissionsGtCPerYr: 10.5,
  solarMultiplier: 1.0,
  oceanHeatUptake: 0.65,
};
const cloudLow = new SimulationEngine(20261230);
const cloudHigh = new SimulationEngine(20261230);
cloudLow.loadScenario('current', 20261230, { ...cloudBaseForcing, cloudAlbedoBias: -0.15 });
cloudHigh.loadScenario('current', 20261230, { ...cloudBaseForcing, cloudAlbedoBias: 0.15 });
cloudLow.stepYears(25);
cloudHigh.stepYears(25);
const lowCloudCover = weightedAreaMean(cloudLow.buffers.cloud);
const highCloudCover = weightedAreaMean(cloudHigh.buffers.cloud);
console.log('cloud forcing experiment', {
  low: { cloud: +lowCloudCover.toFixed(3), albedo: +cloudLow.telemetry.planetaryAlbedo.toFixed(4), temp: +cloudLow.telemetry.tempAnomalyC.toFixed(2) },
  high: { cloud: +highCloudCover.toFixed(3), albedo: +cloudHigh.telemetry.planetaryAlbedo.toFixed(4), temp: +cloudHigh.telemetry.tempAnomalyC.toFixed(2) },
});
check(highCloudCover > lowCloudCover + 0.01, 'more cloud forcing increases cloud cover');
check(cloudHigh.telemetry.planetaryAlbedo > cloudLow.telemetry.planetaryAlbedo + 0.005, 'more cloud cover raises planetary albedo');
check(cloudHigh.telemetry.tempAnomalyC < cloudLow.telemetry.tempAnomalyC - 0.5, 'more cloud cover cools the planet');
check(
  Array.from(cloudHigh.buffers.cloud).every((v) => v >= 0 && v <= 1),
  'cloud cover stays within 0..1',
);

// Local cloud shading: two identical planets with mirrored cloud fields (same
// global mean cover) must cool the cloudy half and warm the clear half.
const shadeA = new SimulationEngine(20261230);
const shadeB = new SimulationEngine(20261230);
shadeA.loadScenario('current', 20261230);
shadeB.loadScenario('current', 20261230);
for (let gy = 0; gy < 80; gy += 1) {
  for (let gx = 0; gx < GRID_W; gx += 1) {
    const i = gy * GRID_W + gx;
    const west = gx < GRID_W / 2;
    shadeA.buffers.cloud[i] = west ? 0.85 : 0.15;
    shadeB.buffers.cloud[i] = west ? 0.15 : 0.85;
  }
}
shadeA.stepYears(1);
shadeB.stepYears(1);
let westA = 0;
let westB = 0;
let westN = 0;
for (let gy = 0; gy < 80; gy += 1) {
  for (let gx = 0; gx < GRID_W / 2; gx += 1) {
    const i = gy * GRID_W + gx;
    westA += shadeA.buffers.temperature[i]!;
    westB += shadeB.buffers.temperature[i]!;
    westN += 1;
  }
}
const shadeDelta = westA / westN - westB / westN;
console.log('local cloud shading delta', +shadeDelta.toFixed(3));
check(shadeDelta < -0.25, 'cloudier cells are locally cooler than clear cells');
const shadeGlobalDelta = Math.abs(shadeA.telemetry.tempAnomalyC - shadeB.telemetry.tempAnomalyC);
console.log('local cloud shading global delta', +shadeGlobalDelta.toFixed(4));
check(shadeGlobalDelta < 0.5, 'local cloud shading has little effect on the global mean');

// Water-vapour feedback: at the same state, a warmer anomaly must add greenhouse
// forcing, and the term must stay capped.
const wvEngine = new SimulationEngine(20261230);
wvEngine.loadScenario('current', 20261230);
const wv = wvEngine as unknown as { anomalyC: number; computeForcing(): number };
wv.anomalyC = 0;
const forcingAtZero = wv.computeForcing();
wv.anomalyC = 2;
const forcingAtTwo = wv.computeForcing();
wv.anomalyC = 100;
const forcingAtHundred = wv.computeForcing();
console.log('water-vapour forcing delta', { atTwo: +(forcingAtTwo - forcingAtZero).toFixed(3), cap: +(forcingAtHundred - forcingAtZero).toFixed(3) });
check(forcingAtTwo - forcingAtZero > 0.5, 'water-vapour feedback adds forcing as the planet warms');
check(forcingAtHundred - forcingAtZero <= 5.01, 'water-vapour feedback stays capped');

// Land-ocean thermal contrast: land must warm faster than ocean under the same forcing.
const contrastEngine = new SimulationEngine(20261230);
contrastEngine.loadScenario('current', 20261230);
const tempBefore = contrastEngine.buffers.temperature.slice();
contrastEngine.stepYears(30);
let landWarmSum = 0;
let landWarmWeight = 0;
let oceanWarmSum = 0;
let oceanWarmWeight = 0;
for (let gy = 0; gy < 80; gy += 1) {
  const w = Math.cos((((gy + 0.5) / 80) * 180 - 90) * Math.PI / 180);
  for (let gx = 0; gx < GRID_W; gx += 1) {
    const i = gy * GRID_W + gx;
    const delta = contrastEngine.buffers.temperature[i]! - tempBefore[i]!;
    if (contrastEngine.buffers.elevation[i]! > 0) {
      landWarmSum += w * delta;
      landWarmWeight += w;
    } else {
      oceanWarmSum += w * delta;
      oceanWarmWeight += w;
    }
  }
}
const landWarming = landWarmSum / Math.max(1e-6, landWarmWeight);
const oceanWarming = oceanWarmSum / Math.max(1e-6, oceanWarmWeight);
console.log('land-ocean warming', { land: +landWarming.toFixed(3), ocean: +oceanWarming.toFixed(3) });
check(landWarming > oceanWarming + 0.15, 'land warms faster than ocean');

// Storm drift: compare a planet with a placed cyclone against an identical baseline
// planet. The difference field's centre of mass must move downwind.
const driftA = new SimulationEngine(20261230);
const driftB = new SimulationEngine(20261230);
driftA.loadScenario('current', 20261230);
driftB.loadScenario('current', 20261230);
let driftCell = { gx: 0, gy: 0, score: -1 };
for (let gy = 0; gy < 80; gy += 1) {
  for (let gx = 0; gx < GRID_W; gx += 1) {
    const i = gy * GRID_W + gx;
    const latDeg = ((gy + 0.5) / 80) * 180 - 90;
    if (Math.abs(latDeg - 10) < 5 && driftA.buffers.elevation[i]! < -0.1) {
      const score = driftA.buffers.moisture[i]!;
      if (score > driftCell.score) driftCell = { gx, gy, score };
    }
  }
}
const driftLat = ((driftCell.gy + 0.5) / 80) * 180 - 90;
const driftLon = ((driftCell.gx + 0.5) / GRID_W) * 360 - 180;
const driftU = driftA.buffers.windU[driftCell.gy * GRID_W + driftCell.gx]!;
const driftV = driftA.buffers.windV[driftCell.gy * GRID_W + driftCell.gx]!;
driftA.applyBrush('cyclone', driftLat, driftLon, 8, 1);
driftA.stepYears(1);
driftB.stepYears(1);
let driftX = 0;
let driftY = 0;
let driftMass = 0;
for (let gy = 0; gy < 80; gy += 1) {
  for (let gx = 0; gx < GRID_W; gx += 1) {
    const i = gy * GRID_W + gx;
    const d = driftA.buffers.stormEnergy[i]! - driftB.buffers.stormEnergy[i]!;
    if (d > 0.02) {
      let dx = gx - driftCell.gx;
      if (dx > GRID_W / 2) dx -= GRID_W;
      if (dx < -GRID_W / 2) dx += GRID_W;
      driftX += dx * d;
      driftY += (gy - driftCell.gy) * d;
      driftMass += d;
    }
  }
}
const driftCx = driftX / Math.max(1e-6, driftMass);
const driftCy = driftY / Math.max(1e-6, driftMass);
const driftAlong = driftCx * driftU + driftCy * driftV;
console.log('storm drift', { origin: driftCell, centre: { dx: +driftCx.toFixed(2), dy: +driftCy.toFixed(2) }, mass: +driftMass.toFixed(2), alongFlow: +driftAlong.toFixed(2) });
check(driftMass > 0.1 && driftAlong > 0.5, 'cyclones drift downwind with the steering flow');

// 2050 High Emissions at speed: coupled feedbacks over 80 years.
engine.loadScenario('high2050', 20261230);
const start = { ...engine.telemetry };
const t0 = performance.now();
for (let k = 0; k < 5; k += 1) engine.stepYears(20);
const elapsed = performance.now() - t0;
const end = { ...engine.telemetry };
console.log('2050+100y', { elapsedMs: Math.round(elapsed), start: { t: start.tempAnomalyC, co2: start.co2Ppm, ice: start.iceCoverPct, sl: start.seaLevelAnomalyM }, end: { year: end.year, t: end.tempAnomalyC, co2: end.co2Ppm, ice: end.iceCoverPct, sl: end.seaLevelAnomalyM, forcing: end.radiativeForcingWm2, storms: end.activeStormCount, fires: end.activeFireCount } });
check(finiteBuffers(engine) && finiteTelemetry(engine), '2050 run finite');
check(end.tempAnomalyC > start.tempAnomalyC, '2050 warming over 100 yr');
check(end.co2Ppm > start.co2Ppm, 'CO2 rises under positive emissions');
check(end.iceCoverPct < start.iceCoverPct, `ice cover shrinks (${start.iceCoverPct.toFixed(2)} -> ${end.iceCoverPct.toFixed(2)})`);
check(Math.abs(end.seaLevelAnomalyM - start.seaLevelAnomalyM) > 0.05, 'sea level responds');
check(engine.history.length > 50 && engine.history.length <= 200, 'history buffer populated and capped');
check(engine.events.length > 2, 'events generated');

// All scenarios initialise to finite, distinct states.
const scenarioSummary: Record<string, unknown>[] = [];
for (const s of SCENARIOS) {
  engine.loadScenario(s.id, 20261230);
  scenarioSummary.push({ id: s.id, year: engine.year, temp: +engine.telemetry.tempAnomalyC.toFixed(2), co2: +engine.telemetry.co2Ppm.toFixed(1), ice: +engine.telemetry.iceCoverPct.toFixed(1), albedo: +engine.telemetry.planetaryAlbedo.toFixed(3), sl: +engine.telemetry.seaLevelAnomalyM.toFixed(2), forcing: +engine.telemetry.radiativeForcingWm2.toFixed(2), veg: +engine.telemetry.globalBiomassIndex.toFixed(1) });
  check(finiteBuffers(engine) && finiteTelemetry(engine), `scenario ${s.id} finite`);
  engine.stepYears(5);
  check(finiteBuffers(engine) && finiteTelemetry(engine), `scenario ${s.id} finite after 5 yr`);
}
console.table(scenarioSummary);

// Seed codec round trip and validation.
engine.loadScenario('high2050', 987654321);
const shared = buildShareUrl('https://example.test/helios/', { v: 1, s: engine.seed, sc: engine.scenarioId, yr: engine.year, f: engine.params, l: LayerMode.Thermal, ev: engine.events.length });
const parsed = parseStateFromHash(new URL(shared).hash);
check(parsed !== null && parsed.s === 987654321 && parsed.sc === 'high2050' && parsed.l === LayerMode.Thermal, 'share URL round trip');
check(decodeSeedState('not-valid-token') === null, 'invalid seed token rejected');
const bad = Buffer.from(JSON.stringify({ v: 1, s: -1, sc: 'current', yr: 2026, f: [0, 1, 0, 0.65], l: 0, ev: 0 })).toString('base64url');
check(decodeSeedState(bad) === null, 'out-of-range seed token rejected');

const exported = makeExport({ seed: engine.seed, scenarioId: engine.scenarioId, year: engine.year, layer: LayerMode.Thermal, forcing: { ...engine.params }, telemetry: { ...engine.telemetry }, history: engine.history.slice(), events: engine.events.slice() });
const validated = validateExport(JSON.parse(JSON.stringify(exported)));
check(validated.seed === engine.seed && validated.history.length === engine.history.length, 'JSON export validates');
let rejected = false;
try { validateExport({ schema: 'helios-terraform/export', version: 1 }); } catch { rejected = true; }
check(rejected, 'malformed JSON export rejected');

// Long-run numerical stability with reset/seek semantics.
engine.loadScenario('hothouse', 42);
engine.seekYear(2300);
check(finiteBuffers(engine) && finiteTelemetry(engine), 'seek to 2300 finite');
console.log('seek', { year: engine.year, temp: +engine.telemetry.tempAnomalyC.toFixed(2), co2: +engine.telemetry.co2Ppm.toFixed(1), ice: +engine.telemetry.iceCoverPct.toFixed(1), history: engine.history.length, events: engine.events.length });

console.log(failures === 0 ? 'ALL SIM CHECKS PASSED' : `${failures} SIM CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
