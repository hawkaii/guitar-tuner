import { describe, expect, it } from 'vitest';
import { ABSOLUTE_FLOOR, frameRms, LevelGate } from '../src/dsp/gate';
import { detectPitch } from '../src/dsp/yin';
import { detectorRange, loadCatalog } from '../src/tuner/catalog';
import { midiToHz } from '../src/tuner/notes';
import { inharmonicString, sine } from './signals';

const SR = 48000;
const standard = loadCatalog().find((tuning) => tuning.id === 'standard')!;

describe('frameRms', () => {
  it('measures the level of a sine', () => {
    const frame = sine(110, SR, 4096, 0.5);
    // 4096 samples is not a whole number of cycles, so allow a little slop.
    expect(frameRms(frame)).toBeGreaterThan(0.34);
    expect(frameRms(frame)).toBeLessThan(0.37);
  });

  it('is zero for silence and counts a DC offset as level', () => {
    expect(frameRms(new Float32Array(4096))).toBe(0);
    const shifted = sine(110, SR, 4096, 0.4);
    for (let i = 0; i < shifted.length; i++) shifted[i] += 0.7;
    expect(frameRms(shifted)).toBeCloseTo(Math.sqrt(0.49 + 0.4 * 0.4 / 2), 1);
  });
});

describe('LevelGate', () => {
  it('accepts a plucked string and rejects room noise', () => {
    const gate = new LevelGate();
    expect(gate.accepts(0.02)).toBe(true);
    expect(gate.accepts(0.0005)).toBe(false);
  });

  it('never opens below the absolute floor', () => {
    const gate = new LevelGate();
    expect(gate.accepts(ABSOLUTE_FLOOR / 2)).toBe(false);
    expect(gate.accepts(ABSOLUTE_FLOOR * 4)).toBe(true);
  });

  it('follows a quiet room, so a quiet guitar still reads', () => {
    const gate = new LevelGate();
    for (let frame = 0; frame < 40; frame++) gate.accepts(0.0003);
    // A note at 0.006 is 20x the room the gate has learned.
    expect(gate.accepts(0.006)).toBe(true);
  });

  it('stays open through a sustained note', () => {
    const gate = new LevelGate();
    for (let frame = 0; frame < 40; frame++) gate.accepts(0.15);
    expect(gate.accepts(0.15)).toBe(true);
    // The quiet estimate rises only 2% per frame, so a long note is not cut.
    expect(gate.accepts(0.06)).toBe(true);
  });

  it('drops the ring-out once the level returns to the room', () => {
    const gate = new LevelGate();
    for (let frame = 0; frame < 60; frame++) gate.accepts(0.12);
    // A decaying tail: still musical, but approaching the learned quiet level.
    for (let frame = 0; frame < 60; frame++) gate.accepts(0.0012);
    expect(gate.accepts(0.0012)).toBe(false);
  });

  it('resets', () => {
    const gate = new LevelGate();
    for (let frame = 0; frame < 60; frame++) gate.accepts(0.0003);
    gate.reset();
    expect(gate.accepts(0.001)).toBe(false);
    expect(gate.accepts(0.01)).toBe(true);
  });
});

describe('mains hum', () => {
  // The bug this guards against: hum is perfectly periodic, YIN reports it
  // with clarity 1.0 at any level, and 50 Hz reads as G1. Before the search
  // range was tightened it displayed as a note nobody played.
  it('is never reported for standard tuning', () => {
    const range = detectorRange(standard);
    for (const hz of [50, 60]) {
      for (const amplitude of [0.002, 0.02, 0.2]) {
        const frame = sine(hz, SR, 4096, amplitude);
        const result = detectPitch(frame, SR, range);
        expect(result, `${hz} Hz at ${amplitude}`).toBeNull();
      }
    }
  });

  it('keeps 50 and 60 Hz outside the range for every preset above B1', () => {
    const catalog = loadCatalog();
    for (const tuning of catalog) {
      if (tuning.isChromatic) continue;
      if (tuning.minHz >= 66) {
        expect(detectorRange(tuning).fmin, tuning.id).toBeGreaterThanOrEqual(66);
      }
    }
  });

  it('still finds a string three semitones flat', () => {
    const hz = midiToHz(40) * Math.pow(2, -3 / 12);
    // Steady window, past the pick transient.
    const frame = inharmonicString(hz, SR, 8192).slice(4096);
    const result = detectPitch(frame, SR, detectorRange(standard));
    expect(result).not.toBeNull();
    expect(Math.abs(1200 * Math.log2(result!.hz / hz))).toBeLessThan(2);
  });

  it('still reads a normal string with the new range', () => {
    for (const midi of [40, 45, 50, 55, 59, 64]) {
      const hz = midiToHz(midi);
      const frame = inharmonicString(hz, SR, 4096);
      const result = detectPitch(frame, SR, detectorRange(standard));
      expect(result, midiToHz(midi).toFixed(2)).not.toBeNull();
    }
  });
});
