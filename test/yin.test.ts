import { describe, expect, it } from 'vitest';
import { detectPitch } from '../src/dsp/yin';
import { harmonic, pluck, sine, whiteNoise } from './signals';

const SR = 48000;
const WINDOW = 4096;

/** Cents between an estimate and the true frequency. */
function centsError(estimated: number, truth: number): number {
  return 1200 * Math.log2(estimated / truth);
}

/**
 * A plucked note is not a stationary signal: the attack and the decaying
 * harmonics change the waveform inside the window, which moves the minimum of
 * the difference function by about a cent on the lowest strings. That is a
 * property of the signal, not of the estimator, so plucked signals are held to
 * two cents while stationary ones are held to a tenth.
 */
const PLUCK_TOLERANCE = 2;
const STATIONARY_TOLERANCE = 0.1;

describe('detectPitch', () => {
  const guitarFrequencies = [
    ['E2', 82.4069],
    ['A2', 110.0],
    ['D3', 146.832],
    ['G3', 195.998],
    ['B3', 246.942],
    ['E4', 329.628],
  ] as const;

  for (const [name, hz] of guitarFrequencies) {
    it(`reads ${name} (${hz} Hz) within two cents`, () => {
      const result = detectPitch(pluck(hz, SR, WINDOW), SR, { fmin: 60, fmax: 700 });
      expect(result).not.toBeNull();
      expect(Math.abs(centsError(result!.hz, hz))).toBeLessThan(PLUCK_TOLERANCE);
      expect(result!.clarity).toBeGreaterThan(0.9);
    });
  }

  it('is exact on stationary harmonic tones', () => {
    for (const hz of [82.4069, 110, 146.832, 196, 246.942, 329.628, 440, 880]) {
      const result = detectPitch(harmonic(hz, SR, WINDOW), SR, { fmin: 60, fmax: 1400 });
      expect(result).not.toBeNull();
      expect(Math.abs(centsError(result!.hz, hz))).toBeLessThan(STATIONARY_TOLERANCE);
    }
  });

  it('reads a clean sine within one cent', () => {
    for (const hz of [82.4069, 110, 220, 440, 880, 1000]) {
      const result = detectPitch(sine(hz, SR, WINDOW), SR, { fmin: 60, fmax: 1400 });
      expect(result).not.toBeNull();
      expect(Math.abs(centsError(result!.hz, hz))).toBeLessThan(1);
    }
  });

  it('reads a low bass note with an 8192-sample window', () => {
    const hz = 55; // A1, drop A
    const result = detectPitch(pluck(hz, SR, 8192), SR, { fmin: 35, fmax: 700 });
    expect(result).not.toBeNull();
    expect(Math.abs(centsError(result!.hz, hz))).toBeLessThan(PLUCK_TOLERANCE);
  });

  it('resolves a note that is 40 cents flat, not the neighbour', () => {
    const flat = 110 * Math.pow(2, -40 / 1200);
    const result = detectPitch(pluck(flat, SR, WINDOW), SR, { fmin: 60, fmax: 700 });
    expect(result).not.toBeNull();
    expect(Math.abs(centsError(result!.hz, flat))).toBeLessThan(PLUCK_TOLERANCE);
  });

  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(WINDOW), SR)).toBeNull();
  });

  it('returns null for white noise', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(detectPitch(whiteNoise(WINDOW, 0.4, seed), SR)).toBeNull();
    }
  });

  it('returns null when the buffer is too short', () => {
    expect(detectPitch(new Float32Array(64), SR)).toBeNull();
  });

  it('returns null when the range is impossible', () => {
    expect(detectPitch(sine(440, SR, WINDOW), SR, { fmin: 500, fmax: 100 })).toBeNull();
  });

  it('ignores a constant DC offset', () => {
    const signal = sine(220, SR, WINDOW, 0.4);
    for (let i = 0; i < signal.length; i++) signal[i] += 0.6;
    const result = detectPitch(signal, SR, { fmin: 60, fmax: 1400 });
    expect(result).not.toBeNull();
    expect(Math.abs(centsError(result!.hz, 220))).toBeLessThan(1);
  });

  it('stays accurate across a range of sample rates', () => {
    for (const rate of [44100, 48000, 96000]) {
      const result = detectPitch(pluck(196, rate, 4096), rate, { fmin: 60, fmax: 1400 });
      expect(result).not.toBeNull();
      expect(Math.abs(centsError(result!.hz, 196))).toBeLessThan(PLUCK_TOLERANCE);
    }
  });

  it('does not pick a subharmonic when the fundamental is weak', () => {
    // A real string can have its fundamental 6 dB below the second harmonic.
    // The period is still 1/f0, and the detector must not halve it.
    const hz = 110;
    const length = WINDOW;
    const signal = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / SR;
      signal[i] =
        0.3 * Math.sin(2 * Math.PI * hz * t) + 0.6 * Math.sin(2 * Math.PI * 2 * hz * t);
    }
    const result = detectPitch(signal, SR, { fmin: 60, fmax: 700 });
    expect(result).not.toBeNull();
    expect(Math.abs(centsError(result!.hz, hz))).toBeLessThan(1);
  });

  it('does not double a note whose second harmonic is loudest', () => {
    // A plucked low E: the fundamental is weak and the odd harmonics are only
    // just present, so the half-period dip is shallow but passes the threshold.
    // Without the correction this reports 2f and the app shows the wrong
    // string, because the nearest target to E3 is D3.
    const f0 = 82.4069;
    const length = WINDOW;
    const signal = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / SR;
      signal[i] =
        0.05 * Math.sin(2 * Math.PI * f0 * t) +
        1.0 * Math.sin(2 * Math.PI * 2 * f0 * t) +
        0.1 * Math.sin(2 * Math.PI * 3 * f0 * t) +
        0.05 * Math.sin(2 * Math.PI * 4 * f0 * t);
    }
    const result = detectPitch(signal, SR, { fmin: 66, fmax: 415 });
    expect(result).not.toBeNull();
    expect(Math.abs(centsError(result!.hz, f0))).toBeLessThan(5);
  });

  it('still reads a real second harmonic as itself', () => {
    // A note that genuinely sits at 2f must not be halved by the correction.
    for (const hz of [82.4069, 110, 146.832, 196, 246.942, 329.628]) {
      const result = detectPitch(sine(hz, SR, WINDOW), SR, { fmin: 66, fmax: 415 });
      expect(result, String(hz)).not.toBeNull();
      expect(Math.abs(centsError(result!.hz, hz)), String(hz)).toBeLessThan(1);
    }
  });

  it('is fast enough to run in real time', () => {
    const frame = pluck(82.4069, SR, 8192);
    const options = { fmin: 41, fmax: 660 };

    // Warm up, then take the best of several runs. The worker analyses one
    // 8192-sample window per 2048-sample hop, which is 42.7 ms at 48 kHz, so
    // the intrinsic cost must sit well under that. A mean would measure how
    // busy the machine is as much as how fast the code is; the best run is the
    // stable measure, and scheduling noise can only make a run slower.
    for (let i = 0; i < 3; i++) detectPitch(frame, SR, options);

    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 15; i++) {
      const started = performance.now();
      detectPitch(frame, SR, options);
      best = Math.min(best, performance.now() - started);
    }

    expect(best).toBeLessThan(15);
  });
});
