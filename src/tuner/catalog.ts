import rawTunings from '../data/tunings.json';
import { midiToHz, noteToMidi } from './notes';

export interface TuningPreset {
  id: string;
  name: string;
  category: string;
  notes: string[];
}

export interface ResolvedTuning extends TuningPreset {
  /** Target MIDI number for each string, low string first. */
  midi: number[];
  /** Lowest target frequency in Hz. Drives the analysis window size. */
  minHz: number;
  /** No fixed targets: every semitone is a target. */
  isChromatic: boolean;
}

export const CATEGORY_LABELS: Record<string, string> = {
  standard: 'Standard',
  drop: 'Drop',
  open: 'Open',
  modal: 'Modal',
  extended: '7 and 8 string',
  other: 'Other',
};

const CATEGORY_ORDER = ['standard', 'drop', 'open', 'modal', 'extended', 'other'];

export function resolveTuning(preset: TuningPreset): ResolvedTuning {
  const midi = preset.notes.map(noteToMidi);
  const isChromatic = midi.length === 0;
  const minHz = isChromatic ? 0 : Math.min(...midi.map((m) => midiToHz(m)));
  return { ...preset, midi, minHz, isChromatic };
}

export function loadCatalog(raw: TuningPreset[] = rawTunings as TuningPreset[]): ResolvedTuning[] {
  const seen = new Set<string>();
  const catalog = raw.map((preset, index) => {
    if (seen.has(preset.id)) throw new Error(`Duplicate tuning id: ${preset.id}`);
    seen.add(preset.id);
    if (!preset.name) throw new Error(`Tuning ${preset.id} has no name`);
    if (preset.notes.length > 0 && preset.notes.length < 4) {
      throw new Error(`Tuning ${preset.id} has too few strings`);
    }
    return { ...resolveTuning(preset), index };
  });

  // Category order is fixed; inside a category the curated order in the JSON
  // wins, so Standard E stays at the top of the list.
  catalog.sort((a, b) => {
    const ca = CATEGORY_ORDER.indexOf(a.category);
    const cb = CATEGORY_ORDER.indexOf(b.category);
    if (ca !== cb) return ca - cb;
    return a.index - b.index;
  });

  return catalog.map(({ index: _index, ...tuning }) => tuning);
}

export function groupByCategory(catalog: ResolvedTuning[]): Map<string, ResolvedTuning[]> {
  const groups = new Map<string, ResolvedTuning[]>();
  for (const tuning of catalog) {
    const list = groups.get(tuning.category) ?? [];
    list.push(tuning);
    groups.set(tuning.category, list);
  }
  return groups;
}

/** Lowest note a preset must resolve. Chromatic has no strings, so assume E2. */
function lowestTarget(tuning: ResolvedTuning): number {
  return tuning.isChromatic || tuning.minHz <= 0 ? 82.41 : tuning.minHz;
}

/** Highest note a preset must resolve. Chromatic assumes a high E4. */
function highestTarget(tuning: ResolvedTuning): number {
  if (tuning.isChromatic) return 1318.5;
  return Math.max(...tuning.midi.map((midi) => midiToHz(midi)));
}

/**
 * Analysis window in samples: the smallest power of two that holds at least
 * six cycles of the lowest string, clamped to 4096..16384.
 *
 * Six cycles is the point where YIN stays stable; below that the period
 * estimate starts to slip an octave. 4096 at 48 kHz is 85 ms, which is what
 * makes the reading feel immediate, so we only grow the window when the tuning
 * genuinely needs it. The 16384 ceiling only comes into play for a very low
 * tuning on a device running at 96 kHz.
 */
export function analysisWindow(tuning: ResolvedTuning, sampleRate = 48000): number {
  const needed = (6 * sampleRate) / lowestTarget(tuning);
  let size = 4096;
  while (size < needed && size < 16384) size *= 2;
  return Math.min(16384, Math.max(4096, size));
}

/**
 * Frequency search range handed to the detector.
 *
 * The margin is four semitones, not an octave. An octave below the lowest
 * string admits mains hum: 50 and 60 Hz are perfectly periodic, YIN reports
 * them with clarity 1.0 at any level, and on a 50 Hz supply that reads as G1 —
 * the tuner then shows a note nobody played, which is exactly the "it switched
 * to another string" report. A string more than four semitones flat is
 * restrung, not tuned.
 */
export function detectorRange(tuning: ResolvedTuning): { fmin: number; fmax: number } {
  const margin = Math.pow(2, 4 / 12);
  const low = lowestTarget(tuning);
  const high = highestTarget(tuning);

  let fmin = low / margin;
  // Never search below 66 Hz unless the tuning actually has a string there.
  // Mains hum at 50 and 60 Hz is perfectly periodic, so YIN reports it as a
  // perfect note at any level, and on a 50 Hz supply that reads as G1.
  // Measured: 66 Hz is the lowest floor that rejects both.
  if (low >= 66) fmin = Math.max(fmin, 66);

  return {
    fmin: Math.max(30, fmin),
    fmax: Math.min(1600, high * margin),
  };
}
