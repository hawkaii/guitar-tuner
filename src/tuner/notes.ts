export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

const LETTER_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const NOTE_RE = /^([A-G])(#{1,2}|b{1,2})?(-?\d+)$/;

/** "E2" -> 40, "A4" -> 69, "C#3" -> 49. */
export function noteToMidi(note: string): number {
  const match = NOTE_RE.exec(note.trim());
  if (!match) throw new Error(`Invalid note name: ${note}`);
  const [, letter, accidental, octave] = match;
  let semitone = LETTER_SEMITONES[letter];
  if (accidental) {
    semitone += accidental[0] === '#' ? accidental.length : -accidental.length;
  }
  return 12 * (Number(octave) + 1) + semitone;
}

/** MIDI 69 -> 440 Hz. */
export function midiToHz(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/** 440 Hz -> MIDI 69. Fractional result keeps the cents information. */
export function hzToMidi(hz: number, a4 = 440): number {
  return 69 + 12 * Math.log2(hz / a4);
}

export interface NoteName {
  name: string;
  octave: number;
  label: string;
}

export function midiToNote(midi: number): NoteName {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return { name, octave, label: `${name}${octave}` };
}

/** Distance from a target MIDI note, in cents. Positive means sharp. */
export function centsFrom(hz: number, targetMidi: number, a4 = 440): number {
  return 100 * (hzToMidi(hz, a4) - targetMidi);
}
