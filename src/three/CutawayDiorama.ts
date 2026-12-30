import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GRID_H, GRID_W, clamp } from '../core/types';
import type { SurfaceCellTelemetry } from '../core/types';
import type { SimulationEngine } from '../core/SimulationEngine';

interface CloudNode {
  mesh: THREE.Mesh;
  baseX: number;
  phase: number;
  speed: number;
}

interface SmokeNode {
  points: THREE.Points;
  base: Float32Array;
  phase: number;
}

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

function biomeCapColor(biome: string): number {
  switch (biome) {
    case 'Ocean':
      return 0x52646a;
    case 'Sea Ice':
      return 0x6d7f86;
    case 'Ice Sheet':
      return 0xdce6ec;
    case 'Active Wildfire':
      return 0x3b2a1f;
    case 'Urban Corridor':
      return 0x6d675c;
    case 'Arid Desert':
      return 0xc19a62;
    case 'Scrubland':
      return 0x999165;
    case 'Grassland':
      return 0x7d965b;
    case 'Savanna':
      return 0x9c9756;
    case 'Boreal Forest':
      return 0x4f6b49;
    case 'Temperate Forest':
      return 0x41663f;
    case 'Temperate Rainforest':
      return 0x2f6040;
    case 'Tropical Rainforest':
      return 0x2c6b45;
    case 'Alpine Rock':
      return 0x8a8174;
    case 'Polar Tundra':
      return 0x8b8c7d;
    default:
      return 0x657552;
  }
}

/**
 * Isolated 3D geological / ecological cross-section block for the inspected cell.
 * All strata, vegetation, water, urban massing and smoke derive from engine buffers.
 */
export class CutawayDiorama {
  private readonly container: HTMLElement;
  private readonly engine: SimulationEngine;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly content = new THREE.Group();
  private readonly resizeObserver: ResizeObserver;
  private readonly edgeMaterial: THREE.LineBasicMaterial;

  private cloudNodes: CloudNode[] = [];
  private smoke: SmokeNode | null = null;
  private waterMesh: THREE.Mesh | null = null;
  private waterBaseY = 0;
  private fitFactor = 1;
  private rafId = 0;
  private running = true;
  private lastAt = 0;
  private elapsed = 0;

  constructor(container: HTMLElement, engine: SimulationEngine) {
    this.container = container;
    this.engine = engine;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x0b0e12, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('aria-label', '3D cutaway diorama of the selected surface cell');
    container.appendChild(renderer.domElement);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    const initialAspect = w / h;
    this.fitFactor = clamp(1.08 / initialAspect, 1, 2.4);
    this.camera = new THREE.PerspectiveCamera(34, initialAspect, 0.1, 80);
    this.camera.position.set(4.2 * this.fitFactor, 2.85 * this.fitFactor, 5.4 * this.fitFactor);
    renderer.setSize(w, h, false);

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.target.set(0, 0.08, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 4.1;
    this.controls.maxDistance = 12 * this.fitFactor;
    this.controls.minPolarAngle = 0.3;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.autoRotate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.controls.autoRotateSpeed = 0.62;
    this.controls.update();

    this.scene.add(this.content);
    this.edgeMaterial = new THREE.LineBasicMaterial({ color: 0x090b0e, transparent: true, opacity: 0.65 });

    const hemi = new THREE.HemisphereLight(0xd4e2ff, 0x2d2216, 1.15);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff1dd, 2.5);
    key.position.set(4.5, 7.5, 6.0);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x9fb6d8, 0.45);
    fill.position.set(-5.0, 2.0, -4.0);
    this.scene.add(fill);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.lastAt = performance.now();
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  // ---------------------------------------------------------------------------
  // Build from the inspected cell
  // ---------------------------------------------------------------------------

  build(cell: SurfaceCellTelemetry): void {
    this.clearContent();
    this.cloudNodes = [];
    this.smoke = null;
    this.waterMesh = null;

    const b = this.engine.buffers;
    const idx = clamp(cell.gy, 0, GRID_H - 1) * GRID_W + (((cell.gx % GRID_W) + GRID_W) % GRID_W);
    const fire = b.fire[idx] ?? 0;
    const storm = b.stormEnergy[idx] ?? 0;
    const isOcean = cell.isOcean;
    const ice = clamp(cell.icePct / 100, 0, 1);
    const moisture = clamp(cell.moisturePct / 100, 0, 1);
    const precip = clamp(cell.precipitationPct / 100, 0, 1);
    const veg = clamp(cell.vegetationPct / 100, 0, 1);
    const elev = cell.elevationM / 8500;
    const depth = clamp(-elev, 0, 1);
    const pop = cell.population;
    const rng = makeRng((cell.gx + 1) * 7919 + (cell.gy + 1) * 104729 + 17);

    const gap = 0.012;

    // 1. Bedrock and sedimentary strata.
    const bottom = -2.0;
    const strata: Array<[number, number, number, number, number]> = [
      // top, bottom, width, depth, colour
      [-1.32, bottom, 3.2, 1.9, 0x27221f],
      [-1.08, -1.32, 3.17, 1.87, 0x3b312b],
      [-0.92, -1.08, 3.14, 1.84, 0x6b5640],
      [-0.78, -0.92, 3.12, 1.82, 0x866a4c],
      [-0.63, -0.78, 3.1, 1.8, 0x705843],
      [-0.48, -0.63, 3.08, 1.78, 0x8c7354],
    ];
    for (const [top, bot, w, d, colour] of strata) {
      this.addLayer(w, top - bot - gap, d, 0, (top + bot) / 2, 0, this.standard(colour, 0.88, 0.04));
    }
    this.addLayer(3.32, 0.08, 2.0, 0, bottom - 0.045, 0, this.standard(0x0b0e12, 0.7, 0.2));

    // 2. Aquifer / water table and surface cap geometry.
    const aquiferBottom = -0.48;
    let aquiferTop: number;
    let capBottom: number;
    let capTop: number;
    let landSurface = 0;
    let seabedTop = 0;
    const waterTop = 0.34;

    if (isOcean) {
      seabedTop = -0.08 - depth * 0.1;
      capBottom = seabedTop - 0.14;
      aquiferTop = capBottom;
      capTop = seabedTop;
      const aquiferH = Math.max(0.1, aquiferTop - aquiferBottom - gap);
      this.addLayer(3.04, aquiferH, 1.74, 0, aquiferBottom + aquiferH / 2 + gap / 2, 0, this.waterMaterial(0x3d7ea2, 0.58));
      this.addLayer(3.06, 0.14 - gap, 1.76, 0, (capBottom + capTop) / 2, 0, this.standard(0x566468, 0.86, 0.03));

      const waterH = Math.max(0.12, waterTop - seabedTop);
      const water = this.addLayer(
        3.02,
        waterH,
        1.72,
        0,
        seabedTop + waterH / 2,
        0,
        this.waterMaterial(0x2f7894, 0.62),
        false,
      );
      this.waterMesh = water;
      this.waterBaseY = water.position.y;
    } else {
      landSurface = 0.42 + clamp(elev, 0, 1) * 0.9;
      const waterTable = aquiferBottom + gap + 0.08 + moisture * 0.34;
      aquiferTop = waterTable;
      capBottom = waterTable;
      capTop = landSurface;
      const aquiferH = Math.max(0.06, aquiferTop - aquiferBottom - gap);
      this.addLayer(3.04, aquiferH, 1.74, 0, aquiferBottom + aquiferH / 2 + gap / 2, 0, this.waterMaterial(0x3d7ea2, 0.56));

      const soilTop = new THREE.Color(biomeCapColor(cell.biome));
      const soilMat = this.standard(soilTop.getHex(), 0.92, 0.02);
      if (fire > 0.08 || cell.biome === 'Active Wildfire') {
        soilMat.emissive = new THREE.Color(0x8a2a08);
        soilMat.emissiveIntensity = 0.55 + 0.45 * Math.sin(1.0);
      }
      const soilH = Math.max(0.12, capTop - capBottom - gap);
      this.addLayer(3.06, soilH, 1.76, 0, capBottom + gap / 2 + soilH / 2, 0, soilMat);
    }

    // 3. Ice cap / snow overlay.
    if (ice > 0.08) {
      const iceH = 0.035 + ice * 0.085;
      const baseY = isOcean ? waterTop : landSurface;
      this.addLayer(
        3.07,
        iceH,
        1.77,
        0,
        baseY + iceH / 2,
        0,
        this.standard(0xe0e9ef, 0.62, 0.02),
      );
    }

    // 4. Instanced forest / canopy.
    if (!isOcean) {
      const surfaceY = landSurface;
      const treeCount = Math.round(clamp(veg * (1 - 0.62 * pop) * 18, 0, 18));
      if (treeCount > 0) {
        const canopyGeo = new THREE.ConeGeometry(0.078, 0.28, 7);
        const trunkGeo = new THREE.CylinderGeometry(0.017, 0.022, 0.13, 6);
        const canopyMat = this.standard(0x2e6b42, 0.9, 0.0);
        canopyMat.color.lerp(new THREE.Color(0x5b7d48), clamp(1 - moisture, 0, 1) * 0.55);
        const trunkMat = this.standard(0x4c3827, 0.95, 0.0);
        const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
        const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < treeCount; i += 1) {
          const x = -1.26 + rng() * 2.52;
          const z = -0.62 + rng() * 1.24;
          const scale = (0.7 + rng() * 0.55) * (0.62 + 0.52 * veg);
          const yaw = rng() * Math.PI * 2;
          dummy.position.set(x, surfaceY + 0.13 * scale * 0.5, z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(scale, scale, scale);
          dummy.updateMatrix();
          trunks.setMatrixAt(i, dummy.matrix);
          dummy.position.set(x, surfaceY + 0.13 * scale + 0.14 * scale, z);
          dummy.updateMatrix();
          canopies.setMatrixAt(i, dummy.matrix);
        }
        canopies.instanceMatrix.needsUpdate = true;
        trunks.instanceMatrix.needsUpdate = true;
        this.content.add(trunks, canopies);
      }

      // 5. Urban massing.
      const buildingCount = Math.round(clamp(pop * 12, 0, 12));
      if (buildingCount > 0) {
        const massMat = this.standard(0x8c8578, 0.55, 0.28);
        massMat.emissive = new THREE.Color(0x4a3418);
        massMat.emissiveIntensity = 0.35;
        const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 1, 0.12), massMat, buildingCount);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < buildingCount; i += 1) {
          const x = -1.05 + rng() * 2.1;
          const z = -0.55 + rng() * 1.1;
          const height = (0.1 + rng() * 0.34) * (0.55 + 0.6 * pop);
          dummy.position.set(x, surfaceY + height / 2, z);
          dummy.rotation.set(0, rng() * 0.3, 0);
          dummy.scale.set(0.75 + rng() * 0.55, height, 0.75 + rng() * 0.45);
          dummy.updateMatrix();
          boxes.setMatrixAt(i, dummy.matrix);
        }
        boxes.instanceMatrix.needsUpdate = true;
        this.content.add(boxes);
      }
    }

    // 6. Smoke / embers over active fire.
    if (fire > 0.08 || cell.biome === 'Active Wildfire') {
      const count = 26;
      const base = new Float32Array(count * 3);
      const positions = new Float32Array(count * 3);
      const baseY = isOcean ? seabedTop : landSurface;
      const intensity = Math.max(fire, 0.35);
      for (let k = 0; k < count; k += 1) {
        const t = k / count;
        base[k * 3] = -0.35 + rng() * 0.9 + t * 0.25;
        base[k * 3 + 1] = baseY + 0.05 + t * 0.95;
        base[k * 3 + 2] = -0.2 + rng() * 0.4;
      }
      positions.set(base);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        color: 0xe87832,
        size: 0.065 + 0.03 * intensity,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      this.content.add(points);
      this.smoke = { points, base, phase: rng() * 6 };
    }

    // 7. Suspended cloud deck.
    const cloudCount = 6;
    const cloudGeo = new THREE.IcosahedronGeometry(0.34, 1);
    const cloudColour = new THREE.Color().setRGB(0.86 - 0.25 * precip, 0.88 - 0.24 * precip, 0.9 - 0.2 * precip);
    const cloudMat = new THREE.MeshStandardMaterial({
      color: cloudColour,
      roughness: 1,
      metalness: 0,
      transparent: true,
      opacity: clamp(0.3 + moisture * 0.32 + storm * 0.2, 0.25, 0.8),
      depthWrite: false,
      flatShading: true,
    });
    for (let i = 0; i < cloudCount; i += 1) {
      const mesh = new THREE.Mesh(cloudGeo, cloudMat);
      const baseX = -1.5 + (i / (cloudCount - 1)) * 3.0 + (rng() - 0.5) * 0.3;
      const y = 1.86 + rng() * 0.24 + storm * 0.25;
      mesh.position.set(baseX, y, -0.28 + rng() * 0.5);
      mesh.scale.set(0.85 + rng() * 0.55, 0.24 + rng() * 0.08, 0.58 + rng() * 0.3);
      mesh.rotation.y = rng() * Math.PI;
      this.content.add(mesh);
      this.cloudNodes.push({ mesh, baseX, phase: rng() * 6.283, speed: 0.28 + rng() * 0.3 });
    }
  }

  private standard(colour: number, roughness: number, metalness: number): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color: colour, roughness, metalness });
  }

  private waterMaterial(colour: number, opacity: number): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: colour,
      roughness: 0.14,
      metalness: 0.08,
      transparent: true,
      opacity,
      depthWrite: false,
      emissive: new THREE.Color(0x071a25),
      emissiveIntensity: 0.65,
    });
  }

  private addLayer(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    edges = true,
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(w, Math.max(0.01, h), d);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    if (edges) {
      const edgeGeo = new THREE.EdgesGeometry(geo, 20);
      const lines = new THREE.LineSegments(edgeGeo, this.edgeMaterial);
      mesh.add(lines);
    }
    this.content.add(mesh);
    return mesh;
  }

  private clearContent(): void {
    this.content.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) for (const m of mat) m.dispose();
      else if (mat) mat.dispose();
    });
    this.content.clear();
  }

  // ---------------------------------------------------------------------------
  // Loop and lifecycle
  // ---------------------------------------------------------------------------

  private loop(timestamp: number): void {
    if (!this.running) return;
    this.rafId = requestAnimationFrame((t) => this.loop(t));
    const dt = clamp((timestamp - this.lastAt) / 1000, 0, 0.1);
    this.lastAt = timestamp;
    this.elapsed += dt;
    this.controls.update(dt);

    for (const c of this.cloudNodes) {
      c.mesh.position.x = c.baseX + Math.sin(this.elapsed * c.speed + c.phase) * 0.3;
      c.mesh.position.y += Math.sin(this.elapsed * 0.7 + c.phase) * 0.0006;
    }
    if (this.waterMesh) {
      this.waterMesh.position.y = this.waterBaseY + Math.sin(this.elapsed * 1.15) * 0.012;
    }
    if (this.smoke) {
      const attr = this.smoke.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const base = this.smoke.base;
      const count = base.length / 3;
      for (let k = 0; k < count; k += 1) {
        const t = k / count;
        const rise = ((this.elapsed * 0.11 + t) % 1) * 0.55;
        arr[k * 3] = base[k * 3]! + Math.sin(this.elapsed * 1.1 + k * 0.7) * 0.1 + rise * 0.5;
        arr[k * 3 + 1] = base[k * 3 + 1]! + rise * 0.7;
        arr[k * 3 + 2] = base[k * 3 + 2]! + Math.cos(this.elapsed * 0.9 + k) * 0.08;
      }
      attr.needsUpdate = true;
      (this.smoke.points.material as THREE.PointsMaterial).opacity = 0.45 + 0.3 * Math.sin(this.elapsed * 2.1 + this.smoke.phase);
    }

    this.renderer.render(this.scene, this.camera);
  }

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
  }

  resetCamera(): void {
    this.camera.position.set(4.2 * this.fitFactor, 2.85 * this.fitFactor, 5.4 * this.fitFactor);
    this.controls.target.set(0, 0.08, 0);
    this.controls.update();
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.clearContent();
    this.edgeMaterial.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    const el = this.renderer.domElement;
    if (el.parentElement === this.container) this.container.removeChild(el);
  }
}
