# Historical Photo Studio

Turns a still archival photograph into a cinematic clip using FFmpeg only. No model, no GPU,
no network. The source image is read and never modified.

## Modes

**2D camera move** — `zoompan` evaluates zoom and focus per output frame, so motion is
frame-exact and identical on every run. The canvas is first normalised to the output aspect
with `force_original_aspect_ratio`, which is what prevents stretching when the source aspect
differs. `crop` fills the frame and loses edges; `black` and `blur` keep every pixel and pad.

**2.5D parallax** — the still is split into two branches. The background moves by
`1 - strength` and the foreground by `1 + strength`, then the foreground is composited over
the background through a depth map used as alpha. Without a supplied map a radial fallback is
generated with `geq`, which is a documented approximation, not a 3D reconstruction.

An external depth map is FFmpeg input 1 (`[1:v]`), because input 0 is always the photograph.
It is scaled to the output size and converted to 8-bit gray, and `invertDepth` negates it so a
map that stores near as white can be flipped. The map must match the source dimensions
exactly; a mismatch is refused before any frame is rendered.

**AI depth** — not implemented. Depth Anything V2 is not installed and no weights were
downloaded.

## Camera model

`cameraAt()` in `src/shared/historical.ts` is the single source of truth for motion; the
renderer and the tests both call it, so a preview frame and the exported frame cannot
disagree. Zoom is clamped to 1–4. Panning needs headroom, so a pan preset sits above 1.

Easings: `linear`, `ease-in`, `ease-out`, `ease-in-out` (smoothstep).

## Presets

| Preset | Movement |
| --- | --- |
| Slow archival push-in | 1.00 → 1.22, centred |
| Left-to-right investigation pan | 1.18 constant, focus 0.18 → 0.82 |
| Portrait focus | 1.05 → 1.30 on a raised focus point, blurred edges |
| Historical landscape reveal | 1.35 → 1.00 pull-back |
| Gentle parallax depth movement | 1.10 → 1.20 with 0.35 separation |
| Vertical documentary / Shorts | 9:16, 1.05 → 1.25 |

Every preset is a starting point the creator edits.

## Validation

`validateHistoricalScene` refuses zoom outside 1–4 and refuses a source that would need more
than 2× upscaling for the requested aspect and zoom. The adapter also rejects a source above
40 MP, a depth map whose dimensions differ from the source, and any render whose frame count
does not match the requested count exactly.

## Output

H.264, `yuv420p`, CRF 18, no audio track, `-frames:v` pinned to the exact frame count. The
file is validated with `ffprobe` and hashed on the private temporary file before it is linked
to a public name, so an invalid render is never visible. 512 MiB cap, 10 minute timeout.

## Provenance

Engine and version, mode, preset, aspect, duration, fps, background, zoom range, easing,
parallax strength, depth-map reference or `radial-fallback`, source path, size and mtime,
output SHA-256 and the full recipe. `requiresNetwork` is always `false`. When a depth map is
supplied it is recorded as a second input with its own path, size and mtime, so both inputs of
a parallax render are identifiable after the fact.

## Authenticity

The studio animates the camera; it does not alter what the photograph depicts. It does not
invent people, objects or events, and it does not replace the archival original. Attribution
supplied with the source is preserved in the asset record.

## Verification

- `tests/historical.test.ts` — camera maths, filter graph, presets, validation (unit).
- `tests/historical-depth.test.ts` — real FFmpeg render from a source plus a same-resolution
  grayscale depth map: 1920×1080 H.264, exact frame count, inversion changes the pixels,
  the external map differs from the radial fallback, both inputs keep their size and mtime,
  and a mismatched map is refused with nothing published. Gated by
  `ELMA_HISTORICAL_ACCEPTANCE=1`.
- `tests/historical-acceptance.test.ts` — the three-scene acceptance (push-in, pan, parallax).
- `scripts/historical-desktop-smoke.mjs` — Electron GUI acceptance: import, preset and mode
  change, zoom and focus sliders, preview scrub, invalid value reported, cancellation through
  the UI, real render, import, insert at the playhead, save, reopen, and a missing source that
  fails without taking the renderer down.

## Limits

- No AI depth estimation; the parallax fallback is radial, not semantic.
- CPU only; a 10 s 1080p parallax render takes about 19 s on the test workstation.
- No stabilisation or restoration of the source image.
- Arabic and other complex-script overlays are not part of this studio.
