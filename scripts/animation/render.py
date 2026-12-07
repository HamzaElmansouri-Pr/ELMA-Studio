"""ELMA Animation Studio renderer.

Reads one JSON payload from stdin, renders a trusted template with Manim and writes an MP4 to
the requested path. Progress is reported on stderr as JSON lines so the Electron main process
can show it without parsing Manim's own output.

No user or model supplied Python is ever executed: the payload names a template from
TEMPLATES and carries only validated labels, numbers and colours.
"""

import json
import os
import shutil
import sys
import tempfile
import traceback

SIZES = {
    "16:9": (1920, 1080),
    "9:16": (1080, 1920),
    "1:1": (1080, 1080),
    "4:5": (1080, 1350),
}


def emit(event, **fields):
    payload = {"event": event}
    payload.update(fields)
    sys.stderr.write(json.dumps(payload) + "\n")
    sys.stderr.flush()


def fail(code, message):
    emit("error", code=code, message=message)
    sys.exit(2)


def main():
    try:
        payload = json.loads(sys.stdin.read())
    except Exception:
        fail("INVALID_PAYLOAD", "The renderer received malformed JSON.")

    template = payload.get("template")
    data = payload.get("scene") or {}
    output_path = payload.get("outputPath")
    if not output_path:
        fail("MISSING_OUTPUT", "An output path is required.")

    try:
        import manim
        from manim import Scene, config
    except Exception as error:  # pragma: no cover - depends on the host install
        fail("MANIM_MISSING", "Manim is not importable: %s" % error)

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from templates import TEMPLATES, palette_for, title_block

    build = TEMPLATES.get(template)
    if build is None:
        fail("UNKNOWN_TEMPLATE", "Unknown template: %s" % template)

    width, height = SIZES.get(data.get("aspect", "16:9"), SIZES["16:9"])
    palette = palette_for(data.get("preset", "minimal-dark"), data.get("background"))
    duration = float(data.get("duration", 8))
    media_dir = tempfile.mkdtemp(prefix="elma-manim-")

    config.media_dir = media_dir
    config.pixel_width = width
    config.pixel_height = height
    config.frame_rate = int(data.get("fps", 30))
    config.background_color = palette["bg"]
    config.format = "mp4"
    config.disable_caching = True
    config.progress_bar = "none"
    config.verbosity = "ERROR"
    config.save_last_frame = False

    class Generated(Scene):
        def construct(self):
            heading = title_block(self, data, palette)
            if heading is not None:
                self.play(FadeInSafe(heading), run_time=0.6)
            animations = build(self, data, palette)
            if not animations:
                return
            budget = max(0.4, (duration - 0.6) / max(1, len(animations)))
            for animation in animations:
                self.play(animation, run_time=budget)
            remaining = duration - self.renderer.time
            if remaining > 0:
                self.wait(remaining)

    emit("start", template=template, width=width, height=height, fps=config.frame_rate)
    try:
        scene = Generated()
        scene.render()
    except Exception as error:
        fail("RENDER_FAILED", "%s: %s" % (type(error).__name__, error))

    produced = None
    for root, _dirs, files in os.walk(media_dir):
        for name in files:
            if name.endswith(".mp4"):
                produced = os.path.join(root, name)
                break
        if produced:
            break
    if not produced:
        shutil.rmtree(media_dir, ignore_errors=True)
        fail("NO_OUTPUT", "Manim finished without producing a video.")

    shutil.copyfile(produced, output_path)
    shutil.rmtree(media_dir, ignore_errors=True)
    emit("done", bytes=os.path.getsize(output_path), manim=getattr(manim, "__version__", "unknown"))
    return 0


def FadeInSafe(mobject):
    from manim import FadeIn
    return FadeIn(mobject)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        sys.exit(3)
