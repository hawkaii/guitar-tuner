/**
 * YIN fundamental-frequency estimator.
 *
 * Reference: de Cheveigné & Kawahara (2002), "YIN, a fundamental frequency
 * estimator for speech and music", J. Acoust. Soc. Am. 111, 1917-1930.
 *
 * The four steps are implemented as written in the paper:
 *
 *   1. difference function            d(tau)
 *   2. cumulative mean normalised     d'(tau)
 *   3. absolute threshold on d'(tau)  -> first dip below `threshold`
 *   4. parabolic interpolation        -> sub-sample period
 *
 * The integration window is held constant at N/2 for every lag. This matters:
 * if the window shrank as tau grew, long lags would sum fewer squared
 * differences and would look artificially cheap, which biases the estimate an
 * octave down. A constant window keeps d(tau) comparable across lags.
 *
 * `clarity` is 1 - d'(tau): 1 is a perfectly periodic signal, 0 is noise.
 */

export interface PitchEstimate {
  hz: number;
  clarity: number;
}

export interface DetectorOptions {
  /** Lowest frequency to consider, in Hz. */
  fmin?: number;
  /** Highest frequency to consider, in Hz. */
  fmax?: number;
  /** Absolute threshold on the normalised difference. Lower is stricter. */
  threshold?: number;
}

/** Below this RMS the frame is treated as silence and never analysed. */
const SILENCE_RMS = 1e-4;

export function detectPitch(
  input: Float32Array,
  sampleRate: number,
  options: DetectorOptions = {},
): PitchEstimate | null {
  const fmin = options.fmin ?? 45;
  const fmax = options.fmax ?? 1400;
  const threshold = options.threshold ?? 0.15;

  const n = input.length;
  if (n < 128 || !(sampleRate > 0)) return null;

  const tauMin = Math.max(2, Math.floor(sampleRate / fmax));
  const tauMax = Math.min(Math.floor(sampleRate / fmin), Math.floor(n / 2));
  if (tauMax <= tauMin + 1) return null;

  // Remove the DC offset once so the inner loop stays tight.
  let mean = 0;
  for (let i = 0; i < n; i++) mean += input[i];
  mean /= n;

  const x = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = input[i] - mean;
    x[i] = v;
    energy += v * v;
  }
  if (Math.sqrt(energy / n) < SILENCE_RMS) return null;

  // Step 1: difference function over a constant integration window.
  const w = n >> 1;
  const diff = new Float64Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < w; j++) {
      const d = x[j] - x[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Step 2: cumulative mean normalised difference.
  const cmnd = new Float64Array(tauMax + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += diff[tau];
    cmnd[tau] = running > 0 ? (diff[tau] * tau) / running : 1;
  }

  // Step 3: first dip below the threshold, then walk down to its local minimum.
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= tauMax && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  // No periodic dip: this is not a pitched sound. Do not guess.
  if (tau < 0) return null;

  // Octave correction. A string's fundamental can be much weaker than its
  // second harmonic, so the half-period dip passes the threshold first and the
  // estimate lands an octave high. When the half-period fit is imperfect and
  // twice the period fits better, the fundamental is the longer period.
  //
  // A genuinely high note fits at almost zero at its own period, so the
  // `cmnd[tau] > 0.004` guard leaves it alone. Measured on a real low E as it
  // decayed: cmnd(half) = 0.027, cmnd(true) = 0.024, which this corrects to
  // 82 Hz instead of 164 Hz.
  if (tau * 2 <= tauMax && cmnd[tau] > 0.004 && cmnd[tau * 2] + 0.002 < cmnd[tau]) {
    tau *= 2;
  }

  const clarity = 1 - cmnd[tau];
  if (!(clarity > 0)) return null;

  // Step 4: parabolic interpolation around the dip.
  const s0 = tau > 1 ? cmnd[tau - 1] : cmnd[tau];
  const s1 = cmnd[tau];
  const s2 = tau + 1 <= tauMax ? cmnd[tau + 1] : cmnd[tau];
  const denom = 2 * (2 * s1 - s2 - s0);
  let shift = denom !== 0 ? (s2 - s0) / denom : 0;
  if (!Number.isFinite(shift)) shift = 0;
  shift = Math.max(-0.5, Math.min(0.5, shift));

  const period = tau + shift;
  if (period <= 0) return null;

  return { hz: sampleRate / period, clarity: Math.min(1, clarity) };
}
