import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ProjectError } from '../shared/project.ts';
import { TranscriptSchema } from '../shared/transcript.ts';
import type { Segment, Transcript, TranscriptionJob, TranscriptionStatus } from '../shared/transcript.ts';
import { time } from '../shared/time.ts';
import { runMediaProcess } from './media-process.ts';
import { sourceIdentity } from './media.ts';

export interface TranscriptionRequest { assetId: string; path: string; language: string; model?: string }

const binaries = ['whisper-cli', 'whisper-cpp', 'main'];
const modelDirs = () => [process.env.ELMA_WHISPER_MODEL_DIR, join(homedir(), '.local/share/elma/models'), join(homedir(), '.cache/whisper.cpp')].filter(Boolean) as string[];

async function executable(path: string) {
  try { await access(path, constants.X_OK); return true; } catch { return false; }
}
async function onPath(name: string) {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (!dir) continue;
    const candidate = join(dir, name);
    if (await executable(candidate)) return candidate;
  }
  return null;
}

export async function detectTranscription(): Promise<TranscriptionStatus> {
  let binary: string | null = null;
  const configured = process.env.ELMA_WHISPER_BIN;
  if (configured && await executable(configured)) binary = configured;
  if (!binary) for (const name of binaries) { binary = await onPath(name); if (binary) break; }
  let model: string | null = null, modelBytes: number | null = null;
  const explicit = process.env.ELMA_WHISPER_MODEL;
  if (explicit) { try { const info = await stat(explicit); model = explicit; modelBytes = info.size; } catch { model = null; } }
  if (!model) for (const dir of modelDirs()) {
    for (const name of ['ggml-base.bin', 'ggml-small.bin', 'ggml-tiny.bin', 'ggml-medium.bin', 'ggml-large-v3.bin']) {
      const candidate = join(dir, name);
      try { const info = await stat(candidate); model = candidate; modelBytes = info.size; break; } catch { /* keep looking */ }
    }
    if (model) break;
  }
  const available = Boolean(binary && model);
  const detail = available ? `${basename(binary!)} · ${basename(model!)} (${Math.round(modelBytes! / 1048576)} MiB)`
    : !binary ? 'whisper.cpp CLI not found. Set ELMA_WHISPER_BIN or install whisper-cli on PATH.'
    : 'No Whisper model found. Set ELMA_WHISPER_MODEL or place a ggml model in ~/.local/share/elma/models.';
  return { available, binary, model, modelBytes, detail };
}

// whisper.cpp `-oj` output: transcription[].offsets are integer milliseconds.
export function parseWhisperJson(value: unknown, model: string, language: string, source: { size: number; mtimeMs: number }, assetId: string = randomUUID()): Transcript {
  const root = value as { transcription?: unknown; result?: { language?: unknown } };
  if (!root || !Array.isArray(root.transcription)) throw new ProjectError('INVALID_TRANSCRIPT', 'Whisper output has no transcription array.');
  const segments: Segment[] = [];
  for (const entry of root.transcription) {
    const item = entry as { offsets?: { from?: unknown; to?: unknown }; text?: unknown };
    const from = item.offsets?.from, to = item.offsets?.to;
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to)) continue;
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text || to <= from) continue;
    segments.push({ id: randomUUID(), start: time(Math.round(from), 1000), duration: time(Math.round(to - from), 1000), text: text.slice(0, 4000) });
    if (segments.length === 5000) break;
  }
  const detected = typeof root.result?.language === 'string' ? root.result.language : language;
  return TranscriptSchema.parse({ id: randomUUID(), assetId, language: detected.slice(0, 16), model: model.slice(0, 120),
    createdAt: new Date().toISOString(), source, segments });
}

export class TranscriptionService {
  private job: TranscriptionJob | null = null;
  private controller: AbortController | null = null;
  private settled: Promise<void> = Promise.resolve();

  status(): TranscriptionJob | null { return this.job; }

  async start(request: TranscriptionRequest, onTranscript: (transcript: Transcript) => Promise<void>): Promise<TranscriptionJob> {
    if (this.job?.status === 'running') throw new ProjectError('TRANSCRIPTION_BUSY', 'A transcription is already running.');
    const tools = await detectTranscription();
    if (!tools.available || !tools.binary || !tools.model) throw new ProjectError('TRANSCRIPTION_UNAVAILABLE', tools.detail);
    const controller = new AbortController();
    this.controller = controller;
    const job: TranscriptionJob = { id: randomUUID(), assetId: request.assetId, status: 'running', phase: 'Preparing audio', progress: 0, transcript: null, error: null, elapsedMs: 0 };
    this.job = job;
    const began = Date.now();
    this.settled = this.run(job, request, tools.binary, tools.model, controller.signal, onTranscript)
      .catch(error => { if (job.status === 'running') { job.status = controller.signal.aborted ? 'cancelled' : 'failed'; job.error = error instanceof Error ? error.message : String(error); job.phase = job.status === 'cancelled' ? 'Cancelled' : 'Failed'; } })
      .finally(() => { job.elapsedMs = Date.now() - began; this.controller = null; });
    return job;
  }

  cancel(): boolean {
    if (!this.controller || this.job?.status !== 'running') return false;
    this.controller.abort();
    return true;
  }

  async dispose() { this.cancel(); await this.settled; }

  private async run(job: TranscriptionJob, request: TranscriptionRequest, binary: string, model: string, signal: AbortSignal, onTranscript: (transcript: Transcript) => Promise<void>) {
    const directory = await mkdtemp(join(tmpdir(), 'elma-asr-'));
    try {
      const identity = await sourceIdentity(request.path);
      const wav = join(directory, 'audio.wav');
      job.phase = 'Extracting audio';
      await runMediaProcess('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file',
        '-i', request.path, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', wav], signal, 600000);
      if (signal.aborted) throw new ProjectError('CANCELLED', 'Transcription was cancelled.');
      const info = await stat(wav);
      const seconds = Math.max(1, (info.size - 44) / 32000);
      job.phase = 'Transcribing'; job.progress = 5;
      const output = join(directory, 'transcript');
      const timeout = Math.min(7200000, Math.max(120000, Math.round(seconds * 20000)));
      const text = await this.whisper(binary, ['-m', model, '-f', wav, '-oj', '-of', output, '-l', request.language,
        '-np', '--no-prints'], signal, timeout, progress => { job.progress = Math.min(95, 5 + Math.round(progress * 0.9)); });
      if (signal.aborted) throw new ProjectError('CANCELLED', 'Transcription was cancelled.');
      job.phase = 'Reading result';
      const raw = text.trim() ? text : await readFile(`${output}.json`, 'utf8');
      const transcript = parseWhisperJson(JSON.parse(raw), basename(model), request.language, identity, request.assetId);
      job.phase = 'Saving transcript'; job.progress = 97;
      await onTranscript(transcript);
      job.transcript = transcript; job.status = 'succeeded'; job.phase = 'Complete'; job.progress = 100;
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private whisper(binary: string, args: string[], signal: AbortSignal, timeout: number, onProgress: (value: number) => void) {
    return new Promise<string>((resolve, reject) => {
      if (signal.aborted) { reject(new ProjectError('CANCELLED', 'Transcription was cancelled.')); return; }
      const child = spawn('prlimit', ['--as=4294967296', '--', binary, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, MALLOC_ARENA_MAX: '2' } });
      let stdout = '', stderr = '', failure: Error | null = null, killer: ReturnType<typeof setTimeout> | undefined;
      const stop = (error: Error) => { if (failure) return; failure = error; child.kill('SIGTERM'); killer = setTimeout(() => child.kill('SIGKILL'), 750); };
      const aborted = () => stop(new ProjectError('CANCELLED', 'Transcription was cancelled.'));
      signal.addEventListener('abort', aborted, { once: true });
      const timer = setTimeout(() => stop(new ProjectError('TRANSCRIPTION_TIMEOUT', 'Transcription timed out.')), timeout);
      const clean = () => { clearTimeout(timer); clearTimeout(killer); signal.removeEventListener('abort', aborted); };
      child.stdout.on('data', chunk => { stdout += String(chunk); if (stdout.length > 8 * 1024 * 1024) stop(new Error('Transcription output exceeded its limit.')); });
      child.stderr.on('data', chunk => {
        stderr = (stderr + String(chunk)).slice(-16384);
        const match = /progress\s*=\s*(\d+)%/.exec(String(chunk));
        if (match) onProgress(Number(match[1]) / 100);
      });
      child.once('error', error => { clean(); reject(new ProjectError('TRANSCRIPTION_UNAVAILABLE', `${binary}: ${error.message}`)); });
      child.once('close', code => { clean(); if (failure) reject(failure); else if (code !== 0) reject(new ProjectError('TRANSCRIPTION_FAILED', `${basename(binary)} failed: ${stderr.trim() || code}`)); else resolve(stdout); });
    });
  }
}
