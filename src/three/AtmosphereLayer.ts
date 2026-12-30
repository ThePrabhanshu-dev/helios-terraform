import * as THREE from 'three';
import { ATMOSPHERE_FRAGMENT_SHADER, ATMOSPHERE_VERTEX_SHADER } from './GlobeShaders';

/** Back-side Rayleigh / Fresnel limb-scattering shell. Additive, depth-write disabled. */
export class AtmosphereLayer {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.SphereGeometry;

  constructor() {
    this.geometry = new THREE.SphereGeometry(1.135, 96, 64);
    this.material = new THREE.ShaderMaterial({
      vertexShader: ATMOSPHERE_VERTEX_SHADER,
      fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(1, 0.3, 1).normalize() },
        uIntensity: { value: 1.0 },
        uHaze: { value: 0.03 },
      },
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'atmosphere';
    this.mesh.renderOrder = 3;
    this.mesh.frustumCulled = false;
  }

  update(sunDir: THREE.Vector3, hazeMean: number): void {
    (this.material.uniforms.uSunDir!.value as THREE.Vector3).copy(sunDir);
    this.material.uniforms.uHaze!.value = hazeMean;
  }

  setSun(sunDir: THREE.Vector3): void {
    (this.material.uniforms.uSunDir!.value as THREE.Vector3).copy(sunDir);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
