import type { PreviewResult } from '../shared/preview.ts';
import { playbackMime, maxPlaybackBytes } from '../domain/playback-transport.ts';

export type PlaybackState = 'preparing' | 'playing' | 'preparing-next' | 'buffering' | 'ended' | 'cancelled' | 'failed';
interface Callbacks {
  request(frame: number): Promise<PreviewResult>;
  cancel(): void;
  state(state: PlaybackState): void;
  position(frame: number): void;
  segment(result: PreviewResult): void;
  error(error: Error): void;
}
// One media clock, one SourceBuffer, one serial render, <=6 segment durations retained media.
// The class owns all asynchronous work; disposal invalidates every continuation.
export class TimelinePlayback {
  private source = new MediaSource();
  private buffer: SourceBuffer | null = null;
  private url: string;
  private abort = new AbortController();
  private disposed = false;
  private next: number;
  private last = false;
  private started = false;
  private hasPlayed = false;
  private preparing = false;
  private callback = 0;
  private timer: ReturnType<typeof setInterval>;
  private video: HTMLVideoElement;
  private start: number;
  private total: number;
  private fps: number;
  private callbacks: Callbacks;
  private segmentSeconds: number;
  constructor(video: HTMLVideoElement, start: number, total: number, fps: number, callbacks: Callbacks) {
    this.segmentSeconds = Math.max(1, Math.round(5 * fps)) / fps;
    this.video = video; this.start = start; this.total = total; this.fps = fps; this.callbacks = callbacks;
    if (!MediaSource.isTypeSupported(playbackMime)) throw Error('This Chromium build cannot play the lossless fragmented preview transport.');
    this.next = start;
    this.url = URL.createObjectURL(this.source);
    video.src = this.url;
    video.addEventListener('waiting', this.waiting);
    video.addEventListener('playing', this.playing);
    video.addEventListener('ended', this.ended);
    video.addEventListener('error', this.mediaError);
    this.source.addEventListener('sourceopen', () => {
      if (this.disposed) return;
      try { this.buffer = this.source.addSourceBuffer(playbackMime); void this.prepare(); }
      catch (error) { this.fail(error); }
    }, { once: true });
    this.timer = setInterval(() => { if (!this.disposed) void this.prepare(); }, 100);
    callbacks.state('preparing');
  }
  private waiting = () => { if (!this.disposed && this.hasPlayed && !this.video.ended) this.callbacks.state('buffering'); };
  private playing = () => { if (!this.disposed) { this.hasPlayed = true; this.callbacks.state(this.preparing ? 'preparing-next' : 'playing'); } };
  private ended = () => { if (!this.disposed) { this.callbacks.position(this.total); this.callbacks.state('ended'); } };
  private mediaError = () => this.fail(Error('Chromium could not decode the prepared timeline buffer.'));
  private position = (_now: number, metadata: VideoFrameCallbackMetadata) => {
    if (this.disposed) return;
    // The shared media A/V clock is authoritative, including a real underrun.
    this.callbacks.position(Math.min(this.total, this.start + Math.round(metadata.mediaTime * this.fps)));
    if (!this.disposed) this.callback = this.video.requestVideoFrameCallback(this.position);
  };
  private update(operation: () => void): Promise<void> {
    const buffer = this.buffer!;
    return new Promise((resolve, reject) => {
      const clean = () => { buffer.removeEventListener('updateend', done); buffer.removeEventListener('error', error); this.abort.signal.removeEventListener('abort', error); };
      const done = () => { clean(); resolve(); };
      const error = () => { clean(); reject(Error('Playback buffer update was cancelled or failed.')); };
      buffer.addEventListener('updateend', done, { once: true }); buffer.addEventListener('error', error, { once: true }); this.abort.signal.addEventListener('abort', error, { once: true });
      try { operation(); } catch (e) { clean(); reject(e); }
    });
  }
  private async prepare() {
    if (this.disposed || !this.buffer || this.preparing || this.last) return;
    const end = (this.next - this.start) / this.fps;
    // Refill below four segment durations; one append may raise ready lead to
    // five. With one segment behind the clock, retention is at most six.
    if (this.started && end - this.video.currentTime >= 4 * this.segmentSeconds) return;
    this.preparing = true;
    this.callbacks.state(this.started ? 'preparing-next' : 'preparing');
    try {
      const result = await this.callbacks.request(this.next);
      if (this.disposed) return;
      if (result.transport !== 'mse' || result.startFrame !== this.next || result.frameCount <= 0 || result.frameCount > Math.max(1, Math.round(5 * this.fps)) || result.totalFrames !== this.total || this.next + result.frameCount > this.total) throw Error('Playback received an unexpected segment.');
      const response = await fetch(result.url, { signal: this.abort.signal });
      const length = Number(response.headers.get('Content-Length'));
      if (!response.ok || !length || length > maxPlaybackBytes) throw Error('Prepared segment exceeds the playback byte budget or is unavailable.');
      const bytes = await response.arrayBuffer();
      if (this.disposed) return;
      if (bytes.byteLength > maxPlaybackBytes) throw Error('Prepared segment exceeds the playback byte budget.');
      // Release old coded frames before appending. Four lookahead segments and
      // five seconds behind the clock bound retention independently of duration.
      if (this.video.currentTime > this.segmentSeconds) await this.update(() => this.buffer!.remove(0, this.video.currentTime - this.segmentSeconds));
      if (this.disposed) return;
      const left = (result.startFrame - this.start) / this.fps, right = (result.startFrame + result.frameCount - this.start) / this.fps;
      this.buffer.timestampOffset = left;
      this.buffer.appendWindowEnd = right;
      this.buffer.appendWindowStart = left;
      await this.update(() => this.buffer!.appendBuffer(bytes));
      if (this.disposed) return;
      this.next += result.frameCount;
      this.last = this.next >= this.total;
      this.callbacks.segment(result);
      this.video.dispatchEvent(new CustomEvent('elma-buffered', { detail: { ...result, bufferedStart: left, bufferedEnd: right, mediaTime: this.video.currentTime, retainedStart: this.buffer.buffered.start(0), retainedEnd: this.buffer.buffered.end(this.buffer.buffered.length - 1) } }));
      if (this.last) { this.source.duration = right; this.source.endOfStream(); }
      // Start with three complete segments when possible. The measured cold third segment exceeded ten seconds. This is observable
      // preparation time, not an instant-play claim or a whole-timeline render.
      if (!this.started && (this.last || right >= 3 * this.segmentSeconds - 1e-9)) {
        this.started = true;
        this.callback = this.video.requestVideoFrameCallback(this.position);
        await this.video.play();
      }
    } catch (error) { if (!this.disposed) this.fail(error); }
    finally { this.preparing = false; if (!this.disposed && this.started && this.video.readyState >= 3) this.callbacks.state('playing'); }
  }
  private fail(error: unknown) {
    if (this.disposed) return;
    this.callbacks.state('failed');
    this.callbacks.error(error instanceof Error ? error : Error(String(error)));
    this.dispose();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; clearInterval(this.timer); this.abort.abort(); this.callbacks.cancel();
    this.video.pause(); this.video.cancelVideoFrameCallback(this.callback);
    this.video.removeEventListener('waiting', this.waiting); this.video.removeEventListener('playing', this.playing); this.video.removeEventListener('ended', this.ended); this.video.removeEventListener('error', this.mediaError);
    if (this.buffer && this.source.readyState === 'open') { try { if (this.buffer.updating) this.buffer.abort(); this.source.removeSourceBuffer(this.buffer); } catch { /* Closing a source already detached by Chromium. */ } }
    this.video.removeAttribute('src'); this.video.load(); URL.revokeObjectURL(this.url);
  }
}
