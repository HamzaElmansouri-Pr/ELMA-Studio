# ELMA-004C2 — Local MP4 export evidence

Assessment: **PASS** for the measured scope on 2026-12-03. Environment: Linux Mint 22.3, Node 22.23.5, Electron 45.6.0, system FFmpeg/FFprobe 6.1.1, Ryzen 7 PRO 4750U / 16 GiB. Software video decoding was used. Required C1 commit `240f02f` is present on main. Previous benchmark and C1 evidence are preserved.

## Shared rendering and safety

`compilePreview` and `compileExport` delegate to one timeline composition implementation. Only range, target dimensions and encoder quality differ. Export uses original sources, the entire enabled-clip timeline extent, exact project frame rate and project dimensions. Preview retains its 720p bound and five-second cache windows. The single nonoverlapping audio track now uses streaming concatenation with generated silence instead of duration-sized delay buffers; explicit clips are mapped once, with unchanged source-clock and sample-grid semantics. Cache planner version changes to invalidate previous recipes.

The main process validates the session/revision and freezes a separately validated snapshot at Start. Its revision, snapshot SHA-256, source hashes, full FFmpeg version/build text and plan arguments are recorded in the transient job result. Original sources are freshly hashed before/after rendering and checked against imported size/mtime; missing/changed sources fail. Metadata-only probe timestamps enrich the isolated snapshot for legacy projects. Editing, preview and project saves remain independent of the export snapshot. One export job is allowed, with two encoder threads and one filter thread; source hashing and media processing run in child processes with bounded text buffers. Decoded full media is never loaded into application RAM. Preview can run concurrently and is included in the desktop memory measurement.

Required libx264/AAC encoders are probed. Presets are Draft (veryfast/CRF 23), Balanced (medium/CRF 20, default), High (slow/CRF 18); AAC is 160 kb/s, 48 kHz stereo. FFmpeg progress is parsed incrementally and polled through narrow typed IPC. Progress reaches 100% only on success. The renderer cannot supply FFmpeg arguments or arbitrary output paths: an opaque native-dialog destination token authorizes the selected path.

A private uniquely created sibling partial is rendered, scanned with FFprobe, fsynced, then hard-linked atomically to an absent destination. No-replace publication also protects destinations created while rendering. Directory fsync precedes successful finalization. Cancellation before finalization wins publication, stops processes and cleans the partial. Cleanup errors are reported. Normal quit awaits cancellation. Unsupported output filesystems fail without overwrite. No encoder binaries or generated output enter Git.

Validation checks decoded video frame count, exact rational rate, dimensions, pixel format, limited-range BT.709 tags, H.264/AAC codecs, stereo 48 kHz, zero starts and durations. Video duration tolerance is 1 ms; audio/container duration tolerance is one output frame for AAC/container rounding. Exit code zero alone is insufficient.

## Reproduction

```bash
nvm use
npm ci
node node_modules/electron/install.js
node --experimental-strip-types --test tests/export.test.ts tests/preview.test.ts
npm run build
npm run test:desktop
npm run test:preview-desktop
npm run test:export-desktop
npm run dev -- --software-video
```

Unit fixtures are tiny generated red/green/blue video, audio, yellow still and an A/V onset marker. Tests cover cuts/reordering, source in-points/trim/split, gaps/images, explicit linked audio gain, independent audio-only edits, disabled tracks, NTSC rational timing, original resolution, output metadata, preview/frame/audio parity, stale starts, duplicate jobs, frozen snapshots during edits, cancellation/cleanup, source changes before/during rendering, existing/raced destinations and save/reopen. Missing-encoder handling uses a test-only FFmpeg capability stub. Production rendering uses the real installed binaries.

The export desktop test creates/imports through the real app, uses native Chromium drag/drop and pointer trims, seeks to an actual preview frame, saves and exports. It closes the export dialog, toggles the video track while the frozen job runs, observes actual intermediate progress, then plays the complete MP4 in a sandboxed temporary Electron window. It verifies cancellation cleanup and repeats after restarting/opening the saved project. Only native file chooser answers are supplied by the test process. Generated files, raw measurements and screenshots stay ignored under `.desktop-test/export/`. The old preview-spike RSS helper is reused read-only.

## Measurements

Verification passed: all 31 existing tests and 12 export tests (43 distinct cases), TypeScript and production build, existing desktop editing smoke, preview playback create/reopen and export create/reopen. The final export-only recheck passed all 12 cases after validation/cleanup guards were completed. The preview smoke retained all 150 + 11 decoded frames with zero reported drops/stalls and audible output.

Final successful desktop trials (Balanced), with generated 320×180 footage fit to the 1920×1080 project:

| Measurement | Create | Reopen |
| --- | ---: | ---: |
| Full export including source checks, validation, publication | 8531.8 ms | 8134.6 ms |
| FFmpeg rendering | 7253.6 ms | 6688.2 ms |
| Peak sampled application + descendant RSS | 1,327,576 KiB (1.266 GiB) | 1,308,108 KiB (1.248 GiB) |
| Decoded output frames | 181/181 | 181/181 |
| Reported drops / playback stalls | 0 / 0 | 0 / 0 |
| Frame callbacks | 181 | 181 |
| Decoded audio / Electron audible indication | Yes / yes | Yes / yes |

Both outputs: MP4, H.264 yuv420p, 1920×1080, 30000/1001 fps, 181 frames, video duration 6.039367 s; AAC stereo 48 kHz starts at zero, reported audio duration 6.037000 s; file size 2,562,431 bytes. Output is deterministic across create/reopen for this fixture. The independent encoded onset marker has video frame 3 at 0.1001 s and audio sample 4805 at 0.100104167 s: +0.00417 ms, within one 33.3667 ms output frame. Representative preview/export RGB values differ by at most five channel levels for tested flat-color frames; decoded audio error energy is below 1% for the tested interval. Lossy presets do not promise byte-identical pixels.

RSS is sampled every 100 ms across the application/descendants and includes shared-page double counting; it can miss shorter peaks. The test includes a live preview and a separate playback window, not just FFmpeg. These short synthetic fixtures do not establish long-project or arbitrary-source performance.

## Limits

- One video/audio track; no new effects, transitions, export range selection, hardware encoder or second rendering engine. MP4 is the explicitly assigned output; alternative containers remain deferred.
- Project dimensions must be even. SDR conversion uses existing FFmpeg matrix/metadata assumptions; HDR is rejected, and calibrated gamut/transfer management is not added.
- AAC/container endpoints can differ by a few milliseconds from the video grid. A/V onset is tested at encoded timestamps, not physical speaker/display latency. Chromium counters/callbacks and audible indications do not prove physical presentation; hardware playback is unverified.
- Source hashing and full output frame scanning add I/O/time. No source filesystem lock exists: changes that are restored between checks or occur after the last check are not continuously detected. Large clip counts, unusual codecs/clocks and very long/high-resolution timelines need additional workload testing; no universal 4 GiB guarantee is claimed. Exotic unsupported clocks fail explicitly.
- Local filesystem hard links and directory fsync are required. CRF output size cannot be predicted by the minimum free-space check; ENOSPC fails the job and cleans the partial when filesystem permissions allow it. Forced termination/power loss can leave a hidden sibling partial; no automatic restart recovery is implemented for transient jobs. Completed outputs are never overwritten automatically.
