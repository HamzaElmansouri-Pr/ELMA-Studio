import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, constants, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectError } from '../../shared/project.ts';
import { publishOutput } from './queue.ts';
import type { GenerationOutput, GenerationProvenance, GenerationRequest } from '../../shared/generation.ts';
import type { GenerationEngine } from './queue.ts';

// Pinned upstream release. Manim is never installed or upgraded by ELMA: a moving version would
// make a saved recipe unreproducible, so detection reports whatever the environment provides and
// the version is recorded with every asset.
export const MANIM_MIN_VERSION = '0.19.0';
export const MANIM_MAX_BYTES = 512 * 1024 * 1024;
export const MANIM_TIMEOUT_MS = 15 * 60 * 1000;

const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'animation', 'render.py');

async function executable(path: string) {
  try { await access(path, constants.X_OK); return true; } catch { return false; }
}

function interpreterCandidates() {
  const configured = process.env.ELMA_MANIM_PYTHON;
  return [
    configured,
    join(homedir(), '.local/share/elma/engines/manim/.venv/bin/python'),
    join(homedir(), '.local/share/elma/engines/manim/venv/bin/python'),
  ].filter(Boolean) as string[];
}

function probeVersion(python: string): Promise<string | null> {
  return new Promise(resolve => {
    const child = spawn(python, ['-c', 'import manim; print(manim.__version__)'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', chunk => { out += String(chunk); });
    child.on('error', () => resolve(null));
    child.on('close', code => { const match = /(\d+\.\d+\.\d+)/.exec(out); resolve(code === 0 && match ? match[1] : null); });
  });
}

export interface ManimDetection {
  available: boolean; python: string | null; version: string | null; detail: string;
}

export async function detectManim(): Promise<ManimDetection> {
  for (const candidate of interpreterCandidates()) {
    if (!await executable(candidate)) continue;
    const version = await probeVersion(candidate);
    if (version) return { available: true, python: candidate, version, detail: `Manim ${version} via ${candidate}` };
  }
  const onPath = await probeVersion('python3');
  if (onPath) return { available: true, python: 'python3', version: onPath, detail: `Manim ${onPath} via python3 on PATH` };
  return {
    available: false, python: null, version: null,
    detail: 'Manim is not installed. Set ELMA_MANIM_PYTHON or create ~/.local/share/elma/engines/manim/.venv.',
  };
}

async function hashFile(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export class ManimEngine implements GenerationEngine {
  private directory: () => string;
  constructor(directory: () => string) { this.directory = directory; }

  async status() {
    const found = await detectManim();
    return { status: found.available ? 'available' as const : 'unavailable' as const, version: found.version, detail: found.detail };
  }

  async generate(request: GenerationRequest, signal: AbortSignal, onProgress: (phase: string, progress: number) => void) {
    if (request.engineId !== 'manim') throw new ProjectError('ENGINE_MISMATCH', 'This engine only renders animations.');
    const found = await detectManim();
    if (!found.available || !found.python) throw new ProjectError('ENGINE_UNAVAILABLE', found.detail);
    const { template, scene } = request.parameters;
    const payload = JSON.stringify({ template, scene, outputPath: '' });
    onProgress('Rendering animation', 5);

    let bytes = 0, sha256 = '', probe: { width: number; height: number; duration: number; fps: string; frames: number } | null = null;
    const path = await publishOutput(this.directory(), request.text, async temporary => {
      // The renderer needs the real output path inside the payload, so it is filled per attempt.
      await this.run(found.python!, temporary, JSON.stringify({ template, scene, outputPath: temporary }), signal, onProgress);
      // Validation runs on the private temporary file, before it is linked to a public name.
      const info = await stat(temporary);
      if (info.size > MANIM_MAX_BYTES) throw new ProjectError('OUTPUT_TOO_LARGE', 'The rendered animation exceeds the output size limit.');
      probe = await this.probe(temporary, signal);
      sha256 = await hashFile(temporary);
      bytes = info.size;
    }, 'mp4');

    const output: GenerationOutput = {
      path, bytes, kind: 'video', durationSeconds: probe!.duration,
      width: probe!.width, height: probe!.height, fps: probe!.fps, frames: probe!.frames,
    };
    const provenance: GenerationProvenance = {
      provider: 'local-generation', engineId: 'manim', engineVersion: found.version ?? 'unknown',
      model: `manim@${found.version ?? 'unknown'}`, generatedAt: new Date().toISOString(),
      parameters: {
        template, preset: scene.preset, aspect: scene.aspect, duration: scene.duration,
        fps: scene.fps, title: scene.title, recipe: payload,
      },
      inputs: [], outputSha256: sha256,
      recipe: `manim ${template} ${scene.aspect} ${scene.duration}s@${scene.fps}fps preset=${scene.preset}`,
      requiresNetwork: false,
    };
    return { output, provenance };
  }

  private run(python: string, temporary: string, payload: string, signal: AbortSignal, onProgress: (phase: string, progress: number) => void) {
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) { reject(new ProjectError('CANCELLED', 'The animation render was cancelled.')); return; }
      const child = spawn(python, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: true });
      let stderr = '', settled = false;
      const finish = (error?: Error) => {
        if (settled) return; settled = true;
        clearTimeout(timer); signal.removeEventListener('abort', abort);
        if (error) reject(error); else resolve();
      };
      const abort = () => {
        try { process.kill(-child.pid!, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
        setTimeout(() => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }, 2000).unref();
      };
      const timer = setTimeout(() => { abort(); finish(new ProjectError('ENGINE_TIMEOUT', 'The animation render exceeded its time limit.')); }, MANIM_TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      child.stderr.on('data', chunk => {
        stderr = (stderr + String(chunk)).slice(-16384);
        if (/Rendering frames|Animation \d+/.test(stderr)) onProgress('Rendering animation', 60);
      });
      child.on('error', error => finish(new ProjectError('ENGINE_FAILED', error.message)));
      child.on('close', code => {
        if (signal.aborted) return finish(new ProjectError('CANCELLED', 'The animation render was cancelled.'));
        if (code !== 0) {
          const reported = /"message":\s*"([^"]+)"/.exec(stderr);
          return finish(new ProjectError('ENGINE_FAILED', reported ? reported[1] : stderr.trim().slice(-800) || `Manim exited with code ${code}.`));
        }
        onProgress('Validating output', 90);
        finish();
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(payload);
    });
  }

  private async probe(path: string, signal: AbortSignal) {
    const { runMediaProcess } = await import('../media-process.ts');
    let raw: string;
    try {
      raw = await runMediaProcess('ffprobe', ['-v', 'error', '-count_frames', '-show_entries',
        'stream=codec_type,width,height,nb_read_frames,avg_frame_rate:format=duration', '-of', 'json', path], signal, 60000);
    } catch (error) {
      if (error instanceof ProjectError && error.code === 'CANCELLED') throw error;
      throw new ProjectError('INVALID_OUTPUT', error instanceof Error ? error.message : 'ffprobe failed.');
    }
    const parsed = JSON.parse(raw) as { streams?: { codec_type?: string; width?: number; height?: number; nb_read_frames?: string; avg_frame_rate?: string }[]; format?: { duration?: string } };
    const video = parsed.streams?.find(stream => stream.codec_type === 'video');
    if (!video?.width || !video.height) throw new ProjectError('INVALID_OUTPUT', 'The rendered animation has no video stream.');
    return {
      width: video.width, height: video.height,
      duration: Number(parsed.format?.duration ?? 0),
      fps: video.avg_frame_rate ?? '0/1',
      frames: Number(video.nb_read_frames ?? 0),
    };
  }
}
