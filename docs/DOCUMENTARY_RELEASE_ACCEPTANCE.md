# Real documentary workflow and release acceptance

Status: **PASS for the implemented editing scope**, with the limitations below. Production baseline:
`7b440072b0871bddf67ed20b4aa2ce4a62a0fd2b` (latest main verified before testing).
Review branch: `test/documentary-release-acceptance`. No production files changed.
Local AppImage packaging work in package.json/package-lock.json is preserved and
excluded from this review; the tested artifact is the unpackaged desktop build.

## Baseline audit

Inspected AGENTS.md; schema, media import/probing, typed IPC, Remotion import,
tracks/commands/UI, linked audio, preview/compiler/cache/worker, export,
persistence/history, and all existing automated harnesses. Schema 1 supports
three-or-more video/four-or-more audio tracks, rational times, static
transform/opacity, gain/fades, markers, undo/redo and safe relinking. Scene assets
are ordinary verified MP4s with optional user attribution. No Remotion source
code executes. Video transitions, keyframes, ducking, normalization, ripple and
seamless segment playback are absent. They were not silently added or claimed.

Export remains one frozen-snapshot shared FFmpeg graph, at most 64 inputs;
preview admits only the requested window, at most 32 inputs. Source/transform
pixel budgets, graph bound, 4 GiB per-worker virtual-address limit, audio
headroom, source hashes, cancellation, output validation and atomic no-overwrite
publication are unchanged. No scheduler or memory limit was increased.

## Fixture and application workflow

A 150-second 1920×1080 / 30 fps project, **27 clip instances, three video and four
audio tracks**, created with real Electron controls. Sources are generated
640×360 / 25 fps test footage with quiet linked tone audio, 480×270 / 24 fps
video overlay, a yellow PNG evidence still, original narration text synthesized
by the installed FFmpeg flite/slt filter, original harmonic music, a cue, and two
pre-existing local Remotion renders. The renders are user-workspace assets,
read-only copied for testing; no third-party film/music/news download occurred.
Generated assets and private renders are not redistributed in Git. Flite uses
the installed system toolchain; no package installation or source execution.
Source hashes are recorded in the ignored fixture manifest.

The editor's native file-picker paths imported six ordinary assets and two
explicitly attributed Remotion scenes. Native CDP asset drag/drop placed clips;
buttons/keyboard inputs and native pointer trim/move interactions used the
existing React controls and typed command boundary. Nine linked splits made
15-second camera cuts. Trimming left an intentional video/original-audio gap
14.5–15 s; narration/music continue there. A move was applied, undone, redone,
then undone to restore the planned arrangement. Remotion scenes start at 20 and
100 s; an eight-second rotated/scaled translucent overlay starts at 40 s; a
five-second evidence image starts at 60 s. Narration and music span 150 s; a cue
starts at 30 s. Gain and clip-relative fades were set with inspector controls.
Different-track audio overlap is deliberate; linked camera sound exists once.

Native ruler seeks, zoom out to 25%, horizontal/vertical scrolling, library
metadata/provenance inspection, transforms, audio controls, playback and Save
were exercised. The test harness reads state to assert outcomes; it does not
write project JSON to construct edits or invoke a hand-built export command.
The application itself writes the saved project and exports through Export Video.

The first Electron process saved then fully exited. A fresh process reopened
it and compared complete timeline data and Remotion provenance. An intentionally
moved generated image became missing; selecting it and using Relink Missing
Media restored identical content under the same asset ID without substituting
content. The post-reopen edit changed evidence opacity 0.65→0.35, then saved.
The final native export used frozen revision 43 and includes this edit.

## Objective verification

Captured UI PNG frames span first/final frames, ordinary footage, the deliberate
gap and cut, both Remotion scenes, the image, rotated overlay and intersections.
The verifier decodes the final export, compares actual UI preview pixels with
lossy mean RGB tolerance <4/255 at 320×180, independently compares uncomposited
source-frame expectations (<6/255), and checks a known image-center patch against
the new 0.35 blend (<8/255) and the old 0.65 blend. This separately proves that
the post-reopen edit affects exported pixels. No video-transition sample exists
because no such feature is implemented; audio fades are tested as audio fades.

Every output video frame timestamp is checked against n/30. Intentional 25→30
and 24→30 fps conversions can repeat source pictures; these are not missing or
duplicated output-clock frames. Only the 12 selected content samples are compared
exhaustively in pixels, not every pixel of all 4,500 frames.

An independent sample-domain oracle decodes the real source streams, applies
placement, source in-points, gain and linear fades and sums the intended tracks.
All 7,200,000 stereo sample positions are compared to decoded export, with
predeclared normalized error-energy tolerance 0.005. Cross-correlation tests
internal clip boundaries at ±3 samples. Terminal AAC padding is reported
separately. This checks voice/music/cue/linked-audio content, gaps, duplicated
segments and drift objectively; audible browser activity alone is not used as
an audio-correctness claim. No physical speaker/panel presentation guarantee.

## Measurements and environment

Linux Mint 22.3, Ryzen 7 PRO 4750U, 16 GiB RAM; Node 22.23.5 for build/tests,
Electron 45.6.0 with software video, installed FFmpeg/FFprobe 6.1.1. The shell's
unselected system Node 20 is not the build/test runtime; select the README's
supported Node before reproduction.

Ordinary six-file import/probe/hash: 950.95 ms. Full-restart project open with
source status checks: 852.01 ms. Native Remotion-range playback: 150/150 decoded
frames, zero reported drops, no waiting/stall/error after playing, 100,604 decoded
audio bytes and observed Electron audible activity. Segment rendering is still
required before playback and pauses at boundaries remain supported behavior.

Native export wall time: **325.19 s** for 150 s (**0.461× realtime**); peak
application process-tree RSS **1,834,716 KiB / 1.75 GiB**, including FFmpeg.
Expected verified output: MP4, 1920×1080, 30/1, 4,500 H.264 frames, 150 s,
AAC stereo 48 kHz, 68,220,269 bytes. Initial seek-stress RSS ranged
758,800–870,820 KiB. RSS sums can double-count shared pages and sampling can miss
short spikes. Address-space limits are per worker, not an aggregate RSS promise.
This fixture differs from the prior 64-input documentary; these timings do not
establish a performance improvement/regression against it.

Additional cached-seek measurement (three trials × seven positions): input-to-image
median **279.28 ms**, range **257.96–582.86 ms**, including native click dispatch,
UI debounce, source/cache validation and image loading. Trial medians were
407.24 / 279.28 / 278.41 ms. These were verified cache hits, not cold-render claims.
The fresh measurement process opened in 982.74 ms. Per-trial RSS ranges were
726,672–768,904 / 776,140–802,288 / 808,112–839,816 KiB. Rising RSS over this short
sample is reported explicitly; it does not by itself establish a leak or stable
long-run behavior. A longer follow-up used 20 trials / 140 native cached seeks: median 276.55 ms,
range 222.45–519.71 ms. RSS grew from 720,872 KiB, reached 1,265,560–1,268,164
KiB in trial 15, then measured 1,240,296–1,245,116 KiB in trial 20. After ten
seconds idle it was 1,212,816 KiB; sampled peak was 1,340,484 KiB (1.28 GiB).
This sample shows leveling and partial reclamation, not an indefinite leak-free
or stable-memory guarantee. Renderer working set fell from 646,136 to 625,132
KiB during idle. No production memory change was introduced.

Decoded checks passed: 12 preview/export samples, maximum mean RGB error
**3.07659/255**; five independent source-frame checks, maximum **1.71445/255**.
The evidence patch had mean error **1.83021/255** against opacity 0.35 versus
**27.39896/255** against the pre-reopen 0.65 value. All **4,500** decoded video
frame timestamps followed n/30. The independent full PCM mix had normalized
error energy **0.0000790930**, with **zero sample lag at all 11 internal boundaries**.
AAC decoded **7,200,768** stereo sample positions: 7,200,000 expected plus **768
terminal padding samples**, with no separately encoded internal audio segments.
All eight source hashes matched; no export partial remained. Input component RMS
was nonzero: camera 0.006240 (0 dB clip gain), narration 0.045555 (−6 dB),
music 0.013975 (−18 dB), cue 0.012497 (−6 dB). These component/source figures and
the full-mix oracle substantiate content presence and one linked-audio instance;
they do not claim a subjective loudness review.

## Regression finding and repair

The first complete editor unit run was **76/77**, no skips. The failure was
`tests/multitrack.test.ts` expecting an oversized image at frame 60 to block a
frame-zero preview. That assertion predated accepted ELMA-005D window-scoped
admission. The minimal test correction checks that frame zero is admitted,
frame 60 is rejected, and full export still rejects; host-service rejection also
requests frame 60. No production limit or rendering behavior was relaxed.

Harness development failures were separately diagnosed: escaped fixture-filter
syntax, missing initial track setup, a scrolled-off native ruler, and spreading
a whole RGB buffer into Math.max. These were acceptance-harness defects, not
editor regressions. Corrected runs retain the intended edits and numeric bounds.

The corrected complete editor suite passed **77/77, zero skips**; the spike unit
suite passed **1/1**. Typecheck and production build passed. Desktop shell,
preview, export, relinking/markers and Remotion suites passed. Two older native
drag harnesses initially targeted the center of an asset row hidden below the
shortened media-list viewport. Their drag helpers now intersect the row with
its scroll viewport and hit-test the visible start point. Actual native drag
payloads, editing assertions, lock checks and playback checks remain intact.
Both corrected suites passed create and reopen. Multi-layer playback decoded
150 plus 11 frames with zero drops in both phases. Cold segment-boundary pause
was 855 ms; cached boundary pause 203 ms. The two initial failures are retained
in the local initial results, with successful retries recorded separately.
This is a test geometry correction, not a product layout change.

Fresh existing 64-input acceptance also passed: 180.18 s, 5,400 frames,
1920×1080 at 30000/1001, H.264/AAC, 73,584,552 bytes. Native export took
385.83 s (FFmpeg 360.12 s); peak application RSS 1,949,156 KiB. Window-local
five-second preview trials ranged 5.857–6.987 s (three runs at each of three
positions), so no ≤5 s cold-preview claim is made. All 162 sampled boundary
frames passed (maximum mean RGB error 3.13590/255); PCM error energy was
0.0000210996, 48 audio boundaries passed, terminal AAC padding 64 samples.
Long-documentary source/identity/cancellation/admission safety tests passed.
This preserves the old workload in addition to the new documentary workflow.

## Assessment and remaining limitations

All twelve definition-of-done items passed for existing supported capabilities.
No production defect was established; all 34 tracked production source files
match accepted main byte-for-byte. This delivery contains acceptance evidence,
reproducible scripts and repairs to existing tests, not an artificial feature
implementation. No dependency or lockfile change is required. The evidence
commit is intentionally separate from the production baseline named above.

Absent video transitions/keyframes, ripple and automatic audio processing remain
future capabilities. Playback is verified within cached segments; boundary
pauses remain visible. Cold previews can exceed five seconds, and export is
slower than realtime on this laptop. Synthetic footage and original generated
narration/music validate mechanics rather than subjective documentary quality.
The two Remotion renders require local fixture inputs; they are not distributed.
Physical speaker/display presentation and indefinite memory stability are not
verified. Full pixel inspection is sampled, while video timestamps and audio
mix comparison span the full export. No renderer, admission limit or original
media was changed.

## Reproduce and evidence

Select supported Node and install the existing dependencies as documented in
README. Supply two local pre-rendered Remotion MP4s; no download or code-render
fallback is performed. The generator expects a five-second-or-longer first scene
and the existing fixture checks use a 1080p / 30 fps first scene.

```sh
export ELMA_REMOTION_A=/absolute/path/to/first-render.mp4
export ELMA_REMOTION_B=/absolute/path/to/second-render.mp4
export ELMA_REMOTION_FIXTURE="$ELMA_REMOTION_A"
npm run build
npm run test:remotion-fixture
npm run test:release-fixture
npm run test:release-desktop
npm run test:release-verify
npm run test:release-measure
ELMA_ACCEPT_TRIALS=20 npm run test:release-measure
npm run test:release-regressions
```

The harness replaces only its own fixed generated project/export under ignored
`.desktop-test/release-acceptance/`. Generation replaces its named source fixtures.
Do not put user projects there. The regression runner refreshes only the existing
long-documentary harness's named fixtures. Scripts require real UI/display access.

Local evidence: `arranged.png`, `post-reopen-edit.png`, `export-complete.png`,
`measured-workspace.png`; source hashes, before-restart/final project snapshots,
create/reopen/measure metrics, verification JSON and individual regression logs
in that ignored directory. Logs can contain local generated paths; publish only
sanitized copies. Large MP4s, PCM intermediates, user paths and private renders
are deliberately excluded from Git. This report and reproducible harness are
reviewed on a test branch; do not merge automatically.
