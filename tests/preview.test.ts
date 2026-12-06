import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir, stat, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { ProjectService } from '../src/main/projects.ts';
import { PreviewService, runMediaProcess } from '../src/main/preview.ts';
import { previewResponse } from '../src/main/preview-protocol.ts';
import { compilePreview } from '../src/domain/preview-plan.ts';
import { defaultSettings } from '../src/shared/project.ts';
import type { ProjectSession } from '../src/shared/project.ts';
import type { Operation } from '../src/domain/commands.ts';
import type { PreviewResult } from '../src/shared/preview.ts';
import { frameTime, zero } from '../src/shared/time.ts';
const execute = promisify(execFile), fps = { numerator: 30000, denominator: 1001 }, at = (f: number) => frameTime(f, fps);
let directory: string, media: string, image: string;
const measurements: unknown[] = [];
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'elma-preview-')); media = join(directory, 'colors.mp4'); image = join(directory, 'still.png');
  await execute('ffmpeg', ['-v','error','-y','-f','lavfi','-i', 'color=red:s=160x90:r=30000/1001:d=2.002','-f','lavfi','-i','color=green:s=160x90:r=30000/1001:d=2.002','-f','lavfi','-i','color=blue:s=160x90:r=30000/1001:d=2.002','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=6.006', '-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]','-map','3:a','-c:v','libx264','-threads','1','-g','60','-pix_fmt','yuv420p','-c:a','aac','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',media]);
  await execute('ffmpeg', ['-v','error','-y','-f','lavfi','-i','color=yellow:s=160x90','-frames:v','1','-threads','1',image]);
});
after(async () => {
  await (await import('node:fs/promises')).mkdir(join(process.cwd(), '.desktop-test'), { recursive: true });
  await writeFile(join(process.cwd(), '.desktop-test', 'preview-unit-measurements.json'), JSON.stringify(measurements,null,2));
  await rm(directory, { recursive:true, force:true });
});
const revision = (s: ProjectSession) => ({ sessionId:s.sessionId, expectedRevision:s.project.revision });
async function setup() {
  const projects = new ProjectService(); let state = await projects.create({name:'Preview tests',settings:{...defaultSettings,fps}});
  state = (await projects.importMedia(revision(state), async()=>[media,image])).session;
  const assets = Object.values(state.project.mediaAssets), video = assets.find(a=>a.kind==='video')!, still = assets.find(a=>a.kind==='image')!;
  const cacheDirectory=join(directory,randomUUID());
  const service = new PreviewService(cacheDirectory,()=>projects.current()); let sequence=0;
  const edit = async(operation:Operation)=>projects.edit({sessionId:projects.current()!.sessionId,command:{id:randomUUID(),projectId:state.project.id,expectedRevision:projects.current()!.project.revision,origin:'ui',intent:operation.type,operation}});
  const preview = async(kind:'still'|'segment',frame:number) => { const s=projects.current()!; const result=await service.request({...revision(s),sequence:++sequence,kind,frame}); measurements.push({kind,frame,frames:result.frameCount,cacheHit:result.cacheHit,totalMs:result.totalMs,renderMs:result.renderMs}); return result; };
  const path = (r:PreviewResult)=>service.resolve(new URL(r.url).pathname.slice(1))!.file;
  return {projects,service,edit,preview,path,video,still,cacheDirectory};
}
async function rgb(path:string, seconds=0) {
  const {stdout}=await execute('ffmpeg',['-v','error','-ss',String(seconds),'-i',path,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer'});
  return [...stdout.subarray(0,3)];
}
function color(actual:number[], expected:'red'|'green'|'blue'|'black'|'yellow') {
  const [r,g,b]=actual;
  if(expected==='red')assert.ok(r>180&&g<40&&b<40, String(actual));
  if(expected==='green')assert.ok(g>80&&r<40&&b<40, String(actual));
  if(expected==='blue')assert.ok(b>180&&r<40&&g<40, String(actual));
  if(expected==='black')assert.ok(Math.max(r,g,b)<8, String(actual));
  if(expected==='yellow')assert.ok(r>180&&g>180&&b<40, String(actual));
}
async function rms(path:string,start=0,duration=0.1) {
  const {stdout}=await execute('ffmpeg',['-v','error','-ss',String(start),'-i',path,'-t',String(duration),'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer'});
  let sum=0;for(let i=0;i<stdout.length;i+=4)sum+=stdout.readFloatLE(i)**2;
  return Math.sqrt(sum/(stdout.length/4));
}
test('real timeline stills use correct seek, trim, split order and exact NTSC frame boundaries',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());
  const before=await readFile(media), identity=(await stat(media)).mtimeMs;
  let state=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});
  const first=Object.values(state.project.timelines[state.project.activeTimelineId].clips).find(c=>state.project.timelines[state.project.activeTimelineId].tracks[c.trackId].kind==='video')!;
  color(await rgb(f.path(await f.preview('still',59))),'red');
  color(await rgb(f.path(await f.preview('still',60))),'green');
  color(await rgb(f.path(await f.preview('still',120))),'blue');
  color(await rgb(f.path(await f.preview('still',179))),'blue');
  await f.edit({type:'trimClip',clipId:first.id,start:at(60),sourceIn:at(60),duration:at(120)});
  await f.edit({type:'moveClips',clipId:first.id,start:zero});
  color(await rgb(f.path(await f.preview('still',0))),'green');
  state=await f.edit({type:'splitClips',clipId:first.id,at:at(60)});
  const right=Object.values(state.project.timelines[state.project.activeTimelineId].clips).find(c=>c.sourceIn.numerator===at(120).numerator&&c.sourceIn.denominator===at(120).denominator)!;
  await f.edit({type:'moveClips',clipId:first.id,start:at(180)});await f.edit({type:'moveClips',clipId:right.id,start:zero});
  color(await rgb(f.path(await f.preview('still',0))),'blue');color(await rgb(f.path(await f.preview('still',180))),'green');
  assert.deepEqual(await readFile(media),before);assert.equal((await stat(media)).mtimeMs,identity);
});
test('segments preserve black/silent gaps, explicit linked audio once, still images and disabled tracks',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());
  await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:at(30),duration:at(60)});
  await f.edit({type:'addClip',assetId:f.still.id,trackKind:'video',start:at(100),duration:at(20)});
  const result=await f.preview('segment',0), path=f.path(result);
  assert.equal(result.frameCount,120);color(await rgb(path,0.3),'black');color(await rgb(path,1.4),'red');color(await rgb(path,3.5),'yellow');
  assert.ok(await rms(path,0.2)<0.0001);assert.ok(await rms(path,3.4)<0.0001);
  const sourceRms=await rms(media,0.3), renderedRms=await rms(path,1.4);assert.ok(renderedRms/sourceRms>0.95&&renderedRms/sourceRms<1.05,`${sourceRms} ${renderedRms}`);
  await f.edit({type:'setTrackEnabled',trackKind:'video',enabled:false});const disabled=f.path(await f.preview('segment',0));color(await rgb(disabled,1.4),'black');assert.ok(await rms(disabled,1.4)>0.02);
  await f.edit({type:'setTrackEnabled',trackKind:'audio',enabled:false});assert.ok(await rms(f.path(await f.preview('segment',0)),1.4)<0.0001);
});
test('five-second segments are deterministic, validated, cached and consistent after project reopen',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());
  let state=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});
  assert.deepEqual(compilePreview(state.project,'segment',0),compilePreview(state.project,'segment',0));
  const first=await f.preview('segment',0);assert.equal(first.frameCount,150);assert.equal(first.height,720);assert.equal(first.width,1280);
  const bytes=await readFile(f.path(first));const cached=await f.preview('segment',0);assert.equal(cached.cacheHit,true);assert.deepEqual(await readFile(f.path(cached)),bytes);
  const file=join(directory,'saved.json');state=await f.projects.save(revision(state),async()=>file);await f.projects.open(file);
  const reopened=await f.preview('segment',0);assert.equal(reopened.cacheHit,true);assert.deepEqual(await readFile(f.path(reopened)),bytes);
  const response=await previewResponse(new Request(reopened.url,{headers:{Range:'bytes=0-15'}}),f.service);assert.equal(response.status,206);assert.equal((await response.arrayBuffer()).byteLength,16);
  assert.equal((await previewResponse(new Request('elma-preview://cache/../../etc/passwd'),f.service)).status,404);
});
test('missing and changed sources fail; obsolete or cancelled outputs never publish and partial files are removed',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());
  await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});
  const s=f.projects.current()!;
  const first=f.service.request({...revision(s),sequence:100,kind:'segment',frame:0});
  const second=f.service.request({...revision(s),sequence:101,kind:'still',frame:120});
  await assert.rejects(first,{code:'CANCELLED'});const result=await second;color(await rgb(f.path(result)),'blue');
  await assert.rejects(f.service.request({...revision(s),sequence:99,kind:'still',frame:0}),{code:'STALE_PREVIEW'});
  const cancelled=f.service.request({...revision(s),sequence:102,kind:'segment',frame:30});f.service.cancel(102);await assert.rejects(cancelled,{code:'CANCELLED'});
  const stale=f.service.request({...revision(s),sequence:103,kind:'segment',frame:60});await f.edit({type:'setTrackEnabled',trackKind:'audio',enabled:false});await assert.rejects(stale);
  assert.ok((await readdir(f.cacheDirectory)).every(name=>!name.includes('.part.')));
  assert.equal(f.service.resolve(new URL(result.url).pathname.slice(1)),null);
  const bad=structuredClone(f.projects.current()!);bad.project.mediaAssets[f.video.id].locator.path=join(directory,'missing.mp4');
  const missing=new PreviewService(join(directory,'missing-cache'),()=>bad);t.after(()=>missing.dispose());
  await assert.rejects(missing.request({...revision(bad),sequence:1,kind:'segment',frame:0}),{code:'MISSING_MEDIA'});
  const controller=new AbortController();const child=runMediaProcess('ffmpeg',['-re','-f','lavfi','-i','color=black','-t','60','-f','null','-'],controller.signal);setTimeout(()=>controller.abort(),100);await assert.rejects(child,{code:'CANCELLED'});
});
test('VFR selection follows original presentation intervals and preserves nonzero timestamp origins',async t=>{
  const vfr=join(directory,'vfr.mkv');
  await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=black:s=160x90:r=30:d=2', '-vf', "geq=r='if(eq(mod(N,2),0),255,0)':g=0:b='if(eq(mod(N,2),1),255,0)',select='eq(mod(n,5),0)+eq(mod(n,5),1)'",'-fps_mode','vfr','-c:v','ffv1','-threads','1','-output_ts_offset','3',vfr]);
  const frames=JSON.parse((await execute('ffprobe',['-v','error','-select_streams','v','-show_frames','-show_entries','frame=best_effort_timestamp_time','-of','json',vfr])).stdout).frames;
  const f=await setup();t.after(()=>f.service.dispose());const state=(await f.projects.importMedia(revision(f.projects.current()!),async()=>[vfr])).session;
  const asset=Object.values(state.project.mediaAssets).find(a=>a.label==='vfr.mkv')!;
  await f.edit({type:'addClip',assetId:asset.id,trackKind:'video',start:zero,duration:at(45)});
  for(const n of [0,1,2,4,5,6,9,11,30]) {
    const target=n*1001/30000, origin=Number(asset.startTime!.numerator)/asset.startTime!.denominator;
    let selected=0;for(let i=0;i<frames.length;i++)if(Number(frames[i].best_effort_timestamp_time)-origin<=target+1e-9)selected=i;
    const expected=(await execute('ffmpeg',['-v','error','-i',vfr,'-vf',`select=eq(n\\,${selected}),scale=1:1`,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer'})).stdout;
    const actual=await rgb(f.path(await f.preview('still',n)));assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<8),`frame ${n}: ${actual} expected ${[...expected]}`);
  }
  const segment=f.path(await f.preview('segment',1));
  const pixels=(await execute('ffmpeg',['-v','error','-i',segment,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer'})).stdout;
  for(const n of [1,2,6,11,30]) {
    const paused=await rgb(f.path(await f.preview('still',n))), actual=[...pixels.subarray((n-1)*3,n*3)];
    assert.ok(actual.every((v,i)=>Math.abs(v-paused[i])<8),`VFR still/segment parity frame ${n}`);
  }
});
test('audio and video start offsets retain their common source clock',async t=>{
  const offset=join(directory,'offset.mkv');
  await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=red:s=160x90:r=30000/1001:d=2','-itsoffset','0.2','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=1.8','-map','0:v','-map','1:a','-c:v','ffv1','-threads','1','-c:a','pcm_s16le',offset]);
  const f=await setup();t.after(()=>f.service.dispose());const s=(await f.projects.importMedia(revision(f.projects.current()!),async()=>[offset])).session;
  const asset=Object.values(s.project.mediaAssets).find(a=>a.label==='offset.mkv')!;
  await f.edit({type:'addClip',assetId:asset.id,trackKind:'video',start:zero,duration:at(45)});
  const output=f.path(await f.preview('segment',0));assert.ok(await rms(output,0.02,0.05)<0.0001);assert.ok(await rms(output,0.3)>0.02);
});
test('cache quota and partial cleanup are enforced and changed sources are rejected',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());const s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(60)});
  const cache=join(directory,'tiny-cache'), bounded=new PreviewService(cache,()=>f.projects.current(),100);t.after(()=>bounded.dispose());
  await assert.rejects(bounded.request({...revision(s),sequence:1,kind:'still',frame:0}),{code:'CACHE_LIMIT'});
  assert.equal((await readdir(cache)).filter(n=>n.endsWith('.png')||n.includes('.part.')).length,0);
  const changed=structuredClone(s);changed.project.mediaAssets[f.video.id].identity.size++;
  const stale=new PreviewService(join(directory,'changed-cache'),()=>changed);t.after(()=>stale.dispose());
  await assert.rejects(stale.request({...revision(changed),sequence:1,kind:'segment',frame:0}),{code:'SOURCE_CHANGED'});
});
test('encoded A/V marker offset stays within one 30000/1001 output frame',async t=>{
  const marker=join(directory,'sync.mkv');
  await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=black:s=160x90:r=30000/1001:d=1','-f','lavfi','-i',"aevalsrc='if(between(t,0.1001,0.1201),0.8*sin(2*PI*1000*t),0)':s=48000:d=1",'-vf',"drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='gte(t,0.1001)'",'-c:v','ffv1','-threads','1','-c:a','pcm_s16le',marker]);
  const f=await setup();t.after(()=>f.service.dispose());const s=(await f.projects.importMedia(revision(f.projects.current()!),async()=>[marker])).session;
  const asset=Object.values(s.project.mediaAssets).find(a=>a.label==='sync.mkv')!;
  await f.edit({type:'addClip',assetId:asset.id,trackKind:'video',start:zero,duration:at(27)});
  const output=f.path(await f.preview('segment',0));
  const video=(await execute('ffmpeg',['-v','error','-i',output,'-vf','scale=1:1','-pix_fmt','gray','-f','rawvideo','pipe:1'],{encoding:'buffer'})).stdout;
  const audio=(await execute('ffmpeg',['-v','error','-i',output,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer'})).stdout;
  const firstVideo=video.findIndex(v=>v>128);let firstAudio=-1;for(let i=0;i<audio.length;i+=4)if(Math.abs(audio.readFloatLE(i))>0.1){firstAudio=i/4;break;}
  assert.ok(firstVideo>=0&&firstAudio>=0);const offset=firstAudio/48000-firstVideo*1001/30000;
  measurements.push({syncOffsetSeconds:offset,firstVideoFrame:firstVideo,firstAudioSample:firstAudio});assert.ok(Math.abs(offset)<=1001/30000,`A/V offset ${offset}`);
});

test('bounded fragmented playback uses the same picture plan and lossless padded audio without altering file preview', async t => {
  const f = await setup(); t.after(() => f.service.dispose());
  await f.edit({ type: 'addClip', assetId: f.video.id, trackKind: 'video', start: zero, duration: at(180) });
  const before = JSON.stringify(f.projects.current()!.project);
  const ordinary = await f.preview('segment', 0);
  const state = f.projects.current()!;
  const fragmented = await f.service.request({ ...revision(state), sequence: 100, kind: 'segment', transport: 'mse', frame: 0 });
  assert.equal(fragmented.frameCount, ordinary.frameCount); assert.equal(fragmented.transport, 'mse');
  const { stdout: a } = await execute('ffmpeg', ['-v','error','-i',f.path(ordinary),'-map','0:v','-f','framemd5','pipe:1']);
  const { stdout: b } = await execute('ffmpeg', ['-v','error','-i',f.path(fragmented),'-map','0:v','-f','framemd5','pipe:1']);
  assert.equal(a, b, 'Transport does not change decoded video');
  const probe = JSON.parse((await execute('ffprobe',['-v','error','-show_streams','-of','json',f.path(fragmented)])).stdout);
  const audio = probe.streams.find((s: {codec_type:string}) => s.codec_type === 'audio');
  assert.equal(audio.codec_name, 'flac'); assert.equal(Number(audio.sample_rate), 48000);
  assert.ok(Number(audio.duration) >= 5.005 && Number(audio.duration) <= 5.101);
  assert.equal(JSON.stringify(f.projects.current()!.project), before);
  const hit = await f.service.request({ ...revision(state), sequence: 101, kind: 'segment', transport: 'mse', frame: 0 });
  assert.equal(hit.cacheHit, true);
  await assert.rejects(f.service.request({ ...revision(state), sequence: 102, kind: 'still', transport: 'mse', frame: 0 }), {code:'INVALID_RANGE'});
});

test('MSE cache reuse rejects missing sources and cancelling a running worker removes partials', async t => {
  const f = await setup(); t.after(() => f.service.dispose());
  await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});
  const state=f.projects.current()!, request={...revision(state),kind:'segment' as const,transport:'mse' as const,frame:0};
  const pending=f.service.request({...request,sequence:200});
  let partial=false;for(let i=0;i<400&&!partial;i++){partial=(await readdir(f.cacheDirectory)).some(name=>name.includes('.part.'));if(!partial)await new Promise(r=>setTimeout(r,10));}
  assert.ok(partial,'Actual FFmpeg output was started before cancellation');f.service.cancel(200);
  await assert.rejects(pending,{code:'CANCELLED'});
  assert.ok((await readdir(f.cacheDirectory)).every(name=>!name.includes('.part.')));
  await f.service.request({...request,sequence:201});
  await rename(media,media+'.missing');
  try { await assert.rejects(f.service.request({...request,sequence:202}),{code:'MISSING_MEDIA'}); }
  finally { await rename(media+'.missing',media); }
  await assert.rejects(f.service.request({...request,expectedRevision:state.project.revision+1,sequence:203}),{code:'STALE_REVISION'});
});
