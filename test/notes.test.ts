import { describe, expect, it } from 'vitest';
import { centsFrom, hzToMidi, midiToHz, midiToNote, noteToMidi } from '../src/tuner/notes';

describe('noteToMidi', () => {
  it('maps standard guitar tuning to MIDI numbers', () => {
    expect(noteToMidi('E2')).toBe(40);
    expect(noteToMidi('A2')).toBe(45);
    expect(noteToMidi('D3')).toBe(50);
    expect(noteToMidi('G3')).toBe(55);
    expect(noteToMidi('B3')).toBe(59);
    expect(noteToMidi('E4')).toBe(64);
  });

  it('handles sharps, flats and negative octaves', () => {
    expect(noteToMidi('C4')).toBe(60);
    expect(noteToMidi('C#4')).toBe(61);
    expect(noteToMidi('Db4')).toBe(61);
    expect(noteToMidi('A1')).toBe(33);
    expect(noteToMidi('B1')).toBe(35);
    expect(noteToMidi('C0')).toBe(12);
    expect(noteToMidi('C-1')).toBe(0);
  });

  it('rejects nonsense', () => {
    expect(() => noteToMidi('H2')).toThrow();
    expect(() => noteToMidi('E')).toThrow();
    expect(() => noteToMidi('')).toThrow();
  });
});

describe('frequency conversion', () => {
  it('anchors A4 at 440 Hz', () => {
    expect(midiToHz(69)).toBeCloseTo(440, 10);
    expect(hzToMidi(440)).toBeCloseTo(69, 10);
  });

  it('round-trips every MIDI note', () => {
    for (let midi = 21; midi <= 108; midi++) {
      expect(hzToMidi(midiToHz(midi))).toBeCloseTo(midi, 9);
    }
  });

  it('matches the published open-string frequencies', () => {
    expect(midiToHz(40)).toBeCloseTo(82.4069, 3); // E2
    expect(midiToHz(45)).toBeCloseTo(110.0, 3); // A2
    expect(midiToHz(50)).toBeCloseTo(146.832, 3); // D3
    expect(midiToHz(55)).toBeCloseTo(195.998, 3); // G3
    expect(midiToHz(59)).toBeCloseTo(246.942, 3); // B3
    expect(midiToHz(64)).toBeCloseTo(329.628, 3); // E4
  });

  it('honours a different concert pitch', () => {
    expect(midiToHz(69, 442)).toBeCloseTo(442, 9);
    expect(hzToMidi(442, 442)).toBeCloseTo(69, 9);
  });
});

describe('midiToNote', () => {
  it('labels notes with octave', () => {
    expect(midiToNote(40).label).toBe('E2');
    expect(midiToNote(61).label).toBe('C#4');
    expect(midiToNote(60).label).toBe('C4');
    expect(midiToNote(0).label).toBe('C-1');
  });

  it('splits name and octave', () => {
    const note = midiToNote(64);
    expect(note.name).toBe('E');
    expect(note.octave).toBe(4);
  });
});

describe('centsFrom', () => {
  it('is zero on the target and signed away from it', () => {
    expect(centsFrom(440, 69)).toBeCloseTo(0, 9);
    // 441 Hz is about 3.93 cents sharp of A4.
    expect(centsFrom(441, 69)).toBeCloseTo(3.93, 2);
    expect(centsFrom(439, 69)).toBeLessThan(0);
  });

  it('is 100 cents per semitone', () => {
    expect(centsFrom(midiToHz(70), 69)).toBeCloseTo(100, 6);
    expect(centsFrom(midiToHz(68), 69)).toBeCloseTo(-100, 6);
  });
});
