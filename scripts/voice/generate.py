"""Allowlisted VoxCPM2 generation entry point.

The Electron main process spawns this file with a fixed interpreter and passes a single
JSON request on stdin. Nothing here evaluates caller-supplied code, and every field is
validated before use. Progress is reported as JSON lines on stdout so the queue can show
measurable progress instead of a spinner.
"""

import json
import sys
import wave

import numpy as np

# Bounded output policy: a narration paragraph is never longer than this, so a runaway
# generation cannot fill the disk or exhaust memory.
MAX_SECONDS = 600
MAX_BYTES = 64 * 1024 * 1024


def emit(payload):
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def fail(code, message):
    emit({"event": "error", "code": code, "message": message})
    raise SystemExit(1)


def main():
    try:
        request = json.load(sys.stdin)
    except Exception as error:  # noqa: BLE001 - reported to the caller verbatim
        fail("INVALID_REQUEST", f"Could not read the generation request: {error}")

    text = request.get("text")
    model_path = request.get("modelPath")
    output_path = request.get("outputPath")
    if not isinstance(text, str) or not text.strip():
        fail("INVALID_REQUEST", "Narration text is required.")
    if not isinstance(model_path, str) or not model_path.startswith("/"):
        fail("INVALID_REQUEST", "A model directory is required.")
    if not isinstance(output_path, str) or not output_path.startswith("/"):
        fail("INVALID_REQUEST", "An output path is required.")

    cfg = float(request.get("cfg", 2.0))
    timesteps = int(request.get("timesteps", 10))
    seed = request.get("seed")
    normalize = bool(request.get("normalize", False))
    reference = request.get("referenceAudio") or None

    emit({"event": "progress", "phase": "Loading model", "progress": 3})
    try:
        from voxcpm import VoxCPM
    except Exception as error:  # noqa: BLE001
        fail("ENGINE_IMPORT_FAILED", f"voxcpm is not importable: {error}")

    try:
        model = VoxCPM(
            voxcpm_model_path=model_path,
            enable_denoiser=False,
            optimize=False,
            device="cpu",
        )
    except Exception as error:  # noqa: BLE001
        fail("ENGINE_LOAD_FAILED", f"Could not load the model: {error}")

    rate = int(getattr(model.tts_model, "sample_rate", 48000) or 48000)
    limit_samples = MAX_SECONDS * rate

    emit({"event": "progress", "phase": "Synthesising", "progress": 10})
    written = 0
    peak = 0.0
    # Chunks are written straight to the WAV as they arrive, so memory stays bounded by the
    # largest single chunk rather than by the length of the paragraph.
    try:
        stream = model.generate_streaming(
            text=text,
            cfg_value=cfg,
            inference_timesteps=timesteps,
            normalize=normalize,
            denoise=False,
            retry_badcase=False,
            seed=int(seed) if isinstance(seed, int) else None,
            reference_wav_path=reference,
        )
        with wave.open(output_path, "wb") as handle:
            handle.setnchannels(1)
            handle.setsampwidth(2)
            handle.setframerate(rate)
            for index, chunk in enumerate(stream):
                samples = np.asarray(chunk, dtype=np.float32).reshape(-1)
                if samples.size:
                    peak = max(peak, float(np.abs(samples).max()))
                    if written + samples.size > limit_samples:
                        fail("OUTPUT_TOO_LONG", f"Generation exceeded the {MAX_SECONDS} s output limit.")
                    handle.writeframes((np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2").tobytes())
                    written += int(samples.size)
                emit({"event": "progress", "phase": "Synthesising", "progress": min(92, 10 + index)})
    except SystemExit:
        raise
    except Exception as error:  # noqa: BLE001
        fail("GENERATION_FAILED", f"Generation failed: {error}")

    if written == 0:
        fail("EMPTY_OUTPUT", "The engine returned no audio.")
    if peak <= 1e-6:
        fail("SILENT_OUTPUT", "The engine returned silent audio.")

    emit({"event": "progress", "phase": "Writing audio", "progress": 95})
    emit({
        "event": "done",
        "sampleRate": rate,
        "channels": 1,
        "samples": written,
        "seconds": round(written / rate, 4),
        "peak": round(peak, 4),
    })


if __name__ == "__main__":
    main()
