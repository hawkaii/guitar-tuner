/**
 * Wires the audio pipeline, the matching engine and the DOM together.
 * Everything that decides *what to show* lives in the engine; this file only
 * moves values into elements.
 */

import './styles.css';

import {
  analysisWindow,
  detectorRange,
  loadCatalog,
  type ResolvedTuning,
} from './tuner/catalog';
import { TunerEngine, EMPTY_OUTPUT, type TunerOutput } from './tuner/engine';
import { midiToHz } from './tuner/notes';
import { MicCapture, MicError } from './audio/mic';
import { playReferenceTone, type ToneHandle } from './audio/tone';
import { Needle } from './ui/needle';
import { StringRow } from './ui/strings';
import { buildTuningSelect, rememberTuningId, restoreTuningId } from './ui/select';
import { Calibration, rememberA4, restoreA4 } from './ui/calibration';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const catalog = loadCatalog();
const select = el<HTMLSelectElement>('tuning');
const bubble = el('bubble');
const noteEl = el('note');
const octaveEl = el('octave');
const statusEl = el('status');
const hzEl = el('hz');
const centsEl = el('cents');
const overlay = el('overlay');
const overlayNote = el('overlay-note');
const startButton = el<HTMLButtonElement>('start');

buildTuningSelect(select, catalog);

let current: ResolvedTuning =
  catalog.find((tuning) => tuning.id === restoreTuningId(catalog)) ?? catalog[0];
select.value = current.id;

let a4 = restoreA4();
const engine = new TunerEngine({ tuning: current, a4 });
const needle = new Needle(el('needle-arm'));
const strings = new StringRow(el('strings'), (index) => playString(index));
const mic = new MicCapture();

strings.render(current);

const calibrationElements = {
  chip: el<HTMLButtonElement>('a4-chip'),
  chipValue: el('a4-value'),
  panel: el('a4-panel'),
  readout: el<HTMLOutputElement>('a4-readout'),
};

new Calibration({
  ...calibrationElements,
  initial: a4,
  onChange: (hz) => {
    a4 = hz;
    engine.setA4(hz);
    rememberA4(hz);
    // The old reading was measured against the old mapping; clear it until
    // the next frame arrives.
    render(EMPTY_OUTPUT);
  },
});

let toneContext: AudioContext | null = null;
let tone: ToneHandle | null = null;

function getToneContext(): AudioContext | null {
  if (toneContext) {
    if (toneContext.state === 'suspended') void toneContext.resume();
    return toneContext;
  }
  try {
    toneContext = new AudioContext({ latencyHint: 'interactive' });
    return toneContext;
  } catch {
    return null;
  }
}

function playString(index: number): void {
  const midi = current.midi[index];
  if (midi === undefined) return;
  const context = getToneContext();
  if (!context) return;
  tone?.stop();
  tone = playReferenceTone(context, midiToHz(midi, a4), 0.4);
}

function applyConfig(): void {
  mic.configure({
    windowSize: analysisWindow(current, mic.sampleRate || 48000),
    ...detectorRange(current),
  });
}

function statusText(output: TunerOutput): string {
  if (output.cents === null) return 'Play a string';
  if (output.inTune) return 'In tune';
  const rounded = Math.round(output.cents);
  if (Math.abs(rounded) <= 15) {
    return rounded > 0 ? 'Almost — a touch lower' : 'Almost — a touch higher';
  }
  return rounded > 0 ? 'Tune down' : 'Tune up';
}

let lastLabel: string | null = null;
let lastStatus = '';

function showNote(label: string | null): void {
  if (label === lastLabel) return;
  lastLabel = label;

  const match = label ? /^([A-G]#?)(-?\d+)$/.exec(label) : null;
  noteEl.textContent = match ? match[1] : '–';
  octaveEl.textContent = match ? match[2] : '';

  // Restart the pop animation. The forced reflow is once per note change,
  // never per frame.
  bubble.classList.remove('pop');
  void bubble.offsetWidth;
  bubble.classList.add('pop');
}

function render(output: TunerOutput): void {
  const label = output.targetLabel ?? output.measuredLabel;
  showNote(label);

  needle.setCents(output.cents);
  needle.setTuned(output.inTune);
  needle.setHeard(output.heard);

  strings.setActive(output.stringIndices, output.inTune);
  bubble.classList.toggle('is-tuned', output.inTune);

  const status = statusText(output);
  if (status !== lastStatus) {
    lastStatus = status;
    statusEl.textContent = status;
  }
  statusEl.classList.toggle('is-tuned', output.inTune);

  hzEl.textContent = output.hz === null ? '—' : `${output.hz.toFixed(1)} Hz`;
  centsEl.textContent =
    output.cents === null
      ? ''
      : `${output.cents >= 0 ? '+' : ''}${Math.round(output.cents)}¢`;
}

mic.onReading((reading) => {
  render(engine.update(reading, performance.now()));
});

select.addEventListener('change', () => {
  const next = catalog.find((tuning) => tuning.id === select.value);
  if (!next) return;
  current = next;
  engine.setTuning(next);
  strings.render(next);
  needle.setCents(null);
  needle.setTuned(false);
  applyConfig();
  rememberTuningId(next.id);
});

async function start(): Promise<void> {
  startButton.disabled = true;
  overlayNote.textContent = 'Waiting for microphone permission…';

  try {
    applyConfig();
    await mic.start();
    applyConfig();
    overlay.classList.add('is-hidden');
    // iOS leaves the context suspended until a gesture resumes it.
    await mic.resume();
  } catch (error) {
    overlayNote.textContent =
      error instanceof MicError ? error.message : 'The tuner could not start.';
    startButton.disabled = false;
    startButton.textContent = 'Try again';
  }
}

startButton.addEventListener('click', () => {
  void start();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void mic.resume();
});

// The worker may report the real sample rate only after start; re-send the
// config then so the window matches the hardware.
window.addEventListener('pageshow', () => applyConfig());

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      // Offline support is a bonus; a failure must not break the tuner.
    });
  });
}
