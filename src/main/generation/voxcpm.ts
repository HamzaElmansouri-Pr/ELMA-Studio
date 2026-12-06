import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, constants, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ProjectError } from '../../shared/project.ts';
import type { GenerationOutput, GenerationProvenance, GenerationRequest } from '../../shared/generation.ts';
import { publishOutput } from './queue.ts';
import type { GenerationEngine } from './queue.ts';

// Fixed, allowlisted interpreter locations. A user with a different install points
// ELMA_VOXCPM_PYTHON at it; nothing else in the app can name an executable.
const pythonCandidates = () => [
  process.env.ELMA_VOXCPM_PYTHON,
  join(homedir(), '.local/share/elma/engines/voxcpm/venv/bin/python'),
  join(homedir(), 'VoxCPM/.venv/bin/python'),
  join(homedir(), 'voxcpm/.venv/bin/python'),
].filter(Boolean) as string[];

const modelCandidates = () => [
  process.env.ELMA_VOXCPM_MODEL,
  join(homedir(), '.local/share/elma/models/VoxCPM2'),
].filter(Boolean) as string[];

const script = join(import.meta.dirname, '../../../scripts/voice/generate.py');
const TIMEOUT = 45 * 60 * 1000;

async function executable(path: string) {
  try { await access(path, constants.X_OK); return true; } catch { return false; }
}

async function directory(path: string) {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

async function sha256(path: string) {
  const hash = createHash('sha256');
  hash.update(await readFile(path));
  return hash.digest('hex');
}

export interface VoxcpmDetection {
  python: string | null;
  model: string | null;
  version: string | null;
  detail: string;
}

export async function detectVoxcpm(): Promise<VoxcpmDetection> {
  let python: string | null = null;
  for (const candidate of pythonCandidates()) if (await executable(candidate)) { python = candidate; break; }
  let model: string | null = null;
  for (const candidate of modelCandidates()) if (await directory(candidate)) { model = candidate; break; }
  let version: string | null = null;
  if (python) {
    try { version = (await readFile(join(python, '../../pyproject.toml'), 'utf8')).match(/^version\s*=\s*"([^"]+)"/m)?.[1] ?? null; } catch { version = null; }
  }
  const detail = !python ? 'VoxCPM2 interpreter not found. Set ELMA_VOXCPM_PYTHON to its venv python.'
    : !model ? 'VoxCPM2 weights not found. Set ELMA_VOXCPM_MODEL to the model directory.'
    : 'VoxCPM2 is available for local CPU narration.';
  return { python, model, version, detail };
}

export class VoxcpmEngine implements GenerationEngine {
  private output: () => string;
  constructor(output: () => string) { this.output = output; }

  async status() {
    const found = await detectVoxcpm();
    return { status: found.python && found.model ? 'available' as const : 'unavailable' as const, version: found.version, detail: found.detail };
  }

  async generate(request: GenerationRequest, signal: AbortSignal, onProgress: (phase: string, progress: number) => void) {
    const found = await detectVoxcpm();
    if (!found.python || !found.model) throw new ProjectError('ENGINE_UNAVAILABLE', found.detail);
    const inputs: GenerationProvenance['inputs'] = [];
    if (request.parameters.referenceAudio) {
      try {
        const info = await stat(request.parameters.referenceAudio);
        inputs.push({ path: request.parameters.referenceAudio, size: info.size, mtimeMs: info.mtimeMs });
      } catch { throw new ProjectError('MISSING_REFERENCE', 'The reference audio file is missing.'); }
    }
    const path = await publishOutput(this.output(), 'narration', temporary => this.run(found.python!, temporary, JSON.stringify({
      text: request.text, modelPath: found.model, cfg: request.parameters.cfg, timesteps: request.parameters.timesteps,
      seed: request.parameters.seed, normalize: request.parameters.normalize, referenceAudio: request.parameters.referenceAudio,
      outputPath: temporary,
    }), signal, onProgress));
    const info = await stat(path);
    const meta = await this.probe(path);
    const provenance: GenerationProvenance = {
      provider: 'local-generation', engineId: 'voxcpm2', engineVersion: found.version ?? 'unknown',
      model: found.model.split('/').slice(-3).join('/'),
      parameters: { preset: request.parameters.preset, cfg: request.parameters.cfg, timesteps: request.parameters.timesteps,
        seed: request.parameters.seed ?? 'random', normalize: request.parameters.normalize, text: request.text },
      generatedAt: new Date().toISOString(), inputs, outputSha256: await sha256(path),
      recipe: `voxcpm2 preset=${request.parameters.preset} cfg=${request.parameters.cfg} timesteps=${request.parameters.timesteps}`,
    };
    const output: GenerationOutput = { path, bytes: info.size, durationSeconds: meta.duration, sampleRate: meta.sampleRate, channels: meta.channels };
    return { output, provenance };
  }

  private run(python: string, temporary: string, payload: string, signal: AbortSignal, onProgress: (phase: string, progress: number) => void) {
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) { reject(new ProjectError('CANCELLED', 'Generation was cancelled.')); return; }
      const child = spawn(python, [script, temporary], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: true });
      let buffer = '', errors = '', failure: Error | null = null, killer: ReturnType<typeof setTimeout> | undefined;
      const stop = (error: Error) => {
        if (failure) return;
        failure = error;
        // The interpreter is its own process group, so the whole tree is terminated.
        try { process.kill(-child.pid!, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
        killer = setTimeout(() => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }, 2000);
      };
      const aborted = () => stop(new ProjectError('CANCELLED', 'Generation was cancelled.'));
      signal.addEventListener('abort', aborted, { once: true });
      const timer = setTimeout(() => stop(new ProjectError('GENERATION_TIMEOUT', 'Generation timed out.')), TIMEOUT);
      const clean = () => { clearTimeout(timer); clearTimeout(killer); signal.removeEventListener('abort', aborted); };
      child.stdout.on('data', chunk => {
        buffer += String(chunk);
        if (buffer.length > 1024 * 1024) { stop(new Error('Engine output exceeded its limit.')); return; }
        const lines = buffer.split('\n'); buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let event: { event?: string; phase?: string; progress?: number; message?: string; code?: string };
          try { event = JSON.parse(line); } catch { continue; }
          if (event.event === 'progress') onProgress(event.phase ?? 'Working', Number(event.progress ?? 0));
          else if (event.event === 'error') stop(new ProjectError(event.code ?? 'GENERATION_FAILED', event.message ?? 'Generation failed.'));
        }
      });
      child.stderr.on('data', chunk => { errors = (errors + String(chunk)).slice(-16384); });
      child.once('error', error => { clean(); reject(new ProjectError('ENGINE_UNAVAILABLE', `${python}: ${error.message}`)); });
      child.once('close', code => {
        clean();
        if (failure) reject(failure);
        else if (code !== 0) reject(new ProjectError('GENERATION_FAILED', errors.trim().split('\n').slice(-3).join(' ') || `Engine exited with ${code}.`));
        else resolve();
      });
      child.stdin.end(payload);
    });
  }

  private async probe(path: string) {
    const { runMediaProcess } = await import('../media-process.ts');
    const raw = JSON.parse(await runMediaProcess('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], new AbortController().signal, 60000));
    const audio = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
    if (!audio) throw new ProjectError('INVALID_OUTPUT', 'The engine produced no audio stream.');
    return { duration: Number(audio.duration ?? raw.format?.duration ?? 0), sampleRate: Number(audio.sample_rate ?? 0), channels: Number(audio.channels ?? 0) };
  }
}
