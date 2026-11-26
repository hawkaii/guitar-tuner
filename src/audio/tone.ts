/**
 * Reference tones, synthesised so the app ships no audio files.
 *
 * Karplus-Strong: fill a delay line with noise, then feed it back through a
 * short filter. That is a plucked string in a few lines of arithmetic, and it
 * is close enough to a guitar to tune by ear.
 *
 * The delay length is fractional: `sampleRate / hz` is almost never a whole
 * number, and rounding it to one puts the tone up to ten cents out. The loop
 * reads the delay line with linear interpolation instead, which lands the
 * pitch within a cent and, as a bonus, is the lowpass that makes the tone
 * decay like a string.
 */

export interface ToneHandle {
  stop(): void;
}

/** Loop gain per period. Sets how long the note rings. */
const DECAY_PER_PERIOD = 0.998;
const TAIL_SECONDS = 0.35;

export function renderPluck(
  hz: number,
  sampleRate: number,
  seconds = 1.8,
): Float32Array {
  const length = Math.max(1, Math.floor(seconds * sampleRate));
  const out = new Float32Array(length);

  const delay = sampleRate / hz;
  if (!(delay > 2) || !Number.isFinite(delay)) {
    // A delay line shorter than two samples cannot ring; fall back to a sine.
    for (let i = 0; i < length; i++) {
      out[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate);
    }
    return out;
  }

  const whole = Math.floor(delay);
  const fraction = delay - whole;
  const size = whole + 2;
  const line = new Float32Array(size);

  // The pick: a burst of noise, softened once so the attack is not a click.
  for (let i = 0; i < size; i++) line[i] = Math.random() * 2 - 1;
  for (let i = 0; i < size; i++) {
    line[i] = (line[i] + line[(i + 1) % size]) * 0.5;
  }

  const feedback = Math.pow(DECAY_PER_PERIOD, 1 / delay);
  let write = 0;

  for (let i = 0; i < length; i++) {
    const a = (write - whole + size) % size;
    const b = (a - 1 + size) % size;
    const value = line[a] * (1 - fraction) + line[b] * fraction;
    out[i] = value;
    line[write] = value * feedback;
    write = (write + 1) % size;
  }

  // Normalise, then fade the tail so the buffer never clicks on stop.
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const scale = peak > 0 ? 0.9 / peak : 0;
  const tail = Math.min(length, Math.floor(TAIL_SECONDS * sampleRate));
  for (let i = 0; i < length; i++) {
    // Reaches exactly zero on the last sample, so stopping never clicks.
    const fade = i >= length - tail ? (length - 1 - i) / tail : 1;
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
