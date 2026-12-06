# ELMA Studio architecture and contracts

Status: proposed architecture accepted for incremental implementation, 2026-12-02. No interfaces below have been implemented. [Decisions](DECISIONS.md) record alternatives; [roadmap](ROADMAP.md) assigns delivery gates.

## Product boundary

Build a personal Linux desktop editor for documentary production: imported footage, narration, music, evidence stills, technical graphics, and reproducible exports. Core editing works offline after installation, without accounts, paid APIs, or a running AI model. First target is 1080p SDR output and 720p preview on the inspected Ryzen/16 GB host. HDR, multicam, arbitrary effects, nested sequences, collaboration, plugins, and cloud rendering are outside the initial implementation.

## Processes and responsibilities

```mermaid
flowchart LR
  UI[React timeline and media UI] --> Bridge[Typed preload IPC]
  Bridge --> Host[Electron main: commands and persistence]
  Host --> Plan[TypeScript render-plan worker]
  Plan --> FF[Local FFmpeg and ffprobe processes]
  FF --> Cache[Proxy, still, waveform and composite cache]
  Cache --> UI
  Host --> JSON[Versioned project JSON]
  Host -. optional proposals .-> AI[Local Ollama]
  Host -. later opt-in .-> Motion[Existing Remotion workspace worker]
  Motion --> Media[Generated media assets]
  Media --> Host
```

Use React/TypeScript for panels and timeline interactions. Keep a plain TypeScript domain module for contracts, validation, command planning, and render-plan compilation. Electron main owns the authoritative project revision, serial command application, file dialogs, saves, and process lifecycle. Heavy probe/graph work runs off the UI thread, with FFmpeg doing media work. Preload exposes narrow methods such as proposeEdit, applyEdit, undo, importMedia, requestPreview, and startRender. The renderer has no Node integration; use context isolation, a sandboxed renderer, and a local asset protocol restricted to imported assets/cache. This is a desktop process boundary, not an enterprise service architecture.

Do not add a state framework to the domain. Start with a reducer and React subscriptions for view state; adopt a small external store only after a concrete subscription problem. No Next.js server, ORM, Rust bridge, service bus, or generic plugin framework is required. Ordinary Node child-process APIs are sufficient for FFmpeg. Pin a supported Node LTS and Electron release in the scaffold step; installed Node 20 is not a future support commitment.

## Media and rendering path

Import records a locator and ffprobe-derived stream metadata, then creates thumbnails, waveform summaries, and a 720p CFR proxy if required. Originals are immutable and referenced, not silently moved. VFR and unsupported playback sources get a normalized proxy with an explicit source-time mapping. Rotation, sample aspect ratio, orientation, color metadata, channel layout, and selected stream indices must be recorded. Initially convert to SDR BT.709 with a documented fit/letterbox policy; reject unsupported HDR rather than silently mislabeling it.

The render planner resolves an immutable project snapshot into ordered video overlays and explicit audio clips. Reuse FFmpeg trim/atrim, setpts/asetpts, scale/pad, overlay, concat, volume, afade, adelay, amix, and output resampling. Validate filters against the installed binary; upstream current documentation may include filters absent from FFmpeg 6.1. Same-track overlap is rejected; layering is expressed across video tracks. Audio on different tracks mixes at its explicit gain without automatic amix normalization. Gaps produce black/silence. At first, speed is fixed at 1 and visual opacity is static; unsupported edits fail visibly.

Preview uses the same logical render plan with proxy inputs and a lower-resolution output. While paused, request a frame-exact still at the requested frame. During playback, use one cached composite video/audio file for the requested range; Chromium's media clock keeps their playback together. A drag shows a temporary command result and marks the previous media preview stale until a replacement is ready. Seek time in the video element is approximate; exact paused feedback uses the still path, not a claim of browser frame accuracy.

Render a bounded window around the playhead (initial target 5 seconds), debounce edits, cancel obsolete requests, and key results by the resolved snapshot and range. Only a result matching the current revision may replace the displayed preview. For longer playback, render the explicitly selected range before playing it; seamless background segment stitching is deferred. This trades immediate preview for one authoritative compositor. The ELMA-002 spike must verify whether that tradeoff is usable; no interactive-performance claim is established by this document.

Export resolves original media and generated animation intermediates from a frozen snapshot. Stream copy is not the default for edited sequences: cuts usually require decoding and re-encoding. Use local H.264/AAC MP4 for the personal development workflow only after encoder probes; offer an available WebM/VP9/Opus alternative. Record the exact FFmpeg build and flags. Final distribution codecs and binaries are a separate license decision. Hardware encoding is optional and enabled only after a real device probe; this session could not access `/dev/dri`.

Start with one running media/render job and at most two Remotion workers only after measurement; use one initially. Never render full-length RGBA footage into RAM. Stream data, bound thumbnail/frame caches, clean cancelled outputs, and impose a configurable disk quota (initial target 5 GiB) while checking available space before expensive work. Export to a unique partial path, validate output with ffprobe, then rename to the chosen final path without overwriting an existing file implicitly. Cancellation terminates the child process and removes partial files. Capture bounded stderr and machine-readable FFmpeg progress; do not treat exit code zero alone as output validation.

## Persistence and recovery

A project folder contains `project.elma.json`, a last-known-good recovery snapshot, optional generated media, and a separate disposable cache. These are conceptual paths; this step does not create them. Use relative media paths where possible; an explicit external locator is allowed in personal project data but must not enter repository documentation or fixtures. Relink missing sources by identity/probe verification, not filename alone.

JSON is the only project authority initially. Serialize validated snapshots to a sibling temporary file, flush, atomically rename on the same filesystem, and fsync the directory where supported. Serialize writes by revision so a delayed save cannot overwrite a newer one. A crash leaves the prior complete snapshot or a recoverable new one. Do not promise lossless recovery of unsaved actions. Keep a verified backup before migrations; reject newer unsupported schemas without rewriting them. Active jobs are session state; after restart, partial outputs are recoverable artifacts, not automatically resumed jobs. Undo/redo initially survives within the open session only.

## Common contract conventions

All following definitions are specifications, not executable TypeScript. IDs are stable UUID strings, immutable across save/reopen. Times are exact rationals `{numerator: decimal-integer-string, denominator: positive-integer}` in seconds, normalized with a positive denominator. Arithmetic uses exact integer/rational operations in the domain; decimal seconds and pixels are presentation only. Frame rate is `{numerator: positive-integer, denominator: positive-integer}`, including 30000/1001. Video timeline start/duration values must align to the project frame grid. Audio-only edges may align to 1/sampleRate; linked audio follows the common video boundary. Ranges are half-open `[start, start + duration)`.

The renderer maps timeline time to source time as `sourceIn + (timelineTime - clipStart)` at the initial fixed speed. Decode from the necessary preceding keyframe and select by timestamps; do not round source media to project frames before mapping. For VFR, choose the source presentation frame whose interval contains the mapped time and preserve audio sample timestamps. CFR proxy time maps to that same original timestamp interval. Boundaries are rounded once at the final output frame/sample grid, avoiding independent trim-rounding drift. Tested source/proxy parity is a roadmap gate.

### Project

| Field | Specification |
| --- | --- |
| schemaVersion, id, name | Positive schema integer, UUID, non-empty display name |
| revision, createdAt, updatedAt | Monotonic integer revision and UTC timestamps; revision never decreases, including undo |
| settings | Width/height, rational fps, sampleRate (initially 48000), stereo channel layout, SDR BT.709 color policy |
| mediaAssets, timelines | ID-keyed MediaAsset and Timeline maps; initially exactly one timeline |
| activeTimelineId | Existing timeline ID |
| scenes, animations | ID-keyed editorial Scene and Animation maps |

Every referenced object must exist. Project settings are fixed after clips are added in the initial editor; changing fps is a future explicit migration, not a silent retime. Render jobs and transient selection/playhead state are not part of project content.

### MediaAsset

| Field | Specification |
| --- | --- |
| id, kind, label | UUID; video, audio, image, or image-sequence; display label |
| locator | Relative project path or explicit external reference; sequence pattern/frame bounds when applicable |
| identity | File size and mtime plus optional content hash; a hash is required for reusable render-cache identity |
| streams | Stream indices, codecs, rational duration/time base, fps/VFR flag, dimensions, orientation, audio sample rate/channels, color metadata |
| availability | online, missing, or unsupported; probe diagnostics |
| derived | Proxy locator and timestamp map, thumbnails, waveform reference; regenerable |
| provenance | Source URL/notes when supplied, rights status, optional source Animation ID and render recipe hash |

Probe data describes the source; user labels do not overwrite it. Generated media is still an asset with verified metadata. Missing media remains visible and relinkable; export refuses unresolved sources. Hash expensive large assets in a worker and avoid cache reuse if identity is uncertain.

### Timeline

`id`, `name`, ordered `trackIds`, Track map, Clip map, and optional named range markers. Duration is derived as the maximum enabled clip end, or zero when empty. A RenderJob range can explicitly include trailing black/silence. Track order is bottom-to-top for video compositing; audio track order does not change the sum. Clip membership has a single authority through `clip.trackId`; track UI lists are derived and sorted by start and ID.

### Track

`id`, `name`, `kind` (video or audio), `locked`, `enabled`, and static `gainDb` for audio. Video tracks accept video, image, image-sequence, or animation clips. Audio tracks accept audio stream clips, including audio extracted by reference from a video asset. All tracks may contain gaps. No overlapping enabled clips on the same track initially. A locked track rejects modifying commands; disabled output does not imply an edit lock. Mute is represented by disabled audio output, while lock affects editing only.

### Clip

`id`, `trackId`, `label`, `enabled`, optional `linkGroupId`, `start`, `duration`, `sourceIn`, and a discriminated source: `{kind: media, assetId, streamIndex}` or `{kind: animation, animationId}`. Include static `transform` (position in project pixels, positive scale, rotation), opacity in `[0,1]`, audio `gainDb` and nonnegative fade-in/out durations when supported by the clip type. Unsupported properties must fail validation, not disappear during export.

Duration must be positive; start and sourceIn must be nonnegative. Finite media bounds must contain the entire selected source window. Stills have unbounded hold duration. An animation has a finite declared duration. Video audio is never implicitly mixed twice: importing with sound creates separate video/audio clips with a common link group and explicit stream indices. Move, split, trim, and delete operate on the full linked group unless an explicit unlink command is applied first. Fades may not exceed clip duration or overlap beyond the initial supported policy (sum of fades <= duration).

### Scene

`id`, `timelineId`, `name`, optional `summary`, `start`, `duration`, and ordered evidence/source notes. A Scene is a documentary section/marker range, not a nested timeline or Remotion Composition. Clips remain timeline-owned. Scene ranges may overlap for editorial annotations. Ordinary clip edits leave scene ranges fixed; an explicit move/resize-scene command updates annotations, and any ripple command must declare whether it shifts markers/scenes. Initially no ripple operation is exposed.

### Animation

`id`, `name`, `provider` (initially rendered-media; later remotion), `workspaceRef` (local configuration key, not an arbitrary executable), `entryPoint`, `compositionId`, exact `providerVersion`, JSON-only `props`, rational fps, integer `durationFrames`, dimensions, asset/font dependencies and hashes, alpha mode, and `renderedAssetId` when materialized. Pre-rendered imports use provider rendered-media and do not require runtime source fields.

The source definition is separate from each Clip instance and placement. Changing props creates a new recipe hash and requires materialization before final export. Never run arbitrary code suggested by AI. A Remotion composition is available only through a locally configured trusted workspace. Reject mismatched duration/fps unless an explicit conversion is approved; do not stretch an animation silently. Alpha-capable intermediates use verified RGBA PNG sequences initially; H.264 MP4 cannot carry alpha.

### RenderJob

`id`, `purpose` (preview, still, proxy, animation, export), `projectId`, `projectRevision`, immutable snapshot hash, source/recipe hashes, requested range, output settings, target locator, `status`, progress, timestamps, structured error, cancellation flag, and result probe metadata. Output settings include dimensions, fps, codecs/container, audio rate/layout, color policy, and renderer/build version.

Allowed transitions: queued -> running -> succeeded or failed; queued -> cancelled; running -> cancelling -> cancelled or failed. Cancellation wins publication if received before finalization. Success is published only after media validation and final rename; no terminal-state mutation except an explicit new job. Preview results also carry a request token so an old result cannot replace a new one. A retry has a new job ID and revalidates sources. Export keeps its original revision even when the user keeps editing.

### EditingCommand

An envelope has `id`, `projectId`, `expectedRevision`, `origin` (ui or ai), a human-readable intent, and a discriminated `operation` with explicit typed arguments. Initial operation vocabulary: addTrack, setTrackEnabled, setTrackLocked, addClip, moveClips, trimClip, splitClips, deleteClips, unlinkClips, setGain, setFades, setTransform, addScene, updateScene, and batch. Each feature is exposed only in its assigned roadmap step. IDs for new objects are allocated during planning and preserved for redo. No raw JSON overwrite, arbitrary property path, shell argument, or script is an edit command.

Examples of required arguments: moveClips includes clip IDs, destination track mapping, and exact delta; trimClip specifies new start/sourceIn/duration; splitClips specifies IDs and an exact timeline time strictly inside each range; batch contains ordered child operations with one outer expectedRevision. Batch children validate against the preceding planned child state and apply all-or-nothing. Undo/redo are host history actions, not AI-supplied inverse patches.

## Validate, preview, apply, undo

1. Parse the envelope and reject unknown operations/fields, invalid IDs, nonfinite numbers, excessive batch sizes, unsupported schema/features, or a project/revision mismatch.
2. Resolve referenced objects and enforce track locks, linked groups, media bounds, frame/sample alignment, nonoverlap, and type constraints. Expansion of a linked group is visible in the proposed result, never hidden.
3. Dry-run on a snapshot. Return a proposed edit with allocated IDs, affected ranges/tracks, before/after summary, validation errors/warnings, exact base revision, an opaque proposal ID, and a deterministic result hash. Capture a before snapshot for undo. No authoritative mutation or project save occurs.
4. Show the temporary timeline and request a bounded preview RenderJob from that snapshot. Preview generation may write cache artifacts only. Discarding the proposal leaves the project unchanged. An AI proposal requires an explicit Apply action initially; ordinary pointer edits may commit on release through the same API.
5. Apply the proposal by ID. Host rechecks the current revision and media assumptions; stale proposals fail with a typed conflict and must be replanned. Atomically replace the project state and append one before/after history entry, increment revision once, then queue an ordered atomic save. A failed save leaves a visibly dirty project with a retry option; it is not represented as saved.
6. Undo restores the history entry's before state; redo restores after. Both produce new revisions and invalidate affected previews. One drag or AI batch is one history entry; a new applied edit clears redo. Do not undo/delete source files or external render outputs. Keep up to 100 entries initially with a measured memory cap; durable command history is deferred.

Example: at revision 12, split a linked 10-second video/audio pair at 4 seconds. Planning creates left clips of 4 seconds and right clips of 6 seconds, advances each right sourceIn by exactly 4 seconds, and links the corresponding new right halves. Applying makes revision 13. Undo restores the original pair at revision 14. An AI proposal based on revision 12 now fails, even though the timeline content looks restored.

## Existing motion assets and optional AI

The local inventory and concrete component coupling are in [the audit](EDITOR_FOUNDATION_AUDIT.md#existing-remotion-inventory). First import existing rendered outputs after inspecting metadata/rights. Later inspect original workspace instructions and composition registrations, then add thin parameterized wrapper compositions in a separately authorized task. Keep the original components unchanged: many read global documentary data rather than props. Render them with their existing dependency versions and fonts in a separate Node worker. Cache by component/source version, props, fps, dimensions, fonts/assets, and renderer version; register the output as a MediaAsset. A failed motion render cannot corrupt the timeline.

Ollama is optional. Query its local API for availability and models when enabled, use a JSON schema for EditingCommand proposals, and validate the response independently. Only the host contacts the configured local endpoint. Set timeouts and cancellation, use small quantized models only after measurement, and stop/unload models before memory-heavy rendering. This host's client exists but server/model readiness was not verified. AI failure must leave manual editing usable. Model-weight licensing is independent of the Ollama runtime license. Optional later Python workers follow the same proposal/asset-result boundary and cannot mutate project state.

## Evidence for external integration choices

- [Electron process model](https://www.electronjs.org/docs/latest/tutorial/process-model): Chromium renderer, Node-capable host, preload/IPC boundary.
- [Tauri webview versions](https://v2.tauri.app/reference/webview-versions/): Linux uses WebKitGTK; do not assume Chromium API parity.
- [FFmpeg filters](https://www.ffmpeg.org/ffmpeg-filters.html): reuse media processing primitives; probe local version support.
- [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs): schema-shaped local responses support proposals, not authorization.

All latency, cache, memory, and output targets above are proposed acceptance budgets. No application or upstream editor was run in ELMA-001.


## v1.0 RC additive implementation notes

The review candidate extends clips with optional clip-local integer-frame
keyframes (opacity, X/Y, scale, rotation; linear/constant), incoming black/dissolve
and outgoing black transitions, and a discriminated text source. Media sources
retain their existing representation. Schema 1 remains strict and additive: older
projects load unchanged; older builds reject unfamiliar new fields rather than
silently dropping them. Dissolves require an explicitly covering lower-layer
peer; no implicit audio or same-track overlap is introduced.

Text clips hold bounded literal content/style in JSON. The shared FFmpeg compiler
places drawtext in layer order, with numeric-only expressions and bounded private
textfile resources. User text is never filter syntax. Temporary text files are
removed in a finally block. Content contributes to preview cache identity.
The compiler version is `elma-render-7`. Media input limits remain 32 per preview
window/64 per export; text adds a separate 512-clip cap and shares the unchanged
64 kB graph limit. Worker isolation, source fingerprinting, frozen export revision,
atomic publication, history bounds and render headroom checks remain in force.
See [release evidence](V1_RELEASE.md) for measured versus pending verification.

## Transcripts (intelligent production, workstream A)

Transcripts are an optional `transcripts` map on the project, keyed by transcript
ID and referencing an existing media asset. The field is absent in legacy
projects and is removed again when the last transcript is deleted, so old files
round-trip unchanged. Segments carry rational start/duration and optional word
timings; nothing is stored as a float second.

Transcript mutations are ordinary `EditingCommand` operations
(`addTranscript`, `updateTranscriptSegment`, `deleteTranscript`) and therefore
inherit revision checks, track-independent validation and undo. Project history
entries carry transcripts alongside timelines and assets; before this workstream
`applyCommand` committed only timelines, which silently discarded transcript
edits.

The transcription worker is a `prlimit`-bounded whisper.cpp child process driven
by `src/main/transcribe.ts`, with FFmpeg extracting 16 kHz mono PCM into a
private temporary directory that is always removed. Cancellation sends
`SIGTERM` then `SIGKILL`, matching the existing media-process policy. Only one
job runs at a time. Generated subtitles are ordinary text clips, so they reuse
the existing drawtext compiler, cache identity and export path rather than adding
a second subtitle renderer.

Details and limits: [transcription](TRANSCRIPTION.md).

## Shorts (intelligent production, workstreams B2–B5)

Shorts are an optional `shorts` map on the project, keyed by Short ID, holding a
timeline reference, an optional transcript reference and a map of per-candidate
edits. The schemas live in `src/shared/shorts-project.ts` rather than
`src/shared/shorts.ts`, because `project.ts` must validate the map while
`shorts.ts` already imports `parseProject`; keeping them together produced an
import cycle that failed at module initialisation.

Discovery, reframing geometry, caption presets and edit proposals are pure
functions over the transcript and project. `deriveShort` composes the timeline
range into a standalone project, so a Short cut from an edited multi-track
timeline represents the composed result and carries linked audio once. Saving a
Short is a `saveShort` command and therefore revision-checked and undoable.

`ShortsExportService` renders approved edits through the existing range export
plan with at most two concurrent jobs, per-job progress and cancellation, atomic
publication, no overwrite, bounded temporary files and source fingerprint plus
revision checks. Preview and export share the drawtext compiler, so caption
output cannot diverge.

Details and limits: [shorts](SHORTS.md).

## Local generation (generative production)

`src/shared/generation.ts` defines engine identity, availability, capabilities, a closed
parameter schema, job state, output metadata and provenance. `src/main/generation/queue.ts`
runs one heavy job at a time with cooperative cancellation, process-tree termination,
retained-job bounds and atomic publication that never overwrites.

Engines are child processes of the main process. The renderer and project files cannot
name an executable: the adapter holds the allowlisted interpreter path and passes a typed
JSON payload, so no user or model text reaches a shell.

The VoxCPM2 adapter detects an existing installation and never installs one. Generated
audio becomes an ordinary media asset with provenance and is inserted through the normal
`addClip` command, so revision checks and undo apply unchanged.

Details and measured timings: [generation](GENERATION.md).
