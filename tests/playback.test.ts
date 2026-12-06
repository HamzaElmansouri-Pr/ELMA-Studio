import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { TimelinePlayback } from '../src/renderer/playback.ts';
import type { PreviewResult } from '../src/shared/preview.ts';

class Buffer extends EventTarget {
  updating = false; timestampOffset = 0; appendWindowStart = 0; appendWindowEnd = Infinity;
  appended = 0; removed = false;
  buffered = { length: 1, start: () => 0, end: () => this.appendWindowEnd };
  appendBuffer() { this.appended++; queueMicrotask(() => this.dispatchEvent(new Event('updateend'))); }
  remove() { queueMicrotask(() => this.dispatchEvent(new Event('updateend'))); }
  abort() { this.updating = false; }
}
class Source extends EventTarget {
  static isTypeSupported() { return true; }
  static latest: Source;
  readyState = 'open'; duration = 0; buffer = new Buffer();
  constructor() { super(); Source.latest = this; queueMicrotask(() => this.dispatchEvent(new Event('sourceopen'))); }
  addSourceBuffer() { return this.buffer; }
  removeSourceBuffer() { this.buffer.removed = true; }
  endOfStream() { this.readyState = 'ended'; }
}
class Video extends EventTarget {
  src = ''; currentTime = 0; plays = 0; pauses = 0;
  play() { this.plays++; return Promise.resolve(); }
  pause() { this.pauses++; }
  load() {}
  removeAttribute() { this.src = ''; }
  requestVideoFrameCallback(_callback?: VideoFrameRequestCallback) { return 1; }
  cancelVideoFrameCallback() {}
}
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
const segment = (frame: number): PreviewResult => ({ sequence: frame + 1, sessionId: 'session', revision: 1, kind: 'segment', transport: 'mse', url: 'https://test/segment', startFrame: frame, frameCount: 150, totalFrames: 4500, width: 1280, height: 720, cacheHit: true, totalMs: 1, renderMs: 0 });
function environment(t: TestContext) {
  const original = { MediaSource: globalThis.MediaSource, fetch: globalThis.fetch, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  let revoked = 0, fetched = 0;
  globalThis.MediaSource = Source as unknown as typeof MediaSource;
  URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => { revoked++; };
  globalThis.fetch = async () => { fetched++; return new Response(new Uint8Array(8), { headers: { 'Content-Length': '8' } }); };
  t.after(() => { globalThis.MediaSource = original.MediaSource; globalThis.fetch = original.fetch; URL.createObjectURL = original.create; URL.revokeObjectURL = original.revoke; });
  return { revoked: () => revoked, fetched: () => fetched };
}
test('cancelled asynchronous preparation never fetches, appends or starts outdated playback', async t => {
  const env = environment(t), video = new Video(); let resolve!: (r: PreviewResult) => void, cancelled = 0;
  const player = new TimelinePlayback(video as unknown as HTMLVideoElement, 0, 4500, 30, { request: () => new Promise(r => { resolve = r; }), cancel: () => cancelled++, state: () => {}, position: () => {}, segment: () => {}, error: e => assert.fail(e) });
  await pause(10); player.dispose(); resolve(segment(0)); await pause(20);
  assert.equal(env.fetched(), 0); assert.equal(Source.latest.buffer.appended, 0); assert.equal(video.plays, 0);
  assert.equal(cancelled, 1); assert.equal(env.revoked(), 1); assert.equal(Source.latest.buffer.removed, true);
});
test('startup preparation is serial and stops at a bounded lookahead even on a long timeline', async t => {
  environment(t); const video = new Video(); let requests = 0, concurrent = 0, peak = 0;
  const player = new TimelinePlayback(video as unknown as HTMLVideoElement, 0, 1000000, 30, { request: async frame => { requests++; if(requests===4){assert.equal(video.plays,1,'Playback starts after three segments before steady lookahead grows');assert.equal(Source.latest.buffer.appended,3);} concurrent++; peak = Math.max(peak, concurrent); await pause(20); concurrent--; return { ...segment(frame), totalFrames: 1000000 }; }, cancel: () => {}, state: () => {}, position: () => {}, segment: () => {}, error: e => assert.fail(e) });
  t.after(() => player.dispose()); await pause(550);
  assert.equal(requests, 4); assert.equal(peak, 1); assert.equal(video.plays, 1); assert.equal(Source.latest.buffer.appended, 4);
});
test('an unavailable prepared source fails explicitly and releases the media clock', async t => {
  environment(t); globalThis.fetch = async () => new Response(null, { status: 410 });
  const video = new Video(), errors: string[] = [];
  const player = new TimelinePlayback(video as unknown as HTMLVideoElement, 0, 4500, 30, { request: async frame => segment(frame), cancel: () => {}, state: () => {}, position: () => assert.fail('No clock advance without media'), segment: () => assert.fail('No publication'), error: e => errors.push(e.message) });
  t.after(() => player.dispose()); await pause(50);
  assert.equal(errors.length, 1); assert.equal(video.plays, 0); assert.equal(video.src, '');
});
test('oversized transport is rejected before materializing its body', async t => {
  const env=environment(t);let read=false,failures=0;
  globalThis.fetch=async()=>{const response=new Response(new Uint8Array(8),{headers:{'Content-Length':String(64*1024*1024+1)}});response.arrayBuffer=async()=>{read=true;return new ArrayBuffer(8)};return response;};
  const video=new Video(),player=new TimelinePlayback(video as unknown as HTMLVideoElement,0,4500,30,{request:async frame=>segment(frame),cancel:()=>{},state:()=>{},position:()=>assert.fail('No clock advance'),segment:()=>assert.fail('No append'),error:()=>failures++});
  t.after(()=>player.dispose());await pause(50);
  assert.equal(read,false);assert.equal(failures,1);assert.equal(video.plays,0);assert.equal(env.revoked(),1);
});

test('synchronous disposal from a position observer cannot schedule another frame callback', async t => {
  environment(t); const video=new Video(); let callback: VideoFrameRequestCallback | undefined, scheduled=0,cancelled=0;
  video.requestVideoFrameCallback=fn=>{callback=fn;return ++scheduled;};video.cancelVideoFrameCallback=()=>{cancelled++;};
  let player:TimelinePlayback;
  player=new TimelinePlayback(video as unknown as HTMLVideoElement,0,150,30,{request:async frame=>({...segment(frame),totalFrames:150}),cancel:()=>{},state:()=>{},position:()=>player.dispose(),segment:()=>{},error:e=>assert.fail(e)});
  t.after(()=>player.dispose());await pause(50);assert.equal(scheduled,1);
  callback!(0,{mediaTime:0} as VideoFrameCallbackMetadata);
  assert.equal(scheduled,1);assert.equal(cancelled,1);assert.equal(video.src,'');
});
