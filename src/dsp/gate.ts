/**
 * The level gate.
 *
 * GuitarTuna's analyser returns a `MicRms` and a `CanHearANote`; ours needs the
 * same idea. A microphone is never silent: it carries room noise and mains
 * hum, and the hum is perfectly periodic, so the detector alone cannot tell it
 * from a note. The gate tracks how quiet the room actually is and only lets a
 * frame through when it is clearly louder than that.
 *
 * The quiet level falls instantly and rises about 2 % per frame, so it follows
 * the room and not the note. A sustained note stays above it for many seconds;
 * a decaying tail is dropped, which is also what stops the display wandering
 * during the ring-out.
 */

/** Anything below this RMS (about -54 dBFS) is never a plucked string. */
export const ABSOLUTE_FLOOR = 0.002;

/** How fast the quiet estimate rises toward a louder frame. */
const QUIET_RISE = 0.002;

/** A frame must be this many times the quiet level to count as a note. */
const QUIET_RATIO = 2;

export function frameRms(frame: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / frame.length);
}

export class LevelGate {
  private quiet: number;

  constructor(
    private readonly floor: number = ABSOLUTE_FLOOR,
    private readonly rise: number = QUIET_RISE,
  ) {
    this.quiet = floor;
  }

  /** Feed one frame's RMS; true when it may be reported as a note. */
  accepts(level: number): boolean {
    if (level < this.quiet) this.quiet = level;
    else this.quiet += (level - this.quiet) * this.rise;
    return level > this.floor && level > this.quiet * QUIET_RATIO;
  }

  reset(): void {
    this.quiet = this.floor;
  }
}
