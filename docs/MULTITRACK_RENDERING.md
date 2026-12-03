# ELMA-005B — Multi-track FFmpeg rendering

Assessment: **PASS** for the measured functional scope on 2026-12-03. Environment: Linux Mint 22.3, Node 22.23.5, Electron 45.6.0, system FFmpeg/FFprobe 6.1.1; Ryzen 7 PRO 4750U / 16 GiB, software video. Required main commit `76ee93f` was verified. This extends ADR-001/003's shared FFmpeg renderer; it does not introduce another compositor or change editing commands/schema. Historical benchmark, 005A and earlier preview/export evidence are preserved.

## Composition semantics

One compiler serves exact paused PNGs, five-second cached playback and full-timeline H.264/AAC MP4 export. `elma-render-3` and compiled arguments invalidate previous cache recipes. Enabled clips are ordered by `trackIds` (video bottom-to-top), then start/ID within a track. Higher layers cover lower layers only inside their half-open clip ranges. Upper gaps and transparent padding reveal lower content; the finite base is black. Disabled clips/tracks are excluded. There is no implicit audio from a video layer: only explicit audio clips enter the mix.

Video mapping preserves source in-points, original container/stream clock origins, preceding-keyframe decoding and the previously tested VFR interval rule. Output uses the project rational frame clock, including 30000/1001. Primary and secondary timestamps use integer frame ticks; overlay activation uses rational timestamp endpoints with a 1 ns comparison allowance to avoid floating boundary cancellation. A minimal diagnostic found FFmpeg's overlay frame-counter activation unsuitable for shifted clips; timestamp gates fixed delayed cuts and final-frame regressions. Existing trim/split/reorder and VFR tests pass.

Transform order is: source autorotation and SAR correction; fit/letterbox into a transparent project-aspect canvas; uniform scale; rotation about the canvas center; multiply existing source alpha by clip opacity; center placement plus project-pixel X/Y offset; crop at the final canvas edge. Positive X/Y move right/down; positive rotation is clockwise on screen. Preview scales project coordinates to its even 720p bounding box. Integer even-sized scaling and rotated bounds can round geometry by a pixel at edges; no stored property is clamped. Transparent source pixels and partially transparent source alpha remain meaningful. SDR BT.709/limited-range YUV420 output is opaque MP4; alpha is composited, not exported as an alpha channel. Internal transforms use RGBA; native YUVA420/YUV overlays reduce intermediate frame bandwidth. This is basic FFmpeg SDR matrix handling, not calibrated gamut/transfer management; HDR remains rejected.

Audio is decoded/resampled to 48 kHz stereo, clipped/padded to exact global sample endpoints and concatenated with generated silence per track. Track buses sum concurrently with `amix normalize=0` and no dropout normalization. Per-clip dB gain precedes a linear sample-index fade envelope. Fade indices include the consumed clip offset, so seeking inside a fade reproduces its existing level rather than restarting the fade. Absolute rational boundaries round once to nearest output samples; fade boundaries are bounded to one sample, with AAC/container endpoint rounding separately bounded by the existing one-frame output check. Linked A/V retains a common source origin and explicit audio is rendered once.

## Mixing/headroom policy

There is **no automatic attenuation, normalization or limiter**. User clip gains remain the authority. Streamed `astats` metadata measures the post-mix, pre-encoder sample peak. A mix above **−1 dBFS** fails with `AUDIO_HEADROOM` and guidance to reduce gain; its partial is removed and no final/cache output is published. Silence (`-inf`) is valid. Missing or invalid peak evidence fails rather than assuming safety. This reserves encoder headroom and avoids knowingly clipping an overloaded sum. It is not a true-peak/loudness mastering guarantee: AAC reconstruction/intersample behavior and physical devices are not measured. Previously exportable loud single-track projects may need their existing gain controls lowered; project data is never automatically rewritten. Paused images do not assess audio headroom; Play and export do.

## Runtime limits and preserved safety

The UI and host share a conservative whole-project admission check, including content outside the requested preview window. A valid editable project can fail rendering without data changes:

- At most 32 enabled source clips; linked video/audio count as separate inputs.
- Project or transformed canvas at most 4096 pixels per side and 8,388,608 pixels. Preview upscaling is included when it is larger than the export canvas.
- Combined decoded source pixels at most 33,554,432; combined transformed canvas pixels at most 25,165,824. These sum admitted visual clips, not just their simultaneous overlap, to bound open-source/filter costs conservatively.
- UTF-8 filtergraph at most 64,000 bytes. No giant command or graph file is generated.
- Each FFmpeg render uses util-linux `prlimit` with a 4 GiB virtual-address limit, 256 MiB maximum single allocation, one filter thread and two video encoder threads. This bounds a worker's address space, not total application RSS. Export and the serialized preview worker can coexist. Hashing and media I/O stream; no complete timeline is decoded into JavaScript RAM or an unbounded intermediate file.

These limits deliberately restrict previously accepted render recipes such as extreme scale 100 or very large project dimensions: rotating/scaling full canvases and opening many sources can exhaust memory. Accepted schema values remain intact and savable; explicit messages identify the smaller resolution/scale/clip-count needed. Exotic incompatible integer timebases retain their existing explicit rejection. Preview has its existing 60-second generation timeout and bounded 256 MiB cache; export remains cancellable with a 24-hour process timeout and free-space check.

The reusable child runner was moved to a small shared module to avoid a preview/export dependency cycle. It retains abort/SIGTERM/SIGKILL cleanup, bounded stderr and line streaming; errors raised by progress/peak consumers stop the process safely. Preview still checks session/revision/sequence and source identity/hash before publication. Export still freezes its snapshot, freshly hashes sources before/after rendering, validates output with FFprobe, fsyncs and publishes atomically without overwrite. Failed/cancelled/overloaded outputs never become successful jobs. Existing revision-checked persistence, backups and source immutability are unchanged.

## Reproduction and evidence

```bash
nvm use
sudo apt install -y ffmpeg util-linux
node --experimental-strip-types --test tests/multitrack-render.test.ts tests/multitrack.test.ts tests/timeline.test.ts tests/preview.test.ts tests/export.test.ts
npm run build
npm run test:desktop
npm run test:multitrack-desktop
npm run test:preview-desktop
npm run test:export-desktop
npm run test:multirender-desktop
npm run dev -- --software-video
```

Generated fixtures include flat-color video with linked audio, opaque/partial/fully transparent still pixels, four coherent tones and separate narration/music/ambience tones. Assertions decode actual RGB pixels and float PCM, not just process exit codes. They verify three-layer stacking/reordering, fit/position/scale/rotation, multiplied source alpha and opacity, disabled/empty tracks/clips, audio-only output, four-track amplitude, gain, fades/seek offsets, linked audio once, gaps/cuts/trim/split/move, NTSC frame boundaries, save/reopen parity, resource rejection without mutation, audio overload cleanup, cancellation, source changes and destination protection. Existing export tests additionally retain snapshot/live-edit, stale revision, encoder absence, output validation and no-overwrite regressions. Save/reopen cases exercise the unchanged persistence implementation.

The real Electron composition smoke imports and drags media through Chromium, changes the existing inspector fields, saves seven clips on three video/four audio tracks, plays across a five-second cache boundary, exports and plays the complete MP4 in a sandboxed temporary window, then restarts/reopens and repeats. Native file chooser answers are supplied only in the test process. Existing editing and preview/export smoke tests remain relevant. Generated media, reports and screenshots stay ignored under `.desktop-test/multirender/`; the original spike's process-RSS helper is reused read-only.

A completion-observation race was corrected in the temporary export playback test: it now waits for the `ended` handler to collect counters, rather than sampling immediately when the media `ended` property changes. A direct replay of the same MP4 reported 181 decoded frames, zero drops/stalls and audible audio. Frame callbacks/decoder counters and Electron audible indications do not guarantee physical display/speaker presentation.

## Measurements

Final software-video desktop trials, using 320×180 generated footage, two evidence PNGs and four explicit audio clips on a 1280×720 / 30000/1001 project:

| Measurement | Create | Reopen |
| --- | ---: | ---: |
| First 150-frame (5.005 s) preview, total / FFmpeg + validation | 12096.7 / 11694.9 ms | 489.9 ms cache hit |
| Final 11-frame segment, total | 815.1 ms | 113.1 ms cache hit |
| Segment boundary pause | 853.5 ms | 151.0 ms |
| Full 181-frame export, total / FFmpeg | 16836.8 / 15283.9 ms | 17070.8 / 15580.2 ms |
| Peak sampled application + descendants RSS | 1,293,004 KiB (1.233 GiB) | 1,247,868 KiB (1.190 GiB) |
| Preview decoded frames / callbacks | 150 + 11 / 150 + 11 | 150 + 11 / 150 + 11 |
| Export playback decoded frames / callbacks | 181 / 181 | 181 / 181 |
| Reported dropped frames / in-segment stalls | 0 / 0 | 0 / 0 |
| Preview and export decoded audio / audible indication | yes / yes | yes / yes |

Both MP4s: H.264 yuv420p BT.709, 1280×720, 30000/1001, 181 frames / 6.039367 s, AAC stereo 48 kHz, 1,312,169 bytes. Saved/reopened paused-frame hashes matched. The five-second generation time exceeds the earlier spike's five-second target; 005B's functional acceptance has no new latency threshold. Uncached multi-track playback requires an explicit wait, and cached segment switches remain non-seamless. This result does not establish interactive generation performance for arbitrary documentary workloads.

 The initial RGBA overlay trial generated the 150-frame segment in 12.405 s total and exported the 181-frame composition in 16.922 s; peak sampled process-tree RSS was 1,300,128 KiB. That trial overlapped unit-test activity, so it is not a controlled before/after performance comparison. One focused native-YUV overlay pass preserved pixel/audio correctness; no additional optimization or architecture change was attempted.

All 42 distinct affected cases passed across the compositor/safety, preview/export and model/command suites. Typecheck and build passed, and the existing native desktop editing and multi-track editing smoke tests passed. Legacy single-track export create/reopen also passed with 181/181 decoded frames, zero reported drops/stalls and audible output; legacy preview create/reopen retained all 150 + 11 frames with zero reported drops/stalls and audible output.

Representative final unit parity at project/preview 1280×720, five flat-color/rotated-alpha sample frames: mean decoded RGB absolute error 0.0196–0.0295 levels per channel on the 0–255 scale; selected interior pixels within 12 levels. Decoded preview/export PCM error energy was 0 for the tested one-second interval. These are fixture results, not guarantees for arbitrary lossy images/footage. Rotation interpolation, chroma subsampling, even-size geometry and separate H.264 presets can differ at edges. Saved/reopened exports were byte-identical for the deterministic unit fixture.

RSS is sampled every 100 ms over the application and descendants, includes shared-page double counting and can miss short peaks. Initial source hashing, CPU contention and large originals add latency. Cached segments still pause between files; the first segment may require rendering and is not instant. Large/high-resolution/source-count workloads beyond admission limits, physical A/V latency and GPU playback remain unverified. No keyframes, transitions, advanced effects, GPU compositor, AI, cloud or new editing command was introduced.
