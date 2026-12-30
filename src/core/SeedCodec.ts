import { clamp, LayerMode } from './types';
import type { GlobalForcingParams, GlobalTelemetry, HistoryPoint, SimEvent } from './types';
import { isScenarioId } from './Scenarios';
import type { ScenarioId } from './Scenarios';

export interface SeedState {
  v: 1;
  s: number;
  sc: ScenarioId;
  yr: number;
  f: [number, number, number, number];
  l: LayerMode;
  ev: number;
}

export interface HeliosExport {
  schema: 'helios-terraform/export';
  version: 1;
  exportedAt: string;
  seed: number;
  scenarioId: ScenarioId;
  year: number;
  layer: LayerMode;
  forcing: GlobalForcingParams;
  telemetry: GlobalTelemetry;
  history: HistoryPoint[];
  events: SimEvent[];
}

const MIN_YEAR = 1700;
const MAX_YEAR = 2400;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function forcingTuple(f: GlobalForcingParams): [number, number, number, number] {
  return [
    Math.round(clamp(f.emissionsGtCPerYr, -10, 30) * 100) / 100,
    Math.round(clamp(f.solarMultiplier, 0.9, 1.1) * 10000) / 10000,
    Math.round(clamp(f.cloudAlbedoBias, -0.15, 0.15) * 10000) / 10000,
    Math.round(clamp(f.oceanHeatUptake, 0.2, 1) * 1000) / 1000,
  ];
}

export function tupleToForcing(f: [number, number, number, number]): GlobalForcingParams {
  return {
    emissionsGtCPerYr: clamp(f[0], -10, 30),
    solarMultiplier: clamp(f[1], 0.9, 1.1),
    cloudAlbedoBias: clamp(f[2], -0.15, 0.15),
    oceanHeatUptake: clamp(f[3], 0.2, 1),
  };
}

export function encodeSeedState(state: Omit<SeedState, 'f'> & { f: GlobalForcingParams }): string {
  const packed: SeedState = {
    v: 1,
    s: state.s >>> 0,
    sc: state.sc,
    yr: Math.round(clamp(state.yr, MIN_YEAR, MAX_YEAR) * 100) / 100,
    f: forcingTuple(state.f),
    l: state.l,
    ev: Math.max(0, Math.floor(state.ev)),
  };
  return bytesToBase64Url(encoder.encode(JSON.stringify(packed)));
}

/** Decode and defensively validate a URL seed token. Returns null for any malformed input. */
export function decodeSeedState(token: string): Omit<SeedState, 'f'> & { f: GlobalForcingParams } | null {
  if (!token || token.length > 2048) return null;
  try {
    const parsed: unknown = JSON.parse(decoder.decode(base64UrlToBytes(token)));
    if (!isRecord(parsed)) return null;
    if (parsed.v !== 1) return null;
    if (!isFiniteNumber(parsed.s) || parsed.s < 0 || parsed.s > 4294967295) return null;
    if (typeof parsed.sc !== 'string' || !isScenarioId(parsed.sc)) return null;
    if (!isFiniteNumber(parsed.yr) || parsed.yr < MIN_YEAR || parsed.yr > MAX_YEAR) return null;
    if (!Array.isArray(parsed.f) || parsed.f.length !== 4) return null;
    const rawF = parsed.f as unknown[];
    if (!rawF.every((n) => isFiniteNumber(n))) return null;
    const f = rawF as [number, number, number, number];
    if (f[0] < -10 || f[0] > 30 || f[1] < 0.9 || f[1] > 1.1 || f[2] < -0.15 || f[2] > 0.15 || f[3] < 0.2 || f[3] > 1) {
      return null;
    }
    if (!isFiniteNumber(parsed.l) || parsed.l < 0 || parsed.l > 6 || Math.floor(parsed.l) !== parsed.l) return null;
    if (!isFiniteNumber(parsed.ev) || parsed.ev < 0) return null;
    return {
      v: 1,
      s: Math.floor(parsed.s) >>> 0,
      sc: parsed.sc,
      yr: parsed.yr,
      f: tupleToForcing(f),
      l: parsed.l as LayerMode,
      ev: Math.floor(parsed.ev),
    };
  } catch {
    return null;
  }
}

export function parseStateFromHash(hash: string): Omit<SeedState, 'f'> & { f: GlobalForcingParams } | null {
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!clean) return null;
  const params = new URLSearchParams(clean);
  const token = params.get('state');
  return token ? decodeSeedState(token) : null;
}

export function buildShareUrl(baseUrl: string, state: Omit<SeedState, 'f'> & { f: GlobalForcingParams }): string {
  const token = encodeSeedState(state);
  const base = baseUrl.split('#')[0] ?? baseUrl;
  return `${base}#state=${token}`;
}

export function makeExport(payload: Omit<HeliosExport, 'schema' | 'version' | 'exportedAt'>): HeliosExport {
  return {
    schema: 'helios-terraform/export',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...payload,
  };
}

const HISTORY_KEYS: (keyof HistoryPoint)[] = [
  'year',
  'tempAnomalyC',
  'co2Ppm',
  'iceCoverPct',
  'seaLevelM',
  'radiativeForcingWm2',
  'planetaryAlbedo',
];

/** Validate an imported JSON payload. Throws a concise user-facing error on schema mismatch. */
export function validateExport(input: unknown): HeliosExport {
  if (!isRecord(input)) throw new Error('Import is not a JSON object.');
  if (input.schema !== 'helios-terraform/export') throw new Error('Unrecognised schema identifier.');
  if (input.version !== 1) throw new Error('Unsupported export version.');
  if (!isFiniteNumber(input.seed) || input.seed < 0 || input.seed > 4294967295) throw new Error('Invalid seed.');
  if (typeof input.scenarioId !== 'string' || !isScenarioId(input.scenarioId)) throw new Error('Invalid scenario id.');
  if (!isFiniteNumber(input.year) || input.year < MIN_YEAR || input.year > MAX_YEAR) throw new Error('Year out of range.');
  if (!isFiniteNumber(input.layer) || input.layer < 0 || input.layer > 6) throw new Error('Invalid layer.');
  if (!isRecord(input.forcing)) throw new Error('Forcing block missing.');
  const f = input.forcing;
  if (
    !isFiniteNumber(f.emissionsGtCPerYr) ||
    !isFiniteNumber(f.solarMultiplier) ||
    !isFiniteNumber(f.cloudAlbedoBias) ||
    !isFiniteNumber(f.oceanHeatUptake)
  ) {
    throw new Error('Forcing values must be finite numbers.');
  }
  if (f.emissionsGtCPerYr < -10 || f.emissionsGtCPerYr > 30) throw new Error('Emissions out of range.');
  if (f.solarMultiplier < 0.9 || f.solarMultiplier > 1.1) throw new Error('Solar multiplier out of range.');
  if (f.cloudAlbedoBias < -0.15 || f.cloudAlbedoBias > 0.15) throw new Error('Cloud albedo bias out of range.');
  if (f.oceanHeatUptake < 0.2 || f.oceanHeatUptake > 1) throw new Error('Ocean heat uptake out of range.');
  if (!isRecord(input.telemetry)) throw new Error('Telemetry block missing.');
  if (!Array.isArray(input.history) || input.history.length > 500) throw new Error('History block invalid.');
  const history: HistoryPoint[] = [];
  for (const rawPoint of input.history) {
    if (!isRecord(rawPoint)) throw new Error('History point is not an object.');
    for (const key of HISTORY_KEYS) {
      if (!isFiniteNumber(rawPoint[key])) throw new Error(`History field ${key} is invalid.`);
    }
    history.push({
      year: rawPoint.year as number,
      tempAnomalyC: rawPoint.tempAnomalyC as number,
      co2Ppm: rawPoint.co2Ppm as number,
      iceCoverPct: rawPoint.iceCoverPct as number,
      seaLevelM: rawPoint.seaLevelM as number,
      radiativeForcingWm2: rawPoint.radiativeForcingWm2 as number,
      planetaryAlbedo: rawPoint.planetaryAlbedo as number,
    });
  }
  if (!Array.isArray(input.events)) throw new Error('Events block invalid.');
  const events: SimEvent[] = [];
  for (const rawEvent of input.events.slice(0, 200)) {
    if (!isRecord(rawEvent)) continue;
    const severity = rawEvent.severity;
    if (severity !== 'info' && severity !== 'warning' && severity !== 'critical') continue;
    if (!isFiniteNumber(rawEvent.id) || !isFiniteNumber(rawEvent.year) || typeof rawEvent.label !== 'string') continue;
    const ev: SimEvent = { id: rawEvent.id, year: rawEvent.year, severity, label: rawEvent.label.slice(0, 180) };
    if (isFiniteNumber(rawEvent.latDeg) && isFiniteNumber(rawEvent.lonDeg)) {
      ev.latDeg = clamp(rawEvent.latDeg, -90, 90);
      ev.lonDeg = clamp(rawEvent.lonDeg, -180, 180);
    }
    events.push(ev);
  }
  return {
    schema: 'helios-terraform/export',
    version: 1,
    exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : new Date().toISOString(),
    seed: Math.floor(input.seed) >>> 0,
    scenarioId: input.scenarioId,
    year: input.year,
    layer: input.layer as LayerMode,
    forcing: {
      emissionsGtCPerYr: f.emissionsGtCPerYr,
      solarMultiplier: f.solarMultiplier,
      cloudAlbedoBias: f.cloudAlbedoBias,
      oceanHeatUptake: f.oceanHeatUptake,
    },
    telemetry: input.telemetry as unknown as GlobalTelemetry,
    history,
    events,
  };
}
