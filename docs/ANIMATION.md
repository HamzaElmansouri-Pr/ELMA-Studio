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

1. Pick a template; the panel opens with a valid starter scene.
2. Edit title, subtitle, style, aspect, duration and FPS, plus the template's own fields.
3. **Generate MP4** queues the render; progress and cancellation are shown inline.
4. **Import** adds the result to the media library with provenance.
5. **Insert at playhead** places it through the ordinary `addClip` command, so the edit is
   revision-checked and undoable.

Regeneration always publishes a new file; the previous output is never replaced.

## Safety

- Output is validated with `ffprobe` and hashed on the private temporary file before it is
  linked to a public name, so an invalid render is never visible.
- 512 MiB output cap, 15 minute timeout, 60 s maximum duration, 12 nodes, 24 edges, 8 series,
  8 events.
- Cancellation terminates the whole process group with `SIGTERM` then `SIGKILL`.
- One heavy job at a time, shared with the other engines.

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

`tests/animation-acceptance.test.ts` runs against the real engine when
`ELMA_ANIMATION_ACCEPTANCE=1` is set and skips otherwise. See
[TEST_REPORT.md](TEST_REPORT.md) for measured results.
