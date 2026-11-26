/**
 * Deterministic test signals. No randomness unless a seed is passed, so a
 * failing test always reproduces.
 */

/** Small, fast, deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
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
 * A plucked string: harmonics with 1/k amplitude, a decaying envelope and a
 * short attack. Close enough to a guitar that the detector sees what it will
 * see in the browser.
 */
export function pluck(hz: number, sampleRate: number, length: number): Float32Array {
  const out = new Float32Array(length);
  const harmonics = Math.max(1, Math.min(12, Math.floor(4000 / hz)));
  const random = rng(Math.round(hz * 1000));

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t * 300);
    const decay = Math.exp(-t * 1.6);
    let value = 0;
    for (let k = 1; k <= harmonics; k++) {
      value += (Math.sin(2 * Math.PI * hz * k * t + k * 0.7) / k) * Math.exp(-t * 0.35 * k);
    }
    out[i] = value * attack * decay * 0.35 + (random() - 0.5) * 0.002;
  }
  return out;
}

export function sine(hz: number, sampleRate: number, length: number, amplitude = 0.5): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / sampleRate);
  }
  return out;
}

/**
 * Harmonics with no envelope at all. Perfectly stationary, so it measures the
 * algorithm rather than the signal: any error here is a detector error.
 */
export function harmonic(hz: number, sampleRate: number, length: number): Float32Array {
  const out = new Float32Array(length);
  const harmonics = Math.max(1, Math.min(12, Math.floor(4000 / hz)));
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let value = 0;
    for (let k = 1; k <= harmonics; k++) {
      value += Math.sin(2 * Math.PI * hz * k * t + k * 0.7) / k;
    }
    out[i] = value * 0.35;
  }
  return out;
}

export function whiteNoise(length: number, amplitude = 0.4, seed = 1234): Float32Array {
  const random = rng(seed);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = (random() * 2 - 1) * amplitude;
  return out;
}

export interface StringOptions {
  /** Inharmonicity: partial n sits at n*f0*sqrt(1 + B*n^2). */
  stiffness?: number;
  /** Pluck distance from the bridge, as a fraction of the scale length. */
  pluckPosition?: number;
  /** Overall decay rate, per second. */
  damping?: number;
  /** Peak amplitude of the added room noise. */
  noise?: number;
  seed?: number;
  /** Attack time in milliseconds. A real pluck is not instant. */
  attackMs?: number;
}

/**
 * A physically-shaped plucked string.
 *
 * A real string is stiff, so its partials are *not* exact multiples of f0:
 * they sit progressively sharp. That is the one property synthetic harmonic
 * tones never have, and it is what makes a detector fail on a real guitar.
 *
 * The pluck position also nulls every partial whose wavelength divides the
 * plucking point, which is why a real string's spectrum is not a clean 1/n
 * series.
 */
export function inharmonicString(
  hz: number,
  sampleRate: number,
  length: number,
  options: StringOptions = {},
): Float32Array {
  const stiffness = options.stiffness ?? 4e-5;
  const pluckPosition = options.pluckPosition ?? 0.13;
  const damping = options.damping ?? 1.1;
  const noise = options.noise ?? 0.004;
  const attackMs = options.attackMs ?? 8;
  const random = rng(options.seed ?? 7);

  const limit = sampleRate * 0.45;
  const frequencies: number[] = [];
  const amplitudes: number[] = [];

  for (let n = 1; n < 48; n++) {
    const partial = n * hz * Math.sqrt(1 + stiffness * n * n);
    if (partial >= limit) break;
    // A string plucked at distance p has modal amplitudes proportional to
    // sin(n*pi*p) / n^2. The 1/n^2 roll-off matters: it decides how much the
    // (increasingly sharp) high partials can pull the period estimate.
    const amplitude = Math.sin(Math.PI * n * pluckPosition) / (n * n);
    if (Math.abs(amplitude) < 1e-7) break;
    frequencies.push(partial);
    amplitudes.push(amplitude);
  }

  // Advance phase and envelope by multiplication so the inner loop has a
  // single transcendental call per partial per sample.
  const count = frequencies.length;
  const phase = new Float64Array(count);
  const phaseStep = new Float64Array(count);
  const envelope = new Float64Array(count);
  const envelopeStep = new Float64Array(count);

  for (let k = 0; k < count; k++) {
    phaseStep[k] = (2 * Math.PI * frequencies[k]) / sampleRate;
    envelope[k] = amplitudes[k];
    envelopeStep[k] = Math.exp(-(damping * (1 + 0.35 * (k + 1))) / sampleRate);
  }

  const out = new Float32Array(length);
  const attackSamples = Math.max(1, Math.round((attackMs / 1000) * sampleRate));

  for (let i = 0; i < length; i++) {
    let value = 0;
    for (let k = 0; k < count; k++) {
      value += envelope[k] * Math.sin(phase[k]);
      phase[k] += phaseStep[k];
      envelope[k] *= envelopeStep[k];
    }
    const attack = attackMs <= 0 ? 1 : Math.min(1, i / attackSamples);
    out[i] = value * attack;
  }

  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const scale = peak > 0 ? 0.4 / peak : 0;
  for (let i = 0; i < length; i++) {
    out[i] = out[i] * scale + (random() - 0.5) * noise;
  }
  return out;
}
