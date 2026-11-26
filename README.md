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
- **Cents readout** from −50 to +50 with a needle that moves the way a tuner
  should: fast, smooth, and without jitter.
- **Reference tones** synthesised on the fly (Karplus–Strong), so the bundle
  carries no audio assets.
- **Offline.** A service worker caches the shell after the first visit.

## How it works

```
microphone
   │  getUserMedia
   ▼
AudioWorklet  ── downmix to mono, buffer 2048 samples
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
2. **Transform-only animation.** The needle is one `translateX()` driven by a
   registered `--p` custom property, so it composites on the GPU.
3. **Median-of-three plus a one-cent deadband.** A single bad frame cannot move
   the needle, and a sub-cent wobble cannot make it twitch.
4. **In-tune latches over five frames.** "In tune" appears after roughly 215 ms
   of agreement and disappears after two bad frames, so it never flickers.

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
Standard tuning uses 4096 (85 ms at 48 kHz), which is what makes the needle feel
immediate. Drop A and baritone use 8192.

### What is not copied

Everything here is original. The DSP, the UI, the tuning table and the reference
tones are written for this project. No GuitarTuna assets, code or WASM are used.

## Development

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # 66 unit tests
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
| `src/ui/` | Needle, string buttons, tuning select. |
| `src/data/tunings.json` | The tuning catalogue. Add a preset here. |

## Accuracy

The detector is exact to well under a cent on a stationary tone. A real plucked
string is not stationary — the attack and the faster decay of high harmonics
move the estimate by about a cent on the low strings for the first two analysis
frames after the pluck, then it settles. One cent is far below the ~5 cent
threshold where a listener hears a string as out of tune.

The in-tune window is ±15 cents, matching how most hardware tuners behave.

## Browser support

Needs `AudioWorklet`, module Workers and `getUserMedia`. That is every current
Chrome, Edge, Firefox and Safari. The page must be served over HTTPS or from
`localhost`, because browsers only expose a microphone in a secure context.

## Licence

No licence file yet — add one before redistributing.
