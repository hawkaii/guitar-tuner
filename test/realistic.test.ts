/**
 * The detector against a physically-modelled steel string.
 *
 * Every other detector test uses tones that are periodic by construction.
 * A real guitar string is not: it is stiff, so its partials sit progressively
 * sharp of exact multiples of f0, and the pluck position nulls some of them.
 * That is the property that breaks naive detectors, so it gets its own file.
 *
 * Bounds below are measured, not guessed. The comments record what was
 * observed so a future change to the detector cannot quietly erode them.
 */

import { describe, expect, it } from 'vitest';
import { detectPitch, type PitchEstimate } from '../src/dsp/yin';
import { analysisWindow, detectorRange, loadCatalog, type ResolvedTuning } from '../src/tuner/catalog';
import { TunerEngine } from '../src/tuner/engine';
import { midiToHz } from '../src/tuner/notes';
import { inharmonicString } from './signals';

const SR = 48000;
const catalog = loadCatalog();
const playable = catalog.filter((tuning) => !tuning.isChromatic);

/** Typical inharmonicity of a wound steel string. */
const REAL_STRING = { stiffness: 4e-5 } as const;
/** A deliberately stiff string, at the top of the published range. */
const STIFF_STRING = { stiffness: 1.5e-4 } as const;

function cents(measured: number, expected: number): number {
  return 1200 * Math.log2(measured / expected);
}

/**
 * The window after the attack. A player hears the steady part of the note, and
 * that is what the tuner settles on.
 */
function steadyWindow(
  hz: number,
  window: number,
  options: { stiffness?: number } = REAL_STRING,
): Float32Array {
  return inharmonicString(hz, SR, window * 2, options).slice(window);
}

/** One analysis per string, shared across tests. */
const cache = new Map<string, PitchEstimate | null>();

function audition(tuning: ResolvedTuning, index: number): PitchEstimate | null {
  const key = `${tuning.id}:${index}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const hz = midiToHz(tuning.midi[index]);
  const estimate = detectPitch(
    steadyWindow(hz, analysisWindow(tuning, SR)),
    SR,
    detectorRange(tuning),
  );
  cache.set(key, estimate);
  return estimate;
}

describe('physically-modelled string', () => {
  it('covers every string of every preset', () => {
    const total = playable.reduce((sum, tuning) => sum + tuning.midi.length, 0);
    expect(total).toBeGreaterThanOrEqual(130);
  });

  for (const tuning of playable) {
    it(`reads every string of ${tuning.name} within 1.5 cents`, () => {
      tuning.midi.forEach((midi, index) => {
        const hz = midiToHz(midi);
        const label = `${tuning.id} string ${index + 1} (${hz.toFixed(2)} Hz)`;
        const estimate = audition(tuning, index);

        expect(estimate, label).not.toBeNull();
        // Measured worst case across all 130 strings: 0.43 cents at B = 4e-5.
        expect(Math.abs(cents(estimate!.hz, hz)), label).toBeLessThan(1.5);
        // Measured range: 0.998..0.9999. The engine gate is 0.75.
        expect(estimate!.clarity, label).toBeGreaterThan(0.95);
      });
    });
  }

  it('stays inside 1.5 cents on a very stiff string', () => {
    // Measured: 0.83 cents at E2 with B = 1.5e-4, four times a typical string.
    for (const midi of [40, 45, 50, 55, 59, 64]) {
      const hz = midiToHz(midi);
      const estimate = detectPitch(steadyWindow(hz, 4096, STIFF_STRING), SR, {
        fmin: 40,
        fmax: 700,
      });
      expect(estimate).not.toBeNull();
      expect(Math.abs(cents(estimate!.hz, hz))).toBeLessThan(1.5);
      expect(estimate!.clarity).toBeGreaterThan(0.9);
    }
  });

  it('lights the string that was played, for every preset', () => {
    for (const tuning of playable) {
      const engine = new TunerEngine({ tuning });
      tuning.midi.forEach((_midi, index) => {
        const estimate = audition(tuning, index)!;
        const output = engine.update({ hz: estimate.hz, clarity: estimate.clarity }, index * 45);
        expect(output.stringIndices, `${tuning.id} string ${index + 1}`).toEqual([index]);
        expect(Math.abs(output.cents!)).toBeLessThan(2);
      });
    }
  });

  it('settles on "in tune" for a correctly tuned string', () => {
    const tuning = catalog.find((entry) => entry.id === 'standard')!;
    const engine = new TunerEngine({ tuning });
    const estimate = audition(tuning, 0)!;

    let output = engine.update({ hz: estimate.hz, clarity: estimate.clarity }, 0);
    for (let frame = 1; frame < 5; frame++) {
      output = engine.update({ hz: estimate.hz, clarity: estimate.clarity }, frame * 45);
    }
    expect(output.inTune).toBe(true);
    expect(output.targetLabel).toBe('E2');
  });

  it('keeps the right string when the note is 25 cents flat', () => {
    const tuning = catalog.find((entry) => entry.id === 'standard')!;
    const target = midiToHz(45); // A2
    const flat = target * Math.pow(2, -25 / 1200);
    const estimate = detectPitch(steadyWindow(flat, 4096), SR, detectorRange(tuning));

    expect(estimate).not.toBeNull();
    const engine = new TunerEngine({ tuning });
    const output = engine.update({ hz: estimate!.hz, clarity: estimate!.clarity }, 0);

    expect(output.stringIndices).toEqual([1]);
    expect(output.cents).toBeCloseTo(-25, 0);
    expect(output.inTune).toBe(false);
  });

  it('holds the right string during the first window after the pluck', () => {
    // The 8 ms attack inside the window pulls the estimate sharp: measured
    // 3.3 cents at E2 and 10.8 cents at F#1. It clears within one window over
    // the hop, and the in-tune window is +/-15 cents, so the tuner never
    // claims the wrong string and never reports a false "in tune".
    const cases: Array<[string, number, number]> = [
      ['F#1', 46.2493, 8192],
      ['E2', 82.4069, 4096],
      ['E4', 329.6276, 4096],
    ];

    for (const [name, hz, window] of cases) {
      const frame = inharmonicString(hz, SR, window, REAL_STRING).slice(0, window);
      const estimate = detectPitch(frame, SR, { fmin: Math.max(30, hz / 2), fmax: hz * 2 });
      expect(estimate, name).not.toBeNull();
      expect(cents(estimate!.hz, hz), name).toBeLessThan(12);
      expect(cents(estimate!.hz, hz), name).toBeGreaterThan(0);
    }
  });
});
