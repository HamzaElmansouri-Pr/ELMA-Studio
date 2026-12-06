# Shorts factory

The Shorts workspace turns a transcribed timeline into vertical deliverables without
touching the source media. Everything below is deterministic and local: no model, no
network call and no paid service is involved.

## Workflow

1. Open the **Shorts** panel from the workspace toolbar.
2. Pick a transcript and a target format, then choose an aspect ratio.
3. **Discover Shorts** produces candidate cards with a time range, score, per-criterion
   breakdown, reason and title.
4. Adjust any candidate: exact start frame, frame count, crop offset, scale, layout
   preset and caption preset. Approve the ones you want.
5. **Save Shorts** stores the selection in the project as an undoable `saveShort`
   command, so it survives save and reopen.
6. **Choose folder**, set a filename prefix and **Export N approved** to queue the batch.

## Discovery

`discoverShorts(transcript, fps, formatId, limit)` scores every window that fits the
chosen format on four criteria worth 25 points each — hook, completeness, density and
boundary — for a total of 0–100. Ties break on start time, so the same transcript always
yields the same candidates. A format longer than the material, or a limit of zero,
returns no candidates rather than a padded one.

Formats: `short-15-30`, `short-30-60`, `short-60-90`. Aspects: `9:16`, `1:1`, `4:5`.

## Time mapping

Candidates are expressed in **timeline** frames. `deriveShort` composes the timeline
range into a standalone project: clips are clipped to the range, source in-points are
advanced by the trimmed amount, and linked audio is carried once. A Short cut from an
edited multi-track timeline therefore represents the composed result rather than the raw
source, and audio is never duplicated.

## Captions

Five presets ship: clean documentary, bold highlighted, minimal educational, high
contrast and creator custom. Each maps onto fields the existing drawtext compiler already
supports, so preview and export cannot diverge. Text is wrapped greedily at a bounded
character count (the renderer has no text metrics), capped at four lines, and clipped to
the Short's frame range. Word-level highlighting is deliberately absent: it would require
verified per-word timestamps, and fabricating karaoke timing is not acceptable. Complex
scripts fall back to plain caption text.

## Suggestions

`suggestShortEdits` returns reversible proposals — trim leading silence, trim trailing
silence, better hook start, incomplete ending, zoom and highlight. Each carries a patch
the user can preview and apply; applying it is an ordinary undoable edit. No random sound
effects, transitions or generated copy are produced.

## Batch export

`ShortsExportService` renders approved edits to H.264/AAC MP4 at the Short's exact frame
boundaries, with at most two jobs running at once. Each job reports progress and can be
cancelled. Output is written to a temporary file and published atomically, existing files
are never overwritten, temporary files are bounded, and the source fingerprint and project
revision are checked before rendering. Rendering is range-bounded, so unrelated clips
elsewhere on the timeline do not block a Short.

## Limits

Preview plans stay within the existing 32-input preview bound and exports within the
64-input export bound. A Short that would exceed them fails with an explicit error rather
than degrading silently.

## Verification

See [TEST_REPORT.md](TEST_REPORT.md) for the current unit and acceptance results, and
[TRANSCRIPTION.md](TRANSCRIPTION.md) for the transcript fixture used by the Shorts
acceptance run.
