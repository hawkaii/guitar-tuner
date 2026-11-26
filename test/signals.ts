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
