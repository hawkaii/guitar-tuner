# Guitar Tuner

A chromatic-capable guitar tuner that runs entirely in the browser. No account,
no ads, no audio files, no network calls once loaded. It works offline as a PWA.

Open it, pick a tuning, play a string. The app works out which string you
played — you never have to know that Drop D's lowest string is a D2.

## What it does

- **21 guitar tunings** — standard, half and full step down, Nashville, baritone,
  five drop tunings, five open tunings, DADGAD, 7- and 8-string, plus chromatic.
- **Automatic string detection.** The nearest target in the selected tuning wins,
  so playing any string lights up the right button.
- **A live cents readout** inside the moving puck: rounded to the whole cent, with
  a checkmark in its place once you are in tune.
- **Concert pitch from 415 to 466 Hz**, with 432, 440 and 442 a tap away. Every
  target and every reference tone follows it.
- **Reference tones** synthesised on the fly (Karplus–Strong), so the bundle
  carries no audio assets.
- **Offline.** A service worker caches the shell after the first visit.

## How it works

```
microphone
   │  getUserMedia
   ▼
AudioWorklet  ── downmix to mono, buffer 4096 samples
   │  postMessage (transferable)
   ▼
Web Worker    ── keep the last 4096–16384 samples
   │
   ▼
YIN           ── period → frequency → clarity
   │
   ▼
TunerEngine   ── nearest string, cents, smoothing, in-tune latch
   │
   ▼
DOM           ── one CSS transform per frame
```

Four decisions carry most of the "feels good" weight:

1. **No audio on the main thread.** Capture runs in an AudioWorklet and the maths
   runs in a Worker, so a slow frame never becomes an audio glitch.
2. **One pixel per cent.** The puck travels 200 px for 200 cents, at any
   viewport width. A third of a cent of detector noise is a third of a pixel.
   The movement is a single `translateX()` driven by a registered `--p`
   property, so it composites on the GPU.
3. **No smoothing on the display.** At one pixel per cent the reading is already
   still, and any filter would only add lag. Measured on a steady tone: 0.24
   cents of spread, 11.3 updates a second.
4. **85 ms analysis cadence.** One 4096-sample block per reading, 11.7 readings
   per second. Only the in-tune decision is filtered: a running ratio that must
   pass 0.9, so the checkmark cannot flicker on one stray frame.

### Pitch detection

`src/dsp/yin.ts` implements YIN (de Cheveigné & Kawahara, 2002) as written in the
paper: difference function, cumulative mean normalised difference, absolute
threshold, parabolic interpolation.

One detail matters. The integration window is held constant at N/2 for every
lag. If the window shrank as the lag grew, long lags would sum fewer squared
differences and look artificially cheap, which biases the estimate an octave
down. With a constant window the estimate stays inside a tenth of a cent on a
stationary tone.

The analysis window is chosen from the tuning: the smallest power of two that
holds at least six cycles of the lowest string, between 4096 and 16384 samples.
Standard tuning uses 4096 (85 ms at 48 kHz), which is what makes the reading
feel immediate. Drop A and baritone use 8192.

### What is not copied

Everything here is original. The DSP, the UI, the tuning table and the reference
tones are written for this project. No GuitarTuna assets, code or WASM are used.

## Development

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # 107 unit tests
npm run build     # type check + production bundle
npm run preview   # serve the built app
npm run icons     # regenerate the PNG icons from scripts/make-icons.mjs
```

Node 20 or newer. The bundle is about 15 kB of JavaScript and 8 kB of CSS
before gzip.

## Layout

| Path | Purpose |
|---|---|
| `src/dsp/yin.ts` | Pitch detector. Pure functions, no DOM. |
| `src/dsp/worker.ts` | Ring buffer and analysis cadence, off the main thread. |
| `src/tuner/notes.ts` | Note names, MIDI, Hz, cents. |
| `src/tuner/catalog.ts` | Loads and validates the tuning table. |
| `src/tuner/engine.ts` | String matching, smoothing, latching. Pure, fully tested. |
| `src/audio/mic.ts` | Microphone capture and worker wiring. |
| `src/audio/tone.ts` | Karplus–Strong reference tones. |
| `src/ui/` | Needle, string buttons, tuning select, concert-pitch panel. |
| `src/data/tunings.json` | The tuning catalogue. Add a preset here. |

## Accuracy

`test/realistic.test.ts` is the honest test. It does not use clean tones: it
synthesises a stiff steel string, where partial *n* sits at
`n·f₀·√(1 + B·n²)` instead of `n·f₀`, with a pluck-position comb and room noise.
Every one of the 130 open strings across all 22 presets is analysed.

Measured on that model:

| | Result |
|---|---|
| Steady-state pitch, all 130 strings | within **0.43 cents** (B = 4e-5) |
| Steady-state pitch, four times stiffer | within **0.83 cents** |
| Detector clarity | **0.998 – 0.9999** (engine gate is 0.75) |
| Wrong string claimed | never |

Two honest caveats:

- **The first window after a pluck reads sharp.** The attack ramp inside the
  window moves the estimate by 3.3 cents at E2 and 10.8 cents at F#1. It clears
  within one window (about 85 ms) and never crosses the ±5 cent in-tune window,
  so it can neither claim the wrong string nor report a false "in tune".
- **A synthesised string is not a recording.** It models the two properties that
  break detectors — inharmonicity and a missing fundamental — but a real guitar
  body adds resonances this does not capture.

As a check that the model resembles a real guitar, the detector was also run
against a CC0 recording of open E strings (Freesound 250147, *Acoustic Guitar
Open E and e Strings*), decoded to 48 kHz mono. The recording is not committed;
the test suite stays deterministic and offline.

| Note | Measured | Nominal | Error | Clarity |
|---|---|---|---|---|
| E2, 0.2 s after the pluck | 82.419 Hz | 82.407 Hz | +0.25c | 0.997 |
| E2, 1.5 s after the pluck | 82.302 Hz | 82.407 Hz | −2.21c | 0.9997 |
| E4, 0.2 s after the pluck | 330.116 Hz | 329.628 Hz | +2.56c | 0.998 |
| E4, 0.8 s after the pluck | 329.639 Hz | 329.628 Hz | +0.06c | 0.997 |
| E4, 3.0 s after the pluck | 330.217 Hz | 329.628 Hz | +3.10c | 0.955 |

The residual is the instrument, not the detector: a real string is never exactly
at concert pitch, and its pitch drifts a little as the note decays. Clarity on
the real recording stayed at 0.94 or above, well clear of the engine's gate.

Reference tones are within **0.06 cents** of the requested pitch. They were up to
9.6 cents sharp until the delay line was made fractional; `test/tone.test.ts`
now holds them to one cent.

## Browser support

Needs `AudioWorklet`, module Workers and `getUserMedia`. That is every current
Chrome, Edge, Firefox and Safari. The page must be served over HTTPS or from
`localhost`, because browsers only expose a microphone in a secure context.

## Licence

No licence file yet — add one before redistributing.
