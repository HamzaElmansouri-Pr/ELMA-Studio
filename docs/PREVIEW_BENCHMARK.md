# ELMA-002 — FFmpeg preview feasibility spike

**Assessment: FAIL against the complete performance target set.** FFmpeg render
latency, encoded A/V alignment, and memory pass. The strict sustained-30-fps cached
playback target is not demonstrated. This is a measured limitation, not a claim
that the whole FFmpeg architecture is infeasible.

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

## Environment and compatibility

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
toolchain. No old Electron release is selected to match a local cache. A stable
Electron-specific playback check remains unverified.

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

## Performance results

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

Ten functional/media cases pass in the completed harness. The independent performance
assessment is FAIL because functional checks do not waive the throughput target.
Neither counters nor a screenshot establish perceptual audio smoothness: physical
speaker/display latency and manual audible-glitch review were not verified. Sync
measurement covers the first five seconds, not end-to-end 60-second device drift.

The VFR test proves normalization runs and timestamps vary; it does not prove an
original/proxy presentation-interval mapping for mixed-rate edits. In particular,
the standalone fixture normalizes to 88 frames, so it must not be described as a
guaranteed three-second frame-preserving conversion. Fractional timing is likewise
a standalone exact-frame trim, not certification of all production commands.

## Feasibility conclusion

Native FFmpeg is promising for this **bounded synthetic render workload**: fresh
stills, five-second composites, output parity, and encoded sync meet their targets
with modest memory. That supports continued investigation of ADR-003, not an
unqualified declaration of a working low-latency editor.

The playback gate remains unresolved after the single focused fallback. Browser
callback scheduling can differ from actual display presentation, but the measured
evidence does not justify asserting sustained 30-fps playback. No supported
Electron build was launched. Keep ADR-001/003 provisional and do not use this
spike as permission to begin the full editor. No general GPU compositor or new
foundation was implemented. The ADR-001 FreeCut comparison has not been performed
and remains a documented unresolved revisit item, rather than an invented result.
