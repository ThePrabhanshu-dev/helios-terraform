import * as THREE from 'three';
import { GRID_H, GRID_W, LayerMode, clamp } from '../core/types';
import type { SimulationEngine } from '../core/SimulationEngine';

const PARTICLE_COUNT = 2400;
const TRAIL_POINTS = 5;
const SEGMENTS_PER_PARTICLE = TRAIL_POINTS - 1;
const VERTEX_COUNT = PARTICLE_COUNT * SEGMENTS_PER_PARTICLE * 2;

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * GPU buffer-attribute animated wind streamline field.
 * 2,400 pre-allocated polyline trails; zero per-frame object allocation.
 */
export class WindParticles {
  readonly lines: THREE.LineSegments;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.LineBasicMaterial;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly trail: Float32Array;
  private readonly lat: Float32Array;
  private readonly lon: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly rng = makeRng(0x3a7f11c9);

  constructor() {
    this.positions = new Float32Array(VERTEX_COUNT * 3);
    this.colors = new Float32Array(VERTEX_COUNT * 3);
    this.trail = new Float32Array(PARTICLE_COUNT * TRAIL_POINTS * 3);
    this.lat = new Float32Array(PARTICLE_COUNT);
    this.lon = new Float32Array(PARTICLE_COUNT);
    this.age = new Float32Array(PARTICLE_COUNT);
    this.life = new Float32Array(PARTICLE_COUNT);

    this.geometry = new THREE.BufferGeometry();
    const positionAttr = new THREE.BufferAttribute(this.positions, 3);
    positionAttr.setUsage(THREE.DynamicDrawUsage);
    const colorAttr = new THREE.BufferAttribute(this.colors, 3);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', positionAttr);
    this.geometry.setAttribute('color', colorAttr);

    this.material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.lines = new THREE.LineSegments(this.geometry, this.material);
    this.lines.name = 'wind-streamlines';
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 1.5;
    for (let p = 0; p < PARTICLE_COUNT; p += 1) this.spawn(p, true);
    this.writeBuffers();
  }

  setLayer(layer: LayerMode): void {
    if (layer === LayerMode.Wind) {
      this.material.opacity = 0.86;
      this.material.blending = THREE.AdditiveBlending;
    } else if (layer === LayerMode.Natural) {
      this.material.opacity = 0.075;
    } else if (layer === LayerMode.Precipitation) {
      this.material.opacity = 0.26;
    } else {
      this.material.opacity = 0.095;
    }
    this.material.needsUpdate = true;
  }

  private spawn(p: number, initial: boolean): void {
    const lat = (Math.asin(this.rng() * 2 - 1) * 180) / Math.PI * 0.94;
    const lon = this.rng() * 360 - 180;
    this.lat[p] = lat;
    this.lon[p] = lon;
    this.age[p] = initial ? this.rng() * 10 : 0;
    this.life[p] = 5 + this.rng() * 9;
    if (initial) this.fillTrail(p, lat, lon);
  }

  private fillTrail(p: number, latDeg: number, lonDeg: number): void {
    const latRad = (latDeg * Math.PI) / 180;
    const lonRad = (lonDeg * Math.PI) / 180;
    const c = Math.cos(latRad);
    const x = -Math.cos(lonRad) * c * 1.014;
    const y = Math.sin(latRad) * 1.014;
    const z = Math.sin(lonRad) * c * 1.014;
    const base = p * TRAIL_POINTS * 3;
    for (let k = 0; k < TRAIL_POINTS; k += 1) {
      this.trail[base + k * 3] = x;
      this.trail[base + k * 3 + 1] = y;
      this.trail[base + k * 3 + 2] = z;
    }
  }

  update(dtSeconds: number, engine: SimulationEngine): void {
    const dt = clamp(dtSeconds, 0, 0.05);
    const b = engine.buffers;
    const buffs = b;
    for (let p = 0; p < PARTICLE_COUNT; p += 1) {
      let age = this.age[p]! + dt;
      if (age >= this.life[p]!) {
        this.spawn(p, false);
        age = 0;
      }
      this.age[p] = age;

      let latDeg = this.lat[p]!;
      let lonDeg = this.lon[p]!;
      const gy = clamp(Math.floor(((latDeg + 90) / 180) * GRID_H), 0, GRID_H - 1);
      const gx = ((Math.floor(((lonDeg + 180) / 360) * GRID_W) % GRID_W) + GRID_W) % GRID_W;
      const idx = gy * GRID_W + gx;
      const u = buffs.windU[idx]!;
      const v = buffs.windV[idx]!;
      const elev = buffs.elevation[idx]!;
      const storm = buffs.stormEnergy[idx]!;
      const speedNorm = clamp(Math.hypot(u, v), 0, 1);
      const rate = 18 + 24 * speedNorm + 16 * storm;
      const cosLat = Math.max(0.25, Math.cos((latDeg * Math.PI) / 180));
      // Weak turbulent mixing keeps trails from piling up in convergence bands.
      latDeg += (v * rate * 0.7 + (this.rng() - 0.5) * 5.0) * dt;
      lonDeg += (u * rate * dt) / cosLat;
      if (lonDeg > 180) lonDeg -= 360;
      if (lonDeg < -180) lonDeg += 360;
      if (latDeg > 86 || latDeg < -86) {
        this.spawn(p, false);
        latDeg = this.lat[p]!;
        lonDeg = this.lon[p]!;
        continue;
      }
      this.lat[p] = latDeg;
      this.lon[p] = lonDeg;

      const latRad = (latDeg * Math.PI) / 180;
      const lonRad = (lonDeg * Math.PI) / 180;
      const cl = Math.cos(latRad);
      const radius = 1.011 + Math.max(0, elev) * 0.038 + 0.003;
      const x = -Math.cos(lonRad) * cl * radius;
      const y = Math.sin(latRad) * radius;
      const z = Math.sin(lonRad) * cl * radius;

      const base = p * TRAIL_POINTS * 3;
      for (let k = TRAIL_POINTS - 1; k > 0; k -= 1) {
        const dst = base + k * 3;
        const src = base + (k - 1) * 3;
        this.trail[dst] = this.trail[src]!;
        this.trail[dst + 1] = this.trail[src + 1]!;
        this.trail[dst + 2] = this.trail[src + 2]!;
      }
      this.trail[base] = x;
      this.trail[base + 1] = y;
      this.trail[base + 2] = z;

      const speedTint = clamp((speedNorm - 0.28) / 0.68 + storm * 0.3, 0, 1);
      const cr = 0.72 + (1.0 - 0.72) * speedTint;
      const cg = 0.86 + (0.62 - 0.86) * speedTint;
      const cb = 1.0 + (0.24 - 1.0) * speedTint;
      const dim = speedTint > 0.6 ? 0.95 : 0.8;

      for (let k = 0; k < SEGMENTS_PER_PARTICLE; k += 1) {
        const vertex = (p * SEGMENTS_PER_PARTICLE + k) * 2;
        const pi = vertex * 3;
        const pa = base + k * 3;
        const pb = base + (k + 1) * 3;
        this.positions[pi] = this.trail[pa]!;
        this.positions[pi + 1] = this.trail[pa + 1]!;
        this.positions[pi + 2] = this.trail[pa + 2]!;
        this.positions[pi + 3] = this.trail[pb]!;
        this.positions[pi + 4] = this.trail[pb + 1]!;
        this.positions[pi + 5] = this.trail[pb + 2]!;

        const fadeA = dim * (1 - k / TRAIL_POINTS);
        const fadeB = dim * (1 - (k + 1) / TRAIL_POINTS);
        this.colors[pi] = cr * fadeA;
        this.colors[pi + 1] = cg * fadeA;
        this.colors[pi + 2] = cb * fadeA;
        this.colors[pi + 3] = cr * fadeB;
        this.colors[pi + 4] = cg * fadeB;
        this.colors[pi + 5] = cb * fadeB;
      }
    }
    const posAttr = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  private writeBuffers(): void {
    const posAttr = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
