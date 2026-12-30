import { isScenarioId } from '../core/Scenarios';
import { LAYER_META, SCENARIO_OPTIONS, useSimStore } from '../hooks/useSimulation';
import { LayerMode } from '../core/types';

function Icon({ name }: { name: 'audio' | 'snap' | 'share' | 'rail' }) {
  const common = {
    width: 15,
    height: 15,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (name === 'audio') {
    return (
      <svg {...common}>
        <path d="M4 9v6h4l5 4V5L8 9H4Z" />
        <path d="M16.5 8.5a5 5 0 0 1 0 7" />
        <path d="M19 6a8.5 8.5 0 0 1 0 12" />
      </svg>
    );
  }
  if (name === 'snap') {
    return (
      <svg {...common}>
        <path d="M4 8h3l1.5-2h7L17 8h3v11H4V8Z" />
        <circle cx="12" cy="13" r="3.4" />
      </svg>
    );
  }
  if (name === 'share') {
    return (
      <svg {...common}>
        <circle cx="6" cy="12" r="2.2" />
        <circle cx="17" cy="6" r="2.2" />
        <circle cx="17" cy="18" r="2.2" />
        <path d="m8 11 7-4M8 13l7 4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1" />
      <path d="M15 4.5v15M8 9h4M8 12h4M8 15h2.5" />
    </svg>
  );
}

export function TopBar() {
  const layer = useSimStore((s) => s.layer);
  const setLayer = useSimStore((s) => s.setLayer);
  const scenarioId = useSimStore((s) => s.scenarioId);
  const setScenario = useSimStore((s) => s.setScenario);
  const audioOn = useSimStore((s) => s.audioOn);
  const toggleAudio = useSimStore((s) => s.toggleAudio);
  const snapshot = useSimStore((s) => s.snapshot);
  const share = useSimStore((s) => s.share);
  const railOpen = useSimStore((s) => s.railOpen);
  const toggleRail = useSimStore((s) => s.toggleRail);
  const playing = useSimStore((s) => s.playing);

  return (
    <header className="topbar" role="banner">
      <div className="brand-block">
        <div className="brand-mark" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
            <circle cx="13" cy="13" r="8.2" stroke="currentColor" strokeWidth="1.3" />
            <path d="M13 2.5v4M13 19.5v4M2.5 13h4M19.5 13h4" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="13" cy="13" r="2.2" fill="var(--sig-thermal)" />
          </svg>
        </div>
        <div className="brand-text">
          <div className="brand-name">
            HELIOS <span className="brand-slash">//</span> TERRAFORM
          </div>
          <div className="brand-sub">PLANETARY CLIMATE INSTRUMENT</div>
        </div>
        <span
          className={`status-dot ${playing ? 'is-live' : 'is-hold'}`}
          role="status"
          aria-label={playing ? 'Simulation running' : 'Simulation paused'}
          title={playing ? 'SIMULATION RUNNING' : 'SIMULATION PAUSED'}
        />
      </div>

      <label className="scenario-picker">
        <span className="sr-only">Scenario preset</span>
        <select
          id="scenario-select"
          aria-label="Scenario preset"
          value={scenarioId}
          onChange={(e) => {
            if (isScenarioId(e.target.value)) setScenario(e.target.value);
          }}
        >
          {SCENARIO_OPTIONS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <span className="picker-caret" aria-hidden="true">
          ▾
        </span>
      </label>

      <nav className="layers" role="tablist" aria-label="Optical layer">
        {LAYER_META.map((l, i) => (
          <button
            key={l.mode}
            type="button"
            role="tab"
            aria-selected={layer === l.mode}
            aria-label={`${l.label} layer — ${l.description}`}
            title={`${i + 1} · ${l.label} — ${l.description}`}
            className={`layer-tab ${layer === l.mode ? 'is-active' : ''}`}
            data-layer={l.mode}
            onClick={() => setLayer(l.mode as LayerMode)}
          >
            <span className="layer-index num">{i + 1}</span>
            <span className="layer-code">{l.code}</span>
          </button>
        ))}
      </nav>

      <div className="top-actions">
        <button
          type="button"
          className={`tb-btn ${audioOn ? 'is-on' : ''}`}
          aria-pressed={audioOn}
          aria-label={audioOn ? 'Mute procedural audio' : 'Enable procedural audio'}
          title={`${audioOn ? 'Mute' : 'Enable'} procedural audio (M)`}
          onClick={toggleAudio}
        >
          <Icon name="audio" />
          <span className="tb-label">{audioOn ? 'MUTE' : 'AUDIO'}</span>
        </button>
        <button type="button" className="tb-btn" aria-label="Export PNG snapshot" title="Export annotated PNG snapshot (S)" onClick={snapshot}>
          <Icon name="snap" />
          <span className="tb-label">SNAP</span>
        </button>
        <button type="button" className="tb-btn" aria-label="Copy state link" title="Copy deterministic state link" onClick={share}>
          <Icon name="share" />
          <span className="tb-label">SHARE</span>
        </button>
        <button
          type="button"
          className={`tb-btn ${railOpen ? 'is-on' : ''}`}
          aria-pressed={railOpen}
          aria-controls="telemetry-rail"
          aria-expanded={railOpen}
          aria-label={railOpen ? 'Collapse telemetry rail' : 'Expand telemetry rail'}
          title={railOpen ? 'Collapse telemetry rail' : 'Expand telemetry rail'}
          onClick={toggleRail}
        >
          <Icon name="rail" />
          <span className="tb-label">RAIL</span>
        </button>
      </div>
    </header>
  );
}
