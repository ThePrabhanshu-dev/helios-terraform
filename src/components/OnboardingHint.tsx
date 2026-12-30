import { useEffect, useState } from 'react';

const STORAGE_KEY = 'helios-onboarded-v1';

const LEGEND: Array<[string, string]> = [
  ['DRAG / SCROLL', 'Orbit and zoom the planet'],
  ['CLICK', 'Inspect or paint with the active brush'],
  ['SPACE', 'Run or pause the simulation'],
  ['1 – 7', 'Switch optical layer'],
  ['B', 'Cycle the active brush'],
  ['C', 'Open the 3D surface cutaway'],
  ['R', 'Reset the camera to the orbital reference'],
  ['M / S', 'Toggle procedural audio / save PNG snapshot'],
];

export function OnboardingHint() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let seen = false;
    try {
      seen = window.localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      seen = false;
    }
    if (seen) return;
    setVisible(true);
    const timer = window.setTimeout(() => {
      setVisible(false);
      try {
        window.localStorage.setItem(STORAGE_KEY, '1');
      } catch {
        // Private-mode storage denial is harmless; the hint simply shows again next visit.
      }
    }, 11000);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  const dismiss = (): void => {
    setVisible(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // ignore
    }
  };

  return (
    <aside className="onboarding" role="note" aria-label="Instrument control legend">
      <div className="onboarding-head">
        <div>
          <div className="onboarding-kicker">FIRST-LAUNCH CONTROL LEGEND</div>
          <h2 className="onboarding-title">Reading the instrument</h2>
        </div>
        <button type="button" className="text-btn" onClick={dismiss} aria-label="Dismiss control legend">
          DISMISS
        </button>
      </div>
      <div className="onboarding-grid">
        {LEGEND.map(([key, text]) => (
          <div className="onboarding-item" key={key}>
            <kbd className="num">{key}</kbd>
            <span>{text}</span>
          </div>
        ))}
      </div>
      <p className="onboarding-note">
        C and R are reserved for cutaway and camera reset. <kbd className="num">SHIFT+C</kbd> selects ICE SEED; <kbd className="num">SHIFT+R</kbd> selects REFOREST.
      </p>
    </aside>
  );
}
