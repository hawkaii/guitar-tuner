/**
 * Reference tones, synthesised so the app ships no audio files.
 *
 * Karplus-Strong: fill a delay line with noise, then repeatedly average
 * neighbouring samples and feed them back. That is a plucked string in three
 * lines of arithmetic, and it is close enough to a guitar to tune by ear.
 */

export interface ToneHandle {
  stop(): void;
}

const DECAY = 0.9965;
const TAIL_SECONDS = 0.35;

export function renderPluck(
  hz: number,
  sampleRate: number,
  seconds = 1.8,
): Float32Array {
  const length = Math.max(1, Math.floor(seconds * sampleRate));
  const out = new Float32Array(length);

  // A delay line shorter than two samples cannot ring; fall back to a sine.
  const period = Math.round(sampleRate / hz);
  if (period < 2) {
    for (let i = 0; i < length; i++) {
      out[i] = Math.sin((2 * Math.PI * hz * i) / sampleRate) * 0.5;
    }
    return out;
  }

  const line = new Float32Array(period);
  for (let i = 0; i < period; i++) line[i] = Math.random() * 2 - 1;

  let index = 0;
  for (let i = 0; i < length; i++) {
    const current = line[index];
    const next = line[(index + 1) % period];
    line[index] = (current + next) * 0.5 * DECAY;
    out[i] = current;
    index = (index + 1) % period;
  }

  // Normalise, then fade the tail so the buffer never clicks on stop.
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const scale = peak > 0 ? 0.9 / peak : 0;
  const tail = Math.min(length, Math.floor(TAIL_SECONDS * sampleRate));
  for (let i = 0; i < length; i++) {
    const fade = i >= length - tail ? (length - i) / tail : 1;
    out[i] *= scale * fade;
  }
  return out;
}

/**
 * Play a plucked reference tone. Returns a handle whose `stop()` releases the
 * source immediately.
 */
export function playReferenceTone(context: AudioContext, hz: number, gain = 0.5): ToneHandle {
  const seconds = 1.8;
  const frames = Math.floor(seconds * context.sampleRate);
  const buffer = context.createBuffer(1, frames, context.sampleRate);
  buffer.getChannelData(0).set(renderPluck(hz, context.sampleRate, seconds));

  const source = context.createBufferSource();
  source.buffer = buffer;

  const volume = context.createGain();
  volume.gain.value = gain;

  source.connect(volume).connect(context.destination);
  source.start();

  return {
    stop() {
      try {
        volume.gain.setTargetAtTime(0, context.currentTime, 0.02);
        source.stop(context.currentTime + 0.08);
      } catch {
        // Already stopped; nothing to do.
      }
    },
  };
}
