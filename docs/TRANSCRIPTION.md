# Workstream A — local transcription and transcript editing

Status: implemented on `feat/intelligent-production`. Unit/contract tests pass.
End-to-end transcription with a real speech model is **not yet verified** on this
host: no Whisper model is installed and downloading one was not authorised.

## What it does

1. Choose a video or audio asset already imported into the project.
2. Pick a language: English, French, Arabic or Moroccan Darija.
3. `Transcribe locally` extracts 16 kHz mono PCM with FFmpeg, runs the local
   whisper.cpp CLI, and stores the result as a project transcript.
4. The transcript panel lists segments with timestamps; clicking a timestamp
   seeks the timeline. Clicking a segment's text opens an inline editor.
5. `Generate subtitles` converts the transcript into ordinary text clips on the
   existing titles track, so they are editable, undoable and exported like any
   other subtitle.
6. `Export SRT` / `Export VTT` write the transcript to disk.
7. `Suggested cuts` lists pauses and filler words. They are advisory only; the
   user applies them with normal timeline edits.

Nothing leaves the machine. There is no network call in this path.

## Architecture

- `src/shared/transcript.ts` — schema, SRT/VTT serialisation, cue generation,
  cut suggestions, search. Pure functions, no I/O.
- `src/shared/project.ts` — optional `transcripts` map keyed by transcript ID.
  Absent in legacy projects and omitted again when the last transcript is
  deleted, so old files round-trip byte-identically.
- `src/domain/commands.ts` — `addTranscript`, `updateTranscriptSegment`,
  `deleteTranscript`. All validation, revision checks and undo go through the
  existing command pipeline.
- `src/main/projects.ts` — history entries now carry transcripts alongside
  timelines and assets. Before this change `applyCommand` committed only
  timelines, so transcript edits were silently dropped.
- `src/main/transcribe.ts` — tool detection, FFmpeg extraction, a `prlimit`
  bounded whisper.cpp child process with `SIGTERM`/`SIGKILL` cancellation, and
  parsing of whisper.cpp `-oj` output.
- `src/renderer/transcript.tsx` — the panel; `workspace.tsx` mounts it as an
  extra grid column behind a `Transcript` toolbar toggle.

## Limits

- 5000 segments per transcript, 400 words per segment, 512 generated cues.
- One transcription job at a time; a second start is rejected with
  `TRANSCRIPTION_BUSY`.
- The worker is capped at 4 GiB address space and a timeout derived from audio
  duration (2 minutes minimum, 2 hours maximum).
- Darija has no Whisper token. It is transcribed through Arabic and must be
  corrected by hand; the UI states this.
- No word-level timestamps are requested from the model, so `words` is optional
  and currently unpopulated. Filler detection falls back to proportional
  distribution inside a segment, which is approximate.

## Setup

```bash
# whisper.cpp CLI on PATH, or point ELMA_WHISPER_BIN at the binary
export ELMA_WHISPER_BIN=/path/to/whisper-cli
# a ggml model, or point ELMA_WHISPER_MODEL at the file
export ELMA_WHISPER_MODEL=~/.local/share/elma/models/ggml-base.bin
```

Models are also discovered in `~/.local/share/elma/models` and
`~/.cache/whisper.cpp`. The panel reports exactly what was found, including the
model size, before anything runs.

## Verification

`tests/transcript.test.ts` (5 tests, all passing) covers:

- whisper.cpp JSON offsets becoming exact rational times, with empty and
  zero-length entries dropped and malformed payloads rejected;
- frame-aligned, ordered, non-overlapping cue generation, the 512-cue cap, and an
  SRT round trip that preserves content within one frame;
- pause and filler suggestions without mutating the transcript, plus search;
- command validation (`MISSING_ASSET`, `MISSING_TRANSCRIPT`, `INVALID_SEGMENT`,
  `STALE_REVISION`), undo/redo, save/reopen and legacy-project compatibility;
- generated subtitle clips satisfying the existing text-clip contract and
  undoing as a single action.

Not verified: a real model producing a real transcript, and the panel driven
through the GUI. Both are deferred to the consolidated acceptance pass.
