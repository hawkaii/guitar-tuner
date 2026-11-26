/**
 * Turns a stream of pitch readings into what the UI should show.
 *
 * This module is pure: it has no DOM, no timers and no audio. `update()` takes
 * a reading and a timestamp, so every behaviour below is testable.
 *
 * Rules, in order:
 *   - a reading must be clear enough to trust;
 *   - the nearest target note in the selected tuning wins;
 *   - if the nearest target is more than `maxDistanceCents` away, no string is
 *     claimed (the note is outside the tuning);
 *   - cents are smoothed with a median, then a 1-cent deadband;
 *   - "in tune" latches over several frames so it does not flicker;
 *   - after `silenceMs` without a note, everything resets.
 */

import { hzToMidi, midiToNote } from './notes';
import type { ResolvedTuning } from './catalog';

export interface Reading {
  hz: number;
  clarity: number;
}

export interface EngineOptions {
  tuning: ResolvedTuning;
  a4?: number;
  /** |cents| at or below this counts as in tune. */
  inTuneCents?: number;
  /** Readings below this clarity are ignored. */
  minClarity?: number;
  /** Beyond this distance from every target, no string is claimed. */
  maxDistanceCents?: number;
  /** Median window length for cents. */
  smoothing?: number;
  /** Frames kept in the in-tune latch. */
  latchFrames?: number;
  /** Fraction of latched frames that must be in tune. */
  latchRatio?: number;
  /** Silence, in ms, before the reading is cleared. */
  silenceMs?: number;
}

export interface TunerOutput {
  /** A usable note is present in this frame. */
  heard: boolean;
  hz: number | null;
  clarity: number;
  /** Smoothed distance from the target, in cents. Positive is sharp. */
  cents: number | null;
  inTune: boolean;
  /** Every string index that shares the matched target. */
  stringIndices: number[];
  targetMidi: number | null;
  /** Note label of the target, e.g. "E2". */
  targetLabel: string | null;
  /** Note label of what was actually measured, e.g. "F2". */
  measuredLabel: string | null;
}

const DEFAULTS = {
  a4: 440,
  inTuneCents: 15,
  minClarity: 0.75,
  maxDistanceCents: 500,
  smoothing: 3,
  latchFrames: 5,
  latchRatio: 0.7,
  silenceMs: 1000,
} as const;

/**
 * Concert pitch bounds. Below 415 the low strings of a down-tuned guitar stop
 * fitting the detector's search range; above 466 nothing musical changes.
 */
export const A4_MIN = 415;
export const A4_MAX = 466;
export const A4_DEFAULT = DEFAULTS.a4;

export const EMPTY_OUTPUT: TunerOutput = Object.freeze({
  heard: false,
  hz: null,
  clarity: 0,
  cents: null,
  inTune: false,
  stringIndices: [],
  targetMidi: null,
  targetLabel: null,
  measuredLabel: null,
});

/** A 1-cent band the needle may sit inside without moving. */
const DEADBAND_CENTS = 1;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export class TunerEngine {
  private tuning: ResolvedTuning;
  private a4: number;
  private readonly inTuneCents: number;
  private readonly minClarity: number;
  private readonly maxDistanceCents: number;
  private readonly smoothing: number;
  private readonly latchFrames: number;
  private readonly latchRatio: number;
  private readonly silenceMs: number;

  private recent: number[] = [];
  private latch: boolean[] = [];
  private displayed: number | null = null;
  private lastHeard = Number.NEGATIVE_INFINITY;
  private last: TunerOutput = EMPTY_OUTPUT;
  private lastString: string | null = null;

  constructor(options: EngineOptions) {
    this.tuning = options.tuning;
    this.a4 = options.a4 ?? DEFAULTS.a4;
    this.inTuneCents = options.inTuneCents ?? DEFAULTS.inTuneCents;
    this.minClarity = options.minClarity ?? DEFAULTS.minClarity;
    this.maxDistanceCents = options.maxDistanceCents ?? DEFAULTS.maxDistanceCents;
    this.smoothing = Math.max(1, options.smoothing ?? DEFAULTS.smoothing);
    this.latchFrames = Math.max(1, options.latchFrames ?? DEFAULTS.latchFrames);
    this.latchRatio = options.latchRatio ?? DEFAULTS.latchRatio;
    this.silenceMs = options.silenceMs ?? DEFAULTS.silenceMs;
  }

  setTuning(tuning: ResolvedTuning): void {
    if (tuning.id === this.tuning.id) return;
    this.tuning = tuning;
    this.reset();
  }

  getTuning(): ResolvedTuning {
    return this.tuning;
  }

  getA4(): number {
    return this.a4;
  }

  /**
   * Change concert pitch. Every stored cent value was measured against the old
   * mapping, so the reading is cleared rather than reinterpreted.
   */
  setA4(hz: number): void {
    if (!Number.isFinite(hz)) return;
    const next = Math.round(Math.min(A4_MAX, Math.max(A4_MIN, hz)));
    if (next === this.a4) return;
    this.a4 = next;
    this.reset();
  }

  reset(): void {
    this.recent = [];
    this.latch = [];
    this.displayed = null;
    this.lastHeard = Number.NEGATIVE_INFINITY;
    this.last = EMPTY_OUTPUT;
    this.lastString = null;
  }

  update(reading: Reading | null, now: number): TunerOutput {
    const usable =
      reading !== null &&
      Number.isFinite(reading.hz) &&
      reading.hz > 0 &&
      Number.isFinite(reading.clarity) &&
      reading.clarity >= this.minClarity;

    if (!usable) return this.handleSilence(now);

    this.lastHeard = now;
    const measuredMidi = hzToMidi(reading.hz, this.a4);
    const match = this.match(measuredMidi);

    // A different string invalidates the history; the median must not blend
    // the old string's cents with the new one's.
    const key = match.stringIndices.join(',');
    if (key !== this.lastString) {
      this.recent = [];
      this.latch = [];
      this.displayed = null;
      this.lastString = key;
    }

    this.recent.push(match.cents);
    if (this.recent.length > this.smoothing) this.recent.shift();

    const smoothed = median(this.recent);
    if (this.displayed === null || Math.abs(smoothed - this.displayed) >= DEADBAND_CENTS) {
      this.displayed = smoothed;
    }
    const cents = this.displayed;

    const frameInTune = Math.abs(cents) <= this.inTuneCents;
    this.latch.push(frameInTune);
    if (this.latch.length > this.latchFrames) this.latch.shift();
    const inTuneCount = this.latch.reduce((sum, value) => sum + (value ? 1 : 0), 0);
    // The window must be full before it can report "in tune", otherwise a
    // single good frame would light up the display and flicker.
    const inTune =
      this.latch.length === this.latchFrames && inTuneCount / this.latch.length >= this.latchRatio;

    const targetMidi = match.targetMidi;
    const output: TunerOutput = {
      heard: true,
      hz: reading.hz,
      clarity: reading.clarity,
      cents,
      inTune,
      stringIndices: match.stringIndices,
      targetMidi,
      targetLabel: midiToNote(targetMidi).label,
      measuredLabel: midiToNote(measuredMidi).label,
    };
    this.last = output;
    return output;
  }

  private handleSilence(now: number): TunerOutput {
    if (now - this.lastHeard > this.silenceMs) {
      this.reset();
      return EMPTY_OUTPUT;
    }
    // Inside the hold window the needle stays put but is marked as not heard,
    // so the UI can dim it without the value jumping.
    return { ...this.last, heard: false };
  }

  private match(measuredMidi: number): {
    stringIndices: number[];
    targetMidi: number;
    cents: number;
  } {
    const targets = this.tuning.midi;

    // Chromatic mode has no fixed strings: the nearest semitone is the target.
    if (targets.length === 0) {
      const targetMidi = Math.round(measuredMidi);
      return {
        stringIndices: [],
        targetMidi,
        cents: 100 * (measuredMidi - targetMidi),
      };
    }

    let bestDistance = Number.POSITIVE_INFINITY;
    for (const target of targets) {
      const distance = Math.abs(measuredMidi - target);
      if (distance < bestDistance) bestDistance = distance;
    }

    // The note is far outside this tuning: report it, but claim no string.
    if (bestDistance * 100 > this.maxDistanceCents) {
      const targetMidi = Math.round(measuredMidi);
      return {
        stringIndices: [],
        targetMidi,
        cents: 100 * (measuredMidi - targetMidi),
      };
    }

    const stringIndices: number[] = [];
    targets.forEach((target, index) => {
      if (Math.abs(measuredMidi - target) === bestDistance) stringIndices.push(index);
    });

    const targetMidi = targets[stringIndices[0]];
    return {
      stringIndices,
      targetMidi,
      cents: 100 * (measuredMidi - targetMidi),
    };
  }
}
