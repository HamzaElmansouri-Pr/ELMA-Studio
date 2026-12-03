import { randomUUID, createHash } from 'node:crypto';
import { dirname, basename, join, extname, resolve } from 'node:path';
import { lstat, stat, statfs, open, link, unlink } from 'node:fs/promises';
import { compileExport } from '../domain/preview-plan.ts';
import { parseProject, ProjectError } from '../shared/project.ts';
import type { Project, ProjectSession } from '../shared/project.ts';
import { ExportStartSchema } from '../shared/export.ts';
import type { ExportJob, ExportDestination } from '../shared/export.ts';
import { runMediaProcess } from './preview.ts';
import { sourceIdentity, probeMedia } from './media.ts';
import { zero, seconds } from '../shared/time.ts';

export class ExportService {
  private current: () => ProjectSession | null;
  private destinations = new Map<string, { path: string; sessionId: string }>();
  private job: ExportJob | null = null;
  private controller: AbortController | null = null;
  private pending: Promise<void> = Promise.resolve();
  private began = 0;
  private active = false;
  constructor(current: () => ProjectSession | null) { this.current = current; }
  private busy() { return this.active; }
  destination(file: string, sessionId: string): ExportDestination {
    if (this.busy()) throw new ProjectError('EXPORT_BUSY', 'An export is already running.');
    if (this.current()?.sessionId !== sessionId) throw new ProjectError('STALE_REVISION', 'Project changed while choosing the output.');
    if (extname(file).toLowerCase() !== '.mp4') file += '.mp4';
    const id = randomUUID(), path = resolve(file); this.destinations.clear(); this.destinations.set(id, { path, sessionId }); return { id, path };
  }
  start(value: unknown): ExportJob {
    const request = ExportStartSchema.parse(value), state = this.current();
    if (this.busy()) throw new ProjectError('EXPORT_BUSY', 'An export is already running.');
    if (!state || state.sessionId !== request.sessionId || state.project.revision !== request.expectedRevision)
      throw new ProjectError('STALE_REVISION', 'Export targets an older project revision.');
    const destination = this.destinations.get(request.destinationId);
    if (!destination || destination.sessionId !== state.sessionId) throw new ProjectError('INVALID_DESTINATION', 'Choose an output location first.');
    const snapshot = parseProject(state.project); compileExport(snapshot, request.quality);
    this.destinations.delete(request.destinationId); this.began = performance.now();
    const job: ExportJob = { id: randomUUID(), projectId: snapshot.id, revision: snapshot.revision, status: 'running', phase: 'Checking tools and sources', path: destination.path, progress: 0, elapsedMs: 0, renderMs: 0, error: null, metadata: null, ffmpegVersion: null, snapshotHash: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'), sourceHashes: [], ffmpegArgs: [] };
    this.job = job; this.active = true; const controller = new AbortController(); this.controller = controller;
    this.pending = this.render(snapshot, request.quality, job, controller.signal); return this.status(job.id);
  }
  status(id: string): ExportJob {
    if (!this.job || this.job.id !== id) throw new ProjectError('UNKNOWN_EXPORT', 'Export job was not found.');
    return structuredClone({ ...this.job, elapsedMs: this.busy() ? performance.now() - this.began : this.job.elapsedMs });
  }
  cancel(id: string) { this.status(id); if (this.busy() && this.job!.phase !== 'Finalizing export') { this.job!.status = 'cancelling'; this.job!.phase = 'Cancelling'; this.controller?.abort(); } }
  async dispose() { if (this.job) this.cancel(this.job.id); await this.pending; }
  async settled() { await this.pending; return this.job ? this.status(this.job.id) : null; }
  private check(signal: AbortSignal) { if (signal.aborted) throw new ProjectError('CANCELLED', 'Export cancelled.'); }
  private async fingerprint(project: Project, ids: string[], signal: AbortSignal, inspect: boolean) {
    const hashes: string[] = [];
    for (const id of ids) {
      this.check(signal); const asset = project.mediaAssets[id], file = asset.locator.path;
      let identity;
      try { identity = await sourceIdentity(file); } catch { throw new ProjectError('MISSING_MEDIA', `${asset.label}: source is missing or unreadable.`); }
      if (JSON.stringify(identity) !== JSON.stringify(asset.identity)) throw new ProjectError('SOURCE_CHANGED', `${asset.label}: source changed since import. Reimport it before export.`);
      const hash = (await runMediaProcess('sha256sum', ['--zero', '--', file], signal, 24 * 3600000)).match(/^[a-f0-9]{64}/)?.[0];
      if (!hash) throw Error('Could not hash source.'); hashes.push(hash);
      if (inspect) {
        const inspected = await probeMedia(file, 'ffprobe', 10000, signal); asset.startTime = inspected.startTime ?? zero;
        asset.streams = asset.streams.map(s => ({ ...s, startTime: inspected.streams.find(i => i.index === s.index)?.startTime ?? zero }));
      }
      if (JSON.stringify(await sourceIdentity(file)) !== JSON.stringify(identity)) throw new ProjectError('SOURCE_CHANGED', 'Source changed during verification.');
    }
    return hashes;
  }
  private async render(project: Project, quality: 'draft' | 'balanced' | 'high', job: ExportJob, signal: AbortSignal) {
    const temporary = join(dirname(job.path), `.${basename(job.path)}.${job.id}.part.mp4`); let published = false;
    let outcome: 'succeeded' | 'failed' | 'cancelled' = 'failed';
    try {
      try { await lstat(job.path); throw new ProjectError('DESTINATION_EXISTS', 'Destination already exists. Choose a new filename; it was not overwritten.'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      job.ffmpegVersion = (await runMediaProcess('ffmpeg', ['-version'], signal)).trim();
      const encoders = await runMediaProcess('ffmpeg', ['-hide_banner', '-encoders'], signal);
      for (const encoder of ['libx264', 'aac']) if (!new RegExp(`\\s${encoder}\\s`).test(encoders)) throw new ProjectError('ENCODER_UNAVAILABLE', `Installed FFmpeg does not provide ${encoder}.`);
      let plan = compileExport(project, quality);
      const hashes = await this.fingerprint(project, plan.assetIds, signal, true); plan = compileExport(project, quality); job.sourceHashes = hashes; job.ffmpegArgs = [...plan.args];
      const disk = await statfs(dirname(job.path)); if (disk.bavail * disk.bsize < 64 * 1024 * 1024) throw new ProjectError('DISK_SPACE', 'At least 64 MiB of free output space is required.');
      // Reserve a private sibling. FFmpeg opens only this unpredictable, exclusively-created path.
      const reservation = await open(temporary, 'wx', 0o600); await reservation.close(); this.check(signal);
      job.phase = 'Rendering frozen timeline'; const renderStart = performance.now(); let buffer = '';
      await runMediaProcess('ffmpeg', [...plan.args, '-progress', 'pipe:1', '-nostats', temporary], signal, 24 * 3600000, chunk => {
        buffer += chunk; if (buffer.length > 65536) buffer = buffer.slice(-65536);
        const lines = buffer.split('\n'); buffer = lines.pop()!;
        for (const line of lines) { const match = /^out_time_us=(\d+)$/.exec(line); if (match) job.progress = Math.max(job.progress, Math.min(99, Number(match[1]) / (seconds(plan.duration) * 10000))); }
      });
      job.renderMs = performance.now() - renderStart; job.phase = 'Validating output and sources';
      const raw = JSON.parse(await runMediaProcess('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', '-i', temporary], signal, 24 * 3600000));
      const video = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'video'), audio = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
      const duration = seconds(plan.duration), frameSeconds = plan.fps.denominator / plan.fps.numerator;
      const [n, d] = String(video?.avg_frame_rate).split('/').map(Number);
      const numeric = [video?.duration, video?.start_time, video?.nb_read_frames, audio?.duration, audio?.start_time, raw.format?.duration, n, d];
      if (!numeric.every(value => value !== undefined && Number.isFinite(Number(value))) || n <= 0 || d <= 0 || !video || !audio || raw.streams.length !== 2 || !String(raw.format?.format_name).includes('mp4') || video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p' || video.color_range !== 'tv' || video.width !== plan.width || video.height !== plan.height || Number(video.nb_read_frames) !== plan.frameCount || n * plan.fps.denominator !== d * plan.fps.numerator || Math.abs(Number(video.duration) - duration) > 0.001 || Math.abs(Number(video.start_time)) > 0.001 || ['color_space', 'color_transfer', 'color_primaries'].some(key => video[key] !== 'bt709') || audio.codec_name !== 'aac' || audio.channels !== 2 || Number(audio.sample_rate) !== 48000 || Math.abs(Number(audio.start_time)) > 1 / 48000 || Math.abs(Number(audio.duration) - duration) > frameSeconds || Math.abs(Number(raw.format.duration) - duration) > frameSeconds)
        throw new ProjectError('INVALID_OUTPUT', 'Export frame count, timing, dimensions, color or codecs failed validation.');
      if (JSON.stringify(await this.fingerprint(project, plan.assetIds, signal, false)) !== JSON.stringify(hashes)) throw new ProjectError('SOURCE_CHANGED', 'Source content changed during export.');
      const file = await open(temporary, 'r'); try { await file.sync(); } finally { await file.close(); }
      const info = await stat(temporary); this.check(signal); job.phase = 'Publishing validated MP4';
      // link is atomic and fails with EEXIST, including destinations created during rendering.
      await link(temporary, job.path); published = true;
      const directory = await open(dirname(job.path), 'r'); try { await directory.sync(); } finally { await directory.close(); }
      this.check(signal);
      job.metadata = { width: plan.width, height: plan.height, fps: `${plan.fps.numerator}/${plan.fps.denominator}`, frames: plan.frameCount, duration, videoCodec: video.codec_name, audioCodec: audio.codec_name, sampleRate: 48000, channels: 2, bytes: info.size };
      outcome = 'succeeded'; job.phase = 'Finalizing export';
    } catch (error) {
      if (published) {
        // Do not remove a destination that an external tool replaced after publication.
        const [partial, final] = await Promise.all([stat(temporary).catch(() => null), lstat(job.path).catch(() => null)]);
        if (partial && final && partial.dev === final.dev && partial.ino === final.ino) await unlink(job.path).catch(error => { job.error = `Could not remove cancelled output: ${String(error)}`; });
      }
      outcome = signal.aborted ? 'cancelled' : 'failed'; job.error = [error instanceof Error ? error.message : String(error), job.error].filter(Boolean).join(' ');
    } finally {
      await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') { outcome = 'failed'; job.error = `${job.error ?? ''} Temporary cleanup failed: ${String(error)}`.trim(); } }); job.elapsedMs = performance.now() - this.began;
      job.status = outcome; job.phase = outcome === 'succeeded' ? 'Export complete' : outcome === 'cancelled' ? 'Export cancelled' : 'Export failed';
      if (outcome === 'succeeded') job.progress = 100; this.active = false;
    }
  }
}
