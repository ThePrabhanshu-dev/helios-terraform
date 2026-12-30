import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CELL_COUNT,
  GRID_H,
  GRID_W,
  LayerMode,
  clamp,
  latLonToCell,
  latLonToSphere,
  sphereToLatLon,
} from '../core/types';
import type { BrushTool, SurfaceCellTelemetry } from '../core/types';
import type { SimulationEngine } from '../core/SimulationEngine';
import { audioEngine } from '../core/AudioEngine';
import { AtmosphereLayer } from './AtmosphereLayer';
import { CloudLayer } from './CloudLayer';
import { EventMarkers } from './EventMarkers';
import { GLOBE_FRAGMENT_SHADER, GLOBE_VERTEX_SHADER } from './GlobeShaders';
import { Starfield } from './Starfield';
import { WindParticles } from './WindParticles';

export interface PlanetSceneCallbacks {
  onHoverCell: (gx: number, gy: number) => void;
  onSelectCell: (gx: number, gy: number) => void;
  onContextLost: () => void;
  onBrushApplied?: (tool: BrushTool, gx: number, gy: number) => void;
}

const INITIAL_CAMERA = new THREE.Vector3(1.85, 1.0, 3.05);
const SUN_DIR = new THREE.Vector3(1.9, 0.7, 2.7).normalize();

/**
 * Imperative WebGL2 scene. Owns its rAF loop, camera rig and raycasting outside
 * React's reconciliation tree, so rendering never triggers a component diff.
 */
export class PlanetScene {
  private readonly container: HTMLElement;
  private readonly engine: SimulationEngine;
  private readonly callbacks: PlanetSceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly planetGeometry: THREE.SphereGeometry;
  private readonly planetMaterial: THREE.ShaderMaterial;
  private readonly planet: THREE.Mesh;
  private readonly texA: THREE.DataTexture;
  private readonly texB: THREE.DataTexture;
  private readonly texC: THREE.DataTexture;
  private readonly cloudTex: THREE.DataTexture;
  private readonly texAData: Uint8Array;
  private readonly texBData: Uint8Array;
  private readonly texCData: Uint8Array;
  private readonly cloudTexData: Uint8Array;
  private readonly atmosphere: AtmosphereLayer;
  private readonly clouds: CloudLayer;
  private readonly stars: Starfield;
  private readonly wind: WindParticles;
  private readonly markers: EventMarkers;
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly hitSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.0);
  private readonly hitPoint = new THREE.Vector3();
  private readonly sunDir = SUN_DIR.clone();
  private readonly camDirVec = new THREE.Vector3();
  private readonly camRightVec = new THREE.Vector3();
  private readonly camUpVec = new THREE.Vector3();
  private readonly worldUpVec = new THREE.Vector3(0, 1, 0);
  private readonly reducedMotion: boolean;
  private lastNarrow = false;
  private basePixelRatio = 1;
  private renderScale = 1;
  private frameMsEma = 16;
  private qualityElapsed = 0;

  private layerMode: LayerMode = LayerMode.Natural;
  private brushTool: BrushTool = 'inspect';
  private brushRadius = 16;
  private brushIntensity = 0.7;
  private syncedVersion = -1;
  private rafId = 0;
  private running = true;
  private lastFrameAt = 0;
  private elapsed = 0;
  private motionScale = 1;

  private pointerDownX = 0;
  private pointerDownY = 0;
  private pointerDownId = -1;
  private pointerMoved = false;
  private pointerInside = false;
  private hoverHit = false;
  private hoverLat = 0;
  private hoverLon = 0;
  private inspectTelemetry: SurfaceCellTelemetry | null = null;

  private readonly onPointerDownBound = (e: PointerEvent) => this.handlePointerDown(e);
  private readonly onPointerMoveBound = (e: PointerEvent) => this.handlePointerMove(e);
  private readonly onPointerUpBound = (e: PointerEvent) => this.handlePointerUp(e);
  private readonly onPointerLeaveBound = () => this.handlePointerLeave();
  private readonly onContextLostBound = (e: Event) => {
    e.preventDefault();
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.callbacks.onContextLost();
  };
  private readonly onVisibilityBound = () => this.handleVisibility();

  constructor(container: HTMLElement, engine: SimulationEngine, callbacks: PlanetSceneCallbacks) {
    this.container = container;
    this.engine = engine;
    this.callbacks = callbacks;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.motionScale = this.reducedMotion ? 0.3 : 1;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      // No preserveDrawingBuffer: snapshots call renderNow() immediately before reading
      // the frame, so the browser can swap the buffer cleanly and skip a full readback copy.
      preserveDrawingBuffer: false,
      stencil: false,
    });
    this.renderer = renderer;
    renderer.setClearColor(0x07090c, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(this.basePixelRatio);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.outline = 'none';
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D planet. Drag to orbit, scroll to zoom, click to inspect or paint.');
    renderer.domElement.setAttribute('role', 'application');
    container.appendChild(renderer.domElement);

    this.scene.background = new THREE.Color(0x07090c);
    this.scene.fog = null;

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.05, 300);
    this.camera.position.copy(INITIAL_CAMERA);
    this.camera.lookAt(0, 0, 0);

    renderer.setSize(w, h, false);

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.52;
    this.controls.zoomSpeed = 0.72;
    this.controls.minDistance = 1.42;
    this.controls.maxDistance = 7.5;
    this.controls.minPolarAngle = 0.18;
    this.controls.maxPolarAngle = Math.PI - 0.18;
    this.controls.autoRotate = !this.reducedMotion;
    this.controls.autoRotateSpeed = 0.3;
    this.controls.update();

    // Packed dynamic fields: three RGBA8 DataTextures, linear-filtered.
    this.texAData = new Uint8Array(CELL_COUNT * 4);
    this.texBData = new Uint8Array(CELL_COUNT * 4);
    this.texCData = new Uint8Array(CELL_COUNT * 4);
    this.cloudTexData = new Uint8Array(CELL_COUNT * 4);
    this.texA = this.makeDataTexture(this.texAData);
    this.texB = this.makeDataTexture(this.texBData);
    this.texC = this.makeDataTexture(this.texCData);
    this.cloudTex = this.makeDataTexture(this.cloudTexData);

    this.planetGeometry = new THREE.SphereGeometry(1.0, 192, 128);
    this.planetMaterial = new THREE.ShaderMaterial({
      vertexShader: GLOBE_VERTEX_SHADER,
      fragmentShader: GLOBE_FRAGMENT_SHADER,
      uniforms: {
        uTexA: { value: this.texA },
        uTexB: { value: this.texB },
        uTexC: { value: this.texC },
        uSunDir: { value: this.sunDir },
        uTime: { value: 0 },
        uLayerMode: { value: 0 },
      },
    });
    this.planet = new THREE.Mesh(this.planetGeometry, this.planetMaterial);
    this.planet.name = 'planet';
    this.planet.frustumCulled = false;
    this.planet.renderOrder = 1;

    this.stars = new Starfield();
    this.clouds = new CloudLayer(this.texA, this.texB, this.texC, this.cloudTex);
    this.atmosphere = new AtmosphereLayer();
    this.wind = new WindParticles();
    this.markers = new EventMarkers();

    this.scene.add(this.stars.group);
    this.scene.add(this.planet);
    this.scene.add(this.wind.lines);
    this.scene.add(this.clouds.mesh);
    this.scene.add(this.atmosphere.mesh);
    this.scene.add(this.markers.group);

    this.updateTextures();
    this.clouds.update(0, this.sunDir);
    this.atmosphere.update(this.sunDir, 0);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    renderer.domElement.addEventListener('pointerdown', this.onPointerDownBound);
    renderer.domElement.addEventListener('pointermove', this.onPointerMoveBound);
    renderer.domElement.addEventListener('pointerup', this.onPointerUpBound);
    renderer.domElement.addEventListener('pointercancel', this.onPointerUpBound);
    renderer.domElement.addEventListener('pointerleave', this.onPointerLeaveBound);
    renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound, false);
    document.addEventListener('visibilitychange', this.onVisibilityBound);

    this.renderNow();
    this.lastFrameAt = performance.now();
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private makeDataTexture(data: Uint8Array): THREE.DataTexture {
    const texture = new THREE.DataTexture(data, GRID_W, GRID_H, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  // ---------------------------------------------------------------------------
  // Public controls used by React actions
  // ---------------------------------------------------------------------------

  setLayer(layer: LayerMode): void {
    this.layerMode = layer;
    this.planetMaterial.uniforms.uLayerMode!.value = layer;
    this.wind.setLayer(layer);
  }

  setBrush(tool: BrushTool, radiusDeg: number, intensity: number): void {
    this.brushTool = tool;
    this.brushRadius = radiusDeg;
    this.brushIntensity = intensity;
    if (this.renderer.domElement) {
      this.renderer.domElement.style.cursor = tool === 'inspect' ? 'crosshair' : 'cell';
    }
  }

  setInspectTelemetry(cell: SurfaceCellTelemetry | null): void {
    this.inspectTelemetry = cell;
  }

  resetCamera(): void {
    this.camera.position.copy(INITIAL_CAMERA);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.lastFrameAt = performance.now();
  }

  focusLatLon(latDeg: number, lonDeg: number): void {
    const dir = latLonToSphere(latDeg, lonDeg, 1);
    const distance = clamp(this.camera.position.length(), 2.9, 4.2);
    this.camera.position.set(dir[0]! * distance, dir[1]! * distance + 0.15, dir[2]! * distance);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  renderNow(): void {
    this.renderer.render(this.scene, this.camera);
  }

  captureCanvas(): HTMLCanvasElement {
    this.renderNow();
    return this.renderer.domElement;
  }

  // ---------------------------------------------------------------------------
  // Loop
  // ---------------------------------------------------------------------------

  private loop(timestamp: number): void {
    if (!this.running) return;
    this.rafId = requestAnimationFrame((t) => this.loop(t));
    if (document.hidden) return;

    const rawDt = (timestamp - this.lastFrameAt) / 1000;
    this.lastFrameAt = timestamp;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0, 0.1);

    this.engine.tick(dt);
    this.controls.update(dt);

    if (this.syncedVersion !== this.engine.dataVersion) {
      this.updateTextures();
      this.syncedVersion = this.engine.dataVersion;
    }

    const motionDt = dt * this.motionScale;
    this.elapsed += motionDt;
    const t = this.elapsed;

    // Keep the sun fixed relative to the viewpoint (upper left of the viewer) so the
    // idle planet always reads as a sunlit world with a terminator at the limb,
    // instead of drifting into a mostly dark night side as the camera orbits.
    const camDir = this.camDirVec.copy(this.camera.position).normalize();
    this.camRightVec.crossVectors(this.worldUpVec, camDir).normalize();
    this.camUpVec.crossVectors(camDir, this.camRightVec).normalize();
    this.sunDir.copy(camDir).addScaledVector(this.camRightVec, -0.62).addScaledVector(this.camUpVec, 0.42).normalize();

    this.planetMaterial.uniforms.uTime!.value = t;
    this.planetMaterial.uniforms.uLayerMode!.value = this.layerMode;
    this.clouds.update(t, this.sunDir);
    this.atmosphere.update(this.sunDir, clamp(this.engine.telemetry.planetaryAlbedo - 0.3, 0, 0.4));
    this.stars.update(motionDt);
    this.wind.update(motionDt, this.engine);
    this.markers.sync(this.engine.markers, this.engine.markerVersion, this.engine);
    this.markers.update(t, motionDt);

    if (this.pointerInside && this.hoverHit) {
      this.markers.setReticle(true, this.hoverLat, this.hoverLon, this.brushRadius, this.brushTool);
    } else {
      this.markers.setReticle(false, 0, 0, this.brushRadius, this.brushTool);
    }

    this.updateAudio(dt);
    this.renderer.render(this.scene, this.camera);

    // Adaptive resolution: keep the frame rate smooth on weaker GPUs and high-DPI
    // displays by nudging the render scale, with hysteresis so it does not oscillate.
    const rawMs = Number.isFinite(rawDt) ? Math.min(rawDt * 1000, 250) : 16;
    this.frameMsEma += (rawMs - this.frameMsEma) * 0.08;
    this.qualityElapsed += dt;
    if (this.qualityElapsed >= 2.0) {
      this.qualityElapsed = 0;
      let nextScale = this.renderScale;
      if (this.frameMsEma > 26 && this.renderScale > 0.7) {
        nextScale = Math.max(0.7, this.renderScale * 0.88);
      } else if (this.frameMsEma < 13 && this.renderScale < 1) {
        nextScale = Math.min(1, this.renderScale + 0.06);
      }
      if (Math.abs(nextScale - this.renderScale) > 0.005) {
        this.renderScale = nextScale;
        this.applyRenderQuality();
      }
    }
  }

  private applyRenderQuality(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setPixelRatio(this.basePixelRatio * this.renderScale);
    this.renderer.setSize(w, h, false);
  }

  private updateAudio(_dt: number): void {
    if (!audioEngine.enabled) return;
    let cell = this.inspectTelemetry;
    if (!cell && this.hoverHit) {
      const { gx, gy } = latLonToCell(this.hoverLat, this.hoverLon);
      cell = this.engine.getCellTelemetry(gx, gy);
    }
    if (!cell) cell = this.engine.getCellTelemetry(72, 40);
    const b = this.engine.buffers;
    const idx = cell.gy * GRID_W + cell.gx;
    const elev = b.elevation[idx] ?? 0;
    const storm = b.stormEnergy[idx] ?? 0;
    const fire = b.fire[idx] ?? 0;
    audioEngine.update({
      altitude: this.camera.position.length(),
      windSpeedKmh: cell.windSpeedKmh,
      windBearingDeg: cell.windBearingDeg,
      isOcean: cell.isOcean,
      coastal: cell.isOcean || elev > -0.14,
      precipitationPct: cell.precipitationPct,
      stormEnergy: storm,
      vegetationPct: cell.vegetationPct,
      moisturePct: cell.moisturePct,
      temperatureC: cell.temperatureC,
      firePct: fire * 100,
    });
  }

  private updateTextures(): void {
    const b = this.engine.buffers;
    const A = this.texAData;
    const B = this.texBData;
    const C = this.texCData;
    const D = this.cloudTexData;
    for (let i = 0; i < CELL_COUNT; i += 1) {
      const j = i * 4;
      const e = clamp(b.elevation[i]!, -1, 1);
      const temp = clamp(b.temperature[i]!, -55, 55);
      const moisture = clamp(b.moisture[i]!, 0, 1);
      const ice = clamp(b.ice[i]!, 0, 1);
      A[j] = Math.round((e * 0.5 + 0.5) * 255);
      A[j + 1] = Math.round(((temp + 55) / 110) * 255);
      A[j + 2] = Math.round(moisture * 255);
      A[j + 3] = Math.round(ice * 255);

      B[j] = Math.round(clamp(b.vegetation[i]!, 0, 1) * 255);
      B[j + 1] = Math.round(clamp(b.population[i]!, 0, 1) * 255);
      B[j + 2] = Math.round(clamp(b.carbonFlux[i]! * 0.5 + 0.5, 0, 1) * 255);
      B[j + 3] = Math.round(clamp(b.precipitation[i]!, 0, 1) * 255);

      C[j] = Math.round(clamp(b.stormEnergy[i]!, 0, 1) * 255);
      C[j + 1] = Math.round(clamp(b.fire[i]!, 0, 1) * 255);
      C[j + 2] = Math.round(clamp(b.aerosol[i]!, 0, 1) * 255);
      C[j + 3] = Math.round(clamp(Math.hypot(b.windU[i]!, b.windV[i]!), 0, 1) * 255);

      // Cloud cover: same buffer the radiative balance reads.
      const cloud = Math.round(clamp(b.cloud[i]!, 0, 1) * 255);
      D[j] = cloud;
      D[j + 1] = cloud;
      D[j + 2] = cloud;
      D[j + 3] = 255;
    }
    this.texA.needsUpdate = true;
    this.texB.needsUpdate = true;
    this.texC.needsUpdate = true;
    this.cloudTex.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Resize, visibility and pointer input
  // ---------------------------------------------------------------------------

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.basePixelRatio * this.renderScale);
    this.renderer.setSize(w, h, false);

    // Fit the whole sphere inside narrow/portrait viewports instead of cropping it.
    const narrow = aspect < 0.82;
    if (narrow !== this.lastNarrow) {
      this.lastNarrow = narrow;
      this.controls.maxDistance = narrow ? 9.5 : 7.5;
      const tanHalfFov = Math.tan((this.camera.fov * Math.PI) / 360);
      const targetDistance = narrow
        ? clamp(1 / (0.86 * tanHalfFov * Math.max(aspect, 0.3)), 4.2, 8.8)
        : INITIAL_CAMERA.length();
      this.camera.position.setLength(targetDistance);
      this.controls.update();
    }
  }

  private handleVisibility(): void {
    if (document.hidden) {
      cancelAnimationFrame(this.rafId);
      return;
    }
    if (!this.running) return;
    this.lastFrameAt = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private raycastAt(clientX: number, clientY: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.ray.intersectSphere(this.hitSphere, this.hitPoint);
    if (!hit) return false;
    const { latDeg, lonDeg } = sphereToLatLon(this.hitPoint.x, this.hitPoint.y, this.hitPoint.z);
    this.hoverLat = latDeg;
    this.hoverLon = lonDeg;
    return true;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.pointerDownId = e.pointerId;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
    this.pointerMoved = false;
    this.pointerInside = true;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.pointerDownId === e.pointerId) {
      const dx = e.clientX - this.pointerDownX;
      const dy = e.clientY - this.pointerDownY;
      if (dx * dx + dy * dy > 36) this.pointerMoved = true;
    }
    this.pointerInside = true;
    if (this.pointerDownId !== -1 && e.buttons !== 0) return;
    const hit = this.raycastAt(e.clientX, e.clientY);
    this.hoverHit = hit;
    if (hit) {
      const { gx, gy } = latLonToCell(this.hoverLat, this.hoverLon);
      this.callbacks.onHoverCell(gx, gy);
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.pointerDownId) return;
    const wasTap = !this.pointerMoved;
    this.pointerDownId = -1;
    if (e.type === 'pointercancel' || !wasTap) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const hit = this.raycastAt(e.clientX, e.clientY);
    this.hoverHit = hit;
    if (!hit) return;
    const { gx, gy } = latLonToCell(this.hoverLat, this.hoverLon);
    this.callbacks.onSelectCell(gx, gy);
    if (this.brushTool === 'inspect') {
      this.inspectTelemetry = this.engine.getCellTelemetry(gx, gy);
      audioEngine.playClick('layer');
      return;
    }
    const applied = this.engine.applyBrush(this.brushTool, this.hoverLat, this.hoverLon, this.brushRadius, this.brushIntensity);
    if (applied) {
      this.inspectTelemetry = this.engine.getCellTelemetry(gx, gy);
      audioEngine.playClick(this.brushTool === 'volcano' || this.brushTool === 'cyclone' ? 'impact' : 'brush');
      this.callbacks.onBrushApplied?.(this.brushTool, gx, gy);
    }
    this.syncedVersion = -1;
  }

  private handlePointerLeave(): void {
    this.pointerInside = false;
    this.hoverHit = false;
    this.pointerDownId = -1;
  }

  // ---------------------------------------------------------------------------
  // Diagnostics and lifecycle
  // ---------------------------------------------------------------------------

  /** Used by QA scripts and the snapshot exporter to verify the scene without React state. */
  getDebugState(): {
    layer: number;
    distance: number;
    hoverCell: { gx: number; gy: number } | null;
    markers: number;
    renderScale: number;
    pixelRatio: number;
    frameMsEma: number;
  } {
    return {
      layer: this.layerMode,
      distance: this.camera.position.length(),
      hoverCell: this.hoverHit ? latLonToCell(this.hoverLat, this.hoverLon) : null,
      markers: this.engine.markers.length,
      renderScale: this.renderScale,
      pixelRatio: this.basePixelRatio * this.renderScale,
      frameMsEma: this.frameMsEma,
    };
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibilityBound);
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDownBound);
    el.removeEventListener('pointermove', this.onPointerMoveBound);
    el.removeEventListener('pointerup', this.onPointerUpBound);
    el.removeEventListener('pointercancel', this.onPointerUpBound);
    el.removeEventListener('pointerleave', this.onPointerLeaveBound);
    el.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.controls.dispose();
    this.planetGeometry.dispose();
    this.planetMaterial.dispose();
    this.texA.dispose();
    this.texB.dispose();
    this.texC.dispose();
    this.cloudTex.dispose();
    this.clouds.dispose();
    this.atmosphere.dispose();
    this.stars.dispose();
    this.wind.dispose();
    this.markers.dispose();
    this.renderer.dispose();
    if (el.parentElement === this.container) this.container.removeChild(el);
  }
}
