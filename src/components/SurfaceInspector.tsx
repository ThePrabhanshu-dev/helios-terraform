import { useSimStore } from '../hooks/useSimulation';

function signed(value: number, digits: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

function coord(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(1)}°${ns} · ${Math.abs(lon).toFixed(1)}°${ew}`;
}

export function SurfaceInspector() {
  const cell = useSimStore((s) => s.inspector);
  const locked = useSimStore((s) => s.inspectorLocked);
  const openCutaway = useSimStore((s) => s.openCutaway);
  const unlockInspector = useSimStore((s) => s.unlockInspector);

  const fluxClass = cell.carbonFlux < -0.02 ? 'is-sink' : cell.carbonFlux > 0.02 ? 'is-source' : '';

  return (
    <section className={`inspector ${locked ? 'is-locked' : ''}`} aria-label="Surface reticle telemetry">
      <div className="inspector-head">
        <div className="inspector-kicker">
          <span className={`lock-dot ${locked ? 'is-locked' : ''}`} aria-hidden="true" />
          <span>RETICLE // {locked ? 'LOCKED' : 'TRACKING'}</span>
        </div>
        {locked ? (
          <button type="button" className="text-btn" onClick={unlockInspector} title="Release the reticle (Esc)">
            RELEASE
          </button>
        ) : (
          <span className="inspector-hint">HOVER</span>
        )}
      </div>

      <div className="inspector-coords num" data-testid="reticle-coords">
        {coord(cell.latDeg, cell.lonDeg)}
      </div>
      <div className="inspector-biome" data-testid="reticle-biome">
        {cell.biome}
        <span className="inspector-cell num">
          GX {String(cell.gx).padStart(3, '0')} · GY {String(cell.gy).padStart(2, '0')}
        </span>
      </div>

      <dl className="inspector-grid">
        <div>
          <dt>ELEVATION</dt>
          <dd className="num">{cell.elevationM >= 0 ? '+' : '−'}{Math.abs(Math.round(cell.elevationM)).toLocaleString('en-US')} m</dd>
        </div>
        <div>
          <dt>TEMPERATURE</dt>
          <dd className="num">{signed(cell.temperatureC, 1)} °C</dd>
        </div>
        <div>
          <dt>MOISTURE</dt>
          <dd className="num">{cell.moisturePct.toFixed(0)} %</dd>
        </div>
        <div>
          <dt>WIND VECTOR</dt>
          <dd className="num wind-dd">
            <svg
              className="wind-arrow"
              width="12"
              height="12"
              viewBox="0 0 12 12"
              style={{ transform: `rotate(${cell.windBearingDeg.toFixed(0)}deg)` }}
              aria-hidden="true"
            >
              <path d="M6 1.2 9.2 9.6 6 7.9 2.8 9.6Z" fill="currentColor" />
            </svg>
            {cell.windSpeedKmh.toFixed(0)} km/h
          </dd>
        </div>
        <div>
          <dt>CARBON FLUX</dt>
          <dd className={`num ${fluxClass}`}>{signed(cell.carbonFlux, 2)}</dd>
        </div>
        <div>
          <dt>ALBEDO</dt>
          <dd className="num">{cell.albedo.toFixed(3)}</dd>
        </div>
        <div>
          <dt>NDVI BIOMASS</dt>
          <dd className="num">{cell.vegetationPct.toFixed(0)} %</dd>
        </div>
        <div>
          <dt>CRYOSPHERE</dt>
          <dd className="num">{cell.icePct.toFixed(0)} %</dd>
        </div>
      </dl>

      <button
        type="button"
        className="cutaway-btn"
        aria-label={`Open 3D cutaway for ${cell.biome}`}
        onClick={openCutaway}
      >
        <span className="cutaway-glyph" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
            <path d="M3 8.5 12 4l9 4.5v8L12 21l-9-4.5v-8Z" />
            <path d="M3 8.5 12 13l9-4.5M12 13v8" />
          </svg>
        </span>
        <span className="cutaway-text">
          <span className="cutaway-title">OPEN 3D CUTAWAY</span>
          <span className="cutaway-sub">GEOLOGY · WATER · CANOPY</span>
        </span>
        <span className="cutaway-arrow" aria-hidden="true">
          ↗
        </span>
      </button>
    </section>
  );
}
