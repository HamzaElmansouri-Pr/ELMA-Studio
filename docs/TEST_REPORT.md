# ELMA Studio 1.0.0-rc.1 consolidated test report

Date: 2026-12-06. Host: Linux 7.0.0-44-generic, Node 22.23.5, Electron 45.6.0,
FFmpeg/FFprobe 6.1.1-3ubuntu5, X11 display `:0`, software video.

This report records only results produced on this host for this candidate. It
does not convert source inspection into test evidence, and it does not claim
cross-distribution or hardware-decoding coverage.

## Baseline

- Accepted main: `3a3907ac895d8f20a474d869bd4585506abfdc6b` (PR #4 merged).
- PR #5 head `f07ea93f6761fe238db7a24e51d28e822b354570`, merged into
  `test/documentary-release-acceptance` as `fce9dee650d9c6f727281152cfd99e265c56dee3`.
- Candidate base: `fce9dee`, which contains both review dependencies.
- Release branch: `release/v1.0-rc.1`. Main is not merged or overwritten.

## Unit and contract tests

`npm test` (`node --experimental-strip-types --test tests/*.test.ts`): 94 tests,
94 passed, 0 failed, 66.99 s. Includes real FFmpeg renders for transitions,
keyframes, text, audio finishing, export and preview parity.

One assertion was corrected during this pass: the preview/export graph parity
check now normalizes the project-pixel-to-output-pixel offset factor, which the
compiler emits explicitly. The comparison still asserts full graph equality
apart from target dimensions and that documented scale factor.

`npm run typecheck` and `npm run build` pass.

## GUI acceptance

`npm run test:release-v1` (`scripts/release-acceptance/v1-features.mjs`): passed.
It creates a project, imports two stills, drops them on two video tracks, applies
a 30-frame dissolve from the lower clip through the inspector, adds linear
opacity keyframes at frames 0 and 30, adds a title, imports a two-cue SRT, saves,
reopens, and exports. Verified from the saved project and the output file:

- dissolve `{kind: dissolve, duration: 1 s, fromClipId: …}` persisted;
- opacity keys `[0 → 0, 30 → 1]` persisted;
- three text clips: `ELMA v1 acceptance`, `First cue`, `Second cue`;
- reopen produced an identical timeline;
- export `v1-features.mp4`: H.264 640×1080, 150 frames, 5.000 s, AAC 48 kHz stereo.

## Documentary acceptance

`npm run test:release-desktop` (`scripts/release-acceptance/run.mjs`): both phases
passed, exit 0, 5 m 59 s total.

Create phase: new 150 s project, six media imports plus two Remotion renders,
three video and four audio tracks, nine splits, a real trim and a move that was
committed, undone and redone, three stills and an overlay with position, scale,
rotation and opacity, and three audio clips with gain and fades. Import took
697.9 ms; peak process-tree RSS 1108.7 MiB.

Reopen phase: full restart, project reopened in 695.1 ms, missing source detected
and relinked, post-reopen edit committed, playback measured, then export.
Verified from `verification.json` and `reopen-metrics.json`:

- playback: 152 presentation timestamps, 159 decoded frames, 0 dropped, audio
  decoded (661,788 bytes), no `waiting`/`stalled`/`error` event after playing;
- seek latency p50 200 ms, p95 607 ms across 16 seeks;
- export `documentary.mp4`: H.264 1920×1080, 4500 frames, 150.000 s, AAC 48 kHz
  stereo, 68,220,269 bytes, wall time 307.6 s, peak RSS 1903.7 MiB;
- pixel parity against preview: worst mean error 3.08/255; post-reopen opacity
  edit mean error 1.83 versus 27.40 for the pre-edit frame;
- audio: 7,200,000 samples, 7,200,768 decoded with 768 terminal AAC padding,
  normalized error 7.9e-05, all 11 clip boundaries at lag 0;
- sources unchanged, zero partial files left behind.

## Packaging

- `dist-appimage/ELMA-Studio-1.0.0-rc.1-x86_64.AppImage`, mode `0755`.
- Desktop entry: `Exec=AppRun %U`, `StartupWMClass=elma-studio`.
- Packaged startup verified: the AppImage opened window class
  `elma-studio.elma-studio` titled `ELMA Studio` 2 s after launch, rendered the
  full workspace, and reported `FFprobe available · ffprobe version
  6.1.1-3ubuntu5`. Screenshot: `.desktop-test/appimage-run/startup.png`.
- Application data stayed in `XDG_CONFIG_HOME/ELMA Studio`, outside the mount.
- No FFmpeg/FFprobe binary is bundled; `libffmpeg.so` is Electron's own media
  library, not a host media toolchain.
- `resources/THIRD_PARTY_NOTICES.txt` is present in the package.

## Shorts acceptance

`scripts/release-acceptance/shorts.mjs` drives the real Electron window against a
deterministic fixture: 120 s of `testsrc2` video and a 440 Hz sine bed, plus a
14-cue SRT transcript imported through the transcript panel. The transcript is a
labelled SRT fixture, not Whisper output, because no Whisper model is installed
on this machine.

The run discovered 4 candidates, customised three independently (distinct start
frames, frame counts, layouts and caption presets), saved the Shorts project,
exported a batch and reopened the project. Result: `SHORTS ACCEPTANCE PASS`.

Exported files, verified with `ffprobe -count_frames`:

| Frames | Dimensions | Video | Audio | Duration |
| --- | --- | --- | --- | --- |
| 60 | 1080×1920 | h264 / yuv420p | aac 48 kHz stereo | 2.000 s |
| 66 | 1080×1920 | h264 / yuv420p | aac 48 kHz stereo | 2.200 s |
| 72 | 1080×1920 | h264 / yuv420p | aac 48 kHz stereo | 2.400 s |

Frame counts match the requested ranges exactly and audio duration matches video
duration in every file. Source `scene.mp4` and `music.wav` checksums were
unchanged after the run. A decoded frame from the second export shows the
bold-highlight caption wrapped onto two lines inside the frame.

## Voice Studio acceptance

`tests/voice-acceptance.test.ts` runs against the real installed VoxCPM2 engine when
`ELMA_VOICE_ACCEPTANCE=1` is set and skips otherwise. Result on this machine: 3/3 pass.

| Check | Result |
| --- | --- |
| Engine detection | interpreter and 4.58 GB weights found |
| Real paragraph generation | 127 s end to end, 48 kHz mono WAV |
| Import and exact-frame insertion | survives save and reopen |
| Cancellation | engine terminated, nothing published |

Measured CPU cost: 43.1 s to load weights, 79.0 s to synthesise 3.68 s of audio, roughly
21× slower than real time. No NVIDIA GPU is present; generation ran on CPU in bfloat16.

## Geographic Studio acceptance

`tests/geographic-acceptance.test.ts` runs against the real pinned mapcast engine when
`ELMA_GEOGRAPHIC_ACCEPTANCE=1` is set and skips otherwise. Result on this machine: 4/4 pass.

| Check | Result |
| --- | --- |
| Detection | mapcast `0.1.1` found, version read from its package |
| Real render | 1920×1080 h264, 30 fps, 60 frames, 2.0 s |
| Still preview | 1080×1920 PNG, no video produced |
| Import and exact-frame insertion | survives save and reopen |
| Cancellation | engine terminated, no new file published |

A separate 4 s scene rendered through the CLI was verified with `ffprobe -count_frames`:
h264, 1920×1080, `30/1`, exactly 120 frames, 4.000 s, credit
`Borders: Natural Earth (public domain)`. A decoded frame shows Morocco highlighted with
its label and capital marker, Spain outlined, and Natural Earth borders.

## Animation Studio acceptance

`tests/animation-acceptance.test.ts` runs against the real Manim engine when
`ELMA_ANIMATION_ACCEPTANCE=1` is set and skips otherwise. Result on this machine: 4/4 pass.

| Check | Result |
| --- | --- |
| Detection | Manim `0.22.1` via the isolated venv |
| Architecture diagram | 1920×1080 h264, distinct published file |
| Math graph | 1920×1080 h264, distinct published file |
| Historical timeline | 1920×1080 h264, distinct published file |
| Import and exact-frame insertion | survives save and reopen, recipe intact |
| Cancellation | engine terminated, no new file published |
| Failure cleanup | no hidden temporary file remains |

Each render was probed with `ffprobe -count_frames` and checked for codec, dimensions, frame
count and duration. Measured CPU cost: about 19 s for the three 4 s scenes at 15 fps,
including Manim start-up.

## Not covered

- Hardware-accelerated decoding and presentation.
- Distributions other than the tested Linux Mint 22.x family.
- Byte-identical rebuilds.
- The historical export-replay timeout remains unresolved; see
  [playback evidence](SEAMLESS_PLAYBACK.md).
