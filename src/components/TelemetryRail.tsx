import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { GlobalForcingParams, HistoryPoint } from '../core/types';
import { getScenario } from '../core/Scenarios';
import { useSimStore } from '../hooks/useSimulation';

function signed(value: number, digits: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

interface SparklineProps {
  history: HistoryPoint[];
  valueKey: 'tempAnomalyC' | 'co2Ppm';
  color: string;
  zeroBaseline: boolean;
  floor?: number;
}

function Sparkline({ history, valueKey, color, zeroBaseline, floor }: SparklineProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const width = Math.max(1, Math.round(canvas.clientWidth));
    const height = 56;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
    if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Hairline grid.
    ctx.strokeStyle = 'rgba(234, 230, 223, 0.09)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i += 1) {
      const y = Math.round((i / 4) * height) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const points = history.slice(-120);
    if (points.length === 0) return;
    const values = points.map((p) => p[valueKey]);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (zeroBaseline) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0.15);
    }
    if (floor !== undefined) lo = Math.min(lo, floor);
    let span = hi - lo;
    if (span < 0.2) span = 0.2;
    const pad = span * 0.14;
    lo -= pad;
    hi += pad;
    const xOf = (i: number): number => (points.length === 1 ? width / 2 : (i / (points.length - 1)) * (width - 2) + 1);
    const yOf = (v: number): number => height - 5 - ((v - lo) / (hi - lo)) * (height - 10);

    if (zeroBaseline && 0 > lo && 0 < hi) {
      const y0 = Math.round(yOf(0)) + 0.5;
      ctx.strokeStyle = 'rgba(234, 230, 223, 0.26)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.lineTo(width, y0);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Subtle area fill under the trace.
    ctx.beginPath();
    ctx.moveTo(xOf(0), height);
    for (let i = 0; i < points.length; i += 1) ctx.lineTo(xOf(i), yOf(values[i]!));
    ctx.lineTo(xOf(points.length - 1), height);
    ctx.closePath();
    ctx.fillStyle = `${color}1f`;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      const x = xOf(i);
      const y = yOf(values[i]!);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    const lx = xOf(points.length - 1);
    const ly = yOf(values[values.length - 1]!);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(lx, ly, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(7, 9, 12, 0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }, [history, valueKey, color, zeroBaseline, floor]);

  return <canvas ref={ref} className="spark-canvas" aria-hidden="true" />;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  color: string;
  onChange: (value: number) => void;
}

function SliderRow({ label, value, min, max, step, display, color, onChange }: SliderRowProps) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  const style = {
    background: `linear-gradient(90deg, ${color} 0%, ${color} ${pct}%, rgba(234, 230, 223, 0.17) ${pct}%, rgba(234, 230, 223, 0.17) 100%)`,
  } as CSSProperties;
  return (
    <label className="slider-row">
      <span className="slider-label">{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        style={style}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output className="slider-value num">{display}</output>
    </label>
  );
}

export function TelemetryRail() {
  const telemetry = useSimStore((s) => s.telemetry);
  const history = useSimStore((s) => s.history);
  const events = useSimStore((s) => s.events);
  const railOpen = useSimStore((s) => s.railOpen);
  const toggleRail = useSimStore((s) => s.toggleRail);
  const forcing = useSimStore((s) => s.forcing);
  const setForcing = useSimStore((s) => s.setForcing);
  const focusEvent = useSimStore((s) => s.focusEvent);
  const seed = useSimStore((s) => s.seed);
  const reseed = useSimStore((s) => s.reseed);
  const exportJson = useSimStore((s) => s.exportJson);
  const importJson = useSimStore((s) => s.importJson);
  const scenarioId = useSimStore((s) => s.scenarioId);
  const fileRef = useRef<HTMLInputElement>(null);

  const scenario = getScenario(scenarioId);
  const t = telemetry;
  const tempClass = t.tempAnomalyC >= 2 ? 'is-critical' : t.tempAnomalyC >= 1.5 ? 'is-warning' : 'is-nominal';

  const setForcingValue = <K extends keyof GlobalForcingParams>(key: K, value: GlobalForcingParams[K]): void => {
    setForcing(key, value);
  };

  return (
    <aside
      id="telemetry-rail"
      className={`rail ${railOpen ? 'is-open' : ''}`}
      aria-label="Planetary telemetry"
      aria-hidden={!railOpen}
    >
      <div className="rail-head">
        <div>
          <div className="rail-kicker">OBSERVATORY // LIVE BUFFER</div>
          <h2 className="rail-title">Planetary Telemetry</h2>
        </div>
        <button type="button" className="icon-btn" aria-label="Collapse telemetry rail" title="Collapse rail" onClick={toggleRail}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="m8 5 7 7-7 7" />
          </svg>
        </button>
      </div>

      <div className="rail-scroll">
        <div className="scenario-note">
          <span className="scenario-note-name">{scenario.shortName}</span>
          <span className="scenario-note-epoch num">{scenario.epochLabel}</span>
        </div>
        <p className="scenario-desc">{scenario.description}</p>

        <div className="kpi-grid">
          <div className={`kpi ${tempClass}`}>
            <div className="kpi-label">TEMP ANOMALY</div>
            <div className="kpi-value num">
              {signed(t.tempAnomalyC, 2)}
              <span className="kpi-unit">°C</span>
            </div>
            <div className="kpi-sub num">MEAN {t.globalMeanTempC.toFixed(2)} °C</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">COLUMN CO₂</div>
            <div className="kpi-value num">
              {t.co2Ppm.toFixed(0)}
              <span className="kpi-unit">ppm</span>
            </div>
            <div className="kpi-sub num">CH₄ {t.ch4Ppb.toFixed(0)} ppb</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">RADIATIVE FORCING</div>
            <div className="kpi-value num">
              {signed(t.radiativeForcingWm2, 2)}
              <span className="kpi-unit">W/m²</span>
            </div>
            <div className="kpi-sub">NET ENERGY BALANCE</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">PLANETARY ALBEDO</div>
            <div className="kpi-value num">{t.planetaryAlbedo.toFixed(3)}</div>
            <div className="kpi-sub">REFLECTIVITY</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">ICE COVER</div>
            <div className="kpi-value num">
              {t.iceCoverPct.toFixed(1)}
              <span className="kpi-unit">%</span>
            </div>
            <div className="kpi-sub">ICE AREA FRACTION</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">SEA LEVEL</div>
            <div className="kpi-value num">
              {signed(t.seaLevelAnomalyM, 2)}
              <span className="kpi-unit">m</span>
            </div>
            <div className="kpi-sub">STERIC + ICE</div>
          </div>
        </div>

        <div className="ledger" role="list" aria-label="Secondary telemetry">
          <div className="ledger-row" role="listitem">
            <span>BIOMASS INDEX</span>
            <span className="num">{t.globalBiomassIndex.toFixed(1)} / 100</span>
          </div>
          <div className="ledger-row" role="listitem">
            <span>OCEAN pH</span>
            <span className="num">{t.oceanPh.toFixed(3)}</span>
          </div>
          <div className="ledger-row" role="listitem">
            <span>ACTIVE STORMS</span>
            <span className="num">{t.activeStormCount}</span>
          </div>
          <div className="ledger-row" role="listitem">
            <span>ACTIVE FIRES</span>
            <span className="num">{t.activeFireCount}</span>
          </div>
          <div className="ledger-row" role="listitem">
            <span>FRAME TIME</span>
            <span className="num">{t.simFrameMs.toFixed(1)} ms</span>
          </div>
          <div className="ledger-row" role="listitem">
            <span>EVENT RECORDS</span>
            <span className="num">{events.length}</span>
          </div>
        </div>

        <section className="rail-section" aria-label="Rolling history">
          <div className="section-head">
            <h3>ROLLING HISTORY</h3>
            <span className="num">{history.length} / 200 YR</span>
          </div>
          <div className="spark-block">
            <div className="spark-head">
              <span>TEMP ANOMALY · °C</span>
              <span className="num" style={{ color: 'var(--sig-thermal)' }}>
                {signed(t.tempAnomalyC, 2)}
              </span>
            </div>
            <Sparkline history={history} valueKey="tempAnomalyC" color="#E2A23B" zeroBaseline />
          </div>
          <div className="spark-block">
            <div className="spark-head">
              <span>COLUMN CO₂ · PPM</span>
              <span className="num" style={{ color: 'var(--sig-cryo)' }}>
                {t.co2Ppm.toFixed(0)}
              </span>
            </div>
            <Sparkline history={history} valueKey="co2Ppm" color="#66A3CC" zeroBaseline={false} floor={280} />
          </div>
        </section>

        <section className="rail-section" aria-label="Forcing parameters">
          <div className="section-head">
            <h3>FORCING PARAMETERS</h3>
            <span>LIVE</span>
          </div>
          <div className="sliders">
            <SliderRow
              label="EMISSIONS"
              value={forcing.emissionsGtCPerYr}
              min={-10}
              max={30}
              step={0.5}
              display={`${signed(forcing.emissionsGtCPerYr, 1)} GtC`}
              color="var(--sig-thermal)"
              onChange={(v) => setForcingValue('emissionsGtCPerYr', v)}
            />
            <SliderRow
              label="SOLAR MULTIPLIER"
              value={forcing.solarMultiplier}
              min={0.9}
              max={1.1}
              step={0.005}
              display={`${forcing.solarMultiplier.toFixed(3)} ×`}
              color="var(--sig-carbon)"
              onChange={(v) => setForcingValue('solarMultiplier', v)}
            />
            <SliderRow
              label="CLOUD ALBEDO BIAS"
              value={forcing.cloudAlbedoBias}
              min={-0.15}
              max={0.15}
              step={0.01}
              display={signed(forcing.cloudAlbedoBias, 2)}
              color="var(--sig-cryo)"
              onChange={(v) => setForcingValue('cloudAlbedoBias', v)}
            />
            <SliderRow
              label="OCEAN HEAT UPTAKE"
              value={forcing.oceanHeatUptake}
              min={0.2}
              max={1}
              step={0.05}
              display={`${forcing.oceanHeatUptake.toFixed(2)} τ`}
              color="var(--sig-biosphere)"
              onChange={(v) => setForcingValue('oceanHeatUptake', v)}
            />
          </div>
          <p className="rail-hint">Throttled setting · the next annual sub-step applies every value.</p>
        </section>

        <section className="rail-section" aria-label="Event log">
          <div className="section-head">
            <h3>EVENT LOG</h3>
            <span>{events.length} RECORDS</span>
          </div>
          <ul className="event-list">
            {events.slice(0, 14).map((ev) => (
              <li key={ev.id}>
                <button
                  type="button"
                  className="event-row"
                  data-severity={ev.severity}
                  title="Focus the reticle on this event"
                  onClick={() => focusEvent(ev)}
                >
                  <span className="event-dot" aria-hidden="true" />
                  <span className="event-year num">{ev.year.toFixed(1)}</span>
                  <span className="event-label">{ev.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="rail-section archive" aria-label="State archive">
          <div className="section-head">
            <h3>STATE ARCHIVE</h3>
            <span className="num">SEED {seed}</span>
          </div>
          <div className="archive-actions">
            <button type="button" className="rail-btn" title="Generate a new deterministic planet with the current scenario" onClick={reseed}>
              RESEED
            </button>
            <button type="button" className="rail-btn" title="Download telemetry, history and events as JSON" onClick={exportJson}>
              EXPORT JSON
            </button>
            <button type="button" className="rail-btn" title="Validate and import a HELIOS JSON state" onClick={() => fileRef.current?.click()}>
              IMPORT JSON
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importJson(file);
              }}
            />
          </div>
        </section>
      </div>
    </aside>
  );
}
