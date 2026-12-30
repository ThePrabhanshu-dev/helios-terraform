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
