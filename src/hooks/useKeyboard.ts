import { useEffect } from 'react';
import { useSimStore } from './useSimulation';
import { LayerMode } from '../core/types';
import type { BrushTool } from '../core/types';

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Global keyboard shortcuts.
 * Note: C opens the cutaway and R resets the camera (as specified in the shortcut list);
 * Shift+C selects ICE SEED and Shift+R selects REFOREST because the brush names share letters.
 */
export function useKeyboard(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const store = useSimStore.getState();
      if (event.key === 'Escape') {
        if (isTextEntry(event.target) && event.target instanceof HTMLInputElement && event.target.type !== 'range') return;
        event.preventDefault();
        if (store.cutawayOpen) {
          store.closeCutaway();
        } else if (store.inspectorLocked) {
          store.unlockInspector();
          store.toastNow('RETICLE UNLOCKED · TRACKING POINTER');
        } else if (store.brush !== 'inspect') {
          store.setBrush('inspect');
        }
        return;
      }
      if (store.cutawayOpen) return;
      if (isTextEntry(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const key = event.key;
      const lower = key.toLowerCase();
      const brushKeys: Record<string, BrushTool> = {
        i: 'inspect',
        d: 'dac',
        v: 'solar_mirror',
        u: 'urbanize',
        f: 'wildfire',
        t: 'cyclone',
        o: 'volcano',
      };

      if (key === ' ' || key === 'Spacebar') {
        const tag = event.target instanceof HTMLElement ? event.target.tagName : '';
        if (tag === 'BUTTON' || tag === 'A') return;
        event.preventDefault();
        store.togglePlay();
        return;
      }

      if (key >= '1' && key <= '7') {
        event.preventDefault();
        const mode = Number(key) - 1;
        if (mode >= LayerMode.Natural && mode <= LayerMode.CarbonFlux) store.setLayer(mode as LayerMode);
        return;
      }

      if (event.shiftKey && lower === 'c') {
        event.preventDefault();
        store.setBrush('ice_seed');
        store.toastNow('BRUSH · ICE SEED');
        return;
      }
      if (event.shiftKey && lower === 'r') {
        event.preventDefault();
        store.setBrush('reforest');
        store.toastNow('BRUSH · REFOREST');
        return;
      }

      if (lower === 'b') {
        event.preventDefault();
        store.cycleBrush();
        return;
      }
      if (lower === 'm') {
        event.preventDefault();
        store.toggleAudio();
        return;
      }
      if (lower === 'c') {
        event.preventDefault();
        store.openCutaway();
        return;
      }
      if (lower === 's') {
        event.preventDefault();
        store.snapshot();
        return;
      }
      if (lower === 'r') {
        event.preventDefault();
        store.resetCamera();
        store.toastNow('CAMERA RESET TO ORBITAL REFERENCE');
        return;
      }
      const brush = brushKeys[lower];
      if (brush) {
        event.preventDefault();
        store.setBrush(brush);
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
