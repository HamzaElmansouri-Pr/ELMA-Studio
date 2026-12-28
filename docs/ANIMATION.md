# Animation Studio

The Animation Studio renders documentary animations locally with
[Manim Community Edition](https://github.com/ManimCommunity/manim) and imports the result as
an ordinary ELMA asset. It reuses the generation queue, provenance and media-library path
built for the Voice and Geographic studios.

## Pinned upstream

| Item | Value |
| --- | --- |
| Package | `manim` (Manim Community Edition) |
| Version | `0.22.1` |
| Licence | MIT |
| Python | `>=3.11` (tested on 3.12.3) |
| Rendering | Cairo, CPU only |

ELMA never installs or upgrades Manim. Detection reports whatever the environment provides
and the version is recorded with every asset.

## Installation

```bash
python3 -m venv ~/.local/share/elma/engines/manim/.venv
~/.local/share/elma/engines/manim/.venv/bin/pip install manim==0.22.1
```

Then either rely on the default path or point ELMA at it:

```bash
export ELMA_MANIM_PYTHON=~/.local/share/elma/engines/manim/.venv/bin/python
```

LaTeX (`latex`, `dvisvgm`) is only needed by templates that typeset maths. The graph template
uses `MathTex`, so a missing LaTeX install fails that template with an explicit error rather
than silently degrading.

## Templates

Eight trusted templates ship in `scripts/animation/templates.py`:

architecture, flowchart, math-graph, statistics, timeline, comparison, neural-network, process.

A request names a template and carries validated labels, numbers and colours. It never carries
Python source, so no user or model text reaches the interpreter as code. The math template's
expression is restricted by schema to numbers, `x`, `+ - * / ( )` and `^`, and is evaluated by
a small `ast` walker rather than `eval`.

## Presets

Four documentary styles: minimal technical dark, clean educational light, cinematic
documentary, scientific presentation. Each is a palette plus a background, so templates stay
visually consistent instead of each inventing its own colours.

## Workflow

1. Open or create a project and choose **Animate**. Each template opens with an editable starter scene.
2. Edit title, subtitle, style, aspect, duration and FPS, plus the template's own fields.
3. **Generate MP4** queues the render; progress and cancellation are shown inline.
4. Move the playhead to an empty spot on the first unlocked video track. **Insert at playhead**
   imports the render and places it with the revision-checked, undoable `addClip` command.
   A new timeline gets default tracks automatically. Undo leaves the render in the library.
5. To keep the render in the library without placing it, choose **Import** instead.

Regeneration always publishes a new file; the previous output is never replaced.

## Safety

- Output is validated with `ffprobe` and hashed on the private temporary file before it is
  linked to a public name, so an invalid render is never visible.
- 512 MiB output cap, 15 minute timeout, 60 s maximum duration, 12 nodes, 24 edges, 8 series,
  8 events.
- Cancellation terminates the whole process group with `SIGTERM` then `SIGKILL`.
- One heavy job at a time, shared with the other engines.

### Equation handling

The `equation` field is restricted arithmetic, never LaTeX. It accepts only numbers, `x`, `y`,
`t`, `n`, `+ - * / ( ) ^`, spaces and at most one `=`. The renderer parses that grammar and
**generates** the LaTeX itself, so `\input`, `\write18`, `\catcode`, macro definitions and
`\usepackage` cannot reach TeX at all. The generated string is checked against a whitelist of
the only commands this module emits (`\frac`, `\cdot`, `\left`, `\right`) before it is used.

### Expression bounds

`compile_expression` rejects an expression with more than 64 AST nodes or nesting deeper than
16, and bounds numeric literals, bases and exponents to a magnitude of 1e6 and an exponent of
8. Undefined points — division by zero, overflow, non-finite results — return `NaN` so the
graph shows a gap instead of aborting the render. `eval()` is never used.

### Scratch cleanup

The renderer creates its working directory under `ELMA_MANIM_TMPDIR` with the run id in the
name, and removes it in a `finally` block, on `SIGTERM`, and at interpreter exit. A `SIGKILL`
cannot run cleanup, so the parent sweeps only directories matching `elma-manim-<runId>-` inside
its own work root. Nothing outside that root is ever touched.

### Detection bounds

Version detection is capped at 10 s with `SIGKILL` on timeout and 4 KiB of captured output, so
a broken interpreter cannot hang detection or grow memory without bound.

## Typography

English and French render reliably. Arabic and Darija are **not** verified: Manim's text
layout depends on Pango and the available fonts, and no Arabic shaping test has been run, so
the studio makes no Arabic support claim. Complex-script labels fall back to whatever the host
font stack provides and may render incorrectly.

## Limits

- CPU only; no GPU path was tested.
- Manim, LaTeX and the venv are operator-installed.
- Templates are fixed compositions, not a general animation editor.
- No music, depth estimation or advanced video generation.

## Verification

After `npm run build`, run `npm run test:animation-desktop` with a display and local Manim
to check rendering, automatic import, insertion, default playback and undo in Electron.

`tests/animation-acceptance.test.ts` runs against the real engine when
`ELMA_ANIMATION_ACCEPTANCE=1` is set and skips otherwise. See
[TEST_REPORT.md](TEST_REPORT.md) for measured results.
