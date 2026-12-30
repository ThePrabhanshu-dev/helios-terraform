import * as THREE from 'three';
import { CLOUD_FRAGMENT_SHADER, CLOUD_VERTEX_SHADER } from './GlobeShaders';

/** Advected procedural cloud deck with fBm octaves and spiralling storm structure. */
export class CloudLayer {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.SphereGeometry;

  constructor(texA: THREE.DataTexture, texB: THREE.DataTexture, texC: THREE.DataTexture) {
    this.geometry = new THREE.SphereGeometry(1.028, 128, 96);
    this.material = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX_SHADER,
      fragmentShader: CLOUD_FRAGMENT_SHADER,
      uniforms: {
        uTexA: { value: texA },
        uTexB: { value: texB },
        uTexC: { value: texC },
        uSunDir: { value: new THREE.Vector3(1, 0.3, 1).normalize() },
        uTime: { value: 0 },
        uCloudBias: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'cloud-deck';
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
  }

  update(time: number, sunDir: THREE.Vector3, cloudBias: number): void {
    this.material.uniforms.uTime!.value = time;
    this.material.uniforms.uCloudBias!.value = cloudBias;
    (this.material.uniforms.uSunDir!.value as THREE.Vector3).copy(sunDir);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
