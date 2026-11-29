/**
 * Turns a stream of pitch readings into what the UI should show.
 *
 * Pure: no DOM, no timers, no audio. `update()` takes a reading and a
 * timestamp, so every behaviour below is testable.
 *
 * The displayed cents are deliberately raw. A plucked string measures to about
 * a third of a cent per frame, and the gauge maps 200 cents to 200 px, so one
 * frame of noise is a third of a pixel. Smoothing here would only add lag.
 *
 * The one filtered value is the in-tune decision: a running ratio instead of a
 * per-frame flag, so the checkmark cannot flicker on a single stray frame.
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
  /** |cents| at or below this counts as an in-tune frame. */
  inTuneCents?: number;
  /** Readings below this clarity are ignored. */
  minClarity?: number;
  /** Beyond this distance from every target, no string is claimed. */
  maxDistanceCents?: number;
  /** In auto mode, how much closer another string must be before it takes over. */
  switchMarginCents?: number;
  /** Weight of the newest frame in the in-tune ratio. */
  ratioAlpha?: number;
  /** In tune when the ratio exceeds this. */
  inTuneThreshold?: number;
  /** Silence, in ms, before the reading is cleared. */
  silenceMs?: number;
}

export interface TunerOutput {
  /** A usable note is present in this frame. */
  heard: boolean;
  hz: number | null;
  clarity: number;
  /** Distance from the target, in cents. Positive is sharp. */
  cents: number | null;
  inTune: boolean;
  /** Running fraction of recent frames that were in tune. */
  inTuneRatio: number;
  /** Every string index that shares the matched target. */
  stringIndices: number[];
  /** True when a single string is pinned by the player. */
  locked: boolean;
  targetMidi: number | null;
  /** Note label of the target, e.g. "E2". */
  targetLabel: string | null;
  /** Note label of what was actually measured, e.g. "F2". */
  measuredLabel: string | null;
}

const DEFAULTS = {
  a4: 440,
  inTuneCents: 5,
  minClarity: 0.75,
  maxDistanceCents: 500,
  // Auto mode keeps the string it already has unless another is at least a
  // semitone closer. Without this a reading on a string boundary flickers
  // between two notes.
  switchMarginCents: 100,
  // 0.35 reaches the 0.9 threshold in six frames, about half a second at the
  // 85 ms analysis cadence. It drops below the threshold on the first bad
  // frame, so it leaves the green state immediately.
  ratioAlpha: 0.35,
  inTuneThreshold: 0.9,
  silenceMs: 1000,
} as const;

export const EMPTY_OUTPUT: TunerOutput = Object.freeze({
  heard: false,
  hz: null,
  clarity: 0,
  cents: null,
  inTune: false,
  inTuneRatio: 0,
  stringIndices: [],
  locked: false,
  targetMidi: null,
  targetLabel: null,
  measuredLabel: null,
});

/**
 * Concert pitch bounds. Below 415 the low strings of a down-tuned guitar stop
 * fitting the detector's search range; above 466 nothing musical changes.
 */
export const A4_MIN = 415;
export const A4_MAX = 466;
export const A4_DEFAULT = DEFAULTS.a4;

export class TunerEngine {
  private tuning: ResolvedTuning;
  private a4: number;
  private readonly inTuneCents: number;
  private readonly minClarity: number;
  private readonly maxDistanceCents: number;
  private readonly switchMarginCents: number;
  private readonly ratioAlpha: number;
  private readonly inTuneThreshold: number;
  private readonly silenceMs: number;

  private ratio = 0;
  private lastHeard = Number.NEGATIVE_INFINITY;
  private last: TunerOutput = EMPTY_OUTPUT;
  private lastString: string | null = null;
  /** String index pinned by the player, or null in auto mode. */
  private target: number | null = null;
  /** Last string chosen in auto mode, used for the switch margin. */
  private sticky: number | null = null;

  constructor(options: EngineOptions) {
    this.tuning = options.tuning;
    this.a4 = options.a4 ?? DEFAULTS.a4;
    this.inTuneCents = options.inTuneCents ?? DEFAULTS.inTuneCents;
    this.minClarity = options.minClarity ?? DEFAULTS.minClarity;
    this.maxDistanceCents = options.maxDistanceCents ?? DEFAULTS.maxDistanceCents;
    this.switchMarginCents = options.switchMarginCents ?? DEFAULTS.switchMarginCents;
    this.ratioAlpha = options.ratioAlpha ?? DEFAULTS.ratioAlpha;
    this.inTuneThreshold = options.inTuneThreshold ?? DEFAULTS.inTuneThreshold;
    this.silenceMs = options.silenceMs ?? DEFAULTS.silenceMs;
  }

  setTuning(tuning: ResolvedTuning): void {
    if (tuning.id === this.tuning.id) return;
    this.tuning = tuning;
    if (this.target !== null) {
      this.target = Math.min(this.target, Math.max(0, tuning.midi.length - 1));
    }
    this.reset();
  }

  getTuning(): ResolvedTuning {
    return this.tuning;
  }

  getA4(): number {
    return this.a4;
  }

  /**
   * Pin one string, or pass null for auto.
   *
   * A pinned string is measured against that target and nothing else, so the
   * displayed note cannot change while the player tunes it. This is what
   * GuitarTuna's string buttons do: they switch auto off and fix the target.
   */
  setTarget(index: number | null): void {
    const last = this.tuning.midi.length - 1;
    const next =
      index === null ? null : Math.max(0, Math.min(last, Math.round(index)));
    if (next === this.target) return;
    this.target = next;
    this.sticky = next;
    this.reset();
  }

  getTarget(): number | null {
    return this.target;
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
    this.ratio = 0;
    this.lastHeard = Number.NEGATIVE_INFINITY;
    this.last = EMPTY_OUTPUT;
    this.lastString = null;
    this.sticky = this.target;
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

    // A string's harmonics are exact multiples of its own frequency, so an
    // estimate an octave or two from the string being tuned is that string
    // misread, not a new one. Hold the last good reading rather than jumping
    // to another string. This is the E2 -> D3 confusion: 164 Hz is the second
    // harmonic of the low E, and the nearest target to it is D3.
    if (this.isHarmonicOfHeld(measuredMidi)) {
      return { ...this.last, heard: false, inTune: false };
    }

    const match = this.match(measuredMidi);

    // A different string invalidates the ratio; agreement about the old string
    // must not carry over to the new one.
    const key = match.stringIndices.join(',');
    if (key !== this.lastString) {
      this.ratio = 0;
      this.lastString = key;
    }

    const frameInTune = Math.abs(match.cents) <= this.inTuneCents;    this.ratio += this.ratioAlpha * ((frameInTune ? 1 : 0) - this.ratio);
    const inTune = this.ratio > this.inTuneThreshold;

    const targetMidi = match.targetMidi;
    const output: TunerOutput = {
      heard: true,
      hz: reading.hz,
      clarity: reading.clarity,
      cents: match.cents,
      inTune,
      inTuneRatio: this.ratio,
      stringIndices: match.stringIndices,
      locked: this.target !== null,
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
    // Inside the hold window the reading stays put but is marked as not heard,
    // so the UI can dim it without the value jumping.
    return { ...this.last, heard: false };
  }

  /** True when the reading is a harmonic (or sub-harmonic) of the held string. */
  private isHarmonicOfHeld(measuredMidi: number): boolean {
    const held = this.target ?? this.sticky;
    if (held === null) return false;
    const target = this.tuning.midi[held];
    if (target === undefined) return false;

    const semitones = Math.abs(measuredMidi - target);
    const octaves = Math.round(semitones / 12);
    if (octaves < 1 || octaves > 3) return false;
    // Within 30 cents of an exact octave multiple.
    if (Math.abs(semitones - octaves * 12) >= 0.3) return false;

    // If the estimate is itself a string in this tuning, the player may simply
    // have moved to it. Only hold when it is a harmonic and nothing else.
    return !this.tuning.midi.some((midi) => Math.abs(measuredMidi - midi) < 0.3);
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

    // Pinned: measure against that string and nothing else.
    if (this.target !== null) {
      const targetMidi = targets[this.target];
      const stringIndices: number[] = [];
      targets.forEach((target, index) => {
        if (target === targetMidi) stringIndices.push(index);
      });
      return {
        stringIndices,
        targetMidi,
        cents: 100 * (measuredMidi - targetMidi),
      };
    }

    // Auto: nearest target, with a margin so a borderline reading cannot make
    // the displayed note flicker between two strings.
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    targets.forEach((target, index) => {
      const distance = Math.abs(measuredMidi - target);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    });

    const sticky = this.sticky;
    if (sticky !== null && sticky >= 0 && sticky < targets.length) {
      const stickyDistance = Math.abs(measuredMidi - targets[sticky]);
      if (stickyDistance <= bestDistance + this.switchMarginCents / 100) {
        bestIndex = sticky;
        bestDistance = stickyDistance;
      }
    }
    this.sticky = bestIndex;

    // The note is far outside this tuning: report it, but claim no string.
    if (bestDistance * 100 > this.maxDistanceCents) {
      const targetMidi = Math.round(measuredMidi);
      return {
        stringIndices: [],
        targetMidi,
        cents: 100 * (measuredMidi - targetMidi),
      };
    }

    const targetMidi = targets[bestIndex];
    const stringIndices: number[] = [];
    targets.forEach((target, index) => {
      if (target === targetMidi) stringIndices.push(index);
    });
    return {
      stringIndices,
      targetMidi,
      cents: 100 * (measuredMidi - targetMidi),
    };
  }
}
