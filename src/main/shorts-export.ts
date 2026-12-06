import { randomUUID, createHash } from 'node:crypto';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { lstat, open, stat, statfs, link, unlink } from 'node:fs/promises';
import { compileExport } from '../domain/preview-plan.ts';
import { parseProject, ProjectError } from '../shared/project.ts';
import type { Project } from '../shared/project.ts';
import { deriveShort, shortCaptions } from '../shared/shorts.ts';
import type { ShortEdit, ShortProject } from '../shared/shorts.ts';
import { renderTimeline } from './render-process.ts';
import { runMediaProcess } from './media-process.ts';
import { sourceIdentity, probeMedia } from './media.ts';
import { add, compare, seconds, zero } from '../shared/time.ts';
import type { Time } from '../shared/time.ts';

export interface ShortJob {
  id: string; shortId: string; candidateId: string; label: string; path: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  phase: string; progress: number; error: string | null; elapsedMs: number;
  metadata: { width: number; height: number; frames: number; duration: number; bytes: number } | null;
}
export interface ShortBatch { id: string; status: 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelled'; jobs: ShortJob[]; startedAt: number; elapsedMs: number }

const MAX_CONCURRENCY = 2;

export class ShortsExportService {
  private current: () => { sessionId: string; project: Project } | null;
  private batch: ShortBatch | null = null;
  private controllers = new Map<string, AbortController>();
  private pending: Promise<void> = Promise.resolve();
  private began = 0;
  private active = false;
  constructor(current: () => { sessionId: string; project: Project } | null) { this.current = current; }

  status(): ShortBatch | null {
    if (!this.batch) return null;
    return structuredClone({ ...this.batch, elapsedMs: this.active ? performance.now() - this.began : this.batch.elapsedMs });
  }
  cancel(id?: string) {
    if (!this.batch) return false;
    if (id) { this.controllers.get(id)?.abort(); return this.controllers.has(id); }
    for (const controller of this.controllers.values()) controller.abort();
    return this.controllers.size > 0;
  }
  async dispose() { this.cancel(); await this.pending; }

  // Renders every approved Short in the saved ShortProject. Each job derives its own
  // composition, so unrelated clips outside the range never block it.
  start(value: unknown): ShortBatch {
    const request = value as { sessionId: string; expectedRevision: number; shortId: string; directory: string; prefix?: string };
    const state = this.current();
    if (this.active) throw new ProjectError('EXPORT_BUSY', 'A Shorts batch is already running.');
    if (!state || state.sessionId !== request.sessionId || state.project.revision !== request.expectedRevision)
      throw new ProjectError('STALE_REVISION', 'Shorts export targets an older project revision.');
    const short = state.project.shorts?.[request.shortId];
    if (!short) throw new ProjectError('MISSING_SHORT', 'Select a saved Shorts project.');
    const approved = Object.values(short.edits).filter(edit => edit.approved);
    if (!approved.length) throw new ProjectError('EMPTY_BATCH', 'Approve at least one Short before exporting.');
    if (!request.directory.startsWith('/')) throw new ProjectError('INVALID_DESTINATION', 'Choose an output folder.');
    const snapshot = parseProject(state.project);
    const jobs: ShortJob[] = approved.map(edit => ({
      id: randomUUID(), shortId: short.id, candidateId: edit.candidateId,
      label: `${(request.prefix ?? short.name).replace(/[^\w.-]+/g, '-').slice(0, 60)}-${edit.candidateId.slice(0, 8)}`,
      path: resolve(join(request.directory, `${(request.prefix ?? short.name).replace(/[^\w.-]+/g, '-').slice(0, 60)}-${edit.candidateId.slice(0, 8)}.mp4`)),
      status: 'queued', phase: 'Queued', progress: 0, error: null, elapsedMs: 0, metadata: null,
    }));
    // Refuse the whole batch up front rather than failing item by item on a collision.
    for (const job of jobs) if (extname(job.path).toLowerCase() !== '.mp4') throw new ProjectError('INVALID_DESTINATION', 'Shorts export requires .mp4 output.');
    this.batch = { id: randomUUID(), status: 'running', jobs, startedAt: Date.now(), elapsedMs: 0 };
    this.began = performance.now(); this.active = true;
    this.pending = this.run(snapshot, short, jobs).finally(() => { this.active = false; this.batch!.elapsedMs = performance.now() - this.began; });
    return this.status()!;
  }

  private async run(project: Project, short: ShortProject, jobs: ShortJob[]) {
    const queue = [...jobs];
    const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, queue.length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        if (this.batch!.status === 'cancelled') { job.status = 'cancelled'; job.phase = 'Cancelled'; continue; }
        const controller = new AbortController(); this.controllers.set(job.id, controller);
        try { await this.renderOne(project, short, job, controller.signal); }
        catch (error) { job.status = controller.signal.aborted ? 'cancelled' : 'failed'; job.phase = job.status === 'cancelled' ? 'Cancelled' : 'Failed'; job.error = error instanceof Error ? error.message : String(error); }
        finally { this.controllers.delete(job.id); }
      }
    });
    await Promise.all(workers);
    const failed = jobs.filter(j => j.status !== 'succeeded').length;
    this.batch!.status = jobs.every(j => j.status === 'cancelled') ? 'cancelled' : failed === 0 ? 'succeeded' : failed === jobs.length ? 'failed' : 'partial';
  }

  private check(signal: AbortSignal) { if (signal.aborted) throw new ProjectError('CANCELLED', 'Shorts export cancelled.'); }

  private async renderOne(project: Project, short: ShortProject, job: ShortJob, signal: AbortSignal) {
    const began = performance.now();
    const edit = short.edits[job.candidateId] as ShortEdit;
    const derived = deriveShort(project, short.timelineId, edit);
    // Captions are ordinary text clips on a dedicated track, so they reuse the existing compiler.
    const transcript = short.transcriptId ? project.transcripts?.[short.transcriptId] : undefined;
    if (transcript) {
      const cues = shortCaptions(transcript, edit, project.settings.fps, derived.width / project.settings.width);
      if (cues.length) {
        const timeline = derived.project.timelines[short.timelineId];
        const trackId = randomUUID();
        timeline.trackIds = [...timeline.trackIds, trackId];
        timeline.tracks[trackId] = { id: trackId, name: 'Captions', kind: 'video', locked: false, enabled: true, gainDb: 0 };
        for (const cue of cues) { const id = randomUUID(); timeline.clips[id] = { id, trackId, label: cue.text.content.slice(0, 60), enabled: true, start: cue.start, sourceIn: zero, duration: cue.duration, source: { kind: 'text', text: cue.text } }; }
      }
    }
    const snapshot = parseProject(derived.project);
    const plan = compileExport(snapshot, 'balanced');
    job.status = 'running'; job.phase = 'Checking sources'; job.progress = 2;
    const temporary = join(dirname(job.path), `.${basename(job.path)}.${job.id}.part.mp4`);
    let published = false;
    try {
      try { await lstat(job.path); throw new ProjectError('DESTINATION_EXISTS', 'Destination already exists. It was not overwritten.'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      const disk = await statfs(dirname(job.path)); if (disk.bavail * disk.bsize < 64 * 1024 * 1024) throw new ProjectError('DISK_SPACE', 'At least 64 MiB of free output space is required.');
      for (const id of plan.assetIds) {
        this.check(signal); const asset = snapshot.mediaAssets[id];
        let identity; try { identity = await sourceIdentity(asset.locator.path); } catch { throw new ProjectError('MISSING_MEDIA', `${asset.label}: source is missing.`); }
        if (JSON.stringify(identity) !== JSON.stringify(asset.identity)) throw new ProjectError('SOURCE_CHANGED', `${asset.label}: source changed since import.`);
      }
      const reservation = await open(temporary, 'wx', 0o600); await reservation.close(); this.check(signal);
      job.phase = 'Rendering Short'; job.progress = 5;
      await renderTimeline(plan.args, temporary, signal, 3600000, microseconds => {
        job.progress = Math.max(job.progress, Math.min(97, 5 + microseconds / (seconds(plan.duration) * 10000)));
      }, plan.textResources);
      job.phase = 'Validating output';
      const raw = JSON.parse(await runMediaProcess('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', '-i', temporary], signal, 3600000));
      const video = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'video'), audio = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
      const duration = seconds(plan.duration), frameSeconds = plan.fps.denominator / plan.fps.numerator;
      if (!video || !audio || video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p' || video.width !== plan.width || video.height !== plan.height ||
        Number(video.nb_read_frames) !== plan.frameCount || Math.abs(Number(video.duration) - duration) > 0.001 || audio.codec_name !== 'aac' ||
        Number(audio.sample_rate) !== 48000 || audio.channels !== 2 || Math.abs(Number(audio.duration) - duration) > frameSeconds)
        throw new ProjectError('INVALID_OUTPUT', 'Short frame count, timing, dimensions or codecs failed validation.');
      const file = await open(temporary, 'r'); try { await file.sync(); } finally { await file.close(); }
      const info = await stat(temporary); this.check(signal);
      job.phase = 'Publishing'; await link(temporary, job.path); published = true;
      const directory = await open(dirname(job.path), 'r'); try { await directory.sync(); } finally { await directory.close(); }
      job.metadata = { width: plan.width, height: plan.height, frames: plan.frameCount, duration, bytes: info.size };
      job.status = 'succeeded'; job.phase = 'Complete'; job.progress = 100;
    } catch (error) {
      if (published) {
        const [partial, final] = await Promise.all([stat(temporary).catch(() => null), lstat(job.path).catch(() => null)]);
        if (partial && final && partial.dev === final.dev && partial.ino === final.ino) await unlink(job.path).catch(() => undefined);
      }
      throw error;
    } finally {
      await unlink(temporary).catch(() => undefined);
      job.elapsedMs = performance.now() - began;
    }
  }
}
