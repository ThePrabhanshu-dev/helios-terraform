import { useEffect, useRef, useState } from 'react';
import { PlanetScene } from './three/PlanetScene';
import { attachPlanetScene, BRUSH_LABEL, engine, useSimStore } from './hooks/useSimulation';
import { audioEngine } from './core/AudioEngine';
import { useKeyboard } from './hooks/useKeyboard';
import { TopBar } from './components/TopBar';
import { TelemetryRail } from './components/TelemetryRail';
import { SurfaceInspector } from './components/SurfaceInspector';
import { TimelineBar } from './components/TimelineBar';
import { BrushDock } from './components/BrushDock';
import { OnboardingHint } from './components/OnboardingHint';
import { CutawayModal } from './components/CutawayModal';
import { WebGLFallback } from './components/WebGLFallback';

export default function App() {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PlanetScene | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const railOpen = useSimStore((s) => s.railOpen);
  const cutawayOpen = useSimStore((s) => s.cutawayOpen);
  const toast = useSimStore((s) => s.toast);
  const inspector = useSimStore((s) => s.inspector);

  useKeyboard();

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let scene: PlanetScene | null = null;
    try {
      scene = new PlanetScene(mount, engine, {
        onHoverCell: (gx, gy) => useSimStore.getState().hoverCell(gx, gy),
        onSelectCell: (gx, gy) => useSimStore.getState().selectCell(gx, gy),
        onContextLost: () => setWebglFailed(true),
        onBrushApplied: (tool, gx, gy) => {
          useSimStore.getState().toastNow(`INTERVENTION · ${BRUSH_LABEL[tool]} · GX ${String(gx).padStart(3, '0')} / GY ${String(gy).padStart(2, '0')}`);
        },
      });
      sceneRef.current = scene;
      attachPlanetScene(scene);
      setWebglFailed(false);
    } catch {
      // Any WebGL2 creation failure switches the instrument to its CPU equirectangular map.
      sceneRef.current = null;
      setWebglFailed(true);
    }
    return () => {
      attachPlanetScene(null);
      sceneRef.current = null;
      scene?.dispose();
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.setInspectTelemetry(inspector);
  }, [inspector, webglFailed]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    // Development-only QA handle; absent from production builds.
    const dbg = { engine, store: useSimStore, audio: audioEngine, getScene: () => sceneRef.current };
    (window as unknown as { __HELIOS__?: typeof dbg }).__HELIOS__ = dbg;
  }, []);

  return (
    <div className={`app ${railOpen ? 'rail-open' : ''} ${webglFailed ? 'webgl-failed' : ''} ${cutawayOpen ? 'cutaway-open' : ''}`}>
      {webglFailed ? (
        <WebGLFallback />
      ) : (
        <div className="stage" ref={mountRef} aria-label="Planet viewport" />
      )}
      <div className="vignette" aria-hidden="true" />

      <TopBar />
      <TelemetryRail />
      <SurfaceInspector />

      <div className="dock" role="region" aria-label="Simulation and intervention controls">
        <TimelineBar />
        <BrushDock />
      </div>

      {!cutawayOpen ? <OnboardingHint /> : null}

      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          <span className="toast-dot" aria-hidden="true" />
          {toast}
        </div>
      ) : null}

      {cutawayOpen ? <CutawayModal /> : null}

      <div className="sensor-grain" aria-hidden="true" />
    </div>
  );
}
