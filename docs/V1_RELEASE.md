# ELMA Studio 1.0 release candidate

Development branch: `release/v1.0-rc.1`. Accepted main is
`3a3907ac895d8f20a474d869bd4585506abfdc6b` (PR #4 merged). PR #5 head
`f07ea93f6761fe238db7a24e51d28e822b354570` is merged into
`test/documentary-release-acceptance` as
`fce9dee650d9c6f727281152cfd99e265c56dee3`, which is this candidate's base and
contains both review dependencies. Main is not merged or overwritten. The
AppImage is built from this branch.

## A — Playback stability

The bounded MSE implementation is retained. A synchronous position observer can
dispose playback; the frame callback now checks disposal again before scheduling
its successor. A focused unit test covers that ownership race. Existing sequence,
revision, source identity, worker/cache and audio-padding safeguards remain.
Export-replay timeout remains unresolved: the saved MP4 decodes correctly with
FFmpeg, but its old log cannot establish the browser failure cause. See
[playback evidence](SEAMLESS_PLAYBACK.md). No GUI acceptance is inferred.

## Validation policy

Typecheck/build and affected tests run per relevant change. Previously passed
unchanged tests are reused. One consolidated GUI/export/package acceptance phase
is reserved for the release candidate; individual workstreams do not launch GUI
or long documentary exports. Any skipped or invalid final integration checks
remain explicit release blockers. See the consolidated
[test report](TEST_REPORT.md) for measured results.

## B — Video transitions

Added frame-aligned fade-from/to-black and incoming dissolve with a maximum
five-second duration. Dissolves use overlapping clips on separate video tracks,
with an explicit lower peer covering the incoming range; same-track overlap stays
invalid. No implicit audio is added. The inspector edits transitions through
revision-checked commands; undo/redo and saved JSON preserve exact rational times.
Splitting inside transitions or splitting a referenced outgoing peer is rejected
until the transition is cleared. Disabled/moved/removed peers cannot invalidate
coverage silently. Black fades affect clip RGB; dissolve fades affect alpha.
Three focused tests passed, including real FFmpeg frame samples, validation,
history and persistence at 30000/1001. Typecheck/build passed. GUI acceptance is
pending the consolidated release check.

## C — Keyframe animation

Optional video keyframes support opacity, X/Y, scale and rotation, with integer
clip-local frame positions and linear/constant interpolation. Validated commands
upsert/delete keys or clear animation; locked tracks and revision checks apply.
Split/trim sample boundary values and rebase retained keys, preserving the visible
curve. Timeline diamonds and the inspector navigate and edit keys. Legacy projects
need no migration. Curves are numeric-only FFmpeg expressions in the shared plan;
animated stills repeat before transforms rather than freezing the first frame.
Worst-case scale/rotation participates in the existing resource admission limits.
Cache plan version advances to `elma-render-7`.

Six focused tests passed: transitions, animation evaluation, validation/history,
NTSC trim/split/persistence, and real FFmpeg animation preview/export. The final
parity test also compares corresponding pixels after matching output resolution
(mean absolute channel error below 6). Typecheck and production build passed.
An initial one-pixel FFmpeg downscale gave resolution-dependent color samples;
direct inspection confirmed matching geometry, so the helper now computes the
actual whole-frame average. The experimental perspective path was removed.
No GUI acceptance is claimed before the consolidated release check.

## D — Local titles and SRT subtitles

Text is an additive discriminated clip source, stored in project JSON and edited
through the same revision/history boundary. Add title creates a video title track;
SRT import creates one track and one undo action for all cues. UTF-8 SRT is bounded
to 1 MiB/512 cues, strictly ordered/non-overlapping and rounded once to the project
frame grid. Unsupported SRT styling/position extensions are rejected rather than
interpreted. Text is literal (no HTML or FFmpeg expansion). DejaVu sans/serif/mono,
size, color, alignment, anchor, background, shadow and duration are editable.
Position/opacity support existing static controls and keyframes; text scale,
rotation and video transitions are explicitly unavailable. Tracks can disable
subtitle burning. Font glyph coverage depends on the installed DejaVu fonts.

The shared compiler uses drawtext in layer order. Private bounded text files are
removed on completion, error or cancellation. Text contents enter the preview
cache identity. Text does not consume media input slots; existing 32/64 media
limits stay intact, with an additional 512 text and unchanged 64 kB graph ceiling.
Twenty-three affected tests passed, including real short MP4 text export,
preview/cache/pixel parity, cancellation cleanup, SRT timing, history/persistence,
legacy timeline compatibility and bounded graph admission. Typecheck/build passed.
Native picker and visual interactions await consolidated release acceptance.

## E — Audio finishing

Added undoable clip mute without disabling its linked video, and precise timeline
position entry in the inspector. Independent audio rounds to 48 kHz samples;
linked clips retain frame alignment and move atomically. Existing gain, fades,
track enable/lock, explicit A/V links and non-normalized multi-track mixing remain.
No automatic ducking is introduced. One focused real-FFmpeg test passed for mute
silence, linked identity preservation, gain/fades, undo/redo, sample positioning
and lock rejection. Existing multi-track audio coverage from D remains applicable.
Typecheck/build passed; visual editing and audible playback await final acceptance.

## F — Desktop reliability audit

Timeline revision changes now discard in-progress drag ghosts immediately. Escape
cancels drag/selection outside text fields/dialogs. Project shortcuts no longer
open/save behind a modal dialog. Disabled clips have a visible striped/dimmed state.
Existing pointer cancellation, lock/revision checks, unsaved-change prompts,
source warnings, export cancellation and keyboard trim paths were source-reviewed
and retained. Typecheck/build passed. These small UI corrections have no claimed
manual GUI verification; laptop layout, dragging and shortcut acceptance are part
of the consolidated release check.

## Consolidated release acceptance

One GUI/export/package pass was run on this host against this branch. Full numbers
are in the [test report](TEST_REPORT.md).

- Unit/contract suite: 94 of 94 passed.
- `test:release-v1`: dissolve, opacity keyframes, title, two SRT cues, save,
  reopen and a 150-frame export verified with FFprobe.
- `test:release-desktop`: create and reopen phases passed, including a 150 s
  1080p export of 4500 frames with audio-boundary and pixel parity checks.
- `test:desktop`: timeline drag/drop, trims, lock rejection, seek, split/delete,
  undo/redo and save passed.
- Packaged AppImage launched, rendered the workspace and detected FFprobe.

## Known limitations

- The historical export-replay timeout is unresolved; the saved MP4 decodes
  correctly with FFmpeg, but the original browser failure could not be reproduced.
- Hardware-accelerated decoding and presentation are untested; `--software-video`
  is the verified path.
- Only the Linux Mint 22.x family on X11 was exercised. Wayland, other
  distributions and non-x86_64 architectures are unverified.
- Rebuilds are not byte-reproducible.
- FFmpeg and FFprobe are host requirements and are not bundled.
- Text scale, rotation and video transitions on text clips are unavailable by
  design; font coverage depends on installed DejaVu fonts.
- No audio ducking, AI transcription or online subtitle generation.
- This is a release candidate for independent review. Main is not merged.
