import { playbackTransport, maxPlaybackBytes } from '../domain/playback-transport.ts';
import { renderTimeline } from './render-process.ts';
import { mkdir, readdir, readFile, stat, unlink, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { compilePreview, previewPlanVersion } from '../domain/preview-plan.ts';
import { PreviewRequestSchema } from '../shared/preview.ts';
import type { PreviewRequest, PreviewResult } from '../shared/preview.ts';
import type { ProjectSession } from '../shared/project.ts';
import { parseProject, ProjectError } from '../shared/project.ts';
import { probeMedia, sourceIdentity } from './media.ts';
import { zero } from '../shared/time.ts';
export { runMediaProcess } from './media-process.ts';
import { runMediaProcess } from './media-process.ts';
interface Published { file: string; sessionId: string; revision: number; kind: 'still' | 'segment' }
export class PreviewService {
  private directory: string;
  private current: () => ProjectSession | null;
  private sequence = 0;
  private controller: AbortController | null = null;
  private pending: Promise<unknown> = Promise.resolve();
  private ready: Promise<void>;
  private hashes = new Map<string, { identity: string; hash: string; origin: NonNullable<ProjectSession['project']['mediaAssets'][string]['startTime']>; starts: Record<number, NonNullable<ProjectSession['project']['mediaAssets'][string]['startTime']>> }>();
  private published = new Map<string, Published>();
  private toolVersion: string | null = null;
  private quota: number;
  constructor(directory: string, current: () => ProjectSession | null, quota = 256 * 1024 * 1024) {
    this.directory = directory; this.current = current; this.quota = quota;
    this.ready = this.initialize(); void this.ready.catch(() => undefined);
  }
  private async initialize() {
    await mkdir(this.directory, { recursive: true });
    for (const name of await readdir(this.directory)) if (name.includes('.part.')) await unlink(join(this.directory, name)).catch(() => undefined);
    await this.prune();
  }
  invalidate(resetSequence = false) { this.controller?.abort(); this.controller = null; this.published.clear(); if (resetSequence) this.sequence = 0; }
  cancel(sequence: number) { if (this.sequence === sequence) { this.controller?.abort(); this.controller = null; } }
  async dispose() { this.invalidate(); await this.pending.catch(() => undefined); }
  resolve(token: string): Published | null {
    const item = this.published.get(token), state = this.current();
    return item && state?.sessionId === item.sessionId && state.project.revision === item.revision ? item : null;
  }
  request(value: unknown): Promise<PreviewResult> {
    const request = PreviewRequestSchema.parse(value), state = this.current();
    if (request.sequence <= this.sequence) return Promise.reject(new ProjectError('STALE_PREVIEW', 'An older preview request was rejected.'));
    if (!state || state.sessionId !== request.sessionId || state.project.revision !== request.expectedRevision)
      return Promise.reject(new ProjectError('STALE_REVISION', 'Preview targets an older project revision.'));
    this.controller?.abort(); const controller = new AbortController(); this.controller = controller; this.sequence = request.sequence;
    const snapshot = parseProject(state.project);
    const result = this.pending.catch(() => undefined).then(() => this.generate(request, snapshot, controller.signal));
    this.pending = result; return result;
  }
  private check(request: PreviewRequest, signal: AbortSignal) {
    const state = this.current();
    if (signal.aborted || request.sequence !== this.sequence) throw new ProjectError('CANCELLED', 'Preview was superseded.');
    if (state?.sessionId !== request.sessionId || state.project.revision !== request.expectedRevision) throw new ProjectError('STALE_REVISION', 'Preview revision changed.');
  }
  private async generate(request: PreviewRequest, project: ProjectSession['project'], signal: AbortSignal): Promise<PreviewResult> {
    const began = performance.now(); await this.ready; this.check(request, signal);
    if (request.transport === 'mse' && request.kind !== 'segment') throw new ProjectError('INVALID_RANGE', 'MSE transport requires a playback segment.');
    let plan = compilePreview(project, request.kind, request.frame);
    const identities: { file: string; identity: string }[] = [], hashes: string[] = [];
    for (const id of plan.assetIds) {
      const asset = project.mediaAssets[id], file = asset.locator.path;
      let identity: string;
      try { identity = JSON.stringify(await sourceIdentity(file)); }
      catch { throw new ProjectError('MISSING_MEDIA', `${asset.label}: source is missing or unreadable.`); }
      if (identity !== JSON.stringify(asset.identity)) throw new ProjectError('SOURCE_CHANGED', `${asset.label}: source changed since import. Reimport it before previewing.`);
      identities.push({ file, identity });
      let saved = this.hashes.get(file);
      if (!saved || saved.identity !== identity) {
        // Coreutils is available on Linux Mint; hashing stays outside the UI/main event loop.
        const output = await runMediaProcess('sha256sum', ['--zero', '--', file], signal, 120000);
        const hash = output.match(/^[a-f0-9]{64}/)?.[0]; if (!hash) throw new Error('Source hash could not be read.');
        const inspected = await probeMedia(file, 'ffprobe', 10000, signal);
        saved = { identity, hash, origin: inspected.startTime ?? zero, starts: Object.fromEntries(inspected.streams.map(s => [s.index, s.startTime ?? zero])) }; this.hashes.set(file, saved);
      }
      asset.startTime = saved.origin; asset.streams = asset.streams.map(s => ({ ...s, startTime: saved!.starts[s.index] ?? zero })); hashes.push(saved.hash); this.check(request, signal);
    }
    plan = compilePreview(project, request.kind, request.frame);
    if (!this.toolVersion) this.toolVersion = (await runMediaProcess('ffmpeg', ['-version'], signal)).split('\n')[0];
    const renderArgs = request.transport === 'mse' ? playbackTransport(plan) : plan.args;
    const key = createHash('sha256').update(JSON.stringify([previewPlanVersion, this.toolVersion, renderArgs, hashes, plan.textResources])).digest('hex');
    const extension = request.kind === 'still' ? 'png' : 'mp4', file = join(this.directory, `${key}.${extension}`);
    let cacheHit = false, renderMs = 0;
    try { await this.validate(file, plan, request.kind, signal, request.transport); cacheHit = true; }
    catch (error) { if (signal.aborted) throw error; await unlink(file).catch(() => undefined); }
    if (!cacheHit) {
      const temporary = join(this.directory, `${key}.${randomUUID()}.part.${extension}`), renderStart = performance.now();
      try {
        await renderTimeline(renderArgs, temporary, signal, 60000, undefined, plan.textResources);
        await this.validate(temporary, plan, request.kind, signal, request.transport);
        this.check(request, signal); await rename(temporary, file); renderMs = performance.now() - renderStart;
      } finally { await unlink(temporary).catch(() => undefined); }
    }
    for (const source of identities) if (JSON.stringify(await sourceIdentity(source.file)) !== source.identity) throw new ProjectError('SOURCE_CHANGED', 'Source changed during preview generation.');
    this.check(request, signal);
    const token = `${randomUUID()}.${extension}`;
    this.published.set(token, { file, sessionId: request.sessionId, revision: request.expectedRevision, kind: request.kind });
    while (this.published.size > 4) this.published.delete(this.published.keys().next().value!);
    try { await this.prune(); } catch (error) { this.published.delete(token); await unlink(file).catch(() => undefined); throw error; }
    this.check(request, signal);
    return { sequence: request.sequence, sessionId: request.sessionId, revision: request.expectedRevision, kind: request.kind,
      url: `elma-preview://cache/${token}`, transport: request.transport ?? 'file', startFrame: plan.startFrame, frameCount: plan.frameCount, totalFrames: plan.totalFrames,
      width: plan.width, height: plan.height, cacheHit, renderMs, totalMs: performance.now() - began };
  }
  private async validate(file: string, plan: ReturnType<typeof compilePreview>, kind: 'still' | 'segment', signal: AbortSignal, transport?: 'file' | 'mse') {
    const size = (await stat(file)).size;
    if (!size || (transport === 'mse' && size > maxPlaybackBytes)) throw Error('Preview output is empty or exceeds the bounded playback transport size.');
    const raw = JSON.parse(await runMediaProcess('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', '-i', file], signal));
    const video = raw.streams?.find((s: { codec_type: string }) => s.codec_type === 'video');
    if (!video || video.codec_name !== (kind === 'still' ? 'png' : 'h264') || video.width !== plan.width || video.height !== plan.height) throw Error('Preview dimensions could not be validated.');
    if (kind === 'segment') {
      const audio = raw.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
      if (transport === 'mse') {
        // Fragmented MP4 omits nb_frames. Count packets and validate exact picture
        // duration; padded lossless audio may extend by at most one FLAC block.
        const counted = JSON.parse(await runMediaProcess('ffprobe', ['-v', 'error', '-count_packets', '-show_streams', '-of', 'json', '-i', file], signal));
        const v = counted.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
        const duration = Number(plan.duration.numerator) / plan.duration.denominator;
        const [n, d] = String(video.avg_frame_rate).split('/').map(Number);
        if (n * plan.fps.denominator !== d * plan.fps.numerator || Number(v?.nb_read_packets) !== plan.frameCount || Math.abs(Number(video.duration) - duration) > 0.001 || audio?.codec_name !== 'flac' || audio.channels !== 2 || Number(audio.sample_rate) !== 48000 || Math.abs(Number(audio.start_time)) > 1 / 48000 || Number(audio.duration) < duration - 1 / 48000 || Number(audio.duration) > duration + 0.097) throw Error('Fragmented playback transport validation failed.');
        return;
      }
      const [numerator, denominator] = String(video.avg_frame_rate).split('/').map(Number);
      if (numerator * plan.fps.denominator !== denominator * plan.fps.numerator || Number(video.nb_frames) !== plan.frameCount || !audio || Number(audio.sample_rate) !== 48000 || audio.channels !== 2 || audio.codec_name !== 'aac' || Math.abs(Number(audio.start_time)) > 1 / 48000 || Math.abs(Number(audio.duration) - Number(plan.duration.numerator) / plan.duration.denominator) > plan.fps.denominator / plan.fps.numerator ||
          Math.abs(Number(video.duration) - Number(plan.duration.numerator) / plan.duration.denominator) > 0.001)
        throw Error('Preview frame count, audio or duration validation failed.');
    }
  }
  private async prune() {
    const pinned = new Set([...this.published.values()].map(item => item.file));
    const files = await Promise.all((await readdir(this.directory)).filter(name => /^[a-f0-9]{64}\.(png|mp4)$/.test(name)).map(async name => ({ file: join(this.directory, name), info: await stat(join(this.directory, name)) })));
    let bytes = files.reduce((sum, item) => sum + item.info.size, 0), count = files.length;
    for (const item of files.sort((a, b) => a.info.mtimeMs - b.info.mtimeMs)) {
      if (bytes <= this.quota && count <= 128) break;
      if (!pinned.has(item.file)) { await unlink(item.file); bytes -= item.info.size; count--; }
    }
    if (bytes > this.quota) throw new ProjectError('CACHE_LIMIT', 'Preview cache quota exceeded. Clear the local preview cache before retrying.');
  }
}
