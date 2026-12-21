# Audio Studio implementation notes

## Stage 1: processing engine, analysis and tests

Stage 1 adds the backend for Audio Studio. There is **no Audio Studio screen, API route, project store or Tape integration yet**. Existing Muzer screens do not call these modules. The modules are ready for Stage 2 (studio UI, previews, A/B, presets) and Stage 3 (saved projects, Tape integration, batch queue, advanced repair).

Stage 1 files:

| File | Purpose |
| --- | --- |
| `server/studio-engine.mjs` | Effect registry, chain validation, FFmpeg filter graph builder and safe renderer. |
| `server/audio-analysis.mjs` | Audio measurement, estimated condition hints and silence-boundary suggestions. |
| `scripts/studio-test.mjs` | Synthetic regression tests (`npm run studio-test`). |
| `docs/superpowers/specs/2026-12-21-audio-studio-stage1-design.md` | Design decisions for Stage 1. |
| `docs/superpowers/plans/2026-12-21-audio-studio-stage1.md` | Implementation plan followed for Stage 1. |

The engine uses the project's existing `ffmpeg-static` binary through `findFfmpeg()` in `server/tape.mjs`. Preview and export must use the same engine and filter chain when the studio screen is added.

## Processing engine (`server/studio-engine.mjs`)

### Public exports

- `listStudioEffects()` returns the effect registry for future editor screens. Each entry has `id`, `label`, `group` (`restore`, `enhance` or `master`), `description`, `experimental`, `inputChannels` (`1`, `2` or `null` for mono or stereo), `outputChannels` (`1`, `2` or `null` to keep the input channel count) and `params`. Each parameter has `name`, `label`, `type`, `default`, limits and optional `unit`, `step`, `integer`, `nullable`, `options`, `fields`, `length`, `minItems`, `maxItems`.
- `validateStudioChain(chain)` validates an ordered chain and returns normalized `{ id, enabled, params }` entries with defaults filled in. It accepts an array or `{ effects: [...] }`. Unknown effects or settings, wrong types, out-of-range values, non-boolean `enabled`, more than 64 effects, more than one enabled `loudnessNormalize` and channel-order conflicts it can see from the chain (for example `stereoToMono` followed by `channelSwap`) are rejected with an error that has `.status = 400`. Disabled effects keep their settings but are skipped by the graph builder and channel checks. Effect ids are looked up in a `Map`, so strings such as `constructor` or `__proto__` get the normal unknown-id error.
- `buildStudioFilterGraph(chain, context)` returns one comma-separated FFmpeg audio filter string. `context` can include `{ durationSec, sampleRate, channels }`. One internal planner tracks both the expected length (through `trim` and `speedCorrection`, so a later `fade` gets the correct end time) and the effective channel count (through `stereoToMono` and `monoToStereo`). It also checks `channels` when given. Disabled effects and zero-change defaults (for example 0 dB gain) add no filters. Fade and trim errors and channel conflicts are rejected with `.status = 400`.
- `renderStudioAudio(options)` renders a new file. Options: `sourcePath`, `chain`, `destination`, `format` (`wav`, `flac` or `mp3`), `bitDepth` (16 or 24 for WAV/FLAC), `sampleRate` (common rates from 8000 to 192000), `channels` (1 or 2) and optional `timeoutMs`. It plans the chain with the real source channel count and rejects channel conflicts before rendering. The optional `channels` option is applied after the chain with FFmpeg `-ac`; the result reports the final output `channels`.
- `STUDIO_RENDER_FORMATS` lists the output formats (`wav`, `flac`, `mp3`).

### Effect registry (27 tools)

| Id | Label | Defaults and range | FFmpeg implementation |
| --- | --- | --- | --- |
| `highpass` | High-pass filter | 80 Hz (20–20000), 12 dB/oct (`poles: 2`; also 1) | `highpass` |
| `lowpass` | Low-pass filter | 8000 Hz (20–20000), 12 dB/oct | `lowpass` |
| `dcRemoval` | DC offset removal | 10 Hz (5–40) | 2-pole `highpass` |
| `humRemoval` | Electrical hum removal | 60 Hz (50/60), 36 dB (6–60), 4 harmonics (1–8) | `equalizer` notches with Q 30 |
| `noiseReduction` | Spectral noise reduction | 18 dB (3–30), −40 dBFS (−80 to −20), white noise (white/vinyl/shellac) | `afftdn` |
| `declick` | Click and crackle removal | threshold 2 (1–100), window 55 (10–100) | `adeclick` |
| `declip` | Clipping repair (experimental) | threshold 10 (1–100), window 55 (10–100) | `adeclip` |
| `deesser` | Sibilance reduction | intensity 0.5, max reduction 0.5, frequency position 0.5 (0–1 each) | `deesser` |
| `speedCorrection` | Speed and pitch correction (manual) | factor 1 (0.5–2) | `rubberband` tempo and pitch together; factor 1 adds no filter |
| `channelGain` | Left and right channel gain | 0 dB each (−24 to 24) | `pan` multipliers (`stereo` only) |
| `channelSwap` | Swap left and right channels | none | `pan` (`stereo` only) |
| `phaseInvert` | Invert phase (polarity) | both (left/right/both) | `pan` (`stereo` only) |
| `stereoToMono` | Stereo to mono | none | `pan=mono` average of both channels |
| `monoToStereo` | Mono to two channels | none | `pan=stereo` copies mono to both channels |
| `stereoWidth` | Stereo width | 1.25 (0–2) | mid/side matrix with `pan` (`stereo` only) |
| `bass` | Bass | +3 dB (−12 to 12), 100 Hz (40–400) | `bass` shelf |
| `treble` | Treble | +3 dB (−12 to 12), 8000 Hz (2000–16000) | `treble` shelf |
| `parametricEq` | Parametric equalizer | one 1 kHz / 0 dB / Q 1 band; 1–12 bands, 20–20000 Hz, −24 to 24 dB, Q 0.1–30 | `equalizer` per non-zero band |
| `graphicEq` | 10-band graphic equalizer | ten 0 dB bands (−12 to 12 dB) at 31.5, 63, 125, 250, 500, 1k, 2k, 4k, 8k, 16k Hz | `equalizer` Q 1.41 per non-zero band |
| `saturation` | Harmonic saturation | drive 6 dB (0–24) | drive, `asoftclip` tanh, undo gain |
| `compressor` | Compressor | threshold −18 dB (−60 to 0), ratio 3 (1–20), attack 20 ms, release 250 ms, makeup 0 dB | `acompressor` |
| `noiseGate` | Noise gate | threshold −45 dB (−80 to 0), ratio 4, attack 5 ms, release 100 ms, maximum reduction −24 dB (−60 to −1) | `agate` |
| `limiter` | Peak limiter | ceiling −1 dBFS (−12 to 0), attack 5 ms, release 50 ms | `alimiter` with auto level off |
| `gain` | Gain | 0 dB (−60 to 60) | `volume` |
| `loudnessNormalize` | Loudness normalization (LUFS) | target −18 LUFS (−70 to −5), true peak −1.5 dBTP (−9 to 0), loudness range 11 LU (1–50) | two-pass `loudnorm` measurement, then `loudnorm` |
| `fade` | Fade in and out | 0.5 s in, 0.5 s out (0–300 s each) | `afade` |
| `trim` | Trim start and end | start 0 s (0–86400), end empty (0–86400) | `atrim` then `asetpts=PTS-STARTPTS` |

Notes:

- **Clipping repair** (`declip`) is the only effect with `experimental: true` and has "(experimental)" in its label. It can change the sound and cannot restore missing detail.
- **Peak limiter** limits sample peaks. It is not an oversampled true-peak limiter.
- **Speed and pitch correction** is manual. It does not measure or fix wow and flutter.
- **Loudness normalization** runs a measurement pass with `loudnorm=...:print_format=json` on the audio entering that effect, then applies `loudnorm` again with the measured values and `linear=true`. If earlier effects exist in the chain, their result is rendered to a temporary float WAV first. A later effect runs after normalization. FFmpeg still resamples internally to 192 kHz; the renderer passes the chosen output sample rate so the saved file keeps its length (for example 3.000 s stays 3.000 s at 48 kHz). Use it once per chain.
- **Channel rules:** `channelGain`, `channelSwap`, `phaseInvert`, `stereoWidth` and `stereoToMono` need a stereo signal; `stereoToMono` outputs mono; `monoToStereo` needs mono and outputs stereo. Other effects accept mono or stereo and keep the channel count. Validation refuses a mismatched chain with status 400 instead of letting FFmpeg silently change or drop channels. This also applies after `stereoToMono` and across the loudness-normalization split. `result.channels` reports the final output channel count.

### Safe render workflow

`renderStudioAudio` does all of these checks and steps:

1. Validate the format, extension, options, source file (normal file, not a link) and effect chain before writing. Plan filters with the source length and channel count, and reject channel conflicts (for example a stereo tool on a mono source).
2. Refuse the source path as the destination, including through a canonical path check.
3. Refuse a missing output folder and any existing destination, including a link. Refused overwrites return status 409.
4. Hash the source (SHA-256) before processing.
5. Render to a hidden temporary file beside the destination using `partialPathFor()` (`.muzer-studio-…`) and FFmpeg `-n` (no overwrite).
6. Check that the temporary file is a normal non-empty file and decode it again with FFmpeg (`-f null -`) to verify it is readable.
7. Hash the source again. If it changed during processing, delete the temporary file and return status 409. Nothing is saved.
8. Hash the output, publish it without overwriting using `publishVerifiedFile()` (atomic hard link, with exclusive copy fallback) and record its size and SHA-256.
9. Always remove temporary files in `finally`, on success and on failure.

Return value: `{ ok, destination, format, bitDepth, sampleRate, channels, effects, sourceSha256, outputSha256, size }`.

Output formats:

- **WAV:** PCM 16-bit (`pcm_s16le`) or 24-bit (`pcm_s24le`). Default bit depth follows the source when it is 16-bit; otherwise 24-bit.
- **FLAC:** 16-bit (`s16`) or 24-bit (`s32` sample format, 24-bit stream) with compression level 5.
- **MP3:** 320 kbps CBR with `libmp3lame`. `bitDepth` must be omitted; result `bitDepth` is `null`.
- Optional `-ar` (sample rate) and `-ac` (channels) overrides.

FFmpeg copies container tags where the muxer supports them (`-map_metadata 0`). Stage 1 does not yet verify tag or cover-art preservation; metadata and artwork export belong to a later stage. When effects precede loudness normalization, the intermediate float WAV is created without metadata.

Errors are plain `Error` objects with `.status`: 400 for bad input/options/chain/format or silence that cannot be normalized, 404 for a missing source, 409 for a linked source, existing destination, linked destination or changed source, 500 for processing/verification failures and 503 when FFmpeg is missing or cannot start.

## Audio analysis (`server/audio-analysis.mjs`)

### `analyzeAudio(filePath)`

Decodes the first audio stream once to float PCM while FFmpeg's `ebur128=peak=true` filter writes loudness data to stderr. Mono and stereo sources are supported; other channel counts return status 400. Missing files return 404, linked files return 409, unreadable files return 400, and a missing FFmpeg returns 503. Timeout is 240 s.

Result shape (`analysisVersion: "studio-analysis-v1"`):

```json
{
  "analysisVersion": "studio-analysis-v1",
  "file": {
    "container": "WAVE", "codec": "PCM", "sampleRate": 48000, "bitDepth": 16,
    "bitrateKbps": 1536, "channels": 2, "channelLayout": "stereo",
    "durationSec": 3, "lossless": true
  },
  "measured": {
    "durationSec": 3,
    "integratedLufs": -8,
    "integratedThresholdLufs": -18,
    "shortTermMaxLufs": -8,
    "momentaryMaxLufs": -8,
    "loudnessRangeLu": 20,
    "truePeakDbfs": -8,
    "samplePeakDbfs": -7.96,
    "rmsDbfs": -10.97,
    "channelRmsDbfs": [-10.97, -10.97],
    "crestFactorDb": 3.01,
    "dcOffset": [0, 0],
    "stereoCorrelation": 1,
    "channelImbalanceDb": 0,
    "frequencyBands": [
      { "centerHz": 31.5, "lowHz": 22.3, "highHz": 44.5, "share": 0 }
    ]
  },
  "estimated": {
    "noiseFloorDbfs": -10.97,
    "potentialClipping": false,
    "clippedSamples": 0,
    "potentialDcOffset": false,
    "conditions": []
  }
}
```

**Measured values** come from decoded samples or FFmpeg's EBU R128 meter:

- `integratedLufs`, `integratedThresholdLufs`, `shortTermMaxLufs`, `momentaryMaxLufs`, `loudnessRangeLu` and `truePeakDbfs` come from `ebur128=peak=true`. Momentary and short-term maxima ignore readings at or below −100 LUFS. EBU R128 gating and short files can make loudness range look large on short steady test tones; the values are FFmpeg's meter output.
- `durationSec` is measured from decoded frames (`totalFrames / sampleRate`). `file.durationSec` is metadata and can differ slightly for lossy formats.
- `samplePeakDbfs`, `rmsDbfs`, `channelRmsDbfs`, `crestFactorDb`, `dcOffset` (per channel mean, linear) are computed over every decoded sample. A fully silent stereo channel has `null` in `channelRmsDbfs`.
- `stereoCorrelation` is the Pearson correlation of left and right (null for mono or if a channel is silent). `channelImbalanceDb` is left RMS minus right RMS in dB (null for mono or when either channel is silent).
- `clippedSamples` counts per-channel sample runs of at least 2 samples at or above 0.9995 full scale. This is a sample-level count; a stereo clipped sample counts once per channel.
- `frequencyBands` uses up to 200 Hann-windowed FFT windows of size 4096 (smaller for very short files, down to 256), mixed to mono, spread over the file. Ten octave bands are centered at 31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000 and 16000 Hz (edges at center / √2 and center × √2). `share` is the band's part of in-band power (0–1).

**Estimated values** are hints from the decoded samples, not guaranteed diagnoses:

- `noiseFloorDbfs` is the 10th percentile of 100 ms frame RMS values, ignoring frames below 10⁻⁶ linear RMS. A continuous tone has no quiet gaps, so its estimated "noise floor" can equal the tone level. Use it as a hint only.
- `potentialClipping` and `clippedSamples` flag sample-level flat runs; they do not prove audible clipping.
- `potentialDcOffset` is true when any channel mean is at least 0.001 (absolute).
- `conditions` is a list of `{ id, severity, message }` warnings: `clipping`, `dc-offset`, `channel-imbalance` (at least 1 dB difference, or one stereo channel silent while the other has audio) and `phase` (negative stereo correlation). Messages are careful not to promise repair.

### `detectSilenceBoundaries(filePath, options)`

Runs FFmpeg `silencedetect` and returns a trim plan only; it never changes or trims the file. Options: `thresholdDbfs` (default −50, range −90 to −10), `minSilenceSec` (default 0.25, range 0.05 to 60), `padSec` (default 0.05, range 0 to 5). Result:

```json
{
  "durationSec": 3.2, "thresholdDbfs": -50, "minSilenceSec": 0.25, "padSec": 0.05,
  "leadingSilenceSec": 0.5, "trailingSilenceSec": 0.7,
  "startSec": 0.45, "endSec": 2.55
}
```

Leading/trailing silence of 0.05 s or less at the file edges counts as an edge silence. `startSec` keeps `padSec` before the first sound; `endSec` keeps `padSec` after the last sound. If the whole file is silent, the plan keeps the full length (`startSec: 0`, `endSec: durationSec`). Silence detection uses amplitude thresholds; noisy or quiet music can be misread, so review the plan.

## Tests (`scripts/studio-test.mjs`)

`npm run studio-test` builds deterministic synthetic fixtures in a temporary folder under the OS temp directory. It removes the folder at the end and registers exit cleanup in case fixture setup fails. It needs FFmpeg; no real music files are used. Current checks (30 tests):

- Registry completeness, labels, defaults, channel metadata, experimental flags, direct graph strings, default filling, disabled effects, duration tracking through trim and speed, and static channel-order checks.
- Validation errors for unknown effects/settings (including prototype-like ids such as `constructor` and `__proto__`), bad ranges/types, too many effects, duplicate loudness normalization, channel conflicts, trim/fade order errors.
- Analysis on a 1 kHz stereo tone, mono, FLAC 24-bit and MP3 320 kbps: peaks, RMS, crest, loudness presence, stereo correlation, band balance and duration.
- Estimated noise floor on tone-plus-noise audio, clipping runs, DC offset, channel imbalance (including one silent stereo channel) and out-of-phase warnings.
- Missing, linked, multichannel and unreadable file errors.
- Silence detection on a padded file, a continuous tone and an all-silent file.
- Identity render, source hash and modification time unchanged, disabled/ordered gain, +6 dB gain.
- Channel rules and effective channel count: stereo-only tools on mono, `monoToStereo` on stereo, `stereoToMono` then `channelSwap`, stereo tools after a loudness split from mono, disabled stereo tools on mono, mono/stereo conversions, channel changes before loudness normalization, the `channels` render override and `result.channels`.
- Each processing family: high-pass/low-pass, DC removal, hum notches, spectral noise reduction, declick, experimental declip (decode and no added clips), de-esser, manual speed/pitch, channel gain/swap/phase invert, stereo width, stereo↔mono, bass/treble shelves, graphic/parametric EQ, saturation harmonics, compressor, noise gate, peak limiter, two-pass loudness normalization (tone, dynamic fixture, chained with prefix/suffix, true-peak-bound ceiling, silent rejection), fade, trim and trim+fade.
- Formats: WAV 16-bit default, WAV 24-bit, FLAC 24-bit, FLAC 16-bit, MP3 320 kbps and 44.1 kHz resampling output.
- Safety errors: existing destination, source as destination, wrong extension, missing folder, bad bit depth/sample rate, MP3 bit depth, prototype-like format names, missing/multichannel source, linked source/destination, unchanged source and no `.muzer-*` temporary files left behind.

`npm test` now runs `smoke`, `regression` and `studio-test`. CI runs `npm run studio-test` before the Playwright step.

## Known limits and deferred work

Stage 1 deliberately does not include:

- **Studio screen and API routes:** no UI, no HTTP endpoints, no audio streaming, no A/B playback yet.
- **Persistence and batches:** no projects in SQLite, no saved chains, no presets, no batch queue or album-level loudness matching.
- **Tape integration:** Tape/Record Studio still uses its own clean-up filters. Archives keep the complete cassette source by default; fades, silence trimming, restoration and Studio chains are not wired into Tape exports yet.
- **Advanced repair:** no wow/flutter detection or correction, no tape dropout detection or repair, no automatic noise-profile sampling from a selected quiet region, no automatic clipping reconstruction guarantee, no multiband compressor or expander.
- **More effects/mastering:** no peak normalization tool, no dithering, no true-peak oversampled limiter, no expander (the FFmpeg `compand` experiment did not keep loud levels at unity reliably, so it was left out rather than shipped as a broken control).
- **More formats and metadata:** export is WAV 16/24, FLAC 16/24 and MP3 320 kbps; Ogg/Opus/M4A/AIFF export, verified tag/cover-art export, and artwork preservation are not implemented. MP3 bitrate is fixed at 320 kbps.
- **Channel support:** analysis and processing support mono and stereo sources only. Chain validation enforces stereo-only and mono-only tools and tracks channel changes; the result reports final output `channels`. Multichannel sources above stereo are not supported.
- **Platform testing:** tests run on Linux CI and locally. Native Windows and macOS UI/path behavior is not yet tested for Studio.
- **Other sample rates / long files:** analysis decodes the whole file in memory-safe streaming buffers and limits FFT windows to 200; long files use a timeout of 240 s. Very long recordings need later performance work in the Studio screen.

Future stages should keep preview and export on `renderStudioAudio` / the same filter graph, keep destructive repair experimental and clearly labelled, and keep the source file read-only.
