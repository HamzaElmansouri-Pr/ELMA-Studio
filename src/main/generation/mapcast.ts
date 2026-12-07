import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, constants, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ProjectError } from '../../shared/project.ts';
import { toMapcastScene } from '../../shared/geographic.ts';
import { publishOutput } from './queue.ts';
import type { GenerationOutput, GenerationProvenance, GenerationRequest } from '../../shared/generation.ts';
import type { GenerationEngine } from './queue.ts';

// Pinned upstream release. The adapter never runs `npx mapcast@latest`: a moving package would
// make a saved recipe unreproducible and could change the scene schema under a saved project.
export const MAPCAST_VERSION = '0.1.1';
export const MAPCAST_INTEGRITY = 'sha1-03f8ca1ddfa2d3aea9ab3bc8b3327cfaef8f88a3';
const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

interface Found { available: boolean; binary: string | null; version: string | null; detail: string }

async function executable(path: string) {
  try { await access(path, constants.X_OK); return true; } catch { return false; }
}

// Detection is deliberately strict: an explicit ELMA_MAPCAST_BIN, or a pinned install under the
// ELMA data directory. A global `mapcast` on PATH is accepted only when it reports the pinned
// version, so an unrelated or newer global install cannot silently take over.
export async function detectMapcast(): Promise<Found> {
  const candidates: string[] = [];
  if (process.env.ELMA_MAPCAST_BIN) candidates.push(process.env.ELMA_MAPCAST_BIN);
  candidates.push(join(homedir(), '.local/share/elma/engines/mapcast/node_modules/.bin/mapcast'));
  for (const candidate of candidates) {
    if (!await executable(candidate)) continue;
    const version = await reportedVersion(candidate) ?? await packageVersion(candidate);
    if (version === MAPCAST_VERSION) return { available: true, binary: candidate, version, detail: `mapcast ${version} at ${candidate}` };
    return { available: false, binary: candidate, version, detail: `mapcast at ${candidate} reports ${version ?? 'no version'}; ${MAPCAST_VERSION} is required.` };
  }
  return { available: false, binary: null, version: null, detail: `mapcast ${MAPCAST_VERSION} is not installed. Set ELMA_MAPCAST_BIN or install the pinned release under ~/.local/share/elma/engines/mapcast.` };
}

function reportedVersion(binary: string): Promise<string | null> {
  return new Promise(resolve => {
    const child = spawn(binary, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', chunk => { out += String(chunk); });
    child.stderr.on('data', chunk => { out += String(chunk); });
    child.on('error', () => resolve(null));
    child.on('close', () => { const match = out.match(/\d+\.\d+\.\d+/); resolve(match ? match[0] : null); });
  });
}

// mapcast 0.1.1 has no --version flag: it prints usage and exits, so the flag alone cannot
// identify the install. The version is read from the package that owns the binary instead,
// following the .bin symlink to its real path.
async function packageVersion(binary: string): Promise<string | null> {
  try {
    const real = await realpath(binary);
    const manifest = JSON.parse(await readFile(join(dirname(real), '..', 'package.json'), 'utf8')) as { name?: string; version?: string };
    return manifest.name === 'mapcast' && typeof manifest.version === 'string' ? manifest.version : null;
  } catch { return null; }
}

export class MapcastEngine implements GenerationEngine {
  private directory: () => string;
  constructor(directory: () => string) { this.directory = directory; }

  async status() {
    const found = await detectMapcast();
    return { status: found.available ? 'available' as const : 'unavailable' as const, version: found.version, detail: found.detail };
  }

  async generate(request: GenerationRequest, signal: AbortSignal, onProgress: (phase: string, progress: number) => void) {
    if (request.engineId !== 'mapcast') throw new ProjectError('ENGINE_MISMATCH', 'This engine only renders map scenes.');
    const found = await detectMapcast();
    if (!found.available || !found.binary) throw new ProjectError('ENGINE_UNAVAILABLE', found.detail);
    const scene = request.parameters.scene;
    const still = request.parameters.previewAt !== null;
    const extension = still ? 'png' : 'mp4';
    const payload = JSON.stringify(toMapcastScene(scene));
    onProgress(still ? 'Rendering still frame' : 'Rendering frames', 5);
    let credit = '', bytes = 0, sha256 = '', probe: { width: number; height: number; duration: number; fps: string; frames: number } | null = null;
    const path = await publishOutput(this.directory(), request.text, async temporary => {
      credit = await this.run(found.binary!, temporary, payload, request.parameters.previewAt, signal, onProgress);
      // Validation runs on the private temporary file, before it is linked to a public name:
      // an oversized, corrupt or truncated render must never become visible.
      const info = await stat(temporary);
      if (info.size > MAX_OUTPUT_BYTES) throw new ProjectError('OUTPUT_TOO_LARGE', 'The rendered map exceeds the output size limit.');
      probe = await this.probe(temporary, still, signal);
      sha256 = await hashFile(temporary);
      bytes = info.size;
    }, extension);
    const output: GenerationOutput = still
      ? { path, bytes, kind: 'image', durationSeconds: 0, width: probe!.width, height: probe!.height }
      : { path, bytes, kind: 'video', durationSeconds: probe!.duration, width: probe!.width, height: probe!.height, fps: probe!.fps, frames: probe!.frames };
    const provenance: GenerationProvenance = {
      provider: 'local-generation', engineId: 'mapcast', engineVersion: MAPCAST_VERSION,
      model: `mapcast@${MAPCAST_VERSION}`, generatedAt: new Date().toISOString(),
      parameters: { preset: request.parameters.preset, aspect: scene.aspect, camera: scene.camera, basemap: scene.basemap, duration: scene.duration, fps: scene.fps, preview: still, scene: payload },
      inputs: [], outputSha256: sha256,
      recipe: `${still ? 'still' : 'video'} ${scene.aspect} ${scene.camera} ${scene.basemap} ${scene.duration}s@${scene.fps}fps`,
      attribution: credit.slice(0, 600), requiresNetwork: true,
    };
    return { output, provenance };
  }

  // mapcast prints its required credit line on stdout after a render; it is kept with the asset
  // because the licence for Sentinel-2 imagery requires the credit wherever the video is published.
  private run(binary: string, temporary: string, payload: string, at: number | null, signal: AbortSignal, onProgress: (phase: string, progress: number) => void) {
    return new Promise<string>((resolve, reject) => {
      const args = ['render', '-', '-o', temporary];
      if (at !== null) args.push('--at', String(at));
      const child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: true });
      let stderr = '', stdout = '', settled = false;
      const finish = (error?: Error) => {
        if (settled) return; settled = true;
        clearTimeout(timer); signal.removeEventListener('abort', abort);
        if (error) reject(error); else resolve(stdout);
      };
      const abort = () => {
        try { process.kill(-child.pid!, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
        setTimeout(() => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }, 2000).unref();
      };
      const timer = setTimeout(() => { abort(); finish(new ProjectError('ENGINE_TIMEOUT', 'The map render exceeded its time limit.')); }, TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      child.stdout.on('data', chunk => { stdout += String(chunk); });
      child.stderr.on('data', chunk => {
        stderr += String(chunk);
        const match = /rendering frame (\d+)\/(\d+)/.exec(stderr);
        if (match) onProgress('Rendering frames', Math.min(95, 5 + Math.round(90 * Number(match[1]) / Number(match[2]))));
      });
      child.on('error', error => finish(new ProjectError('ENGINE_FAILED', error.message)));
      child.on('close', code => {
        if (signal.aborted) return finish(new ProjectError('CANCELLED', 'The map render was cancelled.'));
        if (code !== 0) return finish(new ProjectError('ENGINE_FAILED', stderr.trim().slice(-800) || `mapcast exited with code ${code}.`));
        finish();
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(payload);
    });
  }

  private async probe(path: string, still: boolean, signal: AbortSignal) {
    const { runMediaProcess } = await import('../media-process.ts');
    const entries = still ? 'stream=codec_type,width,height' : 'stream=codec_type,width,height,nb_read_frames,avg_frame_rate:format=duration';
    // runMediaProcess bounds the probe with a timeout and terminates the child on abort, so a
    // cancelled job cannot leave an orphaned ffprobe behind.
    let raw: string;
    try {
      raw = await runMediaProcess('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', entries, '-of', 'json', path], signal, 60000);
    } catch (error) {
      if (error instanceof ProjectError && error.code === 'CANCELLED') throw error;
      throw new ProjectError('INVALID_OUTPUT', error instanceof Error ? error.message : 'ffprobe failed.');
    }
    const parsed = JSON.parse(raw) as { streams?: { codec_type?: string; width?: number; height?: number; nb_read_frames?: string; avg_frame_rate?: string }[]; format?: { duration?: string } };
    const video = parsed.streams?.find(stream => stream.codec_type === 'video');
    if (!video?.width || !video.height) throw new ProjectError('INVALID_OUTPUT', 'The rendered map has no video stream.');
    return {
      width: video.width, height: video.height,
      frames: video.nb_read_frames ? Number(video.nb_read_frames) : 0,
      fps: video.avg_frame_rate ?? '0/0',
      duration: Number(parsed.format?.duration ?? 0),
    };
  }
}

async function hashFile(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
