# Architecture decisions

Decision date: 2026-12-02. Scope: ELMA-001, architecture only. These are implementation directions, not claims of a working editor. Source evidence and license gates are in [the audit](EDITOR_FOUNDATION_AUDIT.md); contracts are in [the architecture](ARCHITECTURE.md).

## ADR-001 — A bounded custom timeline over native FFmpeg

**Accepted.** Own a small serializable editing model and command layer. Reuse FFmpeg's demuxing, decoding, filtering, mixing, encoding, and probing. Reuse existing Remotion-generated assets. Inspect MIT editing implementations as references; port a small module only when it is demonstrably cheaper than adapting its dependencies, with provenance recorded.

This is a choice of the lightweight custom foundation, not selection of an upstream application fork. Initial supported operations are intentionally limited. It avoids adopting an archived engine or maintaining two rendering engines and a browser-storage migration at once. Its cost is real timeline and preview engineering; it does not provide a ready-made NLE.

OpenCut's current desktop timeline and preview are placeholders in a Rust rewrite. Classic contains useful implemented commands and export but is archived. FreeCut is the strongest React alternative, with implemented browser preview/export, but extracting its tightly connected feature stores and substituting FFmpeg would create substantial ownership and visual-parity work. FableCut's plain JavaScript operations are useful references, but its mutable seconds-based model and browser compositor are not drop-in typed contracts. FilmCraft has substantive native editing and rendering code, but adopting its Rust/wgpu/egui and codec stack would redirect this project away from React and existing Remotion work.

**Revisit trigger:** the ELMA-002 preview spike fails the defined performance or memory budget after one focused optimization pass. Stop feature work and compare a pinned FreeCut extraction in Electron against the same fixtures; do not silently grow a custom GPU compositor.

## ADR-002 — Electron first; Tauri 2 deferred

**Accepted.** Use a supported Electron release, React, TypeScript, and a small Vite-built renderer. Electron supplies Chromium and Node, simplifying media playback and local FFmpeg and optional Remotion workers. Pin exact versions during the assigned scaffold step after compatibility checks.

Tauri 2 offers smaller packages and generally lower shell overhead, but Linux uses WebKitGTK, which differs from the Chromium ecosystem used by the audited browser editors. It also adds Rust and native build dependencies absent here. This is an integration-risk choice, not a measured claim that Electron exports faster. Electron's package/RAM cost requires a memory budget and bounded workers. Reconsider Tauri only with a measured benefit and Linux playback equivalence.

## ADR-003 — One render plan for preview and export

**Accepted.** Compile the supported timeline subset to native FFmpeg filters. Generate low-resolution cached preview ranges and stills from the same plan used for final renders. Play the completed composite through one Chromium video element so audio and picture share one media clock. Do not promise immediate full-resolution live compositing.

Independent HTML video layers are simpler to start but introduce seek, audio, and frame parity errors. A WebCodecs/WebGPU compositor could improve interactivity but becomes a second engine. Only add it if a later, separately assigned decision establishes a need and parity tests.

## ADR-004 — Versioned JSON project; no SQLite initially

**Accepted.** A single-user project is a versioned UTF-8 JSON document with relative media locators and a separate regenerable cache. Atomic saves, a recovery snapshot, and ordered writes address durability without a database. Schema migrations operate on copies. Undo is session-local at first; revision numbers survive restart.

SQLite offers transactions, indexing, and durable command history, but duplicates the document model for a small initial project. Reconsider for measured slow saves, large searchable transcripts, or durable history. It must not become a second source of truth alongside JSON.

## ADR-005 — Reuse Remotion externally; defer Motion Canvas

**Accepted.** First import already-rendered Remotion clips/images. Later, a user-configured local worker may render existing compositions from their original workspace into ELMA's generated-media directory. Keep Remotion dependencies, locks, and entry points in that project. No rewriting documentary components into Motion Canvas.

Motion Canvas is MIT-licensed and suited to explanatory animation, but its generator-based scene system is not a direct execution environment for the discovered React/Remotion components. Adding both runtimes now doubles integration work. Retain it as a future source of rendered assets, not a second mandatory animation stack. Embedding or distributing Remotion remains a licensing gate even if a personal rendering workflow is permitted.

## ADR-006 — One command boundary for humans and AI

**Accepted.** UI and optional Ollama produce typed EditingCommands. Validation and dry-run planning precede application. A batch is one atomic undo step. Host-owned revision checks reject stale changes. AI receives metadata and selected transcript content only when enabled; it does not execute shell commands or write project files.

Use local Ollama HTTP and schema-shaped output, then validate again in ELMA. No agent framework, mandatory model, paid endpoint, MCP server, or autonomous background editing in the initial editor. The same command boundary preserves future automation without shipping it early.

## ADR-007 — Node workers first; Python only for a concrete need

**Accepted.** FFmpeg runs as a child process managed outside the UI thread. No persistent Python service is required. Optional Python transcription or analysis workers may later use a bounded JSON-lines protocol and isolated environment when an assigned feature needs an existing Python library. No Redis, job broker, container cluster, or database service.

## ADR-008 — Distribution rights remain explicit release gates

**Accepted.** System FFmpeg is a development dependency first. A later packaging step chooses and records exact redistributable binaries, configuration, source, notices, and codec availability. A separate process is not a blanket exemption from license obligations. Rendered motion media keeps Remotion out of the core runtime. Select ELMA's own license before public software distribution; do not infer one from GitHub visibility or upstream MIT licenses.

## ELMA-002 evidence — confirmed for the measured scope

The [preview spike and Electron follow-up](PREVIEW_BENCHMARK.md) meet the measured
FFmpeg generation, encoded A/V alignment and memory targets. Supported Electron
45.6.0 then plays the unchanged five-second cache in three fresh-element trials:
150/150 decoded frames, no reported drops or playback waiting/stalls, active
unmuted audio, and peak process-tree RSS 0.899 GiB. The overall follow-up is PASS.
The focused load-to-ended counter/metadata correction shows the previous 29.40
callbacks/s criterion did not establish frame loss: the new trials receive all
150 consecutive callbacks despite 29.51–29.61 callbacks/s by wall time. Callback,
decoding and compositor counters do not guarantee physical panel/speaker behavior.

This evidence supports proceeding with ADR-001/003 and the current Electron/FFmpeg
architecture within the tested synthetic scope. No foundation replacement,
FreeCut extraction or second rendering engine is justified by that accounting
error. Hardware playback, arbitrary footage, VFR mapping, device presentation and
concurrent workloads retain their documented limits. No future roadmap code is
implemented by this evidence update.

## ELMA-005D evidence — bounded long-documentary rendering

Retain ADR-003's shared compiler and one continuous full-timeline export. The
64-clip, 180.18-second documentary exposed a whole-project admission check that
blocked seven-input preview windows, and an independent worker virtual-address
reservation failure. A previously admitted 21-clip control exported the same
1080p timeline duration, supporting a bounded single-pass experiment before
introducing segmented-export timing/codec seams.

Preview admission now counts only intersecting inputs (32 maximum; stills omit
audio). Full exports admit at most 64 inputs and 64 MiPixels of transformed
canvases, while preserving the 32 MiPixel source sum, per-canvas dimensions,
64 kB graph, audio-headroom, source verification and 4 GiB worker address limit.
These are separate invocation budgets, not an unbounded active-track promise.
No rendering filters, source timing, mixing or codec semantics changed.

With 64 inputs, the unmodified worker failed near 3.96 GiB reserved address space
at only 104 MiB RSS. Limiting glibc allocator arenas to two in that worker allowed
the complete export under the same address cap. This is Linux/glibc evidence,
not a cross-platform memory guarantee. The detailed baseline, decoded-output
checks, limits and reproduction commands are in
[LONG_DOCUMENTARY_ACCEPTANCE.md](LONG_DOCUMENTARY_ACCEPTANCE.md). Historical
ELMA-005B and PERF reports remain unchanged.

## ELMA-006A evidence — rendered Remotion media only

ADR-005's first phase uses ordinary probed/hashed MP4 MediaAssets with additive,
optional user-supplied Remotion provenance. Import, linked timeline edits,
thumbnails, source refresh, persistence, preview and export reuse the existing
pipeline. Provenance is attribution, not a claim that FFprobe identifies the
originating application. Changed-content refresh retains references and requires
the existing explicit confirmation; a stale render timestamp is removed.
No Remotion source code, runtime, npm installation or second renderer is involved.
[Scene asset verification](REMOTION_SCENE_ASSETS.md) records the real local render
fixture, its test derivatives, decoded correctness and Electron evidence.

## Seamless playback transport experiment — ADR-003 refinement

The feature branch keeps ADR-003's single Chromium composite A/V clock and shared
FFmpeg composition. It investigates bounded MSE append rather than independent
HTML layers or a second compositor. The existing AAC file-preview and export
paths remain unchanged. An isolated AAC-fragment experiment accumulated 400
samples of displacement per 5.005-second append; it was rejected. Lossless FLAC
in fragmented MP4 avoided encoder priming. Chromium corrupted short final FLAC
blocks, so complete blocks plus an exact MSE append window were experimentally
verified before implementation. Extra samples are silent transport padding only,
not timeline edits. This is a local Electron compatibility experiment, not a
cross-browser or seamless-performance claim; final evidence belongs in the
focused playback milestone report. Existing graph/admission/cache/worker limits
remain in force; there is one serial preview worker and bounded lookahead.

## v1 candidate editing extensions (release branch only)

The release candidate adds optional clip-local transitions, keyframe curves and
text sources through the existing validated command boundary and shared FFmpeg
compiler. This is an explicit review candidate extending schema 1 additively:
old projects retain their representation; older application builds reject new
fields instead of dropping them. Video dissolves require overlapping clips on
separate tracks and a covering lower peer. Same-track overlap, audio linking,
input/pixel/graph/worker limits and revision/atomic-save semantics remain in force.
No second compositor or implicit audio is introduced. Final acceptance belongs
in the v1 release report; existing playback risks are not relabeled as passed.
