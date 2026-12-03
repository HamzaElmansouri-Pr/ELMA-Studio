# ELMA-005B-PERF — multi-track preview latency

Assessment: **PASS**. Three controlled trials meet the five-second target without output or safety regressions.

This report supplements, rather than replaces, `MULTITRACK_RENDERING.md` and its historical measurements. Required commit `aeb3bf3` was present on latest main. Same Linux Mint laptop, Node 22.23.5, FFmpeg/FFprobe 6.1.1, Electron 45.6.0, software playback.

## Workload and method

Reuse the exact saved 005B desktop composition: 1280×720, 30000/1001, 320×180 moving footage, two 160×90 still overlays with scale/rotation/opacity/partial alpha, four explicit audio clips with gain/fades. Segment starts at frame 20 and contains 150 frames (5.005 seconds); full export contains 181 frames. No fixture or project properties change between the before/after service runs. Original sources stay untouched. OS disk caches are not flushed. Preview caches are removed per trial; a new service performs a cold still request (including identity/hash/probe), an uncached segment, a repeat segment cache hit, then balanced full export. These run sequentially without tests or other benchmark workers. Normal desktop background applications remain running.

The first exploratory service trial overlapped the tail of the initial profiler and is excluded. Three uncontended baseline trials are `before` trials 1/2 and `before-extra` trial 0. Three optimized trials use the same saved file. Reports and actual outputs are ignored under `.desktop-test/perf/`; sampling sums harness/descendant RSS every 50 ms and can double-count shared pages or miss short peaks. Electron application RSS is measured separately by the existing desktop smoke.

## Profiling before changes

Filter-prefix/ablation runs retain the original inputs, dimensions and clocks but remove later sinks. Their scheduling differs, so differences are diagnostic rather than additive attribution. No production timing instrumentation or safety bypass was added.

| Stage / diagnostic | Time |
| --- | ---: |
| Six source identity checks, total | 1.8 ms |
| Six SHA-256 child processes, total | 55.9 ms |
| Six FFprobe processes, total | 427.5 ms |
| Minimal FFmpeg startup + one tiny frame | 63.4 ms |
| 150-frame source decode only | 158.9 ms |
| Moving layer through RGBA fit / complete color conversion | 2115 / 3436 ms |
| Opaque still through RGBA fit / scale+rotation / final conversion | 1858 / 3599 / 4067 ms |
| Alpha still through RGBA fit / scale+rotation / final conversion | 1824 / 3449 / 3702 ms |
| Full video filtering/compositing to null | 10118 ms |
| Four-track audio filtering/mixing to raw PCM / with AAC | 352 / 430 ms |
| Existing segment decode + unchanged preview H.264 encoding to null | 776 ms |
| Completed segment FFprobe validation | 82.9 ms |

Scaling/format conversion/rotation repeatedly process unchanged still pixels for every frame. Input decoding, hashing/probing, encoding and validation are substantially smaller. Composition is included in the video-to-null measurement; it is not isolated from framesync and upstream filters. Publication uses existing filesystem rename/prune/token checks; service totals include that remaining overhead. Separate same-filesystem atomic rename diagnostics measured 0.55 ms before and 0.48 ms after (copy excluded); these do not isolate cache pruning or token bookkeeping. Follow-up validation diagnostics measured 72.4 / 69.4 ms.

## Change

For still-image inputs only, decode once, apply exactly the existing fit/pad/scale/rotation/opacity/BT.709/YUVA conversion chain once, then repeat that final frame with FFmpeg's bounded one-frame `loop` filter. The original finite trim, exact rational clock and layer activation remain after the loop. Moving-video and audio chains, codec presets, CRF, output resolution and quality are unchanged. The same shared compiler applies this optimization to preview and export. No disk intermediate cache, source-trust shortcut, GPU path or alternate renderer was introduced. The render recipe version changes to invalidate old cache entries.

Resource admission and the 4 GiB per-worker address limit remain; the loop holds one final transformed still frame per image clip within the existing transformed-pixel budget. Cancellation, timeout, stale revision/source checks, headroom rejection and atomic/no-overwrite publication retain their existing implementations.

## Reproduction

```bash
nvm use
npm run build
npm run test:multirender-desktop
node --experimental-strip-types scripts/preview-perf.mts current
```

The desktop test generates the small fixtures and saves the representative edit; the performance script then reuses that file. Its optional third argument selects another saved project (which must contain frame 20). `PERF_TRIALS=3` is the default; `PERF_SKIP_PROFILE=1` omits the diagnostic prefix runs. Use separate report labels for before/after. For historical comparison, run the same script against the original `aeb3bf3` compiler/services and the same project, then the optimized revision, sequentially. Reports include compiled arguments and outputs for independent inspection. Do not run concurrent benchmark/tests when comparing times.

## Controlled service results

Three uncontended trials per version; median (minimum–maximum). Each still is cold for the service's source hash/probe memo; the segment follows it, like the desktop workflow. Cache hits include identity checks and FFprobe output validation. Full export freshly hashes/probes independently.

| Measurement | Before | After |
| --- | ---: | ---: |
| Uncached paused still | 771.2 (748.3–795.7) ms | 701.5 (688.5–730.9) ms |
| Uncached 150-frame segment | 11352.2 (11274.4–11362.5) ms | **4695.2 (4650.6–4715.2) ms** |
| Segment cache hit | 88.1 (80.2–100.2) ms | 99.8 (95.9–105.5) ms |
| Full 181-frame export | 14475.4 (14461.0–14505.0) ms | 7597.7 (7444.6–7619.2) ms |
| Sampled Node harness + descendants peak RSS | 378.2 (377.4–378.9) MiB | 376.5 (374.9–377.8) MiB |

Median uncached-segment latency improved **58.6% (2.42×)** and export **47.5%**. The ≤5-second generation target passed in all three controlled runs on the unchanged benchmark. Cache-hit latency did not improve; the small absolute increase is reported rather than attributed to the optimization. Still work already occurred once, so its modest difference is not the primary gain. The historical Electron application's 1.23 GiB measurement includes Chromium and is not directly comparable with the smaller Node service harness RSS above.

All nine after artifacts (three stills, three 150-frame MP4 segments and three complete exports) were byte-identical to the baseline reference artifacts, including encoded video/audio. Therefore this workload's decoded pixels/audio also match exactly across the optimization. Existing preview/export lossy-codec parity remains a separate test; byte equality here compares before/after execution with the same codec presets, not preview's ultrafast preset against balanced export.

The remaining cost is moving-video RGBA fitting/color conversion plus live compositing and encoding. The optimization removes invariant still work only; a composition of three moving videos is not claimed to reach this target. No second optimization was needed for the assigned fixture. Cached segment handoff still uses separate media files and can pause. No physical panel/speaker synchronization or arbitrary large-source performance guarantee is inferred from decoder counters, software playback or these measurements.

## Correctness and Electron evidence

All **43 affected tests** passed across `multitrack-render`, `multitrack`, `timeline`, `preview` and `export`. The new regression executes the previous repeated-source recipe and the optimized repeated-transformed-frame recipe with identical filters/codecs, asserting byte equality for still, segment and full export with rotated partial-alpha content and rational timing. Existing tests retain actual decoded RGB/PCM assertions, four-track amplitude/fades, source ranges/VFR/origins, audio sync, stale/cancelled requests, headroom/resource failures, immutable sources, atomic snapshot publication and destination preservation. TypeScript and production build passed.

Real Electron 45.6.0 multi-track create/reopen passed:

| Measurement | Create | Reopen |
| --- | ---: | ---: |
| First 150-frame preview total | 4782.8 ms uncached | 383.2 ms cached |
| Final 11-frame preview total | 561.7 ms uncached | 88.5 ms cached |
| Segment handoff pause | 596.9 ms | 124.1 ms |
| Full export | 7936.5 ms | 7636.8 ms |
| Sampled application + descendants peak RSS | 1,351,948 KiB (1.289 GiB) | 1,293,944 KiB (1.234 GiB) |

Both previews decoded all 150 + 11 frames and both exported MP4s decoded all 181 frames, with zero reported dropped frames or in-segment stalls and audible audio. The paused composite SHA-256 matches the historical before-optimization hash and survives reopening. Electron's RSS includes Chromium; these two observations do not establish a memory improvement over the historical 1.233/1.190 GiB samples. They remain well below the application target, and the worker resource guard was unchanged. Frame callbacks/decoded counters and audible indication are not guarantees of physical presentation or speaker synchronization.

The post-change decoded preview/export parity fixture retains mean RGB error 0.0196–0.0295 levels per channel (0–255), with decoded PCM error energy 0. Four coherent audio tracks measure 3.9982× single-track amplitude; the fade-window seek comparison has normalized error energy 0.00312, within the existing unchanged threshold. Legacy Electron preview create/reopen also passed with 150 + 11 decoded frames, and legacy export create/reopen passed with 181 decoded frames, zero reported drops/stalls and audible audio. No physical-output claim is made.

FFmpeg `bench` timers around each individual overlay, one timed overlay per otherwise complete render, recorded these cumulative wall times for 150 calls:

| Layer | Before | After |
| --- | ---: | ---: |
| Moving base layer | 3.423 s | 3.459 s |
| Rotated opaque still overlay | 3.470 s | 0.051 s |
| Rotated partial-alpha overlay | 3.135 s | 0.099 s |

These timers include waiting for upstream frames, so they are upper bounds for compositing CPU rather than isolated filter CPU or additive attribution. They support the same conclusion as prefix profiling: invariant image work disappears while moving-video conversion remains. No second optimization was made. The committed profiling script reproduces the prefix, raw-PCM/AAC, overlay wall-timer, validation and rename diagnostics; archived baseline arguments can be used to rerun diagnostics without changing production services.
