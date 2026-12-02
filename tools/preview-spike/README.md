# ELMA-002 preview feasibility harness

This is an isolated experiment, not an editor. It uses Node built-ins, FFmpeg,
ffprobe, GNU time, and a supplied Chromium executable. There are no npm runtime
dependencies, React interface, media downloads, cloud services, or GPU compositor.

## Run on Linux Mint

Install system FFmpeg/ffprobe, GNU time and DejaVu fonts if absent:

```bash
sudo apt install ffmpeg time fonts-dejavu-core
```

Use Node 22.23.5 or newer. With an existing nvm installation:

```bash
nvm use 22.23.5
npm --prefix tools/preview-spike ci --ignore-scripts
npm --prefix tools/preview-spike test
CHROMIUM_PATH=/absolute/path/to/chrome node tools/preview-spike/benchmark.mjs --headed --software-video
```

Run the last command from the repository root. `--headed` uses the local DISPLAY;
omit it for headless Chromium. The harness creates a loopback-only HTTP server,
uses an isolated browser profile, and inspects playback through the Chrome
DevTools Protocol. It never connects the supplied browser to external sites.
`--software-video` disables GPU compositing and accelerated video decoding. It is
the single measured fallback on this session's unavailable GPU path. Omit it to
test the default browser path. Supply Chromium yourself; no browser or Electron
download occurs implicitly.
If the OS disallows Chromium's namespace sandbox, use a properly configured host
or explicitly pass `--no-sandbox` for this local synthetic test only and disclose
that limitation. Do not use that flag as an editor deployment default.

Generated media, profiles, graph/command logs, screenshots and `results.json` go
to ignored `.preview-spike/`; `--output /absolute/path` selects another location.
Re-running regenerates fixtures and rerenders benchmark samples. Keep approximately
1 GiB free and close unrelated memory-heavy work. No original user media is read.

## What is measured

- A 60-second 1080p/30 timeline reuses three twelve-second synthetic video assets
  over six cuts, with source in-points alternating 0 and 2 seconds. Two scaled
  overlays and clip fades are compiled by the same plan as stills/segments.
- Four twelve-second audio assets loop over the timeline: three quiet synthetic
  beds plus a synchronized pulse track. Output uses AAC/48 kHz stereo.
- One cold-process still, a warmup, ten fresh stills, and ten fresh five-second
  segments. The OS page cache is not flushed. p95 is nearest-rank (the largest
  sample for n=10); per-process startup/validation is included.
- One optimization pass runs only if a baseline render latency/memory target
  fails: generate a 720p base proxy and scale layers before composition, retaining
  the same libx264 ultrafast/CRF 20 settings and sample ranges.
- GNU time records child high-water RSS and CPU time. A 50 ms `/proc` sampler
  sums harness/descendant RSS (shared memory may be counted twice; short peaks can
  be missed). Rendering and browser playback are sequential, not simultaneous.
- Chromium measures ten `seeked` events, frame callbacks, decoded/dropped frames,
  waiting events, startup and process-tree RSS. It saves a real playback screenshot.
  A seek event is not a guarantee of physical display presentation latency.
- Missing media, audio-only mixing, cancellation/partial cleanup, VFR-to-CFR,
  rational 30000/1001 trims, three SSIM comparisons, and encoded flash/pulse sync.

The report deliberately separates browser telemetry and encoded A/V alignment
from physical speaker/display latency and subjective glitch inspection. VFR and
fractional-rate cases are bounded smoke tests, not a complete production timeline
implementation. Cached hits are explicit file lookups; generation samples remain
cache misses. Results apply to synthetic fixtures and this host/load/browser.

If only browser access is blocked after the media measurements complete, retain
those observations and retry only playback in a host session with loopback and
display access:

```bash
CHROMIUM_PATH=/absolute/path/to/chrome node tools/preview-spike/benchmark.mjs --headed --software-video --playback-only
```

This retains the preceding playback failure in `playbackAttempts`. `--assess-only`
recalculates assessment from stored observations without rendering or launching a
browser. Functional playback checks permit telemetry jitter; the separate strict
performance gate requires observed callback throughput >=30 fps, zero reported
drops and zero waiting events. A 30-fps file and zero drops alone do not pass it.

Exit 1 means the harness could not finish; exit 2 means a completed run failed
one or more checks/targets. A completed run records PASS or FAIL in `results.json`; inspect both the individual test results and performance gates.
The measured assessment and integration limitations are documented in
[`docs/PREVIEW_BENCHMARK.md`](../../docs/PREVIEW_BENCHMARK.md).
