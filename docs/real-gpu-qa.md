# Real-GPU QA plan

The cloud VM renders WebGL in software, so its frame-time readouts (about 160–200 ms)
do not measure GPU performance. Run this check on real hardware before making any
speed claim or tuning the adaptive render scale.

## What to record

Open the development build (`npm run dev`) and run this in the browser console:

```js
const scene = window.__HELIOS__.getScene();
const samples = [];
const t0 = performance.now();
const timer = setInterval(() => {
  samples.push(scene.getDebugState());
  if (performance.now() - t0 > 15000) clearInterval(timer);
}, 1000);
setTimeout(() => console.table(samples.map((s) => ({
  renderScale: +s.renderScale.toFixed(3),
  pixelRatio: +s.pixelRatio.toFixed(3),
  frameMsEma: +s.frameMsEma.toFixed(1),
}))), 16000);
```

Also open the production build and confirm the page loads without console errors.
The production build omits `window.__HELIOS__`, so read the `FRAME TIME` tile on the
telemetry rail instead.

## Targets and acceptance

- Steady frame time at or below 16.7 ms (60 fps) at the default camera and Natural layer,
  at 1440×900 and the device pixel ratio (capped at 2).
- The adaptive scale stays near or above 0.7 on mid-range integrated graphics and
  settles without oscillation after 10 seconds.
- The scale steps down when smoothed frame time exceeds 26 ms and recovers under 13 ms.
- All seven layers, plus cloud and wind layers, render with no WebGL warnings or errors.
- PNG postcard export succeeds with `preserveDrawingBuffer: false`.

## Devices to cover

1. One discrete GPU desktop.
2. One integrated GPU laptop.
3. One recent phone or tablet at its native pixel ratio.

Record device, browser, GPU string (`WEBGL_debug_renderer_info`), frame time, final
render scale and layer test result in the QA notes. Do not report a speed number
from software rendering.
