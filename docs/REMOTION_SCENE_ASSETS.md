# ELMA-006A — Pre-rendered Remotion scene assets

Import an existing MP4 through **Import Remotion Render** in the media library.
The optional form accepts a project identifier, absolute project path,
composition ID, known UTC render timestamp, label and short notes. Leave unknown
fields blank. Choose rendered MP4 opens the native file picker. The indicator
means the user explicitly attributed this render to Remotion; MP4 inspection
cannot prove which application created it. No source project or sidecar is read,
no npm command runs, and no Remotion runtime or new dependency is installed.

The existing asynchronous FFprobe/hash import path verifies the actual video
stream and MP4-compatible container (including rejection of a QuickTime brand),
not the filename alone. SHA-256, dimensions, rational source frame rate, stream
indices, duration and availability remain canonical MediaAsset fields. Optional
`provenance` contains `provider: "remotion"`, the supplied text and the resolved
current `sourceRenderPath`. Unknown facts are not inferred from filenames or
modification times. A label changes the displayed name, never probe metadata.

Select an asset to inspect its stream facts, source status, hash and available
provenance. Drag it to a compatible video lane. Trimming, splitting, moving,
layering, transforms, opacity and explicit linked A/V use existing commands and
rendering semantics. Embedded audio is inserted once through the existing linked
video/audio model. Ordinary video import does not receive Remotion attribution.
An unchanged duplicate retains its asset ID; explicitly importing an ordinary
asset through the Remotion action adds attribution without duplicate entries.
Repeating that import can supply additional optional metadata. Legacy assets
without a historical hash must first use Relink source and its explicit content
confirmation; adding attribution cannot silently bless unknown historical content.

**Refresh Remotion Render…** reuses the existing relink dialog, inspection,
compatibility/range checks, changed-content confirmation and revision-safe undoable
command. Old/new paths, sizes, streams and SHA-256 are shown before accepting
changed content. References, IDs, clip in-points, link groups and timing remain
unchanged. Incompatible streams or insufficient source duration reject without
mutation. A changed-content refresh retains user attribution/notes/label, updates
the render locator/hash/probe data and clears the old render timestamp; it does
not pretend the old timestamp describes the replacement. An identical-content
relocation retains a supplied timestamp. The user is responsible for attributing
the replacement to the appropriate composition.

This is additive schema-1 metadata. All existing projects remain readable with
unchanged timeline semantics and persistence/recovery rules; older ELMA binaries
with strict schemas may reject projects containing the new fields. Source project
code, props and executable commands are not allowed in provenance. Source-project
availability is not checked; rendered-file availability is tracked by the normal
asset status. MP4 transparency is not supported.

## Verification and reproduction

Use an already-rendered local 1920×1080, 30 fps MP4 at least five seconds long:

```sh
ELMA_REMOTION_FIXTURE=/absolute/path/to/existing-render.mp4 npm run test:remotion-fixture
npm run test:remotion
npm run typecheck
npm run build
npm run test:remotion-desktop
```

There is no download/install/render-code fallback. The generator only copies the
existing rendered file and creates deterministic FFmpeg test derivatives, under
ignored `.desktop-test/remotion/`. It checks that the selected original's hash
remains unchanged. Integration tests explicitly skip with a setup reason if that
local fixture directory has not been prepared; the schema-input test always runs.
No skipped integration test is counted as verified in the evidence below.

Local evidence uses a pre-existing Remotion composition render documented by its
original workspace's render command/README, not a newly simulated composition.
Original file: H.264, 1920×1080, 30/1 fps, 5 seconds, video-only, 935,132 bytes;
SHA-256 `44f642736c00b025fb3249d036332c23a1c2fbf90583fce7f374986aa18e9bcd`.
The video-with-audio fixture adds a deterministic 440 Hz stereo test tone with
FFmpeg; its picture is genuine Remotion output, its audio is a test derivative,
not claimed to have been rendered by Remotion. Replacement fixtures alter hue,
frame rate, duration or container for compatibility checks. No private media is
committed or redistributed.

Verification passed: **8/8 scene tests**, **18/18 focused import/relink/render-admission
regressions**, TypeScript and production build, with no skipped tests on this host.

The focused tests verify actual probe/hash and thumbnail generation, video-only
and A/V imports, duplicate/promotion behavior, trim/split/move/history, save/reopen,
missing media, stale revisions, incompatible/shortened replacement rejection,
explicit refresh confirmation, provenance retention/timestamp clearing, source
immutability, and ordinary import compatibility. Decoded frames at edited cut
boundaries match the original source in-point and preview/export within declared
lossy RGB tolerances; decoded audio RMS matches one source instance within 10%.
Layered scene transform/opacity preview/export parity is checked separately.

The real Electron test uses native asset drag/drop and trim handles, linked split,
provenance inspection, confirmed changed-render refresh, save/reopen, exact still,
audible cached preview and native Export Video. Electron 45.6.0 decoded all 60
expected preview frames, zero reported drops, no waiting/stalls after playback
began, 40,457 decoded audio bytes and detected audible activity. It exported the
edited sequence as 90 frames, 640×360, 30 fps H.264/AAC MP4. These counters do not
guarantee physical display/speaker presentation. Screenshots and the full report:
`.desktop-test/remotion/desktop-scene.png`, `desktop-export.png`, `desktop.json`.

The shared FFmpeg compiler, worker limits, window-scoped preview admission,
64-input bounded export, source verification, cache and atomic publication are
unchanged. No Remotion editor, execution worker, source scanning, keyframes or new
rendering engine is included.
