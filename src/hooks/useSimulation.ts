import { create } from 'zustand';
import { SimulationEngine } from '../core/SimulationEngine';
import { audioEngine } from '../core/AudioEngine';
import { SCENARIOS, getScenario, isScenarioId } from '../core/Scenarios';
import type { ScenarioId } from '../core/Scenarios';
import {
  LayerMode,
  RADIUS_DEG,
  clamp,
  latLonToCell,
} from '../core/types';
import type {
  BrushTool,
  GlobalForcingParams,
  GlobalTelemetry,
  HistoryPoint,
  RadiusClass,
  SimEvent,
  SurfaceCellTelemetry,
} from '../core/types';
import { buildShareUrl, makeExport, parseStateFromHash, validateExport } from '../core/SeedCodec';
import { downloadSnapshot } from '../components/SnapshotExporter';
import type { PlanetScene } from '../three/PlanetScene';

export interface LayerMeta {
  mode: LayerMode;
  code: string;
  label: string;
  description: string;
}

export const LAYER_META: LayerMeta[] = [
  { mode: LayerMode.Natural, code: 'NAT', label: 'NATURAL', description: 'Biomes, ocean glint, twilight and city lights' },
  { mode: LayerMode.Thermal, code: 'THM', label: 'THERMAL', description: 'Temperature field with 0 C isotherm' },
  { mode: LayerMode.Wind, code: 'WND', label: 'WIND', description: 'Circulation bands and streamline field' },
  { mode: LayerMode.Precipitation, code: 'PRC', label: 'PRECIP', description: 'Rain bands and cyclone eyewalls' },
  { mode: LayerMode.Biosphere, code: 'BIO', label: 'BIOSPHERE', description: 'NDVI canopy density and burn scars' },
  { mode: LayerMode.Topography, code: 'TOP', label: 'TOPO', description: 'Hypsometric tints and elevation contours' },
  { mode: LayerMode.CarbonFlux, code: 'CO2', label: 'CARBON', description: 'Sinks, emitters and neutral flux' },
];

export interface BrushMeta {
  tool: BrushTool;
  label: string;
  short: string;
  shortcut: string;
  blurb: string;
}

export const BRUSH_META: BrushMeta[] = [
  { tool: 'inspect', label: 'INSPECT', short: 'INS', shortcut: 'I', blurb: 'Lock reticle coordinates and read cell telemetry' },
  { tool: 'reforest', label: 'REFOREST', short: 'FOR', shortcut: '⇧R', blurb: 'Grow canopy, raise moisture, draw down carbon' },
  { tool: 'dac', label: 'DAC ARRAY', short: 'DAC', shortcut: 'D', blurb: 'Direct air capture modules and strong carbon sink' },
  { tool: 'ice_seed', label: 'ICE SEED', short: 'ICE', shortcut: '⇧C', blurb: 'Nucleate reflective ice and cool the cell' },
  { tool: 'solar_mirror', label: 'SOLAR MIRROR', short: 'MIR', shortcut: 'V', blurb: 'Raise surface reflectance and scatter sunlight' },
  { tool: 'urbanize', label: 'URBANIZE', short: 'URB', shortcut: 'U', blurb: 'Dense urban massing with heat-island warming' },
  { tool: 'wildfire', label: 'WILDFIRE', short: 'FIR', shortcut: 'F', blurb: 'Ignite a front that spreads with dry wind' },
  { tool: 'cyclone', label: 'CYCLONE', short: 'CYC', shortcut: 'T', blurb: 'Energise a warm-ocean vortex with heavy rain' },
  { tool: 'volcano', label: 'VOLCANO', short: 'VOL', shortcut: 'O', blurb: 'Inject a sulfate veil for multi-year cooling' },
];

export const BRUSH_LABEL: Record<BrushTool, string> = {
  inspect: 'INSPECT',
  reforest: 'REFOREST',
  dac: 'DAC ARRAY',
  ice_seed: 'ICE SEED',
  solar_mirror: 'SOLAR MIRROR',
  urbanize: 'URBANIZE',
  wildfire: 'WILDFIRE',
  cyclone: 'CYCLONE',
  volcano: 'VOLCANO',
};

export const SCENARIO_OPTIONS = SCENARIOS;

const hashState = typeof window !== 'undefined' ? parseStateFromHash(window.location.hash) : null;

/** Process-wide engine singleton: the single source of truth for every readout. */
export const engine = new SimulationEngine();
if (hashState) {
  engine.loadScenario(hashState.sc, hashState.s, hashState.f, hashState.yr);
}

const initialDefaultCell = latLonToCell(22, 12);

function defaultInspector(): SurfaceCellTelemetry {
  return engine.getCellTelemetry(initialDefaultCell.gx, initialDefaultCell.gy);
}

function layerLabel(layer: LayerMode): string {
  return LAYER_META.find((l) => l.mode === layer)?.label ?? 'NATURAL';
}

export interface SceneBridge {
  setLayer: (layer: LayerMode) => void;
  setBrush: (tool: BrushTool, radiusDeg: number, intensity: number) => void;
  resetCamera: () => void;
  focusLatLon: (latDeg: number, lonDeg: number) => void;
  snapshot: () => string | null;
}

const noop = (): void => undefined;
export const sceneBridge: SceneBridge = {
  setLayer: noop,
  setBrush: noop,
  resetCamera: noop,
  focusLatLon: noop,
  snapshot: () => null,
};

export function attachPlanetScene(scene: PlanetScene | null): void {
  if (!scene) {
    sceneBridge.setLayer = noop;
    sceneBridge.setBrush = noop;
    sceneBridge.resetCamera = noop;
    sceneBridge.focusLatLon = noop;
    sceneBridge.snapshot = () => null;
    return;
  }
  const state = useSimStore.getState();
  scene.setLayer(state.layer);
  scene.setBrush(state.brush, RADIUS_DEG[state.radiusClass], state.intensity);
  sceneBridge.setLayer = (layer) => scene.setLayer(layer);
  sceneBridge.setBrush = (tool, radiusDeg, intensity) => scene.setBrush(tool, radiusDeg, intensity);
  sceneBridge.resetCamera = () => scene.resetCamera();
  sceneBridge.focusLatLon = (latDeg, lonDeg) => scene.focusLatLon(latDeg, lonDeg);
  sceneBridge.snapshot = () => {
    const s = useSimStore.getState();
    const meta = {
      layerLabel: layerLabel(s.layer),
      scenarioName: getScenario(s.scenarioId).name,
      telemetry: s.telemetry,
      seed: s.seed,
    };
    return downloadSnapshot(scene.captureCanvas(), meta);
  };
}

interface SimulationStore {
  telemetry: GlobalTelemetry;
  history: HistoryPoint[];
  events: SimEvent[];
  inspector: SurfaceCellTelemetry;
  inspectorLocked: boolean;
  layer: LayerMode;
  brush: BrushTool;
  radiusClass: RadiusClass;
  intensity: number;
  audioOn: boolean;
  railOpen: boolean;
  cutawayOpen: boolean;
  scenarioId: ScenarioId;
  seed: number;
  playing: boolean;
  speed: number;
  forcing: GlobalForcingParams;
  undoDepth: number;
  toast: string | null;

  setLayer: (layer: LayerMode) => void;
  setBrush: (tool: BrushTool) => void;
  cycleBrush: () => void;
  setRadiusClass: (rc: RadiusClass) => void;
  setIntensity: (v: number) => void;
  hoverCell: (gx: number, gy: number) => void;
  selectCell: (gx: number, gy: number) => void;
  focusEvent: (ev: SimEvent) => void;
  unlockInspector: () => void;
  togglePlay: () => void;
  setSpeed: (speed: number) => void;
  stepYear: () => void;
  seekYear: (year: number) => void;
  resetScenario: () => void;
  setScenario: (id: ScenarioId) => void;
  reseed: () => void;
  setForcing: <K extends keyof GlobalForcingParams>(key: K, value: GlobalForcingParams[K]) => void;
  undo: () => void;
  clearMarkers: () => void;
  toggleAudio: () => void;
  toggleRail: () => void;
  openCutaway: () => void;
  closeCutaway: () => void;
  resetCamera: () => void;
  snapshot: () => void;
  share: () => void;
  exportJson: () => void;
  importJson: (file: File) => Promise<void>;
  toastNow: (message: string) => void;
}

let toastTimer: number | null = null;
let audioBusy = false;
let resumeAfterCutaway = false;

export const useSimStore = create<SimulationStore>((set, get) => ({
  telemetry: { ...engine.telemetry },
  history: engine.history.slice(),
  events: engine.events.slice(),
  inspector: defaultInspector(),
  inspectorLocked: false,
  layer: hashState?.l ?? LayerMode.Natural,
  brush: 'inspect',
  radiusClass: 'M',
  intensity: 0.7,
  audioOn: false,
  railOpen: typeof window === 'undefined' ? true : window.innerWidth >= 1024,
  cutawayOpen: false,
  scenarioId: engine.scenarioId,
  seed: engine.seed,
  playing: engine.playing,
  speed: engine.speed,
  forcing: { ...engine.params },
  undoDepth: engine.undoDepth(),
  toast: null,

  toastNow: (message) => {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    set({ toast: message });
    toastTimer = window.setTimeout(() => {
      toastTimer = null;
      set({ toast: null });
    }, 2900);
  },

  setLayer: (layer) => {
    set({ layer });
    sceneBridge.setLayer(layer);
    audioEngine.playClick('layer');
  },

  setBrush: (tool) => {
    const s = get();
    set({ brush: tool });
    sceneBridge.setBrush(tool, RADIUS_DEG[s.radiusClass], s.intensity);
    audioEngine.playClick('brush');
  },

  cycleBrush: () => {
    const s = get();
    const i = BRUSH_META.findIndex((b) => b.tool === s.brush);
    const next = BRUSH_META[(i + 1) % BRUSH_META.length]!;
    get().setBrush(next.tool);
    get().toastNow(`BRUSH · ${next.label}`);
  },

  setRadiusClass: (rc) => {
    const s = get();
    set({ radiusClass: rc });
    sceneBridge.setBrush(s.brush, RADIUS_DEG[rc], s.intensity);
    audioEngine.playClick('brush');
  },

  setIntensity: (v) => {
    const s = get();
    const intensity = clamp(v, 0.2, 1);
    set({ intensity });
    sceneBridge.setBrush(s.brush, RADIUS_DEG[s.radiusClass], intensity);
  },

  hoverCell: (gx, gy) => {
    const s = get();
    if (s.inspectorLocked) return;
    if (s.inspector.gx === gx && s.inspector.gy === gy) return;
    set({ inspector: engine.getCellTelemetry(gx, gy) });
  },

  selectCell: (gx, gy) => {
    set({ inspector: engine.getCellTelemetry(gx, gy), inspectorLocked: true });
  },

  focusEvent: (ev) => {
    if (ev.latDeg === undefined || ev.lonDeg === undefined) {
      get().toastNow('EVENT HAS NO SURFACE COORDINATE');
      return;
    }
    sceneBridge.focusLatLon(ev.latDeg, ev.lonDeg);
    const { gx, gy } = latLonToCell(ev.latDeg, ev.lonDeg);
    set({ inspector: engine.getCellTelemetry(gx, gy), inspectorLocked: true });
    audioEngine.playClick('layer');
  },

  unlockInspector: () => {
    if (!get().inspectorLocked) return;
    set({ inspectorLocked: false });
  },

  togglePlay: () => {
    engine.playing = !engine.playing;
    set({ playing: engine.playing });
    audioEngine.playClick('timeline');
  },

  setSpeed: (speed) => {
    engine.setSpeed(speed);
    set({ speed: engine.speed });
    audioEngine.playClick('timeline');
  },

  stepYear: () => {
    engine.stepYears(1);
    audioEngine.playClick('timeline');
  },

  seekYear: (year) => {
    engine.seekYear(year);
    audioEngine.playClick('timeline');
  },

  resetScenario: () => {
    engine.loadScenario(engine.scenarioId, engine.seed);
    set({
      inspector: defaultInspector(),
      inspectorLocked: false,
      layer: get().layer,
      forcing: { ...engine.params },
    });
    sceneBridge.setLayer(get().layer);
    audioEngine.playClick('timeline');
    get().toastNow('SCENARIO RESET TO START EPOCH');
  },

  setScenario: (id) => {
    engine.loadScenario(id, engine.seed);
    set({
      scenarioId: id,
      inspector: defaultInspector(),
      inspectorLocked: false,
      forcing: { ...engine.params },
      history: engine.history.slice(),
      events: engine.events.slice(),
      telemetry: { ...engine.telemetry },
    });
    audioEngine.playClick('layer');
    get().toastNow(`SCENARIO · ${getScenario(id).name}`);
  },

  reseed: () => {
    const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    engine.loadScenario(engine.scenarioId, seed);
    set({
      seed,
      inspector: defaultInspector(),
      inspectorLocked: false,
      forcing: { ...engine.params },
      history: engine.history.slice(),
      events: engine.events.slice(),
      telemetry: { ...engine.telemetry },
    });
    audioEngine.playClick('timeline');
    get().toastNow(`NEW PLANET SEED · ${seed}`);
  },

  setForcing: (key, value) => {
    engine.setForcing(key, value);
    set({ forcing: { ...engine.params } });
  },

  undo: () => {
    if (engine.undo()) {
      set({ inspector: engine.getCellTelemetry(get().inspector.gx, get().inspector.gy) });
      audioEngine.playClick('brush');
      get().toastNow('LAST INTERVENTION UNDONE');
    } else {
      get().toastNow('UNDO STACK EMPTY');
    }
  },

  clearMarkers: () => {
    engine.clearMarkers();
    audioEngine.playClick('impact');
    get().toastNow('ALL MARKERS AND PLACED MASKS CLEARED');
  },

  toggleAudio: () => {
    if (audioBusy) return;
    audioBusy = true;
    void audioEngine
      .toggle()
      .then((on) => {
        set({ audioOn: on });
        if (on) audioEngine.playClick('layer');
        get().toastNow(on ? 'AUDIO DSP ENGINE ENGAGED' : 'AUDIO DSP MUTED');
      })
      .catch(() => {
        set({ audioOn: false });
        get().toastNow('AUDIO ENGINE UNAVAILABLE IN THIS BROWSER');
      })
      .finally(() => {
        audioBusy = false;
      });
  },

  toggleRail: () => {
    set({ railOpen: !get().railOpen });
    audioEngine.playClick('layer');
  },

  openCutaway: () => {
    // Freeze the clock so the diorama block and the telemetry callouts show one exact state.
    resumeAfterCutaway = engine.playing;
    engine.playing = false;
    set({ cutawayOpen: true, playing: false });
    audioEngine.playClick('layer');
  },

  closeCutaway: () => {
    if (!get().cutawayOpen) return;
    engine.playing = resumeAfterCutaway;
    set({ cutawayOpen: false, playing: engine.playing });
    audioEngine.playClick('layer');
  },

  resetCamera: () => {
    sceneBridge.resetCamera();
    audioEngine.playClick('layer');
  },

  snapshot: () => {
    try {
      const filename = sceneBridge.snapshot();
      if (filename) get().toastNow(`PNG POSTCARD SAVED · ${filename}`);
      else get().toastNow('RENDERER NOT READY FOR SNAPSHOT');
    } catch {
      get().toastNow('SNAPSHOT EXPORT FAILED');
    }
  },

  share: () => {
    const s = get();
    const url = buildShareUrl(window.location.href, {
      v: 1,
      s: engine.seed,
      sc: engine.scenarioId,
      yr: engine.year,
      f: engine.params,
      l: s.layer,
      ev: s.events.length,
    });
    window.history.replaceState(null, '', url);
    const done = (): void => get().toastNow('STATE LINK COPIED TO CLIPBOARD');
    try {
      if (navigator.clipboard && window.isSecureContext) {
        void navigator.clipboard.writeText(url).then(done, () => get().toastNow('STATE EMBEDDED IN ADDRESS BAR'));
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        get().toastNow(ok ? 'STATE LINK COPIED TO CLIPBOARD' : 'STATE EMBEDDED IN ADDRESS BAR');
      }
    } catch {
      get().toastNow('STATE EMBEDDED IN ADDRESS BAR');
    }
  },

  exportJson: () => {
    const s = get();
    const payload = makeExport({
      seed: engine.seed,
      scenarioId: engine.scenarioId,
      year: engine.year,
      layer: s.layer,
      forcing: { ...engine.params },
      telemetry: { ...engine.telemetry },
      history: engine.history.slice(),
      events: engine.events.slice(),
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `helios-state-yr${Math.floor(engine.year)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    get().toastNow('JSON STATE EXPORTED');
  },

  importJson: async (file) => {
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const data = validateExport(parsed);
      engine.loadScenario(data.scenarioId, data.seed, data.forcing, data.year);
      if (data.history.length > 0) engine.history = data.history.slice(-200);
      if (data.events.length > 0) engine.events = data.events.slice(0, 80);
      if (!isScenarioId(data.scenarioId)) throw new Error('Invalid scenario.');
      set({
        layer: data.layer,
        scenarioId: data.scenarioId,
        seed: data.seed,
        inspector: defaultInspector(),
        inspectorLocked: false,
        forcing: { ...engine.params },
        history: engine.history.slice(),
        events: engine.events.slice(),
        telemetry: { ...engine.telemetry },
      });
      sceneBridge.setLayer(data.layer);
      engine.emitNow();
      get().toastNow(`STATE IMPORTED · ${getScenario(data.scenarioId).shortName} · ${data.year.toFixed(0)}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid JSON payload';
      get().toastNow(`IMPORT REJECTED · ${message.toUpperCase()}`);
    }
  },
}));

engine.setSnapshotListener((telemetry, history, events) => {
  const s = useSimStore.getState();
  useSimStore.setState({
    telemetry: { ...telemetry },
    history,
    events,
    inspector: engine.getCellTelemetry(s.inspector.gx, s.inspector.gy),
    undoDepth: engine.undoDepth(),
    forcing: { ...engine.params },
    playing: engine.playing,
    speed: engine.speed,
    seed: engine.seed,
    scenarioId: engine.scenarioId,
  });
});

if (hashState) {
  window.setTimeout(() => useSimStore.getState().toastNow('STATE RESTORED FROM SHARED LINK'), 350);
}

export function useSimulation(): SimulationStore {
  return useSimStore();
}
