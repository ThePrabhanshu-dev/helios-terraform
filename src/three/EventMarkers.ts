import * as THREE from 'three';
import { GRID_H, GRID_W, clamp, latLonToSphere } from '../core/types';
import type { BrushMarker, BrushTool } from '../core/types';
import type { SimulationEngine } from '../core/SimulationEngine';

const RING_SEGMENTS = 72;
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);

const TOOL_COLORS: Record<BrushTool, string> = {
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

interface PulseItem {
  obj: THREE.Object3D;
  baseScale: number;
  phase: number;
  speed: number;
}

interface PlumeItem {
  points: THREE.Points;
  base: Float32Array;
  phase: number;
}

/** Projected geodesic brush reticle plus 3D telemetry pins for every placed intervention. */
export class EventMarkers {
  readonly group = new THREE.Group();
  private readonly reticleGroup = new THREE.Group();
  private readonly reticleMaterial: THREE.LineBasicMaterial;
  private readonly reticleOuterMaterial: THREE.LineBasicMaterial;
  private readonly reticlePositions: Float32Array;
  private readonly reticleOuterPositions: Float32Array;
  private readonly markerRoot = new THREE.Group();
  private readonly pulses: PulseItem[] = [];
  private readonly plumes: PlumeItem[] = [];
  private readonly spinning: THREE.Object3D[] = [];
  private readonly reticleGeometry: THREE.BufferGeometry;
  private readonly reticleOuterGeometry: THREE.BufferGeometry;
  private builtVersion = -1;

  constructor() {
    this.group.name = 'event-markers';

    this.reticlePositions = new Float32Array(RING_SEGMENTS * 3);
    this.reticleOuterPositions = new Float32Array(RING_SEGMENTS * 3);
    this.reticleGeometry = new THREE.BufferGeometry();
    this.reticleOuterGeometry = new THREE.BufferGeometry();
    this.reticleGeometry.setAttribute('position', new THREE.BufferAttribute(this.reticlePositions, 3));
    this.reticleOuterGeometry.setAttribute('position', new THREE.BufferAttribute(this.reticleOuterPositions, 3));
    this.reticleMaterial = new THREE.LineBasicMaterial({
      color: TOOL_COLORS.inspect,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false,
    });
    this.reticleOuterMaterial = new THREE.LineBasicMaterial({
      color: TOOL_COLORS.inspect,
      transparent: true,
      opacity: 0.4,
      depthTest: false,
      depthWrite: false,
    });
    const ring = new THREE.LineLoop(this.reticleGeometry, this.reticleMaterial);
    const outer = new THREE.LineLoop(this.reticleOuterGeometry, this.reticleOuterMaterial);
    ring.frustumCulled = false;
    outer.frustumCulled = false;
    ring.renderOrder = 12;
    outer.renderOrder = 11;
    this.reticleGroup.add(outer, ring);
    this.reticleGroup.visible = false;
    this.group.add(this.reticleGroup, this.markerRoot);
  }

  /** Rebuilds pins only when the engine's marker version changes. */
  sync(markers: BrushMarker[], version: number, engine: SimulationEngine): void {
    if (version === this.builtVersion) return;
    this.builtVersion = version;
    this.clearBuilt();
    for (const marker of markers) this.buildMarker(marker, engine);
  }

  private clearBuilt(): void {
    this.pulses.length = 0;
    this.plumes.length = 0;
    this.spinning.length = 0;
    this.markerRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) for (const m of mat) m.dispose();
      else if (mat) mat.dispose();
    });
    this.markerRoot.clear();
  }

  private radialQuaternion(p: THREE.Vector3, axis: THREE.Vector3): THREE.Quaternion {
    return new THREE.Quaternion().setFromUnitVectors(axis, p.clone().normalize());
  }

  private addBaseRing(p: THREE.Vector3, colour: THREE.Color, radius: number, altitude: number): void {
    const geo = new THREE.TorusGeometry(radius, 0.0022, 5, 30);
    const mat = new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.55, depthWrite: false });
    const ring = new THREE.Mesh(geo, mat);
    ring.position.copy(p).multiplyScalar(altitude);
    ring.quaternion.copy(this.radialQuaternion(p, FWD));
    this.markerRoot.add(ring);
  }

  private buildMarker(marker: BrushMarker, engine: SimulationEngine): void {
    const unit = latLonToSphere(marker.latDeg, marker.lonDeg, 1);
    const p = new THREE.Vector3(unit[0]!, unit[1]!, unit[2]!);
    const colour = new THREE.Color(TOOL_COLORS[marker.type]);
    const strength = clamp(marker.strength, 0.2, 1);

    // Lift pins slightly above displaced terrain when the cell is land.
    const gx = ((Math.floor(((marker.lonDeg + 180) / 360) * GRID_W) % GRID_W) + GRID_W) % GRID_W;
    const gy = clamp(Math.floor(((marker.latDeg + 90) / 180) * GRID_H), 0, GRID_H - 1);
    const elev = engine.buffers.elevation[gy * GRID_W + gx] ?? 0;
    const surfaceAlt = 1.036 + Math.max(0, elev) * 0.038;
    this.addBaseRing(p, colour, marker.type === 'cyclone' ? 0.052 : 0.03, surfaceAlt - 0.004);

    if (marker.type === 'cyclone') {
      for (const [radius, tilt] of [
        [0.058, 0],
        [0.033, 0.5],
      ] as Array<[number, number]>) {
        const geo = new THREE.TorusGeometry(radius, 0.0038, 6, 40);
        const mat = new THREE.MeshBasicMaterial({
          color: colour,
          transparent: true,
          opacity: 0.86,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(p).multiplyScalar(surfaceAlt);
        mesh.quaternion.copy(this.radialQuaternion(p, FWD));
        mesh.rotateX(tilt);
        this.markerRoot.add(mesh);
        this.spinning.push(mesh);
      }
    } else if (marker.type === 'wildfire') {
      const geo = new THREE.TetrahedronGeometry(0.016 + 0.01 * strength);
      const mat = new THREE.MeshBasicMaterial({ color: 0xff6a22, transparent: true, opacity: 0.92 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(p).multiplyScalar(surfaceAlt + 0.006);
      this.markerRoot.add(mesh);
      this.pulses.push({ obj: mesh, baseScale: 1, phase: marker.id * 1.7, speed: 5.8 });
    } else if (marker.type === 'volcano') {
      const geo = new THREE.ConeGeometry(0.016, 0.042, 7);
      const mat = new THREE.MeshBasicMaterial({ color: 0x9a5a3a });
      const cone = new THREE.Mesh(geo, mat);
      cone.position.copy(p).multiplyScalar(surfaceAlt + 0.012);
      cone.quaternion.copy(this.radialQuaternion(p, UP));
      this.markerRoot.add(cone);

      const count = 16;
      const base = new Float32Array(count * 3);
      const positions = new Float32Array(count * 3);
      const radial = p.clone().normalize();
      const tangentA = new THREE.Vector3(1, 0, 0).cross(radial).normalize();
      const tangentB = new THREE.Vector3().crossVectors(radial, tangentA).normalize();
      for (let k = 0; k < count; k += 1) {
        const t = k / count;
        const spread = (0.012 + 0.028 * t) * (0.55 + 0.45 * ((k * 37) % 11) / 11);
        const ang = k * 2.399;
        base[k * 3] = radial.x * (surfaceAlt + 0.03 + 0.2 * t) + (tangentA.x * Math.cos(ang) + tangentB.x * Math.sin(ang)) * spread;
        base[k * 3 + 1] = radial.y * (surfaceAlt + 0.03 + 0.2 * t) + (tangentA.y * Math.cos(ang) + tangentB.y * Math.sin(ang)) * spread;
        base[k * 3 + 2] = radial.z * (surfaceAlt + 0.03 + 0.2 * t) + (tangentA.z * Math.cos(ang) + tangentB.z * Math.sin(ang)) * spread;
      }
      positions.set(base);
      const plumeGeo = new THREE.BufferGeometry();
      plumeGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const plumeMat = new THREE.PointsMaterial({
        color: 0xb78f73,
        size: 0.018 + 0.014 * strength,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        sizeAttenuation: true,
      });
      const points = new THREE.Points(plumeGeo, plumeMat);
      points.frustumCulled = false;
      this.markerRoot.add(points);
      this.plumes.push({ points, base, phase: marker.id * 0.83 });
    } else {
      let geo: THREE.BufferGeometry;
      let mat: THREE.MeshBasicMaterial;
      let altitude = surfaceAlt + 0.01;
      let axis = UP;
      let scale = 1;
      switch (marker.type) {
        case 'dac':
          geo = new THREE.BoxGeometry(0.022, 0.02, 0.012);
          mat = new THREE.MeshBasicMaterial({ color: 0x66a3cc, transparent: true, opacity: 0.92 });
          scale = 0.8 + 0.4 * strength;
          break;
        case 'solar_mirror':
          geo = new THREE.CylinderGeometry(0.022 + 0.01 * strength, 0.022 + 0.01 * strength, 0.0035, 6);
          mat = new THREE.MeshBasicMaterial({ color: 0xe0d6bc, transparent: true, opacity: 0.92 });
          altitude += 0.012;
          break;
        case 'ice_seed':
          geo = new THREE.IcosahedronGeometry(0.016, 0);
          mat = new THREE.MeshBasicMaterial({ color: 0xa9d2ea, transparent: true, opacity: 0.92 });
          break;
        case 'urbanize':
          geo = new THREE.BoxGeometry(0.013, 0.03, 0.013);
          mat = new THREE.MeshBasicMaterial({ color: 0xe2a23b, transparent: true, opacity: 0.9 });
          break;
        case 'reforest':
          geo = new THREE.ConeGeometry(0.015, 0.036, 6);
          mat = new THREE.MeshBasicMaterial({ color: 0x6fa37f, transparent: true, opacity: 0.92 });
          axis = UP;
          altitude += 0.01;
          break;
        default:
          geo = new THREE.OctahedronGeometry(0.013, 0);
          mat = new THREE.MeshBasicMaterial({ color: colour });
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(p).multiplyScalar(altitude);
      mesh.quaternion.copy(this.radialQuaternion(p, axis));
      mesh.scale.setScalar(scale);
      if (marker.type === 'ice_seed' || marker.type === 'solar_mirror') {
        mesh.rotation.y = marker.id;
      }
      this.markerRoot.add(mesh);
    }
  }

  /** Update the projected geodesic reticle for the hovered cell and active brush radius. */
  setReticle(visible: boolean, latDeg: number, lonDeg: number, radiusDeg: number, tool: BrushTool): void {
    this.reticleGroup.visible = visible;
    if (!visible) return;
    const colour = TOOL_COLORS[tool];
    this.reticleMaterial.color.set(colour);
    this.reticleOuterMaterial.color.set(colour);
    const radius = tool === 'inspect' ? 1.6 : radiusDeg;
    this.writeGeodesicRing(this.reticlePositions, latDeg, lonDeg, radius, 1.024);
    this.writeGeodesicRing(this.reticleOuterPositions, latDeg, lonDeg, radius * 1.28, 1.022);
    (this.reticleGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.reticleOuterGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.reticleMaterial.opacity = tool === 'inspect' ? 0.55 : 0.95;
  }

  private writeGeodesicRing(out: Float32Array, latDeg: number, lonDeg: number, radiusDeg: number, altitude: number): void {
    const lat1 = (latDeg * Math.PI) / 180;
    const lon1 = (lonDeg * Math.PI) / 180;
    const rad = (radiusDeg * Math.PI) / 180;
    const sinLat1 = Math.sin(lat1);
    const cosLat1 = Math.cos(lat1);
    const sinRad = Math.sin(rad);
    const cosRad = Math.cos(rad);
    for (let i = 0; i < RING_SEGMENTS; i += 1) {
      const a = (i / RING_SEGMENTS) * Math.PI * 2;
      const sinLat2 = clamp(sinLat1 * cosRad + cosLat1 * sinRad * Math.cos(a), -1, 1);
      const lat2 = Math.asin(sinLat2);
      const lon2 = lon1 + Math.atan2(Math.sin(a) * sinRad * cosLat1, cosRad - sinLat1 * sinLat2);
      const c = Math.cos(lat2);
      out[i * 3] = -Math.cos(lon2) * c * altitude;
      out[i * 3 + 1] = Math.sin(lat2) * altitude;
      out[i * 3 + 2] = Math.sin(lon2) * c * altitude;
    }
  }

  update(time: number, dt: number): void {
    for (const item of this.pulses) {
      const s = item.baseScale * (0.82 + 0.26 * Math.sin(time * item.speed + item.phase));
      item.obj.scale.setScalar(s);
    }
    for (const obj of this.spinning) obj.rotateZ(dt * 1.35);
    for (const plume of this.plumes) {
      const attr = plume.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const base = plume.base;
      for (let k = 0; k < base.length; k += 3) {
        const rise = ((time * 0.035 + k * 0.0007) % 0.11) - 0.02;
        arr[k] = base[k]! + Math.sin(time * 1.2 + k) * 0.004;
        arr[k + 1] = base[k + 1]! + rise + Math.cos(time * 0.9 + k * 0.3) * 0.003;
        arr[k + 2] = base[k + 2]! + Math.sin(time * 1.1 + k * 0.7) * 0.004;
      }
      attr.needsUpdate = true;
      (plume.points.material as THREE.PointsMaterial).opacity = 0.38 + 0.22 * Math.sin(time * 0.8 + plume.phase);
    }
  }

  dispose(): void {
    this.clearBuilt();
    this.reticleGeometry.dispose();
    this.reticleOuterGeometry.dispose();
    this.reticleMaterial.dispose();
    this.reticleOuterMaterial.dispose();
  }
}
