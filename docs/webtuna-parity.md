# WebTuna parity record

What this branch copies from GuitarTuna's web tuner, how each fact was
obtained, and what it deliberately does not copy.

Observed on 2026-11-29 from `https://guitartuna.com/online-tuner` and its
bundles (`2un0tag1y5x_5.js`, `tuner-processor.js`). Nothing here is derived
from decompiled code.

## Behaviour

| Behaviour | GuitarTuna | Ours |
|---|---|---|
| Analysis block | 4096 samples, one analysis per block | same |
| Update rate | 11.7 per second at 48 kHz | same (`HOP = 4096`) |
| Auto mode | `auto` starts on; target `-1` means auto | same |
| Selecting a string | `setAuto(false); setTarget(number)` | same |
| Auto off with no selection | target becomes `0` | same |
| Turning auto on | target resets to `-1` | same |
| Target handling | target index is passed into the analyser | target index pins the match |
| Nearest string | nearest target in the current tuning | same |
| Cents display | `Math.round(TuningErrorCents)`, inside the puck | same |
| Sharp/flat pill | `Tune down!` on the left, `Tune up!` on the right | same |
| In-tune mark | checkmark replaces the number | same |
| In-tune rule | `InTuneRatio > 0.9` | exponential ratio > 0.9 |
| Puck travel | `translateX(cents/16 em)`, clamped ±12.5 em | `--p = cents/200`, ±200 px |
| Puck animation | `transform 110ms cubic-bezier(0,0,0.2,1)` | same curve |
| Colour transition | 40 ms | same |
| Tuned strings | stay marked for the session | same, reset on tuning change |
| Silence | hold 1 s, then reset | same |

## What we could not read

Two numbers live inside `WebTuna.wasm`, which is compiled:

1. the cents window that counts as in tune;
2. the decay of `InTuneRatio`.

We use **±5 cents** and `ratio += 0.35 × (frame − ratio)`, which reaches 0.9 in
six frames (about half a second) and leaves on the first bad frame. Both are
named constants in `src/tuner/engine.ts`.

## Why the note used to wander

Not noise filtering: **mains hum**. YIN reports a 50 or 60 Hz hum as a perfect
note with clarity 1.0 at any level, and our search range used to start an octave
below the lowest string, so 41 Hz was inside it. On a 50 Hz supply that reads as
G1 — a note nobody played, which is the "it switched to another string" report.

Two fixes, both measured:

- the search floor is now 66 Hz for every preset above B1 (measured: 66 Hz is
  the lowest floor that rejects 50 and 60 Hz at any level);
- the worker keeps a `LevelGate`, the counterpart of their `MicRms` and
  `CanHearANote`, which follows the room's quiet level and drops frames that
  are not clearly louder than it.

Validated on a real 20-second recording (Freesound 250147), mixed with a 50 Hz
hum at −48 dBFS: two plucks, two notes, no spurious reading in either run.

## Why the low E read as D3

Captured from the user's own microphone (`capture.pcm`, 28 s, standard tuning).
The low E decays and the detector starts reading the **second harmonic**:

| time | detected | app showed |
|---|---|---|
| 2.7 s | 82.9 Hz | E2 |
| 3.0 s | 82.1 Hz | E2 |
| 3.2 s | 164.2 Hz | **D3 +194c** |
| 3.5 s | 163.5 Hz | **D3 +186c** |

The cause is structural, not noise. YIN takes the *first* dip below threshold,
and as the fundamental fades the half-period dip passes first. The measured
difference functions at 3.5 s were `cmnd(half) = 0.027` against
`cmnd(true) = 0.024` — nearly identical, so no threshold can separate them. The
nearest Standard target to E3 is D3, which is why the display said D3.

GuitarTuna survives this because its analyser **receives the target string**
(`analyseBuffer(ptr, len, d, sampleRate)`) and keeps `CurrentString` across
calls. Two changes reproduce that:

1. **Octave correction in the detector.** When the half-period fit is imperfect
   and twice the period fits better, take the longer period. Guarded by
   `cmnd[tau] > 0.004` so a genuinely high note, which fits at almost zero at
   its own period, is never halved.
2. **Harmonic hold in the engine.** An estimate an exact octave (up to three)
   from the string being tuned is that string misread, so the last good reading
   is held instead of jumping. Skipped when the estimate is itself a string in
   the tuning, so a real octave is still selectable.

After the fix the same recording reads E2 from 2.7 s to 4.8 s, with no D3.

## What is different on purpose

- **No `WebTuna.wasm`.** It is proprietary. REA's own policy excludes
  "copying proprietary software or reproducing its protected code and assets".
- **No decompiled code.** Behaviour was observed through the page's own public
  functions and rendered DOM.
- **No copied assets.** No logo, no `tunerBlinkSound.mp3`, no artwork.
- **String row instead of the fork illustration.** Theirs is bespoke artwork.
- **100-cent switch margin** in auto mode. Their hysteresis is inside the WASM;
  this is our stand-in, kept as `switchMarginCents`.

## REA

Installed and registered for OpenCode:

```
rea 6.10.1   node 26.13.1 (durable copy at ~/.local/opt/node-v26.13.1)
state: aligned
```

Node 22.23.1 on this machine is below REA's floor of 22.23.4, so the install
uses a local Node 26 runtime. The REA policy permits interoperability analysis
and forbids reproducing protected code, which is the line this branch holds.
