import { describe, expect, it } from 'vitest';
import {
  analysisWindow,
  detectorRange,
  groupByCategory,
  loadCatalog,
  resolveTuning,
  type TuningPreset,
} from '../src/tuner/catalog';
import rawTunings from '../src/data/tunings.json';

const catalog = loadCatalog();

function byId(id: string) {
  const found = catalog.find((tuning) => tuning.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

describe('tuning catalogue', () => {
  it('loads every preset', () => {
    expect(catalog.length).toBe((rawTunings as TuningPreset[]).length);
    expect(catalog.length).toBeGreaterThanOrEqual(20);
  });

  it('has unique ids and names', () => {
    expect(new Set(catalog.map((tuning) => tuning.id)).size).toBe(catalog.length);
    expect(new Set(catalog.map((tuning) => tuning.name)).size).toBe(catalog.length);
  });

  it('resolves every preset to real MIDI notes', () => {
    for (const tuning of catalog) {
      if (tuning.isChromatic) {
        expect(tuning.midi).toEqual([]);
        continue;
      }
      expect(tuning.midi.length).toBeGreaterThanOrEqual(6);
      for (const midi of tuning.midi) {
        expect(Number.isInteger(midi)).toBe(true);
        expect(midi).toBeGreaterThan(20);
        expect(midi).toBeLessThan(90);
      }
    }
  });

  it('puts standard tuning first and keeps category order', () => {
    expect(catalog[0].id).toBe('standard');
    const order = ['standard', 'drop', 'open', 'modal', 'extended', 'other'];
    const indices = catalog.map((tuning) => order.indexOf(tuning.category));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  it('knows the standard tuning notes', () => {
    const standard = byId('standard');
    expect(standard.midi).toEqual([40, 45, 50, 55, 59, 64]);
    expect(standard.minHz).toBeCloseTo(82.4069, 3);
  });

  it('includes the common alternate tunings', () => {
    for (const id of [
      'standard',
      'half-step-down',
      'drop-d',
      'drop-c',
      'open-g',
      'open-d',
      'dadgad',
      'seven-standard',
      'seven-drop-a',
      'baritone',
      'chromatic',
    ]) {
      expect(() => byId(id)).not.toThrow();
    }
  });

  it('groups presets by category', () => {
    const groups = groupByCategory(catalog);
    expect(groups.get('standard')?.map((tuning) => tuning.id)).toContain('standard');
    expect(groups.get('drop')?.length).toBeGreaterThan(3);
    const total = [...groups.values()].reduce((sum, list) => sum + list.length, 0);
    expect(total).toBe(catalog.length);
  });

  it('rejects duplicate ids', () => {
    const preset: TuningPreset = {
      id: 'x',
      name: 'X',
      category: 'other',
      notes: ['E2', 'A2', 'D3', 'G3'],
    };
    expect(() => loadCatalog([preset, { ...preset, name: 'Y' }])).toThrow(/Duplicate/);
  });

  it('rejects a preset with too few strings', () => {
    expect(() =>
      loadCatalog([{ id: 'x', name: 'X', category: 'other', notes: ['E2', 'A2'] }]),
    ).toThrow(/too few strings/);
  });
});

describe('resolveTuning', () => {
  it('flags chromatic as having no fixed targets', () => {
    const chromatic = resolveTuning({ id: 'c', name: 'C', category: 'other', notes: [] });
    expect(chromatic.isChromatic).toBe(true);
    expect(chromatic.midi).toEqual([]);
  });

  it('keeps the original preset fields', () => {
    const tuning = resolveTuning({ id: 'd', name: 'Drop D', category: 'drop', notes: ['D2', 'A2'] });
    expect(tuning.id).toBe('d');
    expect(tuning.name).toBe('Drop D');
    expect(tuning.midi).toEqual([38, 45]);
  });
});

describe('analysisWindow', () => {
  it('uses 4096 for standard tuning at 48 kHz', () => {
    expect(analysisWindow(byId('standard'), 48000)).toBe(4096);
  });

  it('grows to 8192 for tunings below 70 Hz', () => {
    expect(analysisWindow(byId('drop-a'), 48000)).toBe(8192);
    expect(analysisWindow(byId('drop-c'), 48000)).toBe(8192);
    expect(analysisWindow(byId('baritone'), 48000)).toBe(8192);
    expect(analysisWindow(byId('seven-standard'), 48000)).toBe(8192);
  });

  it('stays inside 4096..16384 at any sample rate', () => {
    for (const rate of [22050, 44100, 48000, 96000]) {
      for (const tuning of catalog) {
        const size = analysisWindow(tuning, rate);
        expect([4096, 8192, 16384]).toContain(size);
        expect(size).toBeGreaterThanOrEqual(4096);
        expect(size).toBeLessThanOrEqual(16384);
      }
    }
  });

  it('keeps at least six cycles of the lowest string at 44.1 and 48 kHz', () => {
    for (const rate of [44100, 48000]) {
      for (const tuning of catalog) {
        if (tuning.isChromatic) continue;
        const cycles = (tuning.minHz * analysisWindow(tuning, rate)) / rate;
        expect(cycles).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it('keeps at least four cycles even at 96 kHz', () => {
    for (const tuning of catalog) {
      if (tuning.isChromatic) continue;
      const cycles = (tuning.minHz * analysisWindow(tuning, 96000)) / 96000;
      expect(cycles).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('detectorRange', () => {
  it('brackets standard tuning by four semitones, floored above mains hum', () => {
    const range = detectorRange(byId('standard'));
    expect(range.fmin).toBeCloseTo(66, 6);
    expect(range.fmax).toBeCloseTo(415.3, 1);
  });

  it('never searches below the tuning by more than four semitones', () => {
    for (const tuning of catalog) {
      const range = detectorRange(tuning);
      const low = tuning.isChromatic ? 82.41 : tuning.minHz;
      expect(range.fmin).toBeGreaterThanOrEqual(low / 1.26 - 1e-6);
      expect(range.fmin).toBeLessThanOrEqual(low);
    }
  });

  it('never asks for an impossible range', () => {
    for (const tuning of catalog) {
      const range = detectorRange(tuning);
      expect(range.fmin).toBeGreaterThanOrEqual(30);
      expect(range.fmax).toBeLessThanOrEqual(1600);
      expect(range.fmax).toBeGreaterThan(range.fmin * 2);
    }
  });
});
