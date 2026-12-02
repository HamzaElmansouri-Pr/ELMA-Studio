# ELMA-002 — FFmpeg preview feasibility spike

**Current assessment: PASS after ELMA-002-FIX Electron validation.** Supported
Electron 45.6.0 plays the unchanged cached preview three times, each with 150/150
decoded frames, zero reported drops and zero playback stalls. The focused
load-to-ended measurement correction resolves the earlier callback-rate false
failure; it does not guarantee physical display/speaker behavior. The original
FFmpeg measurements and Chromium attempt below are preserved as historical
evidence. See [Electron follow-up](#elma-002-fix--supported-electron-playback).

## Prerequisite and scope

ELMA-001 [PR #1](https://github.com/HamzaElmansouri-Pr/ELMA-Studio/pull/1) was verified
merged into `main` at `0648ef3165d4d85584bca7e38a7c04a3827b63cf` before changes.
The required architecture/decision/roadmap documents were read. This branch adds
an isolated Node/FFmpeg/Chromium harness, not an editor, React interface, AI system,
or project persistence implementation. Original documentation is preserved except
for the related evidence note in DECISIONS.md.

Measurements were taken on 2026-12-02 (Africa/Casablanca). Raw observations,
commands, graph plans, child resource logs, fixtures and screenshot are local in
ignored `.preview-spike/`; no generated media or browser profiles are committed.
The measured screenshot `.preview-spike/playback.png` was visually inspected and
shows the real composite video with both overlays and browser telemetry.

## Original run environment and compatibility

| Item | Verified observation |
| --- | --- |
| OS/CPU | Linux Mint 22.3, x86_64; AMD Ryzen 7 PRO 4750U, 16 logical CPUs |
| RAM | Approximately 16 GB total; about 4.3 GiB available and 3.4 GiB swap used at initial inspection; no claim of an idle machine |
| Disk | Approximately 37 GB free at start; generated run including profiles approximately 253 MiB |
| Node | Installed default v20.20.2 was not used for benchmark execution; explicit installed v22.23.5 ran the harness/tests |
| npm | Offline dependency install/lock validation succeeds under Node 22; package has zero external dependencies |
| FFmpeg/ffprobe | Both 6.1.1-3ubuntu5; FFmpeg's build configuration enables GPL and libx264 |
| Required filters | Locally listed scale, overlay, fps, concat, fade, afade, amix, drawtext, ssim; exercised by actual outputs |
| Encoders | libx264/AAC used successfully; libvpx-vp9/libopus also listed, not benchmarked |
| Browser | Installed Chrome for Testing 153.0.8010.12, headed on DISPLAY `:0`; H.264/AAC capability reports `probably` and software playback succeeds |
| GPU | `/dev/dri` unavailable in this session; default browser GPU path fails; no working hardware encoder or GPU playback claim |
| Electron | No supported Electron binary was installed or launched by this spike; cached Electron 22 is obsolete and was not used |

The [official Electron release table](https://releases.electronjs.org/) listed
Electron 45.6.0 with Chromium 156.0.8078.114 and embedded Node 24.23.0 when checked.
Electron's [support policy](https://www.electronjs.org/docs/latest/tutorial/electron-timelines)
covers the latest three stable majors. Host Node and Electron's embedded Node are
separate runtimes. This dependency-free Node 22 harness successfully drives the
installed Chromium through CDP; that establishes the tested pairing only. It does
not certify Electron 45, its codecs, IPC, packaging, or the future app's supported
toolchain. No old Electron release is selected to match a local cache. That initial Electron-specific gap is resolved by the supported-Electron
follow-up below; the original Chromium data has not been overwritten.

## Reproduction

From the repository root, with Node 22.23.5+, FFmpeg, ffprobe, GNU time, DejaVu
fonts, and a supplied local Chromium binary:

```bash
nvm use 22.23.5
npm --prefix tools/preview-spike ci --ignore-scripts
npm --prefix tools/preview-spike test
CHROMIUM_PATH=/absolute/path/to/chrome node tools/preview-spike/benchmark.mjs --headed --software-video
```

The exact executable paths used for the measured host run were:

```bash
/home/hamza/.nvm/versions/node/v22.23.5/bin/node tools/preview-spike/benchmark.mjs --chromium /home/hamza/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome --headed
/home/hamza/.nvm/versions/node/v22.23.5/bin/node tools/preview-spike/benchmark.mjs --chromium /home/hamza/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome --headed --software-video --playback-only
```

The first command completed rendering/media checks but the execution sandbox
denied loopback server access. Playback was retried outside that restriction, and
the default GPU path failed with PIPELINE_ERROR_DECODE and GBM/shared-image GPU
process errors. After correcting a CDP navigation-event race and profile-symlink
accounting in the harness, the second command performed the single focused
optimization pass: disable GPU compositing and accelerated video decoding. Browser
sandboxing stayed enabled (`noSandbox: false`). No media timing samples were
discarded or rerendered to improve the reported numbers. Assessment was then
recomputed from stored observations using `--assess-only` so functional playback
success was not mistaken for passing the strict 30-fps target.

The harness requires local loopback/socket and display permissions. Omit `--headed`
for a separately reported headless test. See [harness instructions](../tools/preview-spike/README.md)
for installation, generated paths, and browser-only retries. No paid services,
remote media, or npm package downloads are required.

## Workload and measurement method

Three generated twelve-second video assets are reused across six ten-second cuts
to define a **60-second 1080p/30 timeline**. The base is moving testsrc2 with a
source-frame label and a visual sync patch; two overlays are scaled to 640x360 and
320x180 at fixed positions. Source in-points alternate 0 and 2 seconds, exercising
cuts without copying footage. Every clip has 150 ms in/out picture fades. Four
generated 48 kHz audio tracks loop across the edit: three quiet tone beds plus a
1 kHz sync pulse, with explicit gain, mix normalization disabled, and timeline
head/tail fades. This is synthetic content, not real speech/music footage.

The reusable experiment compiler builds the same FFmpeg graph for stills, preview
ranges, and the original-media 1080p reference. Ten start positions are:
`0, 1.7, 9.9, 10, 18.5, 25, 29.9, 40, 49.9, 55` seconds. Five-second ranges include
cut boundaries. Baseline composites original sources before downscaling to 720p.
Video uses libx264 ultrafast, CRF 20, yuv420p, two encoder threads; filtergraph and
input decoder threading are bounded. Audio is AAC/160 kbps, 48 kHz stereo.

One fresh-process still is labeled cold; OS page caches were not flushed, so it
is **not a cold-disk benchmark**. After one warmup there are ten fresh still renders
and ten fresh five-second segment renders. Timings include child launch and
process completion. The saved command/graph per sample permits inspection. The
nearest-rank p95 for ten samples is the largest observation. All fresh samples
are cache misses. Ten subsequent existence/size lookups are explicit file reuse
hits (10/10); this is not a production cache invalidation implementation.

GNU time records each child's kernel high-water RSS and user/system CPU time.
A 50 ms `/proc` sampler sums the harness and descendant RSS, including Chromium's
children. Shared pages may be counted multiple times; short-lived peaks may be
missed. Browser and media work ran sequentially. The conservative sum of their
separate tree peaks is also reported; it double-counts the host and is not a
measured concurrent workload.

## Original Chromium performance results (historical)

| Measurement | Observed | Target / assessment |
| --- | --- | --- |
| Fresh-process first still | 212.6 ms | Context only; caches uncontrolled |
| Warm still p50 / p95, n=10 | 210.2 / **397.4 ms** | p95 <=1,000 ms: PASS |
| Five-second segment p50 / p95 | 3.270 / **3.722 s** | Every sample <=5 s: PASS |
| Segment minimum / maximum, n=10 | 2.930 / 3.722 s | All fresh renders from original assets |
| Headed browser startup | 1.601 s | Context only; isolated profile |
| Browser seek p95, n=10 | 217.8 ms | Seeked-event latency; no physical presentation claim |
| Cached playback duration / wall time | 5.000 / 5.085 s | Nominal source rate 30/1 |
| Observed frame callback throughput | **29.40 callbacks/s** | Strict sustained 30 fps not demonstrated: FAIL |
| Frame callbacks / decoded-frame counter delta | 147 / 146 | Counters bracket seeking/prebuffering; not claimed as all 150 frames presented |
| Reported dropped frames / waiting events | 0 / 0 | Functional playback succeeds; does not override throughput result |
| Maximum callback gap | 66.7 ms | Some callback intervals exceed one 33.3 ms frame |
| Encoded flash/pulse maximum offset | **0.0833 ms** | <=33.33 ms: PASS for measured samples |
| Still tree / child high-water RSS | 153.5 / 83.9 MiB | Below 4 GiB |
| Segment tree / child high-water RSS | 209.4 / 140.0 MiB | Below 4 GiB |
| Reference render tree / child high-water RSS | 330.5 / 259.8 MiB | Below 4 GiB |
| Browser + harness peak tree RSS | **1.605 GiB** | Below 4 GiB |
| Conservative render+browser peak sum | **1.928 GiB** | Below 4 GiB; sequential peaks added, not concurrent proof |
| Reference 60-second 1080p render | 35.364 s | Context only; not a preview latency sample |

Still rendering consumed 2.59 aggregate child CPU-seconds over the ten samples;
segments consumed 45.35 CPU-seconds over 33.02 seconds wall time, approximately
1.37 CPU cores on average. Reference export used 61.73 CPU-seconds. These are
child CPU measurements, not whole-machine utilization or a battery benchmark.
No proxy/early-scale FFmpeg optimization was needed because baseline media
latency/memory passed. The only performance fallback exercised was software browser
video/compositing after GPU-path failure; no second optimization was attempted.

## Correctness and failure tests

| Test | Result / evidence |
| --- | --- |
| Plan focused test | PASS: rejects invalid/out-of-bounds ranges and missing sources; cut-spanning graph has three two-piece layers and four explicit audio inputs |
| Synthetic source probe | PASS: 1920x1080 H.264, 30/1 fps, 12 s source |
| Preview segment probe | PASS: 1280x720, 150 video frames, 5.000 s, 48 kHz AAC |
| Missing source | PASS: planner rejects before starting FFmpeg |
| Audio-only media | PASS: WAV probe contains no video; two-input mix produces verified 1 s audio |
| Cancellation | PASS: SIGTERM at scheduled 300 ms; child group exits, approximately 463 ms total; partial output removed; no final published file |
| VFR smoke case | PASS: input frame gaps include 0.033 and 0.067 s; normalization outputs CFR 30/1, 88 frames |
| 30000/1001 smoke case | PASS: frame trim [30,60) yields exactly 30 frames at 30000/1001 and 1.001 s |
| Preview/reference visual parity | PASS: SSIM 0.979320 at 1.7 s, 0.969326 at 18.5 s, 0.997852 at 40 s; all >=0.95 after reference downscale |
| Encoded A/V timing | PASS: flashes at 0.5, 2.5, 4.5 s and pulses at corresponding +0.0000833 s in first 5 s of reference and preview |
| Default GPU browser path | FAIL: decode/GPU process failure; preserved as a prior playback attempt |
| Software browser functional playback | PASS: plays/seeks the real cached file; no reported drops/stalls; screenshot inspected |
| Strict cached-playback performance | FAIL / not demonstrated: observed callbacks average 29.40/s, not sustained 30 |

Ten functional/media cases pass in the original harness. Its historical independent
assessment is FAIL under the callback-rate criterion. The follow-up below corrects
that measurement interpretation using decoded-frame and compositor metadata; it
does not rewrite the original raw observations.
Neither counters nor a screenshot establish perceptual audio smoothness: physical
speaker/display latency and manual audible-glitch review were not verified. Sync
measurement covers the first five seconds, not end-to-end 60-second device drift.

The VFR test proves normalization runs and timestamps vary; it does not prove an
original/proxy presentation-interval mapping for mixed-rate edits. In particular,
the standalone fixture normalizes to 88 frames, so it must not be described as a
guaranteed three-second frame-preserving conversion. Fractional timing is likewise
a standalone exact-frame trim, not certification of all production commands.

## Feasibility conclusion

Native FFmpeg meets the measured generation, parity, encoded sync and memory
requirements for this bounded synthetic workload. The supported-Electron follow-up
below completes playback validation with no observed frame loss or stalls, so the
evidence supports proceeding with the current FFmpeg/Electron architecture.

This does not certify a full editor, arbitrary codecs, VFR interval mapping,
concurrent rendering/playback memory, hardware decoding, or physical audiovisual
presentation. No new rendering engine, architecture replacement or FreeCut
extraction is needed on the basis of the corrected playback measurement. No
future roadmap implementation is included in this fix.

## ELMA-002-FIX — Supported Electron playback

**Result: PASS.** The only new executable is
[`electron-playback.cjs`](../tools/preview-spike/electron-playback.cjs), a temporary
native window that reuses the existing media and the existing process-tree RSS
sampler. It creates a fresh video element for each of three plays, with no seeks
or source changes during a play. This is a playback-only check: no FFmpeg render,
new footage, editor scaffold, or benchmark reconstruction took place.

Electron was installed only in ignored `.preview-spike/electron-runtime/`.
Runtime-reported versions were Electron **45.6.0**, Chromium **156.0.8078.114**,
and embedded Node **24.23.0**. Electron 45.6.0 was verified as a current stable
release in the [official release table](https://releases.electronjs.org/). A visible
1200x950 window ran on the local display with sandboxed renderer, context isolation,
and Node integration disabled. Software compositing/decoding reused the already
justified unavailable-GPU fallback; there was no new decoder optimization.

The reused file is `.preview-spike/baseline-segment-5.mp4`, verified by ffprobe as
5.000 seconds, 1280x720, 30/1 fps, exactly 150 H.264 frames and AAC audio. Its SHA-256
before and after this check is:

```text
31f485b9a97925bd74c199ffaa17d9764302f90b905b15eafeb0ab27abb2f40e
```

### Playback observations

| Measurement | Trial 1 | Trial 2 | Trial 3 |
| --- | --- | --- | --- |
| Ended normally / media time | yes / 5 s | yes / 5 s | yes / 5 s |
| Play-to-ended wall time | 5.080 s | 5.087 s | 5.085 s |
| `webkitDecodedFrameCount`, before-load -> ended | 0 -> 150 | 0 -> 150 | 0 -> 150 |
| `quality.totalVideoFrames`, before-load -> ended | 0 -> 150 | 0 -> 150 | 0 -> 150 |
| Dropped count, quality / WebKit | 0 / 0 | 0 / 0 | 0 / 0 |
| Corrupted-frame counter | 0 | 0 | 0 |
| Frame callback count | 150 | 150 | 150 |
| First / last callback media PTS | 0 / 4.966667 s | 0 / 4.966667 s | 0 / 4.966667 s |
| First / last `presentedFrames` | 1 / 150 | 1 / 150 | 1 / 150 |
| Discontinuities in `presentedFrames` | 0 | 0 | 0 |
| Frame step in media timestamps | approximately 1/30 s | approximately 1/30 s | approximately 1/30 s |
| Callback wall-clock average | 29.609/s | 29.610/s | 29.511/s |
| Largest callback wall-clock gap | 83.3 ms | 99.9 ms | 83.3 ms |
| Playback waiting / stalled events | 0 / 0 | 0 / 0 | 0 / 0 |
| Startup waiting events | 0 | 0 | 0 |
| Decoded-audio byte counter at end | 60,901 | 60,901 | 60,901 |
| Native samples reporting currently audible | 45 | 46 | 47 |
| Element muted / volume | false / 1 | false / 1 | false / 1 |

Every frame's callback `now`, `mediaTime`, `presentationTime`,
`expectedDisplayTime`, `presentedFrames`, and `processingDuration` was saved, along
with lifecycle counter snapshots and event timestamps. All 150 media timestamps
are consecutive within timestamp rounding, and all three source-to-ended decode
counts match ffprobe's independent frame count. The native
[`isCurrentlyAudible()`](https://www.electronjs.org/docs/latest/api/web-contents#contentsiscurrentlyaudible)
samples report audio playing, not simply a non-muted element. Audio decoding and
native audible status are observed; actual speaker audibility, device latency and
subjective glitch review are not claimed.

The reused process-tree RSS accounting, sampled every 100 ms, recorded a peak of **942,724 KiB
(920.6 MiB / 0.899 GiB)** including Electron and descendants. Per-process Electron
memory metrics were saved as corroborating diagnostics. This is below 4 GiB;
shared-page double counting and missed sub-sample peaks remain limitations. The
sampler, window, profile and all trials ran in the same temporary application.
No concurrent FFmpeg worker was started during this fix.

Raw results and timestamps are in `.preview-spike/electron-fix/results.json`.
The real window screenshot `.preview-spike/electron-fix/window.png` was inspected.
Both remain ignored, together with the installed runtime and temporary HTML/profile.

### One focused measurement correction

The old harness assigned the name `decodedFrames` to a difference in
`getVideoPlaybackQuality().totalVideoFrames`, and sampled the baseline only after
loading and ten seeks. That is not a direct decoded-frame counter or a full-load
count. In the new runs, **four frames are already counted before `play()`**, then
150 are counted at the end. Subtracting that pre-play snapshot gives 146 even
though the fresh load decoded all 150. This directly reproduces the four-frame
accounting effect consistent with the earlier 146 delta. The original run did not
save both raw counter snapshots, so its precise historical counter state cannot
be reconstructed or asserted as fact.

The single correction observes a **fresh source from before-load to ended** and
records actual decoded/dropped counters together with callback media/compositor
metadata. No codec, rendering plan or playback acceptance requirement was relaxed.
In these runs even **150 callbacks with no `presentedFrames` gaps average below
30/s by callback wall time**. Callback delivery and play startup/completion timing
are not a physical frame-rate measurement. Thus 29.40 callbacks/s alone was
insufficient evidence of decoded-frame loss, and treating it as an independent
strict video-performance failure was a measurement error. The old 66.7 ms gap
also does not by itself establish a dropped source frame. The original callback
metadata was not saved, so we cannot prove that every old notification was received.

The [callback specification](https://wicg.github.io/video-rvfc/) describes best-effort
compositor notifications and possible late/missed callbacks. Its `presentedFrames`
metadata helps separate callback omissions from frame submission. The
[playback-quality specification](https://w3c.github.io/media-playback-quality/)
distinguishes total and dropped counts; total must not be relabeled as decoded.
Neither API proves guaranteed physical panel scanout. A 30/1 media timeline and
zero observed drops support the requested acceptance; they do not promise exact
30 Hz callback delivery, physical presentation of every frame, or zero device latency.

The original `benchmark.mjs --assess-only` deliberately still reflects its original
callback-only criterion. Use the new Electron check for the corrected follow-up
assessment; historical results remain intact. The architecture and render engine
are unchanged. The previous ADR-001 revisit trigger was not substantiated as a
rendering/decoding failure after this focused validation.

### Reproduce only this follow-up

From the repository root, retain the existing preview file and use a supported
host Node for installing the isolated, pinned Electron runtime:

```bash
nvm use 22.23.5
npm install --prefix .preview-spike/electron-runtime --save-exact electron@45.6.0 --no-audit --no-fund
node .preview-spike/electron-runtime/node_modules/electron/install.js
env -u ELECTRON_RUN_AS_NODE .preview-spike/electron-runtime/node_modules/electron/dist/electron tools/preview-spike/electron-playback.cjs --software-video
```

The explicit installer handles this Electron package's lazy binary download; the
runtime is checksum-checked by Electron's installer. Unsetting `ELECTRON_RUN_AS_NODE`
for this process is necessary in the inspected agent environment so it starts a
real native window. It does not alter the user's shell configuration. The check
needs local display/socket access and exits 0 only when all plays complete with
150 decoded frames, no reported drops/stalls, active unmuted audio, and peak sampled
RSS <=4 GiB. It does not disable Chromium's sandbox or fetch new media. A new
machine needs the existing generated preview copied or the original fixture step
run separately; this follow-up never regenerates it implicitly.
