import { clamp, lerp, smoothstep } from './types';

export interface AudioSpatialInput {
  /** Camera distance from the planet centre in planet radii. */
  altitude: number;
  windSpeedKmh: number;
  windBearingDeg: number;
  isOcean: boolean;
  coastal: boolean;
  precipitationPct: number;
  stormEnergy: number;
  vegetationPct: number;
  moisturePct: number;
  temperatureC: number;
  firePct: number;
}

type NoiseColor = 'white' | 'pink' | 'brown';
type ClickKind = 'layer' | 'brush' | 'timeline' | 'impact';

const NOISE_SECONDS = 4;
const MASTER_LEVEL = 0.9;

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fully procedural Web Audio DSP graph. No sample files are loaded.
 * The context is created only after an explicit user gesture (AUDIO toggle / M key).
 */
export class AudioEngine {
  enabled = false;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  private droneGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windPanner: StereoPannerNode | null = null;
  private surfGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private forestGain: GainNode | null = null;
  private aridGain: GainNode | null = null;
  private thunderGain: GainNode | null = null;

  private noiseBuffers: Partial<Record<NoiseColor, AudioBuffer>> = {};
  private nextThunderAt = 0;
  private lastUpdateAt = 0;
  private unlockTimer: number | null = null;
  private rng = createRng(0x51f15e);

  isReady(): boolean {
    return this.ctx !== null;
  }

  async toggle(): Promise<boolean> {
    if (this.enabled) {
      this.disable();
      return false;
    }
    return this.enable();
  }

  async enable(): Promise<boolean> {
    try {
      if (!this.ctx) this.initGraph();
      const ctx = this.ctx;
      if (!ctx) return false;
      if (this.unlockTimer !== null) {
        window.clearTimeout(this.unlockTimer);
        this.unlockTimer = null;
      }
      if (ctx.state === 'suspended') await ctx.resume();
      const now = ctx.currentTime;
      if (this.master) {
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setValueAtTime(Math.max(0.0001, this.master.gain.value), now);
        this.master.gain.setTargetAtTime(MASTER_LEVEL, now, 0.025); // ~80 ms to audible level
      }
      this.enabled = true;
      return true;
    } catch {
      this.enabled = false;
      return false;
    }
  }

  disable(): void {
    this.enabled = false;
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(Math.max(0.0001, this.master.gain.value), now);
    this.master.gain.setTargetAtTime(0.0001, now, 0.035);
    if (this.unlockTimer !== null) window.clearTimeout(this.unlockTimer);
    this.unlockTimer = window.setTimeout(() => {
      if (!this.enabled && this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
    }, 420);
  }

  /** Call on page unload. */
  dispose(): void {
    this.enabled = false;
    if (this.unlockTimer !== null) window.clearTimeout(this.unlockTimer);
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') void ctx.close();
  }

  // ---------------------------------------------------------------------------
  // Graph construction
  // ---------------------------------------------------------------------------

  private initGraph(): void {
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('Web Audio API unavailable');
    const ctx = new Ctor({ latencyHint: 'interactive' });
    this.ctx = ctx;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 22;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.24;
    compressor.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(compressor);
    this.master = master;

    this.noiseBuffers.white = this.createNoiseBuffer(ctx, 'white');
    this.noiseBuffers.pink = this.createNoiseBuffer(ctx, 'pink');
    this.noiseBuffers.brown = this.createNoiseBuffer(ctx, 'brown');

    // 1. Orbital sub-drone: 55 Hz + 55.6 Hz detuned sines through a 140 Hz lowpass.
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0;
    droneGain.connect(master);
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 140;
    droneFilter.Q.value = 0.6;
    droneFilter.connect(droneGain);
    for (const freq of [55, 55.6]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = 0.5;
      osc.connect(g).connect(droneFilter);
      osc.start();
    }
    this.droneGain = droneGain;
    this.droneFilter = droneFilter;

    // 2. Stratospheric wind shear: stereo pink noise through a swept bandpass.
    const windBus = this.makeBus(ctx, master, 0);
    const windSource = this.makeLoop(ctx, 'pink');
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 620;
    windFilter.Q.value = 0.75;
    const windPanner = ctx.createStereoPanner();
    const windMix = ctx.createGain();
    windMix.gain.value = 0.34;
    windSource.connect(windFilter).connect(windPanner).connect(windMix).connect(windBus);
    this.windGain = windBus;
    this.windFilter = windFilter;
    this.windPanner = windPanner;

    // 3. Ocean surf: brown noise, lowpass, 0.14 Hz amplitude LFO.
    const surfBus = this.makeBus(ctx, master, 0);
    const surfSource = this.makeLoop(ctx, 'brown');
    const surfFilter = ctx.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 540;
    surfFilter.Q.value = 0.5;
    const surfPanner = ctx.createStereoPanner();
    surfPanner.pan.value = -0.12;
    surfSource.connect(surfFilter).connect(surfPanner).connect(surfBus);
    const surfLfo = ctx.createOscillator();
    surfLfo.type = 'sine';
    surfLfo.frequency.value = 0.14;
    const surfLfoDepth = ctx.createGain();
    surfLfoDepth.gain.value = 0.045;
    surfLfo.connect(surfLfoDepth).connect(surfBus.gain);
    surfLfo.start();
    this.surfGain = surfBus;

    // 4. Precipitation: highpass pink noise with a moving cutoff; plus a bright crackle layer.
    const rainBus = this.makeBus(ctx, master, 0);
    const rainSource = this.makeLoop(ctx, 'pink');
    const rainHigh = ctx.createBiquadFilter();
    rainHigh.type = 'highpass';
    rainHigh.frequency.value = 2200;
    rainHigh.Q.value = 0.65;
    const rainLevel = ctx.createGain();
    rainLevel.gain.value = 0.9;
    const rainCrackle = this.makeLoop(ctx, 'white');
    const crackleBand = ctx.createBiquadFilter();
    crackleBand.type = 'bandpass';
    crackleBand.frequency.value = 5200;
    crackleBand.Q.value = 3.2;
    const crackleLevel = ctx.createGain();
    crackleLevel.gain.value = 0.24;
    rainSource.connect(rainHigh).connect(rainLevel).connect(rainBus);
    rainCrackle.connect(crackleBand).connect(crackleLevel).connect(rainBus);
    this.rainGain = rainBus;
    this.rainFilter = rainHigh;

    // 5. Distant thunder sub-bus (bursts are scheduled into this gain).
    const thunderBus = this.makeBus(ctx, master, 0);
    this.thunderGain = thunderBus;

    // 6. Forest shimmer (harmonic air over dense canopies): narrow band-passed pink.
    const forestBus = this.makeBus(ctx, master, 0);
    const forestSource = this.makeLoop(ctx, 'pink');
    const forestBand = ctx.createBiquadFilter();
    forestBand.type = 'bandpass';
    forestBand.frequency.value = 1900;
    forestBand.Q.value = 1.6;
    const forestPanner = ctx.createStereoPanner();
    forestPanner.pan.value = 0.22;
    const forestLevel = ctx.createGain();
    forestLevel.gain.value = 0.5;
    forestSource.connect(forestBand).connect(forestPanner).connect(forestLevel).connect(forestBus);
    this.forestGain = forestBus;

    // 7. Arid hollow whistle: high-Q resonant bandpass at 1 kHz, Q = 8.
    const aridBus = this.makeBus(ctx, master, 0);
    const aridSource = this.makeLoop(ctx, 'white');
    const aridBand = ctx.createBiquadFilter();
    aridBand.type = 'bandpass';
    aridBand.frequency.value = 1000;
    aridBand.Q.value = 8.0;
    const aridLevel = ctx.createGain();
    aridLevel.gain.value = 0.35;
    aridSource.connect(aridBand).connect(aridLevel).connect(aridBus);
    this.aridGain = aridBus;
  }

  private makeBus(ctx: AudioContext, master: GainNode, initial: number): GainNode {
    const gain = ctx.createGain();
    gain.gain.value = initial;
    gain.connect(master);
    return gain;
  }

  private makeLoop(ctx: AudioContext, color: NoiseColor): AudioBufferSourceNode {
    const source = ctx.createBufferSource();
    const buffer = this.noiseBuffers[color];
    if (!buffer) throw new Error(`Noise buffer ${color} missing`);
    source.buffer = buffer;
    source.loop = true;
    source.start(ctx.currentTime);
    return source;
  }

  private createNoiseBuffer(ctx: AudioContext, color: NoiseColor): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * NOISE_SECONDS);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    const rng = createRng(color === 'white' ? 0x1111 : color === 'pink' ? 0x2222 : 0x3333);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      if (color === 'white') {
        for (let i = 0; i < length; i += 1) data[i] = rng() * 2 - 1;
      } else if (color === 'pink') {
        // Paul Kellet's economy pink-noise filter, state reset per channel.
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let b3 = 0;
        let b4 = 0;
        let b5 = 0;
        let b6 = 0;
        for (let i = 0; i < length; i += 1) {
          const white = rng() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.969 * b2 + white * 0.153852;
          b3 = 0.8665 * b3 + white * 0.3104856;
          b4 = 0.55 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.016898;
          data[i] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11, -1, 1);
          b6 = white * 0.115926;
        }
      } else {
        let last = 0;
        for (let i = 0; i < length; i += 1) {
          const white = rng() * 2 - 1;
          last = (last + 0.02 * white) / 1.02;
          data[i] = clamp(last * 3.5, -1, 1);
        }
      }
    }
    return buffer;
  }

  // ---------------------------------------------------------------------------
  // Real-time spatial morphing
  // ---------------------------------------------------------------------------

  update(input: AudioSpatialInput): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabled || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const wall = performance.now();
    if (wall - this.lastUpdateAt < 50) return;
    this.lastUpdateAt = wall;

    const tc = 0.14; // parameter smoothing time constant (seconds)

    // Orbital hush fades in above 2.2 planet radii from the centre.
    const orbital = smoothstep(2.2, 4.4, input.altitude);
    if (this.droneGain) this.droneGain.gain.setTargetAtTime(0.19 * orbital, now, 0.25);
    if (this.droneFilter) this.droneFilter.frequency.setTargetAtTime(lerp(118, 160, orbital), now, 0.4);

    const windNorm = clamp(input.windSpeedKmh / 95, 0, 1);
    const altitudeLift = 0.55 + 0.45 * orbital;
    if (this.windGain) this.windGain.gain.setTargetAtTime((0.035 + 0.22 * windNorm) * altitudeLift, now, tc);
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(260 + (1400 - 260) * windNorm, now, 0.22);
      this.windFilter.Q.setTargetAtTime(0.6 + 1.4 * windNorm, now, 0.3);
    }
    if (this.windPanner) {
      const pan = clamp(Math.sin((input.windBearingDeg * Math.PI) / 180) * 0.55, -0.65, 0.65);
      this.windPanner.pan.setTargetAtTime(pan, now, 0.3);
    }

    const surf = input.isOcean ? 1 : input.coastal ? 0.36 : 0.0;
    if (this.surfGain) this.surfGain.gain.setTargetAtTime(0.2 * surf, now, 0.35);

    const rain = clamp(input.precipitationPct / 100, 0, 1);
    const rainLevel = Math.pow(rain, 1.45) + 0.08 * clamp(input.stormEnergy, 0, 1);
    if (this.rainGain) this.rainGain.gain.setTargetAtTime(0.21 * rainLevel, now, 0.2);
    if (this.rainFilter) this.rainFilter.frequency.setTargetAtTime(1800 + 1400 * rain, now, 0.3);

    const freeze = smoothstep(-2, 6, input.temperatureC);
    const forest = (input.vegetationPct / 100) * freeze;
    if (this.forestGain) this.forestGain.gain.setTargetAtTime(0.065 * forest, now, 0.25);

    const aridity = clamp(1 - input.moisturePct / 100, 0, 1) * clamp(1 - input.vegetationPct / 100, 0, 1);
    const warmth = smoothstep(4, 26, input.temperatureC);
    if (this.aridGain) this.aridGain.gain.setTargetAtTime(0.05 * aridity * (0.35 + 0.65 * warmth), now, 0.3);

    if (input.stormEnergy > 0.65 && now >= this.nextThunderAt) {
      const strength = smoothstep(0.65, 0.9, input.stormEnergy);
      this.triggerThunder(strength * (0.55 + 0.45 * rain));
      this.nextThunderAt = now + 2.6 + this.rng() * 4.8;
    }
  }

  private triggerThunder(strength: number): void {
    const ctx = this.ctx;
    const bus = this.thunderGain;
    const brown = this.noiseBuffers.brown;
    if (!ctx || !bus || !brown) return;
    const now = ctx.currentTime;
    const duration = 3.1;
    const source = ctx.createBufferSource();
    source.buffer = brown;
    source.loop = true;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.Q.value = 1.1;
    lowpass.frequency.setValueAtTime(180, now);
    lowpass.frequency.exponentialRampToValueAtTime(55, now + 1.4);
    lowpass.frequency.exponentialRampToValueAtTime(42, now + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(Math.max(0.005, 0.5 * strength), now + 0.09);
    env.gain.exponentialRampToValueAtTime(0.09 * strength + 0.002, now + 0.7);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(lowpass).connect(env).connect(bus);
    source.start(now);
    source.stop(now + duration + 0.05);
    source.onended = () => {
      source.disconnect();
      lowpass.disconnect();
      env.disconnect();
    };
  }

  /** Short tactile triangle ping (18–32 ms) on discrete instrument changes. */
  playClick(kind: ClickKind = 'layer'): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.enabled || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const cfg: Record<ClickKind, { freq: number; freqEnd: number; dur: number; vol: number }> = {
      layer: { freq: 920, freqEnd: 760, dur: 0.022, vol: 0.055 },
      brush: { freq: 640, freqEnd: 560, dur: 0.026, vol: 0.06 },
      timeline: { freq: 760, freqEnd: 760, dur: 0.018, vol: 0.045 },
      impact: { freq: 520, freqEnd: 380, dur: 0.032, vol: 0.07 },
    };
    const c = cfg[kind];
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(c.freq, now);
    osc.frequency.exponentialRampToValueAtTime(c.freqEnd, now + c.dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(c.vol, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + c.dur);
    osc.connect(env).connect(master);
    osc.start(now);
    osc.stop(now + c.dur + 0.012);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
  }
}

export const audioEngine = new AudioEngine();
