# ELMA-005A — Multi-track editing

Assessment: **PASS** for the verified scope on 2026-12-03. Prerequisite `9d67cde` is present on latest main. This implements the editing/model/UI portion of ELMA-005, not its rendering, relinking, scenes or final MVP exit gate. ADR-001/003/004/006 and the existing renderer/persistence architecture are unchanged.

## Contracts

The validated schema accepts up to 16 video and 16 audio tracks. `trackIds` references every track exactly once and remains the ordering authority; video order is bottom-to-top in storage and top-first in the UI. IDs remain stable through commands, history and persistence. Tracks may be renamed, reordered, enabled/disabled and locked; empty unlocked tracks may be removed. Occupied tracks cannot be removed, including those containing disabled clips. Locked tracks reject rename/remove/state edits; unlocking is permitted. Reordering cannot displace a locked track.

New typed operations are addTrack, renameTrack, removeTrack, reorderTracks, setTransform, setGain and setFades. Existing addClip accepts explicit video/audio destination IDs; moveClips accepts a clip-ID-to-track-ID mapping for the edited linked group. Legacy kind-only operations are accepted only when unambiguous. UI cross-track dragging moves the clicked clip to a compatible track and all linked timestamps by the same exact delta; its partner keeps its existing lane. Explicit API mappings can move both in one command. Destination/source/linked-partner locks and overlap checks are atomic. The existing pure planner and ProjectService perform validation before authoritative state changes, revision checks, one history entry per action and bounded undo/redo.

Optional clip fields preserve old schema-1 documents without injecting defaults. Video accepts `{x,y,scale,rotation}` and opacity; audio accepts gainDb, fadeIn and fadeOut. Position denotes offsets in project pixels from the default fitted placement, scale is uniform, rotation is degrees. Values are finite/bounded: offsets ±1,000,000 px, scale 0.01–100, rotation ±360°, opacity 0–1 and gain −60–24 dB. Audio properties on video or video properties on audio fail validation. Fades use canonical nonnegative frame/sample rationals and must fit together within duration; linked A/V still has matching exact source ranges/timing and one stream of each kind. UI fade input quantizes to the 48 kHz grid only when applied.

A split outside fades preserves the original outer fade-in/out and creates no fade at the cut. Splits inside a fade are explicitly rejected because a partial envelope cannot be represented faithfully by these static fields. A trim retains clip-relative fade lengths and fails if they no longer fit. Properties otherwise survive moves, trims, splits, unlink, undo/redo and Save/Open. Source media is unchanged.

## Explicit rendering gate

A shared pure guard runs in the compiler before either preview or export can produce output. The UI uses the same guard to show a clear ELMA-005B explanation, remove stale displayed media and disable Play/Start export. The main-process compiler independently rejects unsupported IPC requests with `UNSUPPORTED_RENDER`.

Active content on more than one track of a kind, even nonoverlapping or outside the requested preview range, requires 005B. Active non-default clip transforms, opacity, gain or fades also require 005B. Empty extra lanes, disabled content and explicit identity/default properties do not require compositing/mixing and retain the old renderer. The timeline extent still follows the existing enabled-clip rule. No second compositor, multi-track mix, export flattening or fake rendered property control is introduced. A previously started export retains its frozen supported snapshot even if subsequent edits become unsupported.

## Verification

```bash
nvm use
node --experimental-strip-types --test tests/multitrack.test.ts tests/timeline.test.ts tests/preview.test.ts tests/export.test.ts
npm run build
npm run test:desktop
npm run test:multitrack-desktop
npm run test:preview-desktop
npm run test:export-desktop
npm run dev -- --software-video
```

The affected suite initially passed 35 cases; the expanded multi-track file passed all eight cases, for 36 distinct affected cases. Coverage includes 3 video/4 audio tracks; order/rename/remove; lock/overlap/mapping rejection; linked time/track movement; trim/split/delete/history; type-safe property bounds; fades; rational 30000/1001 timing; immutable sources; legacy compatibility; Save/Open; compiler/service unsupported-render rejection; and existing real FFmpeg preview/export frame, audio, cancellation and safety regressions. TypeScript and production build passed.

Real Electron 45.6.0 tests on Linux Mint 22.3 use software video. The multi-track smoke passed both create and restart/reopen: native library drag/drop, cross-video-lane pointer drag, explicit linked audio insertion, synchronized partner timing, undo/redo, header rename, visual reordering, empty-lane removal/undo, inspector transform/opacity/gain/fades, locked-destination and incompatible-lane rejection, real still-image/independent-audio drops, preview/export messaging and disabled actions, vertical/horizontal scroll and zoom. It saved seven tracks and four clips with the expected properties; reopen compared the entire project to saved JSON. Only native chooser answers are supplied by the test process; editing uses UI commands/gestures. The existing desktop edit smoke also passed unchanged. Single-track preview playback passed create/reopen with all 150 + 11 decoded frames, zero reported drops/stalls and audible output. Single-track export create/reopen passed with 181/181 decoded frames, zero reported drops/stalls and audible output, including live editing, frozen snapshots and cancellation checks.

Generated fixtures, raw create/reopen reports and screenshots live outside Git under `.desktop-test/multitrack/`; `create-workspace.png` was visually inspected. Prior preview/export benchmark harnesses and historical evidence are preserved.

## Compatibility and limits

Old empty and single-video/single-audio projects parse without default-field insertion or timeline migration. Existing JSON persistence, recovery/atomic-save checks and media schema are unchanged. Older application binaries may reject new multi-track content rather than understand it; no backward-writing compatibility with old binaries is claimed.

Multi-track compositing/mixing and all non-default property rendering await the separately assigned 005B. No transitions, keyframes, track gain control, waveforms, relinking, markers/scenes or AI were added. Tracks remain nonoverlapping individually. Very large projects still use the existing 4 MiB project/history limits and have not been stress-tested. Cuts through fades require adjusting/resetting fades first. Physical display/speaker behavior and GPU decoding remain unverified; browser counters establish only the measured software playback behavior.
