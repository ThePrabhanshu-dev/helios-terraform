import type { GlobalForcingParams } from './types';

export interface ScenarioDef {
  id: ScenarioId;
  name: string;
  shortName: string;
  epochLabel: string;
  description: string;
  year: number;
  co2Ppm: number;
  ch4Ppb: number;
  anomalyC: number;
  emissionsGtCPerYr: number;
  solarMultiplier: number;
  cloudAlbedoBias: number;
  oceanHeatUptake: number;
  /** Uniform volcanic / reflective veil applied at initialisation. */
  aerosol: number;
  /** Extra cryosphere fraction added to the temperature-driven ice target. */
  iceBoost: number;
  /** Minimum ice fraction seeded at initialisation (0 = none). */
  iceFloor: number;
  /** Added to cyclogenesis potential at initialisation. */
  stormBias: number;
  /** Sea-level constant that keeps the scenario's starting anomaly calibrated. */
  seaLevelOffsetM: number;
  accent: string;
}

export type ScenarioId =
  | 'holocene'
  | 'current'
  | 'high2050'
  | 'hothouse'
  | 'snowball'
  | 'volcanic'
  | 'rewilded';

export const SCENARIOS: ScenarioDef[] = [
  {
    id: 'holocene',
    name: 'HOLOCENE BASELINE',
    shortName: 'HOLOCENE 1850',
    epochLabel: '1850 CE',
    description: 'Pre-industrial carbon cycle. 280 ppm CO2, expansive ice sheets and a near-neutral energy budget.',
    year: 1850,
    co2Ppm: 280,
    ch4Ppb: 720,
    anomalyC: 0,
    emissionsGtCPerYr: 0.1,
    solarMultiplier: 1.0,
    cloudAlbedoBias: 0.0,
    oceanHeatUptake: 0.65,
    aerosol: 0.02,
    iceBoost: 0.14,
    iceFloor: 0,
    stormBias: -0.08,
    seaLevelOffsetM: 0,
    accent: '#66A3CC',
  },
  {
    id: 'current',
    name: '2026 CURRENT STATE',
    shortName: '2026 CURRENT',
    epochLabel: '2026 CE',
    description: 'Observed-scale forcing. 424 ppm CO2, +1.2 C anomaly and +10.5 GtC/yr net emissions.',
    year: 2026,
    co2Ppm: 424,
    ch4Ppb: 1920,
    anomalyC: 1.2,
    emissionsGtCPerYr: 10.5,
    solarMultiplier: 1.0,
    cloudAlbedoBias: 0.0,
    oceanHeatUptake: 0.65,
    aerosol: 0.035,
    iceBoost: 0.02,
    iceFloor: 0,
    stormBias: 0.06,
    seaLevelOffsetM: -0.2,
    accent: '#E2A23B',
  },
  {
    id: 'high2050',
    name: '2050 HIGH EMISSIONS',
    shortName: '2050 HIGH EMISS.',
    epochLabel: '2050 CE',
    description: 'Unmitigated pathway. 560 ppm CO2, +2.4 C anomaly, elevated storm energy and retreating ice.',
    year: 2050,
    co2Ppm: 560,
    ch4Ppb: 2450,
    anomalyC: 2.4,
    emissionsGtCPerYr: 16.0,
    solarMultiplier: 1.0,
    cloudAlbedoBias: 0.0,
    oceanHeatUptake: 0.65,
    aerosol: 0.04,
    iceBoost: -0.08,
    iceFloor: 0,
    stormBias: 0.24,
    seaLevelOffsetM: -0.44,
    accent: '#E2A23B',
  },
  {
    id: 'hothouse',
    name: 'RUNAWAY HOTHOUSE',
    shortName: 'RUNAWAY HOTHOUSE',
    epochLabel: '2110 CE',
    description: 'Carbon cycle destabilised. 920 ppm CO2, +4.8 C anomaly and a permafrost methane surge.',
    year: 2110,
    co2Ppm: 920,
    ch4Ppb: 4200,
    anomalyC: 4.8,
    emissionsGtCPerYr: 26.0,
    solarMultiplier: 1.0,
    cloudAlbedoBias: 0.01,
    oceanHeatUptake: 0.55,
    aerosol: 0.06,
    iceBoost: -0.28,
    iceFloor: 0,
    stormBias: 0.36,
    seaLevelOffsetM: -0.48,
    accent: '#E04A2A',
  },
  {
    id: 'snowball',
    name: 'SNOWBALL GLACIATION',
    shortName: 'SNOWBALL GLACIATION',
    epochLabel: '2170 CE',
    description: 'Solar dimming and collapsed greenhouse forcing. 190 ppm CO2, 0.91 solar multiplier, advancing ice.',
    year: 2170,
    co2Ppm: 190,
    ch4Ppb: 640,
    anomalyC: -13.5,
    emissionsGtCPerYr: 0.6,
    solarMultiplier: 0.91,
    cloudAlbedoBias: 0.04,
    oceanHeatUptake: 0.8,
    aerosol: 0.12,
    iceBoost: 0.36,
    iceFloor: 0.72,
    stormBias: -0.3,
    seaLevelOffsetM: -90,
    accent: '#66A3CC',
  },
  {
    id: 'volcanic',
    name: 'VOLCANIC WINTER',
    shortName: 'VOLCANIC WINTER',
    epochLabel: '2028 CE',
    description: 'A stratospheric sulfate veil of +0.55 aerosol optical load. Sharp multi-year cooling, then recovery.',
    year: 2028,
    co2Ppm: 426,
    ch4Ppb: 1930,
    anomalyC: 1.2,
    emissionsGtCPerYr: 10.8,
    solarMultiplier: 1.0,
    cloudAlbedoBias: 0.01,
    oceanHeatUptake: 0.65,
    aerosol: 0.55,
    iceBoost: 0.06,
    iceFloor: 0,
    stormBias: 0.0,
    seaLevelOffsetM: -0.2,
    accent: '#C28A5B',
  },
  {
    id: 'rewilded',
    name: 'REWILDED PLANET',
    shortName: 'REWILDED PLANET',
    epochLabel: '2060 CE',
    description: 'Net-negative carbon economy. 340 ppm CO2, -6.0 GtC/yr emissions, expanding biosphere sinks.',
    year: 2060,
    co2Ppm: 340,
    ch4Ppb: 1480,
    anomalyC: 0.75,
    emissionsGtCPerYr: -6.0,
    solarMultiplier: 1.0,
    cloudAlbedoBias: -0.01,
    oceanHeatUptake: 0.75,
    aerosol: 0.03,
    iceBoost: 0.03,
    iceFloor: 0,
    stormBias: 0.03,
    seaLevelOffsetM: 0.02,
    accent: '#6FA37F',
  },
];

export const DEFAULT_SCENARIO_ID: ScenarioId = 'current';

export function getScenario(id: string): ScenarioDef {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[1]!;
}

export function isScenarioId(id: string): id is ScenarioId {
  return SCENARIOS.some((s) => s.id === id);
}

export function forcingFromScenario(s: ScenarioDef): GlobalForcingParams {
  return {
    emissionsGtCPerYr: s.emissionsGtCPerYr,
    solarMultiplier: s.solarMultiplier,
    cloudAlbedoBias: s.cloudAlbedoBias,
    oceanHeatUptake: s.oceanHeatUptake,
  };
}
