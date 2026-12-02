# Incremental implementation roadmap

Status: plan only, 2026-12-02. Only ELMA-001 is assigned now. Each later step requires its own task; this document authorizes no implementation. [Architecture](ARCHITECTURE.md) defines the contracts and [decisions](DECISIONS.md) constrain choices.

## ELMA-001 — Architecture and foundation audit

Deliver the six requested documentation files, source-backed candidate comparison, explicit decisions, environment inventory, core contracts, commercial license gates, and a branch/commit/PR for review. No application code, dependency installation, scaffold, media render, or upstream editor copy. Validate required files, local links, source references, contract completeness, and consistency. Do not merge the PR.

## ELMA-002 — Linux preview and integration feasibility spike

Before broad scaffolding, establish a supported Node LTS/Electron pairing and record exact versions without changing other local projects. Build only the smallest disposable experiment needed for this step: local FFmpeg invocation, probe, 720p still/range rendering, and Chromium playback. Use short self-generated media fixtures (color bars/timecode, moving geometry, and audio impulses); record source and proxy timestamps.

Validate a 60-second 1080p SDR edit with three video layers, narration/music/effects on four audio tracks, cuts, one static scaled overlay and fades. Measure ten representative seeks/edits after a warm run on the inspected Ryzen/16 GB machine with optional AI unloaded. Proposed gates: p95 paused preview-still latency <=1 second; a fresh 5-second 720p composite range <=5 seconds; completed-cache playback maintains 30 fps without audible discontinuities; output A/V offset <=1 output frame; combined ELMA/worker peak RSS <=4 GiB. Report cold startup, cache hit rate, CPU use, and disk separately. These are targets, not measured results.

Also test one VFR sample, a fractional 30000/1001 source/timeline case, audio-only input, missing media, cancellation, and absent GPU access. Compare selected preview frames/audio boundaries with native final output. If gates fail after one focused optimization pass, stop and revise ADR-001 using a pinned FreeCut-in-Electron comparison on the same fixtures. Do not expand into a general GPU renderer. Exit with measurements, codec findings, and a confirmed or revised decision.

## ELMA-003 — Minimal desktop and durable project shell

Create the smallest Electron/React/TypeScript scaffold on the verified versions. Provide one window, typed IPC, new/open/save project, JSON schema validation, explicit errors, and immutable media locators. Use built-in platform/process APIs where sufficient; add no authentication, server framework, database, AI, or installer automation beyond the assigned scope.

Exit: a minimal valid project round-trips, save ordering rejects stale writes, interrupted writes preserve a complete snapshot, future schemas are rejected safely, and the UI stays responsive during a probe. Focus tests on persistence and IPC contracts. This is a usable project shell, not a promised timeline editor yet.

## ELMA-004 — First end-to-end edit and real export

Import video/audio/stills with ffprobe metadata; show thumbnails and missing-source status. Implement one video and one audio track, add/move/trim/split/delete clips, explicit linked A/V references, playhead/snap, and bounded session undo/redo. Use the command boundary from the first mutation. Connect cached preview and native FFmpeg export with visible progress and cancellation.

Exit: create a 30–60 second documentary cut, undo a split, save/reopen, preview, and produce a playable local MP4 or explicitly available alternative. Verify frame count/duration, trim endpoints, A/V sync, no double audio, output metadata, no implicit overwrite, and original-file hashes unchanged. Use meaningful command fixtures and one end-to-end media fixture. This is the first working editor milestone; do not postpone export until after AI or graphics.

## ELMA-005 — Documentary multi-track MVP

Extend to at least three video and four audio tracks with track locks/enabled state, static transforms/opacity, still-image holds, narration/music gain, audio fades, source relinking, basic section markers/Scenes, and bounded proxy/cache management. Editing remains nonoverlapping within each track; cross-track compositing and audio mixing use the shared render plan. Add only features whose preview and export semantics are both supported.

Exit: assemble a 3–5 minute documentary sample with B-roll over narration, evidence stills and a music bed; save/reopen and export with deterministic timing and verified preview parity. Test linked edits, overlay ordering, gaps, fades, disabled tracks, stale preview rejection, cancellation cleanup, missing media, and memory/disk bounds. Measure a 30-minute metadata/timeline load without requiring a full 30-minute export. Wider effect catalogs, ripple/slip/multicam, HDR, and live GPU composition remain out of scope.

## ELMA-006 — Existing Remotion media reuse

First import already-rendered documentary motion media without a Remotion runtime dependency. If explicitly assigned, inspect and register a trusted external Remotion workspace, preserve its instructions/locks/entry points, and add thin wrappers around existing components only where necessary. Retain fonts, static asset paths, source attribution, and timing data. Add a cancellable local rendering worker and deterministic cache recipes; do not rebuild components in Motion Canvas.

Exit: reuse one existing technical graphic and one lower third, prove matching content/timing at selected frames, probe generated media and PNG-sequence alpha, then place them on the timeline and export. Failure/unavailability of the source workspace produces a clear relink/materialize state while ordinary editing still works. Embedded Player or redistribution is excluded until the specific Remotion license gate is resolved. Follow the source project's preview-approval workflow for its own production exports.

## ELMA-007 — Optional local AI edit proposals

Add optional Ollama availability/model detection and schema-bound EditingCommand proposals for a small set of already-supported operations. Show a dry-run diff and preview, require Apply, and keep a proposal as one undo step. Add an optional Python worker only if a concrete assigned transcription/analysis feature needs an existing library. Do not add an agent framework, raw project-file writes, cloud fallback, or a paid API requirement.

Exit: manual editing works with Ollama absent; malformed, stale, unsupported, and out-of-bounds proposals change nothing; accepted batches are atomic and undoable. Verify cancellation and resource limits alongside rendering. Record the chosen model's license and measured RAM/inference requirements; no model is selected on assumed GPU capacity.

## ELMA-008 — Personal Linux release and commercial readiness review

Package one Linux artifact after codec and offline runtime checks. Resolve binary provenance, notices, source obligations, asset/model rights, ELMA's distribution license, and any intended Remotion product embedding. Choose exact FFmpeg binaries and output support rather than bundling the host's GPL build by accident. Review Electron/Chromium codec/notice obligations and unsupported GPU behavior. No cloud infrastructure is needed.

Exit: install/run on a clean Mint-compatible environment, open a portable project, relink external media, edit and export offline, and verify package notices and crash-recovery behavior. A commercial release remains blocked until its applicable rights are resolved; personal functionality and documentation can progress independently.

## Verification and scope discipline

For each step, test only affected contracts and the relevant working workflow. Keep fixtures small, redistributable, and deterministic. Broaden testing only when a new failure or changed behavior justifies it. Record measurements rather than README claims, report unrelated failures, and preserve originals. Update architecture decisions when evidence changes the design, then commit/push the assigned step and return its requested short report. Do not implement later milestones as incidental cleanup.
