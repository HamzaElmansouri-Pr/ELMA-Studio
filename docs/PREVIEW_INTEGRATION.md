# ELMA-004C1 — Timeline preview integration evidence

Assessment: **PASS** for the tested local scope on 2026-12-03. Electron 45.6.0, Node 22.23.5, Linux Mint 22.3 and system FFmpeg/FFprobe 6.1.1. Software video decoding was used. Existing [ELMA-002 evidence](PREVIEW_BENCHMARK.md), its harness and architecture decisions are unchanged.

## Implementation and correctness

The deterministic TypeScript compiler uses the saved project snapshot, explicit enabled clips and the project frame grid. One video and one audio track resolve into trimmed video/image pieces with black gaps and an explicit stereo audio mix with silent gaps. Video clips never mix their embedded audio implicitly. Input seeking retains the preceding keyframe and original timestamps. A common integer FFmpeg time base preserves rational source mapping; upward transition rounding selects the VFR presentation interval containing each requested time. Finite video is not artificially held beyond EOF. Images loop only for their declared clip duration. Output fits project aspect into an even-sized 1280×720 SDR box, with rotation/SAR handling and letterboxing.

Optional container/stream start timestamps preserve the common audio/video origin without changing editing semantics. Older projects remain valid; preview inspects absent timestamp metadata on an isolated snapshot. The test suite verifies VFR interval selection and still/segment parity using nonzero-origin footage, plus an audio stream delayed 200 ms. The requested output window is normalized directly; a reusable source-proxy library is not implemented.

One cancellable process pipeline hashes sources asynchronously, compiles and validates outputs, atomically publishes completed caches, removes cancelled partials, and prunes committed outputs to 256 MiB/128 entries. Startup removes orphan partials and prunes old entries. Cache publication and renderer display both check session/revision/request identity. The restricted cache protocol supports ranges and revokes old revision tokens. Missing or changed sources fail visibly. SHA-256 is memoized by unchanged size/mtime within the process; externally changing bytes while deliberately preserving both is not continuously detected.

## Reproduction

```bash
nvm use
npm ci
node node_modules/electron/install.js
npm test
npm run build
npm run test:desktop
npm run test:preview-desktop
npm run dev -- --software-video
```

The preview desktop test starts two real application processes, using tiny generated footage. It imports through the app, initiates native Chromium asset drag/drop, trims both edges, seeks, saves, plays across a cached-segment boundary, tests Pause, restarts, opens the saved edit and compares exact-frame hashes. It also verifies a missing-source error and the complete image fitting the viewport. Native file chooser answers are supplied only inside the test process. Source footage and raw reports remain ignored under `.desktop-test/`; unit fixtures are temporary. No old benchmark is rebuilt.

## Measured results

Final focused suite: **31/31 PASS**, including eight preview cases and the existing media/timeline/persistence regressions. After the final finite-video boundary check, all eight preview cases passed again. Typecheck, production compilation, existing desktop smoke tests and the new playback smoke tests passed. The documented development command opened the updated app and normal window close stopped it.

| Measurement | Observed result |
| --- | --- |
| Uncached exact still service latency, 13 samples | p95 439.3 ms |
| Cached exact still service latency, 8 samples | p95 101.8 ms |
| 150-frame / 5.005 s segment, after the first paused seek | 1053.6 ms total; 1048.5 ms FFmpeg + output validation |
| Same segment after application restart | 112.5 ms; cache hit |
| Playback, each create/reopen trial | 150/150 then 11/11 decoded frames; 150 then 11 frame callbacks |
| Reported dropped frames / in-segment waiting or stalls | 0 / 0 |
| Audio | Unmuted, decoded bytes > 0; Electron audible indication; Pause stops audible output |
| Boundary from first ended to next playing, generated | 380.0 ms |
| Same boundary from cache after restart | 135.4 ms |
| Peak sampled application + descendant RSS | 1.019 GiB |
| Encoded A/V marker offset | +0.00417 ms, compared with a 33.3667 ms output frame |
| Saved/reopened exact paused-frame bytes | Matching SHA-256 |

Still service timings start at service execution and exclude the UI's 100 ms debounce and image presentation. The cold segment was requested after a paused seek, so source hashing was already warm. These are small synthetic-fixture samples, not guarantees for arbitrary long, high-resolution or damaged footage. Larger original files add initial hash/decode latency. RSS is sampled every 100 ms over the application and descendants, includes shared-page double counting and may miss shorter peaks. The test reuses the old harness's read-only process RSS helper without changing it.

## Remaining limitations

- Segment switching is deliberately non-seamless: rendering/loading pauses audio and picture between segments, including cached switches. There is no crossfade or background stitching. The UI labels generation explicitly.
- Paused frames use exact compiler time mapping; the running playhead uses Chromium's approximate media clock. Decoded-frame counts, callbacks and audible-output indications do not guarantee physical display/speaker presentation or hardware A/V latency. Hardware GPU playback and human speaker verification were not tested.
- Very unusual rational clock combinations outside FFmpeg's integer time-base limits fail explicitly. Untagged SDR uses basic FFmpeg color assumptions; calibrated color management and HDR are outside this step.
- The cache is disposable. Source relocation/relinking, continuously watched file changes, reusable source proxies and final export are not implemented. Source media stays immutable.
