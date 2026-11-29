/**
 * Analysis worker. Audio capture posts fixed-size chunks here, the worker
 * keeps the most recent `windowSize` samples and runs YIN off the main thread.
 *
 * Messages in:
 *   { type: 'config', sampleRate, windowSize, fmin, fmax, threshold }
 *   { type: 'samples', buffer: Float32Array }
 * Messages out:
 *   { type: 'reading', hz: number | null, clarity: number }
 */

import { detectPitch } from './yin';
import { frameRms, LevelGate } from './gate';

interface ConfigMessage {
  type: 'config';
  sampleRate: number;
  windowSize: number;
  fmin: number;
  fmax: number;
  threshold?: number;
}

interface SamplesMessage {
  type: 'samples';
  buffer: Float32Array;
}

type Incoming = ConfigMessage | SamplesMessage;

// The worker global has no shared type with the DOM lib, so describe the two
// members we need rather than pulling in a conflicting lib.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
};

let sampleRate = 48000;
let windowSize = 4096;
let fmin = 45;
let fmax = 1400;
let threshold = 0.15;

/** Analysis cadence in samples: one 4096-sample block, as GuitarTuna does.
 *  That is 85 ms, 11.7 readings per second at 48 kHz. */
const HOP = 4096;

let ring = new Float32Array(windowSize);
let writePos = 0;
let filled = 0;
let sinceAnalysis = 0;
const gate = new LevelGate();

function allocate(size: number): void {
  windowSize = size;
  ring = new Float32Array(windowSize);
  writePos = 0;
  filled = 0;
  sinceAnalysis = 0;
}

function analyse(): void {
  // Rebuild the window in chronological order from the ring buffer.
  const frame = new Float32Array(windowSize);
  for (let i = 0; i < windowSize; i++) {
    frame[i] = ring[(writePos + i) % windowSize];
  }

  // Room noise and mains hum are periodic enough to look like notes, so the
  // detector alone cannot be trusted to decide that anything is audible.
  if (!gate.accepts(frameRms(frame))) {
    scope.postMessage({ type: 'reading', hz: null, clarity: 0 });
    return;
  }

  const result = detectPitch(frame, sampleRate, { fmin, fmax, threshold });
  scope.postMessage({
    type: 'reading',
    hz: result ? result.hz : null,
    clarity: result ? result.clarity : 0,
  });
}

function push(samples: Float32Array): void {
  for (let i = 0; i < samples.length; i++) {
    ring[writePos] = samples[i];
    writePos = (writePos + 1) % windowSize;
    if (filled < windowSize) filled++;
  }
  sinceAnalysis += samples.length;
  if (filled === windowSize && sinceAnalysis >= HOP) {
    sinceAnalysis = 0;
    analyse();
  }
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === 'config') {
    sampleRate = message.sampleRate;
    fmin = message.fmin;
    fmax = message.fmax;
    threshold = message.threshold ?? 0.15;
    allocate(message.windowSize);
    gate.reset();
    return;
  }
  if (message.type === 'samples') {
    push(message.buffer);
  }
};
