export const GRID_W = 160;
export const GRID_H = 80;
export const CELL_COUNT = GRID_W * GRID_H;

export enum LayerMode {
  Natural = 0,
  Thermal = 1,
  Wind = 2,
  Precipitation = 3,
  Biosphere = 4,
  Topography = 5,
  CarbonFlux = 6,
}

export type BrushTool =
  | 'inspect'
  | 'reforest'
  | 'dac'
  | 'ice_seed'
  | 'solar_mirror'
  | 'urbanize'
  | 'wildfire'
  | 'cyclone'
  | 'volcano';

export interface GridBuffers {
  elevation: Float32Array; // [-1.0 deep trench .. 0.0 sea level .. +1.0 peak]
  temperature: Float32Array; // degrees Celsius [-60 .. +60]
  moisture: Float32Array; // [0.0 hyper-arid .. 1.0 saturated]
  precipitation: Float32Array; // [0.0 .. 1.0]
  vegetation: Float32Array; // NDVI-like biomass density [0.0 .. 1.0]
  ice: Float32Array; // cryosphere fraction [0.0 .. 1.0]
  population: Float32Array; // urban/night-light density [0.0 .. 1.0]
  carbonFlux: Float32Array; // [-1.0 strong sink .. +1.0 strong emitter]
  windU: Float32Array; // zonal wind component (east-west, normalized)
  windV: Float32Array; // meridional wind component (north-south, normalized)
  stormEnergy: Float32Array; // convective cyclone potential [0.0 .. 1.0]
  fire: Float32Array; // active wildfire intensity [0.0 .. 1.0]
  albedo: Float32Array; // effective surface reflectance [0.05 .. 0.90]
  cloud: Float32Array; // cloud cover fraction [0.0 .. 1.0]
  aerosol: Float32Array; // volcanic / mirror cooling veil [0.0 .. 1.0]
  dacMask: Float32Array; // placed Direct Air Capture density [0.0 .. 1.0]
}

export interface GlobalForcingParams {
  emissionsGtCPerYr: number; // [-10 .. +30], net anthropogenic carbon flux
  solarMultiplier: number; // [0.90 .. 1.10], baseline 1.00
  cloudAlbedoBias: number; // [-0.15 .. +0.15], baseline 0.00
  oceanHeatUptake: number; // damping coefficient [0.2 .. 1.0], baseline 0.65
}

export interface GlobalTelemetry {
  year: number;
  globalMeanTempC: number;
  tempAnomalyC: number; // delta vs pre-industrial 13.8 C baseline
  co2Ppm: number;
  ch4Ppb: number;
  radiativeForcingWm2: number;
  planetaryAlbedo: number;
  iceCoverPct: number;
  seaLevelAnomalyM: number;
  globalBiomassIndex: number; // 0..100
  oceanPh: number;
  activeStormCount: number;
  activeFireCount: number;
  simFrameMs: number;
}

export interface SurfaceCellTelemetry {
  gx: number;
  gy: number;
  latDeg: number;
  lonDeg: number;
  biome: string;
  elevationM: number;
  temperatureC: number;
  moisturePct: number;
  precipitationPct: number;
  vegetationPct: number;
  icePct: number;
  albedo: number;
  windSpeedKmh: number;
  windBearingDeg: number;
  carbonFlux: number;
  population: number;
  isOcean: boolean;
}

export interface SimEvent {
  id: number;
  year: number;
  severity: 'info' | 'warning' | 'critical';
  label: string;
  latDeg?: number;
  lonDeg?: number;
}

export interface HistoryPoint {
  year: number;
  tempAnomalyC: number;
  co2Ppm: number;
  iceCoverPct: number;
  seaLevelAnomalyM: number;
  radiativeForcingWm2: number;
  planetaryAlbedo: number;
}

export interface BrushMarker {
  id: number;
  type: Exclude<BrushTool, 'inspect'>;
  latDeg: number;
  lonDeg: number;
  strength: number;
  radiusDeg: number;
  placedYear: number;
}

export type RadiusClass = 'S' | 'M' | 'L';

export const RADIUS_DEG: Record<RadiusClass, number> = { S: 8, M: 16, L: 28 };

export const PRE_INDUSTRIAL_TEMP_C = 13.8;
export const BASELINE_CO2_PPM = 280.0;
export const BASELINE_CH4_PPB = 720.0;
export const ELEVATION_METERS_PER_UNIT = 8500;

/** cos(latitude) area weight for every grid row. */
export const CELL_AREA_WEIGHT = (() => {
  const weights = new Float32Array(GRID_H);
  for (let gy = 0; gy < GRID_H; gy += 1) {
    const lat = ((gy + 0.5) / GRID_H) * Math.PI - Math.PI * 0.5;
    weights[gy] = Math.cos(lat);
  }
  return weights;
})();

export function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic 32-bit integer hash to [0, 1). Used instead of Math.random. */
export function hashUnit(i: number, j: number, k = 0): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(k | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function cellLatDeg(gy: number): number {
  return ((gy + 0.5) / GRID_H) * 180 - 90;
}

export function cellLonDeg(gx: number): number {
  return ((((gx % GRID_W) + GRID_W) % GRID_W) / GRID_W) * 360 - 180;
}

export function wrapGx(gx: number): number {
  return ((gx % GRID_W) + GRID_W) % GRID_W;
}

export function clampGy(gy: number): number {
  return gy < 0 ? 0 : gy >= GRID_H ? GRID_H - 1 : gy;
}

export function cellIndex(gx: number, gy: number): number {
  return clampGy(gy) * GRID_W + wrapGx(gx);
}

/** Convert geographic coordinates to a grid cell. */
export function latLonToCell(latDeg: number, lonDeg: number): { gx: number; gy: number } {
  const wrappedLon = ((((lonDeg + 180) % 360) + 360) % 360) - 180;
  const gy = clamp(Math.floor(((latDeg + 90) / 180) * GRID_H), 0, GRID_H - 1);
  const gx = wrapGx(Math.floor(((wrappedLon + 180) / 360) * GRID_W));
  return { gx, gy };
}

/** Spherical coordinates that match Three.js SphereGeometry UVs used by the globe. */
export function latLonToSphere(latDeg: number, lonDeg: number, radius = 1): [number, number, number] {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const c = Math.cos(lat);
  return [-Math.cos(lon) * c * radius, Math.sin(lat) * radius, Math.sin(lon) * c * radius];
}

export function sphereToLatLon(x: number, y: number, z: number): { latDeg: number; lonDeg: number } {
  const len = Math.hypot(x, y, z) || 1;
  const latDeg = (Math.asin(clamp(y / len, -1, 1)) * 180) / Math.PI;
  const lonDeg = (Math.atan2(z / len, -x / len) * 180) / Math.PI;
  return { latDeg, lonDeg };
}

/** Angular separation in degrees between two geographic points. */
export function angularDistanceDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(a))) * 180) / Math.PI;
}
