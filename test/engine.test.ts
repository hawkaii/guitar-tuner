import { describe, expect, it } from 'vitest';
import { loadCatalog, resolveTuning } from '../src/tuner/catalog';
import { A4_MAX, A4_MIN, TunerEngine } from '../src/tuner/engine';
import { midiToHz } from '../src/tuner/notes';

const catalog = loadCatalog();
const standard = catalog.find((tuning) => tuning.id === 'standard')!;

/** Frequency that is `cents` away from a MIDI note. */
function detuned(midi: number, cents: number): number {
  return midiToHz(midi) * Math.pow(2, cents / 1200);
}

const CLEAR = 0.99;

describe('string matching', () => {
  it('picks the string that was played', () => {
    const engine = new TunerEngine({ tuning: standard });
    expect(engine.update({ hz: midiToHz(40), clarity: CLEAR }, 0).stringIndices).toEqual([0]);
    expect(engine.update({ hz: midiToHz(45), clarity: CLEAR }, 100).stringIndices).toEqual([1]);
    expect(engine.update({ hz: midiToHz(50), clarity: CLEAR }, 200).stringIndices).toEqual([2]);
    expect(engine.update({ hz: midiToHz(55), clarity: CLEAR }, 300).stringIndices).toEqual([3]);
    expect(engine.update({ hz: midiToHz(59), clarity: CLEAR }, 400).stringIndices).toEqual([4]);
    expect(engine.update({ hz: midiToHz(64), clarity: CLEAR }, 500).stringIndices).toEqual([5]);
  });

  it('reports the target note label, not the measured one', () => {
    const engine = new TunerEngine({ tuning: standard });
    // 60 cents above E2 is nearer to F2, but the string being tuned is E2.
    const output = engine.update({ hz: detuned(40, 60), clarity: CLEAR }, 0);
    expect(output.targetLabel).toBe('E2');
    expect(output.measuredLabel).toBe('F2');
  });

  it('signs cents positive when sharp and negative when flat', () => {
    const sharp = new TunerEngine({ tuning: standard });
    expect(sharp.update({ hz: detuned(45, 30), clarity: CLEAR }, 0).cents).toBeCloseTo(30, 6);

    const flat = new TunerEngine({ tuning: standard });
    expect(flat.update({ hz: detuned(45, -30), clarity: CLEAR }, 0).cents).toBeCloseTo(-30, 6);
  });

  it('claims no string when the note is outside the tuning', () => {
    const engine = new TunerEngine({ tuning: standard });
    const output = engine.update({ hz: 500, clarity: CLEAR }, 0);
    expect(output.stringIndices).toEqual([]);
    expect(output.measuredLabel).toBe('B4');
    expect(output.heard).toBe(true);
  });

  it('marks every string that shares a target', () => {
    const doubled = resolveTuning({
      id: 'double',
      name: 'Double',
      category: 'other',
      notes: ['E2', 'A2', 'E2', 'B3', 'E4', 'E4'],
    });
    const engine = new TunerEngine({ tuning: doubled });
    expect(engine.update({ hz: midiToHz(40), clarity: CLEAR }, 0).stringIndices).toEqual([0, 2]);
    expect(engine.update({ hz: midiToHz(64), clarity: CLEAR }, 100).stringIndices).toEqual([4, 5]);
  });

  it('follows a 7-string tuning', () => {
    const seven = catalog.find((tuning) => tuning.id === 'seven-standard')!;
    const engine = new TunerEngine({ tuning: seven });
    expect(engine.update({ hz: midiToHz(35), clarity: CLEAR }, 0).stringIndices).toEqual([0]);
    expect(engine.update({ hz: midiToHz(64), clarity: CLEAR }, 100).stringIndices).toEqual([6]);
  });

  it('matches the nearest semitone in chromatic mode', () => {
    const chromatic = catalog.find((tuning) => tuning.id === 'chromatic')!;
    const engine = new TunerEngine({ tuning: chromatic });
    const output = engine.update({ hz: detuned(57, 12), clarity: CLEAR }, 0);
    expect(output.targetLabel).toBe('A3');
    expect(output.cents).toBeCloseTo(12, 0);
    expect(output.stringIndices).toEqual([]);
  });
});

describe('in-tune latch', () => {
  it('does not report in tune on the first frame', () => {
    const engine = new TunerEngine({ tuning: standard });
    expect(engine.update({ hz: midiToHz(40), clarity: CLEAR }, 0).inTune).toBe(false);
  });

  it('reports in tune after about half a second of good frames', () => {
    // alpha 0.35 crosses the 0.9 threshold on the sixth frame, which is half a
    // second at the 85 ms analysis cadence.
    const engine = new TunerEngine({ tuning: standard });
    let output = engine.update({ hz: midiToHz(40), clarity: CLEAR }, 0);
    for (let frame = 1; frame < 6; frame++) {
      output = engine.update({ hz: midiToHz(40), clarity: CLEAR }, frame * 85);
      if (frame < 5) expect(output.inTune).toBe(false);
    }
    expect(output.inTune).toBe(true);
    expect(output.cents).toBeCloseTo(0, 6);
  });

  it('refuses to report in tune outside the window', () => {
    const engine = new TunerEngine({ tuning: standard });
    let output = engine.update({ hz: detuned(40, 40), clarity: CLEAR }, 0);
    for (let frame = 1; frame < 10; frame++) {
      output = engine.update({ hz: detuned(40, 40), clarity: CLEAR }, frame * 85);
    }
    expect(output.inTune).toBe(false);
  });

  it('drops out of tune on the first bad frame', () => {
    const engine = new TunerEngine({ tuning: standard });
    for (let frame = 0; frame < 8; frame++) {
      engine.update({ hz: midiToHz(40), clarity: CLEAR }, frame * 85);
    }
    const output = engine.update({ hz: detuned(40, 60), clarity: CLEAR }, 8 * 85);
    expect(output.inTune).toBe(false);
  });

  it('resets the latch when the string changes', () => {
    const engine = new TunerEngine({ tuning: standard });
    for (let frame = 0; frame < 8; frame++) {
      engine.update({ hz: midiToHz(40), clarity: CLEAR }, frame * 85);
    }
    const output = engine.update({ hz: midiToHz(45), clarity: CLEAR }, 9 * 85);
    expect(output.inTune).toBe(false);
    expect(output.stringIndices).toEqual([1]);
  });
});

describe('raw reading', () => {
  it('reports the measured cents on the very first frame', () => {
    const engine = new TunerEngine({ tuning: standard });
    expect(engine.update({ hz: detuned(40, 12), clarity: CLEAR }, 0).cents).toBeCloseTo(12, 6);
  });

  it('does not smooth a single stray frame away', () => {
    // Deliberate. At one pixel per cent a stray frame is a stray pixel, and
    // the calibration cost is that averaging would add visible lag instead.
    const engine = new TunerEngine({ tuning: standard });
    engine.update({ hz: detuned(40, 10), clarity: CLEAR }, 0);
    engine.update({ hz: detuned(40, 10), clarity: CLEAR }, 85);
    const output = engine.update({ hz: detuned(40, 42), clarity: CLEAR }, 170);
    expect(output.cents).toBeCloseTo(42, 6);
  });
});

describe('silence handling', () => {
  it('keeps the last reading briefly, then clears it', () => {
    const engine = new TunerEngine({ tuning: standard });
    engine.update({ hz: midiToHz(40), clarity: CLEAR }, 0);

    const held = engine.update(null, 300);
    expect(held.heard).toBe(false);
    expect(held.cents).not.toBeNull();

    const cleared = engine.update(null, 1500);
    expect(cleared.cents).toBeNull();
    expect(cleared.inTune).toBe(false);
    expect(cleared.stringIndices).toEqual([]);
  });

  it('ignores low-confidence readings', () => {
    const engine = new TunerEngine({ tuning: standard });
    const output = engine.update({ hz: midiToHz(40), clarity: 0.2 }, 0);
    expect(output.heard).toBe(false);
    expect(output.cents).toBeNull();
  });

  it('ignores nonsense frequencies', () => {
    const engine = new TunerEngine({ tuning: standard });
    expect(engine.update({ hz: 0, clarity: CLEAR }, 0).heard).toBe(false);
    expect(engine.update({ hz: Number.NaN, clarity: CLEAR }, 10).heard).toBe(false);
    expect(engine.update({ hz: Number.POSITIVE_INFINITY, clarity: CLEAR }, 20).heard).toBe(false);
  });
});

describe('setTuning', () => {
  it('switches presets and clears history', () => {
    const dropD = catalog.find((tuning) => tuning.id === 'drop-d')!;
    const engine = new TunerEngine({ tuning: standard });
    for (let frame = 0; frame < 6; frame++) {
      engine.update({ hz: midiToHz(40), clarity: CLEAR }, frame * 45);
    }
    engine.setTuning(dropD);
    const output = engine.update({ hz: midiToHz(38), clarity: CLEAR }, 400);
    expect(output.stringIndices).toEqual([0]);
    expect(output.targetLabel).toBe('D2');
    expect(output.inTune).toBe(false);
  });
});

describe('concert pitch', () => {
  it('defaults to A4 = 440', () => {
    const engine = new TunerEngine({ tuning: standard });
    expect(engine.getA4()).toBe(440);
  });

  it('moves the targets with the calibration', () => {
    const engine = new TunerEngine({ tuning: standard, a4: 442 });
    // E2 at A4 = 442 is 82.78 Hz, and must read as zero cents.
    const output = engine.update({ hz: midiToHz(40, 442), clarity: CLEAR }, 0);
    expect(output.targetLabel).toBe('E2');
    expect(output.cents).toBeCloseTo(0, 3);
  });

  it('reads a 440 Hz reference as flat when A4 is raised', () => {
    const engine = new TunerEngine({ tuning: standard, a4: 445 });
    const output = engine.update({ hz: midiToHz(40, 440), clarity: CLEAR }, 0);
    expect(output.cents).toBeCloseTo(-19.56, 1);
  });

  it('reads a 440 Hz reference as sharp when A4 is lowered', () => {
    const engine = new TunerEngine({ tuning: standard, a4: 432 });
    const output = engine.update({ hz: midiToHz(40, 440), clarity: CLEAR }, 0);
    expect(output.cents).toBeCloseTo(31.77, 1);
  });

  it('clears the reading when the calibration changes', () => {
    const engine = new TunerEngine({ tuning: standard });
    for (let frame = 0; frame < 6; frame++) {
      engine.update({ hz: midiToHz(40), clarity: CLEAR }, frame * 45);
    }
    engine.setA4(442);
    expect(engine.getA4()).toBe(442);

    const cleared = engine.update(null, 10_000);
    expect(cleared.cents).toBeNull();
    expect(cleared.inTune).toBe(false);
    expect(cleared.heard).toBe(false);
  });

  it('clamps to a usable range and ignores nonsense', () => {
    const engine = new TunerEngine({ tuning: standard });
    engine.setA4(400);
    expect(engine.getA4()).toBe(A4_MIN);
    engine.setA4(500);
    expect(engine.getA4()).toBe(A4_MAX);
    engine.setA4(Number.NaN);
    expect(engine.getA4()).toBe(A4_MAX);
  });

  it('rounds to whole hertz', () => {
    const engine = new TunerEngine({ tuning: standard });
    engine.setA4(441.6);
    expect(engine.getA4()).toBe(442);
  });

  it('does not disturb the reading when the value is unchanged', () => {
    const engine = new TunerEngine({ tuning: standard });
    engine.update({ hz: midiToHz(40), clarity: CLEAR }, 0);
    engine.setA4(440);
    const output = engine.update({ hz: midiToHz(40), clarity: CLEAR }, 45);
    expect(output.heard).toBe(true);
    expect(output.targetLabel).toBe('E2');
  });
});
