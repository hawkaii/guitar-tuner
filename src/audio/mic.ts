/**
 * Microphone capture: getUserMedia -> AudioWorklet -> analysis worker.
 *
 * The worklet only buffers. All maths happens in the worker so a slow analysis
 * can never stall the audio thread.
 */

import type { Reading } from '../tuner/engine';

export interface DetectorConfig {
  windowSize: number;
  fmin: number;
  fmax: number;
  threshold?: number;
}

export class MicError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'MicError';
  }
}

/** Chunk size the worklet posts. Matches the worker's hop, so no re-buffering. */
const CHUNK = 2048;

/**
 * 48 kHz is what the window sizes are designed around, and every current
 * browser can resample to it. If the platform refuses the request, fall back
 * to whatever it offers rather than failing to start.
 */
function createContext(): AudioContext {
  try {
    return new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  } catch {
    return new AudioContext({ latencyHint: 'interactive' });
  }
}

export class MicCapture {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private worker: Worker | null = null;
  private listener: ((reading: Reading | null) => void) | null = null;
  private config: DetectorConfig | null = null;

  sampleRate = 48000;

  get running(): boolean {
    return this.context !== null;
  }

  onReading(listener: ((reading: Reading | null) => void) | null): void {
    this.listener = listener;
  }

  async start(): Promise<void> {
    if (this.context) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new MicError('This browser does not expose a microphone to web pages.');
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // These three make a tuner read the string, not the room.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new MicError('Microphone access was blocked. Allow it and try again.', error);
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw new MicError('No microphone was found on this device.', error);
      }
      throw new MicError('The microphone could not be opened.', error);
    }

    const context = createContext();
    this.sampleRate = context.sampleRate;

    const worker = new Worker(new URL('../dsp/worker.ts', import.meta.url), {
      type: 'module',
      name: 'tuner-dsp',
    });
    worker.onmessage = (event: MessageEvent<{ type: string; hz: number | null; clarity: number }>) => {
      if (event.data.type !== 'reading') return;
      const { hz, clarity } = event.data;
      this.listener?.(hz === null ? null : { hz, clarity });
    };

    try {
      await context.audioWorklet.addModule(`${import.meta.env.BASE_URL}tuner-processor.js`);
    } catch (error) {
      worker.terminate();
      await context.close();
      stream.getTracks().forEach((track) => track.stop());
      throw new MicError('The audio engine failed to load.', error);
    }

    const worklet = new AudioWorkletNode(context, 'tuner-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions: { chunk: CHUNK },
    });
    worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
      worker.postMessage({ type: 'samples', buffer: event.data }, [event.data.buffer]);
    };

    const source = context.createMediaStreamSource(stream);

    this.context = context;
    this.stream = stream;
    this.source = source;
    this.worklet = worklet;
    this.worker = worker;

    // Configure before the first sample arrives, so the ring buffer is the
    // right size from the start.
    if (this.config) this.configure(this.config);

    source.connect(worklet);
    if (context.state === 'suspended') await context.resume();
  }

  configure(config: DetectorConfig): void {
    this.config = config;
    if (!this.worker || !this.context) return;
    this.worker.postMessage({
      type: 'config',
      sampleRate: this.sampleRate,
      threshold: 0.15,
      ...config,
    });
  }

  /** Browsers suspend the context when a tab is hidden; resume on return. */
  async resume(): Promise<void> {
    if (this.context && this.context.state === 'suspended') {
      await this.context.resume();
    }
  }

  async stop(): Promise<void> {
    this.worklet?.port.close();
    this.worklet?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.worker?.terminate();

    const context = this.context;
    this.context = null;
    this.stream = null;
    this.source = null;
    this.worklet = null;
    this.worker = null;

    if (context) await context.close();
  }
}
