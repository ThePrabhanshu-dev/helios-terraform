import { useEffect, useRef, useState } from 'react';
import { CutawayDiorama } from '../three/CutawayDiorama';
import { getScenario } from '../core/Scenarios';
import { engine, useSimStore } from '../hooks/useSimulation';

function signed(value: number, digits: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

function coord(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} · ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
}

const LEADERS = [
  { id: 'elev', points: '26,16 33,38' },
  { id: 'temp', points: '74,14 65,27' },
  { id: 'moist', points: '26,52 36,64' },
  { id: 'albedo', points: '74,50 65,47' },
  { id: 'carbon', points: '26,84 40,64' },
];

export function CutawayModal() {
  const [cell] = useState(() => useSimStore.getState().inspector);
  const scenarioId = useSimStore((s) => s.scenarioId);
  const closeCutaway = useSimStore((s) => s.closeCutaway);
  const hostRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dioramaRef = useRef<CutawayDiorama | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scenario = getScenario(scenarioId);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let diorama: CutawayDiorama | null = null;
    try {
      diorama = new CutawayDiorama(host, engine);
      diorama.build(cell);
      dioramaRef.current = diorama;
    } catch {
      setError('CUTAWAY RENDERER UNAVAILABLE — WEBGL2 CONTEXT COULD NOT BE CREATED');
    }
    return () => {
      dioramaRef.current = null;
      diorama?.dispose();
    };
  }, [cell]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const moistureNote = cell.moisturePct < 25 ? 'ARID' : cell.moisturePct > 62 ? 'SATURATED' : 'MOIST';
  const fluxNote = cell.carbonFlux < -0.02 ? 'SINK' : cell.carbonFlux > 0.02 ? 'SOURCE' : 'NEUTRAL';
  const albedoNote = cell.albedo > 0.55 ? 'HIGHLY REFLECTIVE' : cell.albedo > 0.25 ? 'MODERATE' : 'ABSORPTIVE';

  return (
    <div
      className="modal-overlay"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeCutaway();
      }}
    >
      <div className="cutaway-panel" role="dialog" aria-modal="true" aria-labelledby="cutaway-title" aria-describedby="cutaway-desc">
        <header className="cutaway-head">
          <div className="cutaway-head-main">
            <div className="cutaway-kicker">ISOLATED GEOLOGICAL BLOCK · SIMULATION PAUSED</div>
            <h2 className="cutaway-heading" id="cutaway-title">
              Surface Cutaway <span className="cutaway-cell num">GX {cell.gx} / GY {cell.gy}</span>
            </h2>
          </div>
          <div className="cutaway-head-actions">
            <button type="button" className="mini-btn action-btn" title="Reset diorama camera" onClick={() => dioramaRef.current?.resetCamera()}>
              RESET VIEW
            </button>
            <button ref={closeRef} type="button" className="mini-btn action-btn" onClick={closeCutaway} aria-label="Close cutaway (Escape)">
              CLOSE ✕
            </button>
          </div>
        </header>

        <p id="cutaway-desc" className="sr-only">
          Geological cross-section for the inspected cell at {coord(cell.latDeg, cell.lonDeg)}. Bedrock, sedimentary strata, aquifer,
          surface cap, vegetation, water and cloud deck mirror the simulation buffers at this location.
        </p>

        <div className="cutaway-stage">
          <div className="cutaway-host" ref={hostRef} />
          {error ? (
            <div className="cutaway-error" role="alert">
              {error}
            </div>
          ) : null}

          <svg className="cutaway-leaders" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {LEADERS.map((l) => {
              const [x1, y1, x2, y2] = l.points.split(' ').flatMap((p) => p.split(',').map(Number));
              return (
                <g key={l.id}>
                  <polyline points={l.points} fill="none" stroke="rgba(234, 230, 223, 0.5)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                  <circle cx={x2} cy={y2} r="1.6" fill="rgba(234, 230, 223, 0.9)" vectorEffect="non-scaling-stroke" />
                  <circle cx={x1} cy={y1} r="1.2" fill="rgba(226, 162, 59, 0.95)" />
                </g>
              );
            })}
          </svg>

          <div className="callout callout-elev">
            <span className="callout-label">ELEVATION</span>
            <span className="callout-value num">
              {cell.elevationM >= 0 ? '+' : '−'}
              {Math.abs(Math.round(cell.elevationM)).toLocaleString('en-US')} m
            </span>
            <span className="callout-note">{cell.isOcean ? 'BATHYMETRY' : 'ABOVE SEA LEVEL'}</span>
          </div>
          <div className="callout callout-temp">
            <span className="callout-label">TEMPERATURE</span>
            <span className="callout-value num">{signed(cell.temperatureC, 1)} °C</span>
            <span className="callout-note">{cell.temperatureC < 0 ? 'FREEZING' : 'ABOVE FREEZING'}</span>
          </div>
          <div className="callout callout-moist">
            <span className="callout-label">MOISTURE</span>
            <span className="callout-value num">{cell.moisturePct.toFixed(0)} %</span>
            <span className="callout-note">{moistureNote} · WATER TABLE</span>
          </div>
          <div className="callout callout-albedo">
            <span className="callout-label">ALBEDO</span>
            <span className="callout-value num">{cell.albedo.toFixed(3)}</span>
            <span className="callout-note">{albedoNote}</span>
          </div>
          <div className="callout callout-carbon">
            <span className="callout-label">CARBON FLUX</span>
            <span className="callout-value num">{signed(cell.carbonFlux, 2)}</span>
            <span className="callout-note">{fluxNote} · {-1 <= cell.carbonFlux ? 'INDEX −1…+1' : ''}</span>
          </div>
        </div>

        <footer className="cutaway-foot">
          <div className="cutaway-foot-item">
            <span>RETICLE</span>
            <strong className="num">{coord(cell.latDeg, cell.lonDeg)}</strong>
          </div>
          <div className="cutaway-foot-item">
            <span>BIOME</span>
            <strong>{cell.biome}</strong>
          </div>
          <div className="cutaway-foot-item">
            <span>SCENARIO</span>
            <strong>{scenario.shortName}</strong>
          </div>
          <div className="cutaway-foot-item">
            <span>PRECIPITATION</span>
            <strong className="num">{cell.precipitationPct.toFixed(0)} %</strong>
          </div>
          <div className="cutaway-foot-item cutaway-foot-hint">
            <span>KEYBOARD</span>
            <strong className="num">ESC TO CLOSE</strong>
          </div>
        </footer>
      </div>
    </div>
  );
}
