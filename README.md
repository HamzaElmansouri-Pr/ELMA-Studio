# ELMA Studio

A Linux-first, local-first video editor for technical documentaries.

**1.0.0-rc.1 review candidate:** multi-track editing, transitions, keyframes, titles/SRT, audio finishing and local H.264/AAC export. Consolidated GUI, export and packaged-AppImage acceptance passed on this branch. See the [user guide](docs/USER_GUIDE.md), [Linux release instructions](docs/LINUX_RELEASE.md), [release evidence/known limitations](docs/V1_RELEASE.md) and [consolidated test report](docs/TEST_REPORT.md).

## Linux Mint installation

Tested on Linux Mint 22.3 with Node 22.23.5, Electron 45.6.0 and FFprobe 6.1.1. Install Node through [nvm](https://github.com/nvm-sh/nvm#installing-and-updating) if needed, then run:

```bash
sudo apt update
sudo apt install -y git ffmpeg util-linux coreutils fonts-dejavu-core
git clone https://github.com/HamzaElmansouri-Pr/ELMA-Studio.git
cd ELMA-Studio
nvm install
nvm use
npm ci
node node_modules/electron/install.js
npm run dev
```

The explicit Electron installer downloads the pinned desktop binary if npm deferred it. Installation requires network access; project operations work offline. FFprobe is required for media import; FFmpeg is required for thumbnails, timeline preview and export. Linux Mint coreutils supplies `sha256sum` for asynchronous source hashing; util-linux supplies `prlimit` for bounded FFmpeg render workers. FFmpeg and FFprobe come from the system `ffmpeg` package. FFprobe availability is reported asynchronously in the inspector.

Linux uses software video decoding by default to avoid GPU decoder crashes. If the graphics driver also has problems drawing the interface, disable all hardware acceleration with

```bash
npm run dev -- --software-video
```

The development command starts Vite and Electron together; closing the window stops the dev server. Renderer changes use Vite HMR. Restart the command after changing Electron main/preload code. Native window controls, minimize/fullscreen menu actions and single-instance focus are supported. Ctrl+N, Ctrl+O and Ctrl+S invoke project operations.

## Build and verification

```bash
npm run typecheck
npm test
npm run build
npm start -- --software-video
# Requires a working desktop display, after building:
npm run test:desktop
npm run test:preview-desktop
npm run test:export-desktop
npm run test:multitrack-desktop
npm run test:multirender-desktop
```

`npm test` generates tiny real fixtures under a temporary directory and checks all requested media formats, metadata, duplicate handling, missing/unsupported sources, source hashes/mtime, thumbnails and save/reopen. It also checks exact preview frames, VFR timestamps, source offsets, gaps/silence, linked-audio gain, still/segment parity, A/V sync, cancellation and bounded caching, plus timeline insertion, linked edits, locks, overlaps, source ranges, rational timing, undo/redo, schema validation, failed/interrupted saves and stale revisions. Desktop verification launches two real production Electron processes, creates/imports/saves through the UI, verifies native Chromium asset drag/drop, linked pointer move/trim, seek/split/delete, track-lock rejection and button/keyboard undo/redo, then reopens the edited timeline after restart with one deliberately missing fixture, drags all three panel separators, checks minimum window sizing and exercises the sandboxed preload bridge. Only the test process supplies deterministic file chooser answers. Results and screenshot are ignored under `.desktop-test/`; native file-picker interaction still merits manual testing on other desktops.

## Manim animations

Open a project and choose **Animate**. Pick a template, edit its labels, and click **Generate MP4**. When the render finishes, move the playhead to an empty spot and click **Insert at playhead**. See [Animation Studio](docs/ANIMATION.md) for local setup and templates.

## Local media library

Create or open a project, then click **Import Media** and select one or more local files. The library shows the detected type, dimensions or audio format, duration, count and availability. Select an asset to inspect its path, identity and streams, including rational frame rate, rotation and available color metadata. Importing an unchanged canonical file again does not add another asset or revision. A batch can succeed partially; failures are listed by file.

Supported detected containers are MP4/MOV/M4A, WebM/MKV, WAV, MP3 and FLAC; still images are PNG, JPEG and WebP. The file-picker extension filter is only a convenience: [FFprobe JSON output](https://ffmpeg.org/ffprobe.html) determines type and metadata, including files selected through “All files.” HDR PQ/HLG is rejected by the current SDR contract. Metadata probing is not a full-file integrity/decode scan, and a matching average/nominal frame rate does not prove CFR; VFR remains unknown or possibly variable until a later mapping step.

Sources are referenced by canonical external paths and never copied, moved or rewritten. Size and modification time identify an unchanged file; no content-hash deduplication or relinking is provided. Reopen probes each source, retains its metadata if missing/unsupported, and marks availability changes as an unsaved revision. Changed source identity requires a fresh import rather than silently replacing metadata. This step does not watch files continuously; reopen to refresh availability.

Import probes run sequentially with a 10-second timeout, bounded output and a limit of 100 selections per batch. Visible video/image rows request a single 160×90-bounded JPEG asynchronously. One thumbnail worker uses a disposable 20 MiB cache under Electron's user-data `cache/thumbnails` folder, keyed by session and asset identity. This is not a reusable render cache. Audio has a type indicator; thumbnail failure leaves metadata usable. Source metadata and locators persist; thumbnail bytes do not enter project JSON or Git.

## Timeline editing

Drag an available video/image asset onto **Video 1**, or an audio-only asset onto **Audio 1**. Video with sound inserts separate linked video/audio clips. A still image starts with a five-second duration rounded down to whole project frames; finite sources use their known stream duration, rounded down to whole frames. Sources too short for a full frame or with unknown finite duration require inspection before insertion. No media is copied or rewritten.

Click a clip to select it and inspect its exact start, source in-point and duration. Drag its body to move; drag either edge to trim. Pointer previews are temporary and one release applies one validated command. Click the ruler or an empty lane to seek the playhead. Use **Split** (S), **Delete** (Delete/Backspace), **Undo** (Ctrl+Z), **Redo** (Ctrl+Shift+Z or Ctrl+Y) and **Unlink**. Trim handles also accept left/right arrows in one-frame increments. Text fields keep their normal keyboard behavior. Zoom controls and the horizontal scrollbar expose more timeline detail; neither changes stored timing.

Move, trim, split and delete include the full linked A/V group. Unlink is explicit and undoable. Splitting creates a new link group for the right half. Every affected track must be unlocked; disabling a track is separate from locking it and does not prevent edits. Same-track enabled clips cannot overlap, including a linked insertion that would collide on the partner audio track. Source bounds and exact frame/sample grids are checked before any mutation. Settings are fixed while clips exist; project name remains editable.

The React-independent command planner consumes typed, validated envelopes and returns a validated cloned snapshot. Electron checks session/project/revision and commits the complete action atomically in memory. Seconds persist as normalized integer-string rationals; BigInt arithmetic preserves 30000/1001 boundaries. UI pixels and seconds labels are presentation only. Audio-only commands may use project-frame or sample boundaries; linked A/V uses the video frame grid.

Undo/redo restores timeline snapshots while preserving current media assets and project metadata. Revisions always increase, including history actions; redo retains original IDs. History is session-local, limited to 100 actions and a 32 MiB serialized-snapshot budget (not an exact process-RAM claim), and is reset on New/Open or format changes. New edits/imports clear redo. Use Save to persist the timeline through the existing atomic save/backup service. Unsaved edits remain dirty after save failure; no auto-save is added. The playhead, selection, zoom and undo history are not project content. Moving the playhead requests a debounced exact frame; Play prepares a bounded buffer of completed playback segments.

## Multi-track editing

Use **+ Video track** / **+ Audio track** to build the lanes you need (three video and four audio tracks are verified). Rename a track by editing its header and pressing Enter or leaving the field. Arrow controls reorder tracks of the same kind; video lanes display the stored bottom-to-top stack in reverse, with the top layer first. The × control removes only an empty, unlocked track. Track state, names, order and all edits persist through Save/Open and participate in undo/redo.

Drop media onto an explicit compatible lane. **Linked audio destination** chooses the audio lane for new video with sound; create an audio lane first if none exists. Drag a clip body across compatible lanes to change its track. Linked partners keep their own tracks and move in time together; the command API can also map both destinations atomically. Unlink remains explicit. Same-track overlaps and source/destination/partner locks reject the whole action. Legacy API calls using only track kind fail if that kind is ambiguous rather than choosing a track silently.

Select a video clip for X/Y pixel offset, scale, rotation and opacity controls; select audio for gain and fade durations. Apply buttons create validated, undoable commands. Defaults are offset 0/0, scale 1, rotation 0°, opacity 1, gain 0 dB, no fades. Clip gain accepts −60 to +24 dB; fades must be nonnegative and sum to at most the duration. Fade seconds entered in the UI round once to 48 kHz samples; stored times remain exact rationals. A split outside fade windows retains only the original outer fades. Cuts through a fade, or trims leaving insufficient duration for fades, are rejected until fades are adjusted/reset.

**Rendering:** enabled video tracks composite bottom-to-top on black. Every clip is autorotated/SAR-corrected, fitted into a transparent project-aspect canvas, uniformly scaled, rotated clockwise about its center, multiplied by opacity (including existing source alpha), then positioned with X right/Y down offsets in project pixels from the default center. Upper-track gaps and transparent letterboxing reveal lower layers. Preview maps these coordinates into its 720p output. Off-canvas pixels are cropped; no property value is silently clamped.

Enabled audio clips render once on their explicit tracks, with per-clip dB gain and linear sample-grid fades. All tracks sum at 48 kHz stereo with normalization disabled. There is no automatic gain reduction or limiter: a pre-encoder mix above **−1 dBFS sample peak** fails Play/export with a useful error and cleans its partial. Lower clip gain to leave headroom; saved gains are never rewritten. This safety check can reject a previously exportable loud single-track project. It is a sample-peak policy, not a true-peak/loudness mastering guarantee.

**Resource boundary:** preview admission covers only intersecting clips in the requested window (32 inputs, audio excluded for stills); full single-pass export admits at most 64 clip inputs. Linked video/audio count separately. Both retain a 4096-per-side / 8-megapixel project or transformed canvas, a combined 32-megapixel source budget and 64 kB graph limit; transformed-canvas budgets are 24 megapixels for preview and 64 for export, including preview upscaling. Larger valid projects remain editable/savable but unsafe render requests fail explicitly without changing data. Each render worker retains a 4 GiB virtual-address cap, one filter thread and two encoder threads, with worker-local glibc allocator arenas bounded to two. Preview and export can run concurrently. See [long-documentary acceptance](docs/LONG_DOCUMENTARY_ACCEPTANCE.md), [historical multi-track measurements](docs/MULTITRACK_RENDERING.md) and [editing contracts](docs/MULTITRACK_EDITING.md).

## Timeline preview

Seek with the timeline ruler to request an exact paused frame. Click **Play** to prepare up to three five-second segments, then play video and audio together through one continuous Chromium media clock. **Pause** returns to an exact frame at the current playhead. Seeking or editing during playback cancels and releases the current buffer. Loading indicators distinguish generation from playback; the time display shows timeline position and duration.

Playback prepares adjacent segments serially ahead of the media clock and appends them to one bounded buffer. Startup can take several seconds for uncached content; if rendering cannot keep up, an explicit buffering indicator reports the underrun. See the [continuous playback report](docs/SEAMLESS_PLAYBACK.md) for measured continuity, resource bounds and limitations. At 30000/1001 fps a five-second window rounds to 150 whole frames (5.005 seconds); the final segment is shortened. Paused frames come from FFmpeg, not Chromium's approximate media seek. Playback uses the original source timestamps, source in-points and explicit audio clips, so linked sound is not mixed twice. Video gaps are black and audio gaps are silent; disabled tracks produce no media while timeline extent stays stable.

Preview fits the project aspect into a 1280×720 SDR bounding box with even dimensions and letterboxing, preserves source rotation/SAR, converts to limited-range BT.709 matrix output, and rejects HDR. Untagged SDR retains the basic FFmpeg conversion assumptions; this is not a calibrated color-management workflow. Export uses the same composition logic at project resolution.

One asynchronous preview worker handles generation. Newer requests cancel obsolete work and remove partial files; session/revision/sequence checks protect publication in both processes. A restricted `elma-preview:` protocol streams only published cache tokens and supports byte ranges. The renderer cannot request arbitrary source paths. The disposable preview cache lives under Electron user-data `cache/previews`, bounded to 256 MiB/128 outputs, with at most four published files pinned. Sources are SHA-256 hashed in a child process; hashes are memoized for unchanged size/mtime within the session, and identities are checked before/after generation. Cache keys include the compiled plan, source hashes and FFmpeg/planner versions. First-time hashing of large originals can add substantial latency. A changed or missing source produces an error rather than reusing its old cache.

Optional format/stream start timestamps extend schema 1 without breaking older projects; missing timestamp metadata is inspected for preview without rewriting project data. Source transitions are mapped on an exact common FFmpeg time base. Exotic clock combinations exceeding FFmpeg's rational-clock limits are rejected explicitly. No reusable proxy is persisted in this step: the requested output window is normalized directly from source timestamps. See [integration evidence and limitations](docs/PREVIEW_INTEGRATION.md).

## Local MP4 export

Click **Export Video**, choose a new output filename through the native save dialog, select a quality preset and click **Start export**. Output uses the complete current timeline at the project's even resolution and exact rational frame rate, with H.264, AAC stereo 48 kHz and limited-range SDR BT.709. Balanced defaults to x264 medium / CRF 20; Draft uses veryfast / CRF 23, High uses slow / CRF 18. These are quality-based presets, not target sizes or mastering guarantees. Apply/reset pending project settings first. Saving is recommended; export uses the current frozen revision, including applied unsaved timeline edits.

The compact dialog shows real FFmpeg progress, elapsed time, validation/publication phases and the completed output path. Close the panel to continue editing or previewing; **Export progress** returns to the running job. Changes after Start do not change its frozen snapshot. Only one export runs at a time. **Cancel export** terminates FFmpeg and removes the partial; normal application exit also cancels it. Progress stays below 100% until validation and publication complete.

Export probes installed encoders and reads original sources, never concatenates preview caches. Sources receive fresh SHA-256 checks before and after rendering, plus import identity checks. Completed media is scanned with FFprobe for frame count, timing, dimensions, color and codecs. A flushed unique sibling partial is published with a no-replace atomic hard link; even a destination created during rendering is preserved. Existing filenames are rejected, including after a native overwrite confirmation: choose a new filename. The output filesystem must support hard links and directory fsync (tested on local Linux storage). Check available space for long exports; the initial 64 MiB free-space check cannot predict CRF output size.

No FFmpeg binaries are bundled. Even project dimensions are required for yuv420p; odd settings fail explicitly. Long/high-resolution projects and external filesystem changes have the limits described in [export evidence](docs/EXPORT_INTEGRATION.md). Export jobs are transient; killing the process or losing power can leave a hidden partial, never an intentionally published incomplete video. The original project and source files are unchanged by export.

## Projects and recovery

Create a project with a name, dimensions and rational frame rate, then choose a local `.elma.json` file when saving. Open preserves project ID, name, revision and settings. Apply settings updates the in-memory revision; Save also applies any pending settings. Unsaved changes trigger a discard confirmation on New, Open and window close. Cancelling Save keeps the project dirty.

Schema 1 supports MediaAsset records and one timeline with up to 16 video and 16 audio tracks. Existing empty and single-track projects remain compatible without adding default fields or changing their IDs. Legacy empty projects allocate one video/audio pair on the first clip action; explicit track creation can also start from an empty project. Optional clip transitions, keyframes and text sources extend schema 1 additively; older builds reject those fields instead of dropping them. Invalid references, overlaps, source ranges, unknown fields and newer schemas are rejected without rewriting the file. Settings initially use 48 kHz stereo and SDR BT.709. Documents are limited to 4 MiB for this shell.

The main process validates all mutations and owns the revision and write queue. Saves use a flushed sibling temporary file and atomic rename, plus directory fsync. Before replacing an existing valid project, its exact previous bytes are saved as `<project-file>.bak`. Failed pre-commit writes preserve the previous file and leave changes dirty. A crash may leave an unused hidden temporary file; Open uses only the chosen project file. A backup can be opened explicitly for recovery. Stale session/revision requests and detected external changes are rejected. Cross-process writes from unrelated tools are not a supported collaboration mechanism; a final external-write race cannot be made an atomic compare-and-swap with ordinary filesystem rename. Unsaved changes do not survive process termination.

## Documentation

- [Architecture and core contracts](docs/ARCHITECTURE.md)
- [Foundation audit and licensing](docs/EDITOR_FOUNDATION_AUDIT.md)
- [Implementation roadmap](docs/ROADMAP.md)
- [Architecture decisions](docs/DECISIONS.md)
- [Local transcription and transcript editing](docs/TRANSCRIPTION.md)
- [Shorts factory](docs/SHORTS.md)
- [Local generation and Voice Studio](docs/GENERATION.md)
- [Geographic Studio](docs/GEOGRAPHIC.md)
- [Historical Photo Studio](docs/HISTORICAL.md)
- [Animation Studio](docs/ANIMATION.md)
- [Consolidated v1.0 test report](docs/TEST_REPORT.md)
- [Preview benchmark](docs/PREVIEW_BENCHMARK.md)
- [MP4 export evidence](docs/EXPORT_INTEGRATION.md)
- [Multi-track editing evidence](docs/MULTITRACK_EDITING.md)
- [Multi-track rendering evidence](docs/MULTITRACK_RENDERING.md)
- [Multi-track preview performance](docs/MULTITRACK_PREVIEW_PERFORMANCE.md)
- [Source relinking and documentary markers](docs/SOURCE_RELINKING_MARKERS.md)
- [Repository rules](AGENTS.md)

The existing feasibility benchmark and its evidence are preserved. The application reuses its bounded FFmpeg processing and single-video-element playback approach. No accounts, cloud backend or paid APIs are required.

## Licensing status

No ELMA Studio distribution license has been selected. Upstream licenses do not automatically license ELMA's original work. Before distribution, resolve FFmpeg binary obligations and codec patents, third-party notices, asset rights, model licenses, and any embedded Remotion rights. See the foundation audit.

### Pre-rendered Remotion scenes

Use **Import Remotion Render** to select an existing local MP4 and optionally
record its project/composition attribution, known render timestamp, label and
notes. It behaves like ordinary video on the timeline, including explicit linked
audio. **Refresh Remotion Render…** safely inspects and confirms a compatible
replacement while retaining asset IDs and clip references. No Remotion code runs
inside ELMA. See [scene workflow and local verification](docs/REMOTION_SCENE_ASSETS.md).

### Documentary workflow acceptance

The [documentary release acceptance report](docs/DOCUMENTARY_RELEASE_ACCEPTANCE.md)
describes the reproducible 150-second Electron workflow, full restart/relink,
post-reopen edit, decoded pixel/audio checks and complete regression runner.
Use the report's existing-render inputs and `test:release-*` commands. Generated
projects, renders and screenshots stay under ignored `.desktop-test/`.
