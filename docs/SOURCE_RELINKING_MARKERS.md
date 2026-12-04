# ELMA-005C — Source relinking and documentary markers

Assessment: **PASS** on Linux Mint with Node 22.23.5 / Electron 45.6.0. Required main commit `c49a38f` was verified.

## Workflow

Select an asset in the media library and choose **Relink Missing Media** (missing/unsupported) or **Relink source…** (also available for sources changed since the project was opened). Choose a local file with the native picker. FFprobe inspects bytes, not extensions. The host rejects incompatible sources before showing a content confirmation. No source is copied, moved or rewritten by relinking.

Compatibility is deliberately conservative: retain asset type, each referenced stream's exact index/kind, relative stream/container start offset, video frame rate and audio sample rate/channel count/layout. All clips, including disabled clips and clips on disabled tracks, must fit the replacement's stream duration; image holds remain unbounded. Tracks referencing the asset must be unlocked. Different dimensions/codecs can be accepted if these requirements hold. There is no automatic stream remapping, retiming, trim shortening or linked-group reconstruction.

New imports record an optional SHA-256 `contentHash`. An identical-content relocation can proceed without a content prompt. Different content, or an older asset with no historical hash, requires the native **Replace source** confirmation (Cancel is the default). The dialog shows old/new paths, sizes, modification times, detected types/formats, durations, streams and hashes. A freshly calculated hash cannot prove the historical content of an unhashed legacy asset, even when its current size/mtime match, so those assets always prompt. Confirmation cancellation leaves the project/revision/history unchanged.

Probing (10-second timeout) and hashing (120-second timeout) run asynchronously outside React. The host rechecks identity and content after confirmation, then applies a validated revision-checked `relinkAsset` command as one atomic edit and undo step. Generic renderer edit IPC rejects that operation; callers cannot fabricate probe metadata or bypass confirmation. The asset ID and every clip ID, source range, stream index and link group remain intact. Asset metadata/locator/label update to the replacement; existing clip labels remain unchanged. Undo/redo restores source snapshots without removing assets imported afterward. Restoring an unavailable original via undo does not restore its physical file; preview/export continue to enforce their source checks.

For documentary organization, choose Introduction, Evidence, Demonstration, Analysis or Conclusion near the timeline and **Add marker** at the playhead. Select a diamond on the ruler, choose a marker from the list, or use previous/next to navigate. The inspector edits its name/notes and moves it to an exact integer frame. Delete marker or Delete/Backspace outside text fields removes the selected marker; Undo/Redo restores it. Marker selection clears clip selection, and text entry does not trigger clip splitting/deletion. Markers may share positions or extend beyond clips; they do not extend render duration. Names and notes are editorial metadata only.

## Persistence and safety

Project schema version 1 is retained. `timeline.markers` is an optional ID-keyed map of `{id, name, notes?, position}`; existing projects without it retain its absence. `MediaAsset.contentHash` is optional, and legacy assets load without inventing a hash. Marker positions are canonical nonnegative rationals on the project frame grid, bounded to JavaScript's safe integer frame range; at 30000/1001, frame 31 is exactly 31031/30000 seconds. At most 1000 markers are accepted, with 160-character names and 1000-character notes. Project format stays fixed while clips or markers exist, avoiding implicit retiming. History remains session-local, revision-monotonic and bounded by the existing 100-action/32 MiB budget.

The atomic save/recovery repository, FFmpeg compiler/worker, preview/export engine and 32-clip render admission limit are unchanged. Markers do not enter render arguments. Thumbnail cache identity now includes source locator/content hash so relinked assets cannot reuse another source's thumbnail merely because size/mtime coincide. No folder scanning, batch relinking, Scene range engine, GPU renderer, AI or cloud functionality was added.

## Verification

```bash
nvm use
node --experimental-strip-types --test tests/relink-markers.test.ts tests/media.test.ts tests/timeline.test.ts tests/multitrack.test.ts tests/preview.test.ts tests/export.test.ts
npm run build
npm run test:documentary-desktop
npm run test:multirender-desktop
npm run test:desktop
npm run dev -- --software-video
```

Fifty affected unit cases passed, including seven focused relink/marker cases. Generated fixtures exercise missing/identical and different-content replacement, cancellation, original/replacement changes, stale revisions, forged edit rejection, incompatible indices/types/layout/clock/frame rate, insufficient duration, locks, ID/range/link preservation, history with later imports, save/reopen, exact NTSC markers, invalid marker fields and old projects. Post-relink still/segment/export succeeds; marker edits leave full export arguments unchanged. Source-byte checks and existing persistence/source/destination/cancellation/headroom tests remain active.

The real Electron test uses native Chromium asset drag/pointer/keyboard interactions and existing forms. It supplies native dialog answers only in its test process: identical missing-file relink without a content prompt, short-source rejection, different-content cancellation then explicit confirmation, undo/redo, marker rename/notes/move/delete/undo, ruler/list/previous/next seeking and Delete inside text fields. Create/restart/reopen preserves the complete project, including asset/clip/marker IDs and notes. Both phases display the confirmed replacement and successfully export all 90 frames. Generated footage, outputs, profiles, reports and screenshots remain ignored under `.desktop-test/documentary/`.

Initial multi-track regression replays reported 181 decoded / 2 dropped frames and audible audio, including one sequential reopen run; its evidence is preserved at `.desktop-test/documentary/overlapping-load-playback.json`. The assertions were not weakened, and rendering code was not changed in response. Three detailed buffered-start trials of the same existing MP4 then each reported all 181 frames, zero drops/stalls and audible audio. This supports a startup-readiness explanation, without proving a physical-display cause. The temporary MP4 replay test now waits for canplaythrough and two animation frames before beginning playback, using the existing ELMA-002-FIX approach. Its decoded-frame, zero-drop, audio and stall assertions remain unchanged; production playback and rendering are untouched. Software playback counters do not guarantee physical display/speaker presentation.

Final serial multi-track create/reopen checks passed: both previews decoded 150 + 11 frames, complete MP4 replays decoded 181 frames with zero reported drops/stalls and audible audio. Existing native editing create/reopen also passed library drag/drop, linked move/trim, locks, seek, split/delete, history shortcuts and persistence. Final focused media/relink tests (14), typecheck/build and documentary create/reopen were repeated after the last source changes and passed. Representative screenshot: `.desktop-test/documentary/create.png`.
