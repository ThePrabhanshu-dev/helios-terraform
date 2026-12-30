import * as THREE from 'three';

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

const SPECTRAL: Array<[number, number, number, number]> = [
  // colour, weight — restrained O/B/A/F/G/K palette, no neon hues.
  [0.78, 0.86, 1.0, 0.16],
  [0.92, 0.95, 1.0, 0.28],
  [1.0, 0.98, 0.94, 0.24],
  [1.0, 0.91, 0.78, 0.18],
  [1.0, 0.83, 0.65, 0.09],
  [0.84, 0.78, 0.72, 0.05],
];

function pickSpectral(r: number): [number, number, number] {
  let acc = 0;
  for (const [cr, cg, cb, w] of SPECTRAL) {
    acc += w;
    if (r <= acc) return [cr, cg, cb];
  }
  return [0.92, 0.95, 1.0];
}

/** Restrained spectral-class starfield plus a faint Milky Way band. */
export class Starfield {
  readonly group = new THREE.Group();
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor() {
    this.group.name = 'starfield';
    const rng = makeRng(0x57a4f13);

    // Field stars.
    const count = 1500;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const u = rng() * 2 - 1;
      const phi = rng() * Math.PI * 2;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const radius = 78 + rng() * 12;
      positions[i * 3] = s * Math.cos(phi) * radius;
      positions[i * 3 + 1] = u * radius;
      positions[i * 3 + 2] = s * Math.sin(phi) * radius;
      const [cr, cg, cb] = pickSpectral(rng());
      const brightness = 0.45 + 0.55 * rng() ** 2;
      colors[i * 3] = cr * brightness;
      colors[i * 3 + 1] = cg * brightness;
      colors[i * 3 + 2] = cb * brightness;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 1.35,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(starGeo, starMat);
    stars.name = 'field-stars';
    stars.frustumCulled = false;
    this.group.add(stars);
    this.disposables.push(starGeo, starMat);

    // Faint Milky Way band: a tilted great circle with a gaussian vertical spread.
    const bandCount = 3400;
    const bandPositions = new Float32Array(bandCount * 3);
    const bandColors = new Float32Array(bandCount * 3);
    const pole = new THREE.Vector3(0.42, 0.82, 0.39).normalize();
    const basisA = new THREE.Vector3(1, 0, 0).cross(pole).normalize();
    const basisB = new THREE.Vector3().crossVectors(pole, basisA).normalize();
    const dir = new THREE.Vector3();
    for (let i = 0; i < bandCount; i += 1) {
      const theta = rng() * Math.PI * 2;
      // Approximate normal spread using the sum of three uniforms.
      const spread = (rng() + rng() + rng() - 1.5) * 0.2;
      dir.copy(basisA).multiplyScalar(Math.cos(theta)).addScaledVector(basisB, Math.sin(theta)).addScaledVector(pole, spread).normalize();
      const radius = 82 + rng() * 8;
      bandPositions[i * 3] = dir.x * radius;
      bandPositions[i * 3 + 1] = dir.y * radius;
      bandPositions[i * 3 + 2] = dir.z * radius;
      const warmth = rng();
      const brightness = 0.25 + 0.5 * rng() ** 2;
      bandColors[i * 3] = (0.62 + 0.22 * warmth) * brightness;
      bandColors[i * 3 + 1] = (0.66 + 0.12 * warmth) * brightness;
      bandColors[i * 3 + 2] = (0.76 + 0.02 * warmth) * brightness;
    }
    const bandGeo = new THREE.BufferGeometry();
    bandGeo.setAttribute('position', new THREE.BufferAttribute(bandPositions, 3));
    bandGeo.setAttribute('color', new THREE.BufferAttribute(bandColors, 3));
    const bandMat = new THREE.PointsMaterial({
      size: 1.0,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const band = new THREE.Points(bandGeo, bandMat);
    band.name = 'milky-way-band';
    band.frustumCulled = false;
    this.group.add(band);
    this.disposables.push(bandGeo, bandMat);
  }

  update(dt: number): void {
    this.group.rotation.y += dt * 0.0012;
    this.group.rotation.x = Math.sin(this.group.rotation.y * 0.4) * 0.025;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
