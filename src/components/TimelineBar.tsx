import { useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { getScenario } from '../core/Scenarios';
import { clamp } from '../core/types';
import { useSimStore } from '../hooks/useSimulation';

const SPEEDS = [1, 5, 20] as const;

export function TimelineBar() {
  const year = useSimStore((s) => s.telemetry.year);
  const scenarioId = useSimStore((s) => s.scenarioId);
  const playing = useSimStore((s) => s.playing);
  const speed = useSimStore((s) => s.speed);
  const togglePlay = useSimStore((s) => s.togglePlay);
  const setSpeed = useSimStore((s) => s.setSpeed);
  const stepYear = useSimStore((s) => s.stepYear);
  const seekYear = useSimStore((s) => s.seekYear);
  const resetScenario = useSimStore((s) => s.resetScenario);

  const [scrubYear, setScrubYear] = useState<number | null>(null);
  const scrubRef = useRef<number | null>(null);

  const scenario = getScenario(scenarioId);
  const minYear = scenario.year;
  const maxYear = Math.max(2300, scenario.year + 200);
  const displayYear = clamp(scrubYear ?? year, minYear, maxYear);
  const integerYear = Math.round(displayYear);
  const pct = ((displayYear - minYear) / (maxYear - minYear)) * 100;
  const trackStyle = {
    background: `linear-gradient(90deg, var(--sig-cryo) 0%, var(--sig-cryo) ${pct}%, rgba(234, 230, 223, 0.18) ${pct}%, rgba(234, 230, 223, 0.18) 100%)`,
  } as CSSProperties;

  const commitScrub = (): void => {
    const value = scrubRef.current;
    if (value === null) return;
    scrubRef.current = null;
    setScrubYear(null);
    const target = Math.round(clamp(value, minYear, maxYear));
    if (Math.abs(target - year) >= 0.5) seekYear(target);
  };

  return (
    <section className="dock-section timeline" aria-label="Simulation timeline">
      <button
        type="button"
        className={`tl-btn tl-play ${playing ? 'is-playing' : ''}`}
        aria-label={playing ? 'Pause simulation' : 'Run simulation'}
        aria-pressed={playing}
        title={`${playing ? 'Pause' : 'Run'} simulation (Space)`}
        onClick={togglePlay}
      >
        {playing ? (
          <svg width="12" height="13" viewBox="0 0 12 13" aria-hidden="true">
            <rect x="1" y="1" width="3.4" height="11" fill="currentColor" />
            <rect x="7.6" y="1" width="3.4" height="11" fill="currentColor" />
          </svg>
        ) : (
          <svg width="12" height="13" viewBox="0 0 12 13" aria-hidden="true">
            <path d="M1.5 1 11 6.5 1.5 12V1Z" fill="currentColor" />
          </svg>
        )}
        <span>{playing ? 'PAUSE' : 'RUN'}</span>
      </button>

      <div className="speed-group" role="group" aria-label="Simulation speed">
        {SPEEDS.map((v) => (
          <button
            key={v}
            type="button"
            className={`tl-btn speed-btn num ${speed === v ? 'is-active' : ''}`}
            aria-pressed={speed === v}
            aria-label={`${v} times speed`}
            title={`${v}× simulation speed`}
            onClick={() => setSpeed(v)}
          >
            {v}×
          </button>
        ))}
      </div>

      <button type="button" className="tl-btn tl-step num" aria-label="Advance one year" title="Advance exactly one simulated year" onClick={stepYear}>
        +1 YR
      </button>
      <button type="button" className="tl-btn tl-reset" aria-label="Reset scenario to start epoch" title="Reset scenario to its start epoch" onClick={resetScenario}>
        RESET
      </button>

      <div className="epoch">
        <span className="epoch-label">SIM EPOCH</span>
        <span className="epoch-value num" data-testid="sim-year">
          {displayYear.toFixed(1)}
        </span>
      </div>

      <div className="timeline-scrub">
        <input
          type="range"
          aria-label="Seek simulation year"
          aria-valuetext={`Year ${displayYear.toFixed(1)}`}
          min={minYear}
          max={maxYear}
          step={1}
          value={integerYear}
          style={trackStyle}
          title={`Seek year ${minYear}–${maxYear} — resets the scenario and fast-forwards`}
          onChange={(e) => {
            const v = Number(e.target.value);
            scrubRef.current = v;
            setScrubYear(v);
          }}
          onPointerUp={commitScrub}
          onTouchEnd={commitScrub}
          onKeyUp={(e) => {
            if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') {
              commitScrub();
            }
          }}
          onBlur={commitScrub}
        />
        <div className="scrub-range num" aria-hidden="true">
          <span>{minYear}</span>
          <span>{maxYear}</span>
        </div>
      </div>
    </section>
  );
}
