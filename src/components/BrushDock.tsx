import type { CSSProperties } from 'react';
import { BRUSH_META, useSimStore } from '../hooks/useSimulation';
import { RADIUS_DEG, clamp } from '../core/types';
import type { BrushTool, RadiusClass } from '../core/types';

function BrushIcon({ tool }: { tool: BrushTool }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (tool) {
    case 'inspect':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="6.5" />
          <path d="M12 2.8v4M12 17.2v4M2.8 12h4M17.2 12h4" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" />
        </svg>
      );
    case 'reforest':
      return (
        <svg {...common}>
          <path d="m12 3 5.5 8.5h-3.2L18 18H6l3.7-6.5H6.5L12 3Z" />
          <path d="M12 18v3.4" />
        </svg>
      );
    case 'dac':
      return (
        <svg {...common}>
          <rect x="4" y="5" width="7" height="6" />
          <rect x="13" y="5" width="7" height="6" />
          <rect x="4" y="13" width="7" height="6" />
          <rect x="13" y="13" width="7" height="6" />
          <path d="M8.5 20v2M17.5 20v2" />
        </svg>
      );
    case 'ice_seed':
      return (
        <svg {...common}>
          <path d="M12 2.5v19M4 7.2l16 9.6M20 7.2 4 16.8" />
          <path d="m9.5 4 2.5 2 2.5-2M9.5 20l2.5-2 2.5 2" />
        </svg>
      );
    case 'solar_mirror':
      return (
        <svg {...common}>
          <path d="m12 4 6 8-6 8-6-8 6-8Z" />
          <path d="M12 1.5v2.5M12 20v2.5M3.5 12H6M18 12h2.5" />
        </svg>
      );
    case 'urbanize':
      return (
        <svg {...common}>
          <path d="M4 20V9h6v11M10 20V4h7v16M17 20v-7h3v7M2.5 20h19" />
          <path d="M12.5 7.5h2M12.5 11h2M12.5 14.5h2" />
        </svg>
      );
    case 'wildfire':
      return (
        <svg {...common}>
          <path d="M12 21c3.6 0 6.2-2.6 6.2-6.1 0-3.3-2.2-5.3-3.3-8.5-1.9 1.4-2.7 3-2.5 5.2-1-.8-1.6-2.1-1.8-3.8C8.2 9.6 5.8 12 5.8 15.1 5.8 18.5 8.4 21 12 21Z" />
          <path d="M12 21c1.5 0 2.6-1.2 2.6-2.7 0-1.7-1.3-2.5-2.4-4.1-1.1 1.6-2.7 2.5-2.7 4.2 0 1.5 1.1 2.6 2.5 2.6Z" />
        </svg>
      );
    case 'cyclone':
      return (
        <svg {...common}>
          <path d="M12 12c1.8-3.6 5.8-4.3 8-2.3M12 12c3.6 1.8 4.3 5.8 2.3 8M12 12c-1.8 3.6-5.8 4.3-8 2.3M12 12c-3.6-1.8-4.3-5.8-2.3-8" />
          <circle cx="12" cy="12" r="1.7" />
        </svg>
      );
    case 'volcano':
      return (
        <svg {...common}>
          <path d="M3.5 20 9 10h6l5.5 10h-17Z" />
          <path d="M9.5 10c.4-2.8 1.2-4.4 2.5-5.2 1.4.9 2.2 2.4 2.5 5.2" />
          <path d="M12 2.8c1.4 1 1.9 2 1.6 3.3M15.8 4.2c.8.8 1 1.7.7 2.6" />
        </svg>
      );
  }
}

const RADII: Array<{ key: RadiusClass; label: string }> = [
  { key: 'S', label: 'S' },
  { key: 'M', label: 'M' },
  { key: 'L', label: 'L' },
];

export function BrushDock() {
  const brush = useSimStore((s) => s.brush);
  const setBrush = useSimStore((s) => s.setBrush);
  const radiusClass = useSimStore((s) => s.radiusClass);
  const setRadiusClass = useSimStore((s) => s.setRadiusClass);
  const intensity = useSimStore((s) => s.intensity);
  const setIntensity = useSimStore((s) => s.setIntensity);
  const undoDepth = useSimStore((s) => s.undoDepth);
  const undo = useSimStore((s) => s.undo);
  const clearMarkers = useSimStore((s) => s.clearMarkers);

  const pct = ((intensity - 0.2) / 0.8) * 100;
  const sliderStyle = {
    background: `linear-gradient(90deg, var(--sig-biosphere) 0%, var(--sig-biosphere) ${pct}%, rgba(234, 230, 223, 0.17) ${pct}%, rgba(234, 230, 223, 0.17) 100%)`,
  } as CSSProperties;

  return (
    <section className="dock-section brushes" aria-label="Intervention brushes">
      <div className="brush-list" role="group" aria-label="Brush selector">
        {BRUSH_META.map((b) => (
          <button
            key={b.tool}
            type="button"
            className={`brush-btn ${brush === b.tool ? 'is-active' : ''}`}
            aria-pressed={brush === b.tool}
            aria-label={`${b.label} — ${b.blurb}. Shortcut ${b.shortcut}`}
            title={`${b.label} — ${b.blurb} (${b.shortcut})`}
            data-brush={b.tool}
            onClick={() => setBrush(b.tool)}
          >
            <span className="brush-icon">
              <BrushIcon tool={b.tool} />
            </span>
            <span className="brush-name">{b.label}</span>
            <span className="brush-key num">{b.shortcut}</span>
          </button>
        ))}
      </div>

      <div className="brush-controls">
        <div className="radius-group" role="group" aria-label="Brush radius">
          {RADII.map((r) => (
            <button
              key={r.key}
              type="button"
              className={`mini-btn num ${radiusClass === r.key ? 'is-active' : ''}`}
              aria-pressed={radiusClass === r.key}
              aria-label={`${r.key} radius, ${RADIUS_DEG[r.key]} degrees`}
              title={`${r.key} radius · ${RADIUS_DEG[r.key]}°`}
              onClick={() => setRadiusClass(r.key)}
            >
              {r.label}
              <span className="radius-deg">{RADIUS_DEG[r.key]}°</span>
            </button>
          ))}
        </div>

        <label className="brush-power">
          <span className="brush-power-label">
            POWER <span className="num">{Math.round(clamp(intensity, 0.2, 1) * 100)}%</span>
          </span>
          <input
            type="range"
            aria-label="Brush intensity"
            min={0.2}
            max={1}
            step={0.05}
            value={intensity}
            style={sliderStyle}
            onChange={(e) => setIntensity(Number(e.target.value))}
          />
        </label>

        <div className="brush-actions">
          <button
            type="button"
            className="mini-btn action-btn"
            disabled={undoDepth === 0}
            title={undoDepth === 0 ? 'No intervention to undo' : `Undo last intervention (${undoDepth} in stack)`}
            aria-label="Undo last intervention"
            onClick={undo}
          >
            UNDO{undoDepth > 0 ? ` ${undoDepth}` : ''}
          </button>
          <button type="button" className="mini-btn action-btn" title="Clear all markers, DAC arrays, mirrors and seeded hazards" aria-label="Clear all markers" onClick={clearMarkers}>
            CLEAR
          </button>
        </div>
      </div>
    </section>
  );
}
