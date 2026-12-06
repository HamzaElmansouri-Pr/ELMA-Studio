# Local generation and Voice Studio

ELMA can generate documentary media with local engines and then use the result like any
other asset. Nothing here calls a paid API, downloads a model, or sends text off the
machine.

## Foundation

`src/shared/generation.ts` defines the contracts: engine identity and version,
availability, capabilities, resource requirements, a closed parameter schema, job state,
output metadata and provenance. `src/main/generation/queue.ts` holds one bounded queue
with at most one heavy job at a time, cooperative cancellation, process-tree termination,
retained-job bounds and atomic publication.

Publication never overwrites: the engine writes a private `.part` file, the queue links it
to a fresh name and fsyncs the directory, so a partially written or colliding output can
never appear under a final name.

Engines run as child processes of the main process. The renderer and project files can
never name an executable; the adapter holds the allowlisted interpreter path and passes a
typed JSON payload, so no user or model text reaches a shell.

## VoxCPM2 Voice Studio

The engine is detected from an existing installation, never installed by ELMA:

- interpreter: `ELMA_VOXCPM_PYTHON`, else a `.venv` beside `ELMA_VOXCPM_HOME`
- weights: `ELMA_VOXCPM_MODEL`, else the Hugging Face cache snapshot for `openbmb/VoxCPM2`

`scripts/voice/generate.py` is the only entry point. It loads the model, synthesises one
paragraph, writes 48 kHz mono PCM and reports progress on stderr as JSON lines.

Measured on this machine (AMD Ryzen 7 PRO 4750U, 16 threads, no NVIDIA GPU, CPU only):

| Stage | Time |
| --- | --- |
| Import `voxcpm` | 3.9 s |
| Load 4.58 GB weights | 43.1 s |
| Generate 3.68 s of audio | 79.0 s |

Output was 48 kHz mono, peak −0.9 dBFS, mean −14.7 dB. Generation is roughly 21× slower
than real time on this CPU, so the queue runs one job at a time and the UI reports
progress rather than pretending to be instant.

### Studio workflow

1. Type or paste narration; paragraphs are split on blank lines.
2. Choose a preset (documentary narrator, measured archive, close reading) and optionally
   override guidance, timesteps and seed.
3. Generate one paragraph, preview it, regenerate it, or accept it.
4. Accepted paragraphs are written as WAV files and imported into the Media Library with
   provenance.
5. Insert at an exact timeline frame through the ordinary `addClip` command, so the edit
   is revision-checked and undoable.

Regenerating always produces a new file; the previous output is never replaced. Reference
audio for cloning is opt-in per generation and must be material the user is entitled to
use.

## Provenance

Each generated asset records engine and version, model identifier, the exact parameters,
the generation timestamp, input file identities, the output SHA-256 and a human-readable
recipe. Large model data is never stored in project JSON.

## Limits

- One heavy job at a time; 32 retained job records.
- Text is capped at 4000 characters per paragraph.
- Cancellation terminates the engine process tree and publishes nothing.
- No automatic model download and no network inference.

## Verification

`tests/voice-acceptance.test.ts` runs against the real installed engine when
`ELMA_VOICE_ACCEPTANCE=1` is set, and skips otherwise. It covers detection, a real
paragraph generation with import and exact-frame insertion surviving reopen, and
cancellation leaving no published output.
