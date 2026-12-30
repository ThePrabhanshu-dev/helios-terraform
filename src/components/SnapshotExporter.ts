import type { GlobalTelemetry } from '../core/types';

export interface SnapshotMeta {
  layerLabel: string;
  scenarioName: string;
  telemetry: GlobalTelemetry;
  seed: number;
}

const FOOTER_H = 128; // 64 CSS px at 2x
const CANVAS_W = 1600;

/** Composite the latest WebGL frame with a 64px-anchored telemetry footer. */
export function composeSnapshot(
  source: HTMLCanvasElement,
  meta: SnapshotMeta,
): { canvas: HTMLCanvasElement; filename: string } {
  const srcW = Math.max(1, source.width);
  const srcH = Math.max(1, source.height);
  const imageH = Math.round((CANVAS_W * srcH) / srcW);
  const totalH = imageH + FOOTER_H;
  const out = document.createElement('canvas');
  out.width = CANVAS_W;
  out.height = totalH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable for snapshot export');

  ctx.fillStyle = '#07090C';
  ctx.fillRect(0, 0, CANVAS_W, totalH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, CANVAS_W, imageH);

  // Corner alignment reticles.
  const m = 26;
  const r = 22;
  ctx.strokeStyle = 'rgba(234, 230, 223, 0.62)';
  ctx.lineWidth = 2;
  const corners: Array<[number, number, number, number]> = [
    [m, m, 1, 1],
    [CANVAS_W - m, m, -1, 1],
    [m, imageH - m, 1, -1],
    [CANVAS_W - m, imageH - m, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x + sx * r, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * r);
    ctx.stroke();
  }

  // Top-left instrument caption.
  ctx.fillStyle = 'rgba(7, 9, 12, 0.62)';
  ctx.fillRect(m + 12, m + 12, 430, 74);
  ctx.strokeStyle = 'rgba(234, 230, 223, 0.2)';
  ctx.lineWidth = 1;
  ctx.strokeRect(m + 12.5, m + 12.5, 430, 74);
  ctx.fillStyle = '#EAE6DF';
  ctx.font = '600 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('HELIOS // TERRAFORM', m + 28, m + 43);
  ctx.fillStyle = 'rgba(234, 230, 223, 0.66)';
  ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(`OPTICAL LAYER · ${meta.layerLabel.toUpperCase()} · SEED ${meta.seed}`, m + 28, m + 67);

  // Footer band.
  const fy = imageH;
  ctx.fillStyle = '#0B0E12';
  ctx.fillRect(0, fy, CANVAS_W, FOOTER_H);
  ctx.strokeStyle = 'rgba(234, 230, 223, 0.24)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, fy + 0.5);
  ctx.lineTo(CANVAS_W, fy + 0.5);
  ctx.stroke();

  const t = meta.telemetry;
  const items: Array<[string, string]> = [
    ['YEAR', t.year.toFixed(1)],
    ['TEMP ANOMALY', `${t.tempAnomalyC >= 0 ? '+' : ''}${t.tempAnomalyC.toFixed(2)} C`],
    ['COLUMN CO2', `${t.co2Ppm.toFixed(0)} PPM`],
    ['RADIATIVE FORCING', `${t.radiativeForcingWm2 >= 0 ? '+' : ''}${t.radiativeForcingWm2.toFixed(2)} W/m2`],
    ['PLANETARY ALBEDO', t.planetaryAlbedo.toFixed(3)],
    ['ICE COVER', `${t.iceCoverPct.toFixed(1)} %`],
  ];
  const colW = CANVAS_W / items.length;
  for (let i = 0; i < items.length; i += 1) {
    const [label, value] = items[i]!;
    const x = i * colW + 28;
    ctx.fillStyle = 'rgba(234, 230, 223, 0.48)';
    ctx.font = '500 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(label, x, fy + 40);
    ctx.fillStyle = '#EAE6DF';
    ctx.font = '600 24px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(value, x, fy + 78);
    if (i > 0) {
      ctx.strokeStyle = 'rgba(234, 230, 223, 0.12)';
      ctx.beginPath();
      ctx.moveTo(i * colW + 0.5, fy + 22);
      ctx.lineTo(i * colW + 0.5, fy + 106);
      ctx.stroke();
    }
  }
  ctx.fillStyle = 'rgba(234, 230, 223, 0.42)';
  ctx.font = '500 12px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(meta.scenarioName.toUpperCase(), 28, fy + 108);
  ctx.textAlign = 'right';
  ctx.fillText('HELIOS // TERRAFORM · PLANETARY CLIMATE INSTRUMENT', CANVAS_W - 28, fy + 108);
  ctx.textAlign = 'left';

  const layerSlug = meta.layerLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const filename = `helios-yr${Math.floor(t.year)}-${layerSlug}.png`;
  return { canvas: out, filename };
}

/** Build and download the framed PNG postcard. Returns the filename. */
export function downloadSnapshot(source: HTMLCanvasElement, meta: SnapshotMeta): string {
  const { canvas, filename } = composeSnapshot(source, meta);
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  return filename;
}
