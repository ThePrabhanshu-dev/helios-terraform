import { CELL_COUNT, CELL_AREA_WEIGHT, GRID_H, GRID_W, clamp } from './types';

/** Mulberry32 — small, fast, fully deterministic 32-bit PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Seeded 3D value noise on a shuffled permutation lattice. */
export class Noise3D {
  private readonly perm: Uint8Array;

  constructor(seed: number) {
    const rng = mulberry32(seed);
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) base[i] = i;
    for (let i = 255; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = base[i]!;
      base[i] = base[j]!;
      base[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i += 1) this.perm[i] = base[i & 255]!;
  }

  private lattice(ix: number, iy: number, iz: number): number {
    const p = this.perm;
    const a = p[ix & 255]!;
    const b = p[(a + iy) & 255]!;
    const c = p[(b + iz) & 255]!;
    return c / 127.5 - 1;
  }

  noise(x: number, y: number, z: number): number {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const z0 = Math.floor(z);
    const fx = x - x0;
    const fy = y - y0;
    const fz = z - z0;
    const u = fade(fx);
    const v = fade(fy);
    const w = fade(fz);
    const n000 = this.lattice(x0, y0, z0);
    const n100 = this.lattice(x0 + 1, y0, z0);
    const n010 = this.lattice(x0, y0 + 1, z0);
    const n110 = this.lattice(x0 + 1, y0 + 1, z0);
    const n001 = this.lattice(x0, y0, z0 + 1);
    const n101 = this.lattice(x0 + 1, y0, z0 + 1);
    const n011 = this.lattice(x0, y0 + 1, z0 + 1);
    const n111 = this.lattice(x0 + 1, y0 + 1, z0 + 1);
    const x00 = n000 + (n100 - n000) * u;
    const x10 = n010 + (n110 - n010) * u;
    const x01 = n001 + (n101 - n001) * u;
    const x11 = n011 + (n111 - n011) * u;
    const y0v = x00 + (x10 - x00) * v;
    const y1v = x01 + (x11 - x01) * v;
    return y0v + (y1v - y0v) * w;
  }

  fbm(x: number, y: number, z: number, octaves: number, lacunarity = 2.04, gain = 0.5): number {
    let amplitude = 1;
    let frequency = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o += 1) {
      sum += amplitude * this.noise(x * frequency, y * frequency, z * frequency);
      norm += amplitude;
      amplitude *= gain;
      frequency *= lacunarity;
    }
    return sum / norm;
  }
}

export interface GeneratedWorld {
  seed: number;
  elevation: Float32Array;
  /** Low-frequency fertility signal used to warm-start coastal population clusters. */
  fertility: Float32Array;
  oceanFraction: number;
  maxElevation: number;
}

interface Plate {
  x: number;
  y: number;
  z: number;
}

const worldCache = new Map<number, GeneratedWorld>();

/**
 * Deterministic procedural planet:
 *  1. 3D domain-warped 6-octave fBm on the sphere (no longitude seam).
 *  2. Ridged multifractal uplift along Voronoi tectonic plate boundaries.
 *  3. Binary search of the sea level so 68–72% of area-weighted surface is ocean.
 */
export function generateWorld(seed: number): GeneratedWorld {
  const cached = worldCache.get(seed);
  if (cached) return cached;

  const noise = new Noise3D(seed);
  const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const plates: Plate[] = [];
  for (let i = 0; i < 18; i += 1) {
    const u = rng() * 2 - 1;
    const phi = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    plates.push({ x: s * Math.cos(phi), y: u, z: s * Math.sin(phi) });
  }

  const raw = new Float32Array(CELL_COUNT);
  const fertility = new Float32Array(CELL_COUNT);
  const elevation = new Float32Array(CELL_COUNT);

  const warp = 0.52;
  const baseFreq = 1.32;

  for (let gy = 0; gy < GRID_H; gy += 1) {
    const lat = ((gy + 0.5) / GRID_H) * Math.PI - Math.PI * 0.5;
    const cl = Math.cos(lat);
    const sy = Math.sin(lat);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      const lon = (gx / GRID_W) * Math.PI * 2 - Math.PI;
      const sx = cl * Math.cos(lon);
      const sz = cl * Math.sin(lon);

      // Domain warp: two chained vector warps keep coastlines irregular at all scales.
      const wx = sx + warp * noise.fbm(sx * 1.15 + 3.1, sy * 1.15 + 1.7, sz * 1.15 + 5.3, 3);
      const wy = sy + warp * noise.fbm(sx * 1.15 + 8.4, sy * 1.15 + 6.2, sz * 1.15 + 2.9, 3);
      const wz = sz + warp * noise.fbm(sx * 1.15 + 4.7, sy * 1.15 + 9.6, sz * 1.15 + 7.1, 3);

      const continent = noise.fbm(wx * baseFreq + 11.3, wy * baseFreq + 4.1, wz * baseFreq + 17.9, 6, 2.04, 0.5);

      // Voronoi F2 - F1 for tectonic plate boundaries.
      let nearest = 1e9;
      let second = 1e9;
      for (let p = 0; p < plates.length; p += 1) {
        const pl = plates[p]!;
        const dx = sx - pl.x;
        const dy = sy - pl.y;
        const dz = sz - pl.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < nearest) {
          second = nearest;
          nearest = d;
        } else if (d < second) {
          second = d;
        }
      }
      const edge = Math.sqrt(second) - Math.sqrt(nearest);
      const boundary = 1 - clamp(edge / 0.24, 0, 1);
      const ridgeSignal = noise.fbm(wx * 2.65 + 21.7, wy * 2.65 + 13.4, wz * 2.65 + 8.8, 4, 2.04, 0.5);
      const ridged = (1 - Math.abs(ridgeSignal)) ** 2.1;
      const uplift = boundary * boundary * ridged * 0.56;

      // A second, sparse orogeny belt adds young mountain chains away from plate seams.
      const orogen = Math.max(0, noise.fbm(sx * 2.2 + 31.2, sy * 2.2 + 7.7, sz * 2.2 + 19.4, 3) - 0.12) * 0.33;
      raw[gy * GRID_W + gx] = continent * 0.82 + uplift + orogen;

      fertility[gy * GRID_W + gx] = 0.5 + 0.5 * noise.fbm(wx * 3.1 + 42.1, wy * 3.1 + 12.3, wz * 3.1 + 6.5, 3);
    }
  }

  // Binary search a sea-level offset for a 70% area-weighted ocean.
  const targetLandFraction = 0.30;
  let lo = -1.4;
  let hi = 1.4;
  for (let iter = 0; iter < 34; iter += 1) {
    const mid = (lo + hi) * 0.5;
    let land = 0;
    let total = 0;
    for (let gy = 0; gy < GRID_H; gy += 1) {
      const w = CELL_AREA_WEIGHT[gy]!;
      const row = gy * GRID_W;
      for (let gx = 0; gx < GRID_W; gx += 1) {
        if (raw[row + gx]! > mid) land += w;
        total += w;
      }
    }
    if (land / total > targetLandFraction) lo = mid;
    else hi = mid;
  }
  const seaOffset = (lo + hi) * 0.5;

  let minOcean = 0;
  let maxLand = 1e-6;
  let landCount = 0;
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const v = raw[i]! - seaOffset;
    raw[i] = v;
    if (v < 0) minOcean = Math.min(minOcean, v);
    else {
      maxLand = Math.max(maxLand, v);
      landCount += 1;
    }
  }

  const invLand = 1 / Math.max(1e-6, maxLand);
  const invOcean = 1 / Math.max(1e-6, -minOcean);
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const v = raw[i]!;
    if (v >= 0) {
      elevation[i] = clamp((v * invLand) ** 0.82, 0, 1);
    } else {
      elevation[i] = -clamp((-v * invOcean) ** 0.72, 0, 1) * 0.94;
    }
  }
  // Exact zero is impossible to represent after normalisation; nudge the coast cells.
  let maxElevation = 0;
  for (let i = 0; i < CELL_COUNT; i += 1) maxElevation = Math.max(maxElevation, elevation[i]!);

  const world: GeneratedWorld = {
    seed,
    elevation,
    fertility,
    oceanFraction: 1 - landCount / CELL_COUNT,
    maxElevation,
  };
  worldCache.set(seed, world);
  if (worldCache.size > 8) {
    const oldest = worldCache.keys().next().value;
    if (typeof oldest === 'number') worldCache.delete(oldest);
  }
  return world;
}
