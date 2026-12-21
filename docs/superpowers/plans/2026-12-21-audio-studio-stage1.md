# Audio Studio Stage 1 Implementation Plan

Date: 2026-12-21
Design: `docs/superpowers/specs/2026-12-21-audio-studio-stage1-design.md`

## Goal

Implement the headless Audio Studio processing engine, audio analysis and synthetic tests without adding studio UI or routes.

## Global constraints

- No new dependencies; use existing ESM modules, `ffmpeg-static` via `findFfmpeg()` and `server/safety.mjs` helpers.
- No changes to existing scans, tape workflows or UI behavior.
- Source files stay untouched; renders create new verified files only.
- Experimental effects are labelled; no claims that damaged audio can always be repaired.
- Plain Node test script with `assert`, synthetic fixtures, temp folder cleanup.
- Each task ends with `node --check` and `npm run studio-test`.

## Tasks

### Task 1: Audio analysis module

Files: `server/audio-analysis.mjs`

- [x] Implement `analyzeAudio(filePath)` with one FFmpeg pass: float32 PCM on stdout, `ebur128=peak=true` on stderr.
- [x] Parse EBU R128 summary/frames: integrated LUFS, threshold, short-term/momentary maxima, LRA, true peak.
- [x] Compute sample stats: RMS, channel RMS, sample peak, crest, DC offset, stereo correlation, channel imbalance, clipping runs.
- [x] Add octave-band FFT meter (up to 200 Hann windows, 10 bands centered 31.5 Hz–16 kHz).
- [x] Estimate noise floor, potential clipping, potential DC offset and warning conditions; keep measured and estimated values separate.
- [x] Implement `detectSilenceBoundaries(filePath, options)` returning a trim plan only.
- [x] Status-tagged errors for missing (404), linked (409), unsupported/unreadable (400), failure/timeout (500), missing FFmpeg (503).
- [x] Verify: `node --check server/audio-analysis.mjs`.

### Task 2: Processing engine

Files: `server/studio-engine.mjs`

- [x] Build typed parameter-spec helpers and registry of 27 effects with labels, groups, descriptions and defaults.
- [x] Implement `listStudioEffects()` returning JSON-safe registry copies.
- [x] Implement `validateStudioChain(chain)`: array or `{ effects }`, strict parameter validation, defaults, max 64, one enabled loudness normalization, channel metadata and static channel-order checks.
- [x] Implement `planStudioChain` and `buildStudioFilterGraph(chain, context)`: one planner tracks duration through trim/speed and effective channels through stereoToMono/monoToStereo, validates channel requirements, skips disabled effects and returns per-effect parts for loudness splitting.
- [x] Mark `declip` experimental; describe limiter and speed correction limits accurately.
- [x] Implement `renderStudioAudio(options)`: format/extension/bit depth/sample rate validation, source/destination checks, source hash, temp output, decode verification, source hash recheck, atomic publish, temp cleanup.
- [x] Implement two-pass loudness normalization: prefix render to temporary float WAV when needed, JSON measurement pass, second-pass `loudnorm=...:measured_*:linear=true`, suffix effects after normalization.
- [x] Formats: WAV 16/24, FLAC 16/24, MP3 320 kbps; optional sample rate/channel overrides.
- [x] Verify: `node --check server/studio-engine.mjs`.

### Task 3: Synthetic regression tests

Files: `scripts/studio-test.mjs`

- [x] Build deterministic fixtures: tones (mono/stereo), hum, band tones, DC offset, clipped wave, imbalance, phase, noise/tone noise floor, noise-only, clicks, sibilant mix, dynamic level, gate input, limiter input, two-tone, EQ tone, side signal, channel ID, silence padding, all-silent, multichannel, invalid text, FLAC/MP3 transcodes and symlink if allowed.
- [x] Tests for registry/validation/graph building including duration tracking and duplicate loudness normalization.
- [x] Tests for analysis values, conditions, formats and errors; silence boundaries.
- [x] Tests for identity, source protection, gain/order/disabled effects, each effect family with tolerance checks, two-pass loudness normalization (tone, dynamic, chained, silent), formats, resampling and safety errors.
- [x] Final check that no `.muzer-*` temporary files remain.
- [x] Verify: `npm run studio-test` passes all tests.

### Task 4: Scripts and CI

Files: `package.json`, `.github/workflows/ci.yml`

- [x] Add `studio-test` script; include it in `npm test`.
- [x] Add CI step `Studio processing tests` running `npm run studio-test` before Playwright.
- [x] Verify JSON/script syntax and CI YAML shape.

### Task 5: Documentation

Files: `IMPLEMENTATION.md`, `README.md`, design and plan docs

- [x] Document Stage 1 scope, module APIs, effect table, analysis schema, safety workflow, tests, limits and deferred work in `IMPLEMENTATION.md`.
- [x] Add concise Stage 1 section to `README.md` that states there is no studio screen yet.
- [x] Record design decisions and implementation plan in `docs/superpowers/`.

### Task 6: Final verification and delivery

- [x] Run `node --check` on new modules and test script.
- [x] Run `npm run studio-test` and confirm all 30 tests pass.
- [x] Run `git diff --check` on changed files where applicable.
- [x] Confirm only Stage 1 files, tests, docs, `package.json` scripts and the CI step were changed; no existing app screens, routes or unrelated files were edited.

### Task 7: Fresh-eyes review fixes

- [x] Add channel requirements to the registry and enforce them in one shared chain planner, including after channel converters and across the loudness-normalization split; return final `channels` from render.
- [x] Report a dead stereo channel as a `channel-imbalance` condition, with `null` RMS for the silent channel and `null` imbalance.
- [x] Make effect, parameter and format lookups safe for prototype-like ids.
- [x] Remove unused analysis code, add tests for the fixes and true-peak-bound loudness, add exit cleanup for the test temp folder, and update docs/test counts.
