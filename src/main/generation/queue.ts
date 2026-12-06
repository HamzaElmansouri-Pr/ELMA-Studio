import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { link, lstat, mkdir, open, stat, unlink } from 'node:fs/promises';
import { ProjectError } from '../../shared/project.ts';
import { GenerationRequestSchema } from '../../shared/generation.ts';
import type { EngineId, GenerationJob, GenerationOutput, GenerationProvenance, GenerationQueue as GenerationQueueState, GenerationRequest } from '../../shared/generation.ts';

export interface GenerationEngine {
  status(): Promise<{ status: 'available' | 'unavailable'; version: string | null; detail: string }>;
  generate(request: GenerationRequest, signal: AbortSignal, onProgress: (phase: string, progress: number) => void): Promise<{ output: GenerationOutput; provenance: GenerationProvenance }>;
}

const MAX_RETAINED = 32;
const MAX_CONCURRENCY = 1;

// One bounded queue for every local engine. Only one heavy model job runs at a time so a
// 4.6 GB model cannot be loaded twice on a 15 GB workstation.
export class GenerationQueue {
  private engines: Map<EngineId, GenerationEngine>;
  private directory: () => string;
  private jobs: GenerationJob[] = [];
  private controllers = new Map<string, AbortController>();
  private pending: Promise<void> = Promise.resolve();
  private active = false;
  private began = 0;

  constructor(engines: Partial<Record<EngineId, GenerationEngine>>, directory: () => string) {
    this.engines = new Map(Object.entries(engines) as [EngineId, GenerationEngine][]);
    this.directory = directory;
  }

  status(): GenerationQueueState {
    return structuredClone({ status: this.active ? 'running' : 'idle', jobs: this.jobs });
  }

  cancel(id?: string): boolean {
    if (id) { const controller = this.controllers.get(id); controller?.abort(); return Boolean(controller); }
    for (const controller of this.controllers.values()) controller.abort();
    return this.controllers.size > 0;
  }

  async dispose() { this.cancel(); await this.pending; }

  enqueue(value: unknown): GenerationJob {
    const request = GenerationRequestSchema.parse(value);
    if (this.active) throw new ProjectError('GENERATION_BUSY', 'A generation job is already running.');
    const job: GenerationJob = {
      id: randomUUID(), engineId: request.engineId, label: request.text.slice(0, 60),
      status: 'queued', phase: 'Queued', progress: 0, error: null,
      startedAt: Date.now(), elapsedMs: 0, output: null, provenance: null,
    };
    this.jobs = [job, ...this.jobs].slice(0, MAX_RETAINED);
    const queued = structuredClone(job);
    this.active = true; this.began = performance.now();
    this.pending = this.run(job, request).finally(() => { this.active = false; });
    return queued;
  }

  private async run(job: GenerationJob, request: GenerationRequest) {
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    const began = performance.now();
    try {
      const engine = this.engines.get(request.engineId);
      if (!engine) throw new ProjectError('ENGINE_UNAVAILABLE', `No engine is registered for ${request.engineId}.`);
      job.status = 'running'; job.phase = 'Starting engine'; job.progress = 2;
      const result = await engine.generate(request, controller.signal, (phase, progress) => {
        job.phase = phase; job.progress = Math.max(job.progress, Math.min(99, progress));
      });
      job.output = result.output; job.provenance = result.provenance;
      job.status = 'succeeded'; job.phase = 'Complete'; job.progress = 100;
    } catch (error) {
      job.status = controller.signal.aborted ? 'cancelled' : 'failed';
      job.phase = job.status === 'cancelled' ? 'Cancelled' : 'Failed';
      job.error = error instanceof Error ? error.message : String(error);
    } finally {
      job.elapsedMs = performance.now() - began;
      this.controllers.delete(job.id);
    }
  }
}

// Publishes a finished artefact without ever overwriting an existing file: the renderer writes
// to a private temporary name, then a hard link claims the final name atomically.
export async function publishOutput(directory: string, stem: string, write: (temporary: string) => Promise<void>, extension = 'wav'): Promise<string> {
  await mkdir(directory, { recursive: true });
  const safe = stem.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'generated';
  const target = join(directory, `${safe}-${randomUUID().slice(0, 8)}.${extension}`);
  // The temporary file keeps the real extension: mapcast refuses to write to a path that does
  // not end in .mp4/.png, so a ".part" suffix made every render fail. It stays hidden and
  // uniquely named, and is linked to the public name only after the write succeeds.
  const temporary = join(directory, `.${basename(target)}`);
  let published = false;
  try {
    const reservation = await open(temporary, 'wx', 0o600); await reservation.close();
    await write(temporary);
    const info = await stat(temporary);
    if (info.size === 0) throw new ProjectError('EMPTY_OUTPUT', 'The engine produced an empty file.');
    try { await lstat(target); throw new ProjectError('DESTINATION_EXISTS', 'Destination already exists. It was not overwritten.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await link(temporary, target);
    published = true;
    const handle = await open(dirname(target), 'r'); try { await handle.sync(); } finally { await handle.close(); }
    return target;
  } catch (error) {
    // A failure after the link must not leave a half-published file behind.
    if (published) await unlink(target).catch(() => undefined);
    throw error;
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}
