/**
 * Wires the audio pipeline, the matching engine and the DOM together.
 * Everything that decides *what to show* lives in the engine and the gauge;
 * this file only moves values between them.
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
import { Gauge } from './ui/gauge';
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
const hzEl = el('hz');
const liveEl = el('live');
const overlay = el('overlay');
const overlayNote = el('overlay-note');
const startButton = el<HTMLButtonElement>('start');
const autoSwitch = el<HTMLInputElement>('auto-switch');

const check = document.getElementById('puck-check');
if (!check) throw new Error('Missing element #puck-check');

buildTuningSelect(select, catalog);

let current: ResolvedTuning =
  catalog.find((tuning) => tuning.id === restoreTuningId(catalog)) ?? catalog[0];
select.value = current.id;

let a4 = restoreA4();
const engine = new TunerEngine({ tuning: current, a4 });
const gauge = new Gauge({
  root: el('gauge'),
  arm: el('puck-arm'),
  cents: el('puck-cents'),
  check: check as unknown as SVGElement,
  note: el('note'),
  octave: el('octave'),
  noteCircle: el('note-circle'),
  hint: el('hint'),
});
const strings = new StringRow(el('strings'), (index) => selectString(index));
const mic = new MicCapture();

/** The pinned string, or null when auto picks it from the pitch. */
let targetIndex: number | null = null;

strings.render(current);

function setAuto(next: boolean): void {
  autoSwitch.checked = next;
  autoSwitch.setAttribute('aria-checked', String(next));

  // Auto off without a selection pins the first string, as the original does.
  targetIndex = next ? null : (targetIndex ?? 0);

  engine.setTarget(targetIndex);
  render(EMPTY_OUTPUT);
}

function selectString(index: number): void {
  playString(index);
  targetIndex = index;
  autoSwitch.checked = false;
  autoSwitch.setAttribute('aria-checked', 'false');
  engine.setTarget(index);
  render(EMPTY_OUTPUT);
  strings.setActive([index], false);
}

autoSwitch.addEventListener('change', () => setAuto(autoSwitch.checked));

new Calibration({
  chip: el<HTMLButtonElement>('a4-chip'),
  chipValue: el('a4-value'),
  panel: el('a4-panel'),
  readout: el<HTMLOutputElement>('a4-readout'),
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

let lastLive = '';

function render(output: TunerOutput): void {
  gauge.render(output);
  strings.setActive(output.stringIndices, output.inTune);

  hzEl.textContent = output.hz === null ? '—' : `${output.hz.toFixed(1)} Hz`;

  // One short spoken message, and only when it changes.
  const label = output.targetLabel ?? output.measuredLabel;
  const message =
    output.cents === null
      ? ''
      : `${output.inTune ? 'In tune' : output.cents > 0 ? 'Tune down' : 'Tune up'}${
          label ? `. Target note ${label}` : ''
        }`;
  if (message !== lastLive) {
    lastLive = message;
    liveEl.textContent = message;
  }
}

mic.onReading((reading) => {
  render(engine.update(reading, performance.now()));
});

select.addEventListener('change', () => {
  const next = catalog.find((tuning) => tuning.id === select.value);
  if (!next) return;
  current = next;
  engine.setTuning(next);
  if (targetIndex !== null) {
    targetIndex = Math.min(targetIndex, next.midi.length - 1);
    engine.setTarget(targetIndex);
  }
  strings.render(next);
  render(EMPTY_OUTPUT);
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
