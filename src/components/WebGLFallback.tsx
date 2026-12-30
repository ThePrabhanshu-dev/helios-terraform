import { useEffect, useRef } from 'react';
import { GRID_H, GRID_W, LayerMode, clamp, latLonToCell, smoothstep } from '../core/types';
import type { BrushTool } from '../core/types';
import { audioEngine } from '../core/AudioEngine';
import { BRUSH_LABEL, engine, useSimStore } from '../hooks/useSimulation';

const TOOL_RING: Record<BrushTool, string> = {
  inspect: '#EAE6DF',
  reforest: '#6FA37F',
  dac: '#66A3CC',
  ice_seed: '#9CC9E8',
  solar_mirror: '#D8D2C4',
  urbanize: '#E2A23B',
  wildfire: '#E04A2A',
  cyclone: '#E2A23B',
  volcano: '#C28A5B',
};

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function setPixel(data: Uint8ClampedArray, j: number, r: number, g: number, b: number): void {
  data[j] = r;
  data[j + 1] = g;
  data[j + 2] = b;
  data[j + 3] = 255;
}

/** CPU colour mapper for the equirectangular fallback; reads the same engine buffers as the GLSL path. */
function writePixel(data: Uint8ClampedArray, j: number, layer: LayerMode, i: number): void {
  const buf = engine.buffers;
  const elev = buf.elevation[i]!;
  const temp = buf.temperature[i]!;
  const moisture = buf.moisture[i]!;
  const ice = buf.ice[i]!;
  const veg = buf.vegetation[i]!;
  const pop = buf.population[i]!;
  const precip = buf.precipitation[i]!;
  const storm = buf.stormEnergy[i]!;
  const fire = buf.fire[i]!;
  const carbon = buf.carbonFlux[i]!;
  const wind = Math.hypot(buf.windU[i]!, buf.windV[i]!);
  const isOcean = elev <= 0;
  let r = 0;
  let g = 0;
  let b = 0;

  if (layer === LayerMode.Natural) {
    if (isOcean) {
      const shelf = smoothstep(0.14, 0, -elev);
      r = mix(4, 12, shelf);
      g = mix(16, 62, shelf);
      b = mix(31, 76, shelf);
    } else {
      r = mix(75, 28, smoothstep(0.3, 0.82, veg));
      g = mix(107, 74, smoothstep(0.3, 0.82, veg));
      b = mix(53, 43, smoothstep(0.3, 0.82, veg));
      const arid = (1 - smoothstep(0.12, 0.48, moisture)) * (1 - smoothstep(0.15, 0.6, veg));
      r = mix(r, 160, arid);
      g = mix(g, 120, arid);
      b = mix(b, 72, arid);
      r = mix(r, 100, smoothstep(0.46, 0.72, elev) * 0.75);
      g = mix(g, 94, smoothstep(0.46, 0.72, elev) * 0.75);
      b = mix(b, 86, smoothstep(0.46, 0.72, elev) * 0.75);
      r += pop * 14;
      g += pop * 11;
      b += pop * 8;
    }
    r = mix(r, 211, smoothstep(0.16, 0.74, ice));
    g = mix(g, 224, smoothstep(0.16, 0.74, ice));
    b = mix(b, 234, smoothstep(0.16, 0.74, ice));
    r = mix(r, 232, clamp(fire * 0.85, 0, 1));
    g = mix(g, 78, clamp(fire * 0.85, 0, 1));
    b = mix(b, 20, clamp(fire * 0.85, 0, 1));
  } else if (layer === LayerMode.Thermal) {
    const t = clamp((temp + 40) / 82, 0, 1);
    if (t < 0.5) {
      r = mix(33, 27, t * 2);
      g = mix(43, 29, t * 2);
      b = mix(122, 32, t * 2);
    } else {
      r = mix(27, 245, (t - 0.5) * 2);
      g = mix(29, 76, (t - 0.5) * 2);
      b = mix(32, 26, (t - 0.5) * 2);
    }
    if (Math.abs(temp) < 0.85) {
      r = 234;
      g = 242;
      b = 252;
    }
  } else if (layer === LayerMode.Wind) {
    if (isOcean) {
      r = mix(8, 14, smoothstep(-1, 0, elev));
      g = mix(14, 22, smoothstep(-1, 0, elev));
      b = mix(20, 27, smoothstep(-1, 0, elev));
    } else {
      r = mix(15, 66, smoothstep(0, 0.82, elev));
      g = mix(19, 70, smoothstep(0, 0.82, elev));
      b = mix(22, 72, smoothstep(0, 0.82, elev));
    }
    const lift = 0.7 + 0.5 * wind;
    r *= lift;
    g *= lift;
    b *= lift;
  } else if (layer === LayerMode.Precipitation) {
    r = mix(8, 17, smoothstep(-1, 0, elev));
    g = mix(15, 28, smoothstep(-1, 0, elev));
    b = mix(19, 33, smoothstep(-1, 0, elev));
    const p = smoothstep(0.14, 0.82, precip);
    const pr = precip > 0.55 ? 219 : 40;
    const pg = precip > 0.55 ? 242 : 107;
    const pb = precip > 0.55 ? 250 : 135;
    r = mix(r, pr, p * 0.94);
    g = mix(g, pg, p * 0.94);
    b = mix(b, pb, p * 0.94);
    const eye = smoothstep(0.45, 0.96, storm) * 0.9;
    r = mix(r, 242, eye);
    g = mix(g, 148, eye);
    b = mix(b, 46, eye);
  } else if (layer === LayerMode.Biosphere) {
    if (isOcean) {
      const shelf = smoothstep(0.2, 0, -elev);
      r = mix(7, 10, shelf);
      g = mix(15, 36, shelf);
      b = mix(21, 44, shelf);
    } else {
      r = mix(145, 82, smoothstep(0.06, 0.4, veg));
      g = mix(130, 97, smoothstep(0.06, 0.4, veg));
      b = mix(99, 51, smoothstep(0.06, 0.4, veg));
      r = mix(r, 19, smoothstep(0.4, 0.86, veg));
      g = mix(g, 110, smoothstep(0.4, 0.86, veg));
      b = mix(b, 69, smoothstep(0.4, 0.86, veg));
      const iceMix = smoothstep(0.3, 0.85, ice) * 0.8;
      r = mix(r, 220, iceMix);
      g = mix(g, 228, iceMix);
      b = mix(b, 232, iceMix);
      const burn = clamp(fire * 0.86, 0, 0.9);
      r = mix(r, 17, burn);
      g = mix(g, 14, burn);
      b = mix(b, 12, burn);
    }
  } else if (layer === LayerMode.Topography) {
    if (isOcean) {
      const t = smoothstep(-1, 0, elev);
      r = mix(5, 9, t);
      g = mix(13, 48, t);
      b = mix(28, 65, t);
    } else {
      r = mix(31, 92, smoothstep(0, 0.16, elev));
      g = mix(84, 112, smoothstep(0, 0.16, elev));
      b = mix(54, 54, smoothstep(0, 0.16, elev));
      r = mix(r, 163, smoothstep(0.16, 0.38, elev));
      g = mix(g, 138, smoothstep(0.16, 0.38, elev));
      b = mix(b, 79, smoothstep(0.16, 0.38, elev));
      r = mix(r, 176, smoothstep(0.38, 0.62, elev));
      g = mix(g, 168, smoothstep(0.38, 0.62, elev));
      b = mix(b, 158, smoothstep(0.38, 0.62, elev));
      r = mix(r, 240, smoothstep(0.72, 0.95, elev));
      g = mix(g, 238, smoothstep(0.72, 0.95, elev));
      b = mix(b, 232, smoothstep(0.72, 0.95, elev));
    }
    const line = Math.abs((((elev + 10) % 0.1) + 0.1) % 0.1 - 0.05) < 0.012 ? 0.4 : 0;
    r = mix(r, 240, line);
    g = mix(g, 236, line);
    b = mix(b, 224, line);
  } else {
    r = 37;
    g = 40;
    b = 42;
    const sink = smoothstep(0.015, 0.42, -carbon);
    const emit = smoothstep(0.015, 0.42, carbon);
    r = mix(r, 46, sink);
    g = mix(g, 168, sink);
    b = mix(b, 107, sink);
    r = mix(r, 235, emit);
    g = mix(g, 66, emit);
    b = mix(b, 31, emit);
  }
  setPixel(data, j, r, g, b);
}

/**
 * CPU-rendered equirectangular map shown when WebGL2 is unavailable or the context is lost.
 * It remains interactive: pointer hover updates the reticle and the active brush still mutates the engine.
 */
export function WebGLFallback() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef({ x: 0, y: 0, w: 1, h: 1 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const off = document.createElement('canvas');
    off.width = GRID_W;
    off.height = GRID_H;
    const offCtx = off.getContext('2d');
    if (!offCtx) return;
    const image = offCtx.createImageData(GRID_W, GRID_H);
    const data = image.data;

    const draw = (): void => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, '#0c1016');
      bg.addColorStop(1, '#07090c');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const state = useSimStore.getState();
      const layer = state.layer;

      // Apple-style pixel loop over the real simulation lattice.
      for (let i = 0; i < GRID_W * GRID_H; i += 1) writePixel(data, i * 4, layer, i);
      offCtx.putImageData(image, 0, 0);

      // Map occupies the full width when landscape, with a 2:1 equirectangular aspect.
      const mapW = width;
      const mapH = Math.min(height, width / 2);
      const mapX = 0;
      const mapY = Math.max(0, (height - mapH) / 2);
      mapRef.current = { x: mapX, y: mapY, w: mapW, h: mapH };
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(off, 0, 0, GRID_W, GRID_H, mapX, mapY, mapW, mapH);

      // Graticule.
      ctx.strokeStyle = 'rgba(234, 230, 223, 0.10)';
      ctx.lineWidth = 1;
      for (let lon = -150; lon <= 150; lon += 30) {
        const x = mapX + ((lon + 180) / 360) * mapW;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, mapY);
        ctx.lineTo(Math.round(x) + 0.5, mapY + mapH);
        ctx.stroke();
      }
      for (let lat = -60; lat <= 60; lat += 30) {
        const y = mapY + ((90 - lat) / 180) * mapH;
        ctx.beginPath();
        ctx.moveTo(mapX, Math.round(y) + 0.5);
        ctx.lineTo(mapX + mapW, Math.round(y) + 0.5);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(234, 230, 223, 0.22)';
      ctx.strokeRect(mapX + 0.5, mapY + 0.5, mapW - 1, mapH - 1);

      // Reticle + geodesic brush ring.
      const cell = state.inspector;
      const rx = mapX + ((cell.lonDeg + 180) / 360) * mapW;
      const ry = mapY + ((90 - cell.latDeg) / 180) * mapH;
      const colour = TOOL_RING[state.brush];
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.4;
      const ringDeg = state.brush === 'inspect' ? 1.8 : ({ S: 8, M: 16, L: 28 } as const)[state.radiusClass];
      const ringPx = (ringDeg / 360) * mapW;
      if (state.brush !== 'inspect') {
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.ellipse(rx, ry, ringPx, Math.max(2, (ringDeg / 180) * mapH), 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.moveTo(rx - 7, ry);
      ctx.lineTo(rx + 7, ry);
      ctx.moveTo(rx, ry - 7);
      ctx.lineTo(rx, ry + 7);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.stroke();

      // Corner captions.
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = 'rgba(234, 230, 223, 0.72)';
      ctx.fillText(`CPU RASTER · ${GRID_W}×${GRID_H} · ${state.layer}`, mapX + 12, mapY + 20);
      ctx.textAlign = 'right';
      ctx.fillText('EQUIRECTANGULAR FALLBACK', mapX + mapW - 12, mapY + 20);
      ctx.textAlign = 'left';
    };

    const interval = window.setInterval(draw, 110);
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    draw();

    return () => {
      window.clearInterval(interval);
      ro.disconnect();
    };
  }, []);

  const geoFromEvent = (clientX: number, clientY: number): { lat: number; lon: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const m = mapRef.current;
    if (x < m.x || x > m.x + m.w || y < m.y || y > m.y + m.h) return null;
    return {
      lat: 90 - ((y - m.y) / m.h) * 180,
      lon: ((x - m.x) / m.w) * 360 - 180,
    };
  };

  return (
    <div className="fallback">
      <canvas
        ref={canvasRef}
        className="fallback-canvas"
        aria-label="2D equirectangular fallback map. Click to inspect or paint with the active brush."
        onPointerMove={(e) => {
          const geo = geoFromEvent(e.clientX, e.clientY);
          if (!geo) return;
          const { gx, gy } = latLonToCell(geo.lat, geo.lon);
          useSimStore.getState().hoverCell(gx, gy);
        }}
        onClick={(e) => {
          const geo = geoFromEvent(e.clientX, e.clientY);
          if (!geo) return;
          const store = useSimStore.getState();
          const { gx, gy } = latLonToCell(geo.lat, geo.lon);
          if (store.brush === 'inspect') {
            store.selectCell(gx, gy);
            audioEngine.playClick('layer');
            return;
          }
          const radius = ({ S: 8, M: 16, L: 28 } as const)[store.radiusClass];
          if (engine.applyBrush(store.brush, geo.lat, geo.lon, radius, store.intensity)) {
            store.selectCell(gx, gy);
            audioEngine.playClick('brush');
            store.toastNow(`INTERVENTION · ${BRUSH_LABEL[store.brush]} · GX ${String(gx).padStart(3, '0')} / GY ${String(gy).padStart(2, '0')}`);
          }
        }}
      />
      <div className="fallback-banner" role="status">
        <div className="fallback-kicker">RENDERER NOTICE</div>
        <div className="fallback-title">WEBGL2 UNAVAILABLE · 2D EQUIRECTANGULAR FALLBACK</div>
        <p>
          WebGL2 could not start, or its context was lost. This CPU raster reads the same simulation buffers at 10 Hz.
          Hover to track, click to inspect, or paint with the active brush directly on the map.
        </p>
      </div>
    </div>
  );
}
