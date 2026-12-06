import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir, stat, rename, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { ProjectService } from '../src/main/projects.ts';
import { ExportService } from '../src/main/export.ts';
import { PreviewService } from '../src/main/preview.ts';
import { compileExport, compilePreview } from '../src/domain/preview-plan.ts';
import { defaultSettings } from '../src/shared/project.ts';
import type { ProjectSession } from '../src/shared/project.ts';
import type { Operation } from '../src/domain/commands.ts';
import { frameTime, zero } from '../src/shared/time.ts';
const execute = promisify(execFile), fps = { numerator: 30000, denominator: 1001 }, at = (f: number) => frameTime(f, fps);
let directory: string, media: string, image: string, audio: string;
const reports: unknown[] = [];
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'elma-export-')); media = join(directory, 'source.mp4'); image = join(directory, 'still.png'); audio = join(directory, 'audio.wav');
  await execute('ffmpeg', ['-v','error','-y','-f','lavfi','-i','color=red:s=160x90:r=30000/1001:d=2.002','-f','lavfi','-i','color=green:s=160x90:r=30000/1001:d=2.002','-f','lavfi','-i','color=blue:s=160x90:r=30000/1001:d=2.002','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=6.006','-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]','-map','3:a','-c:v','libx264','-threads','1','-g','60','-pix_fmt','yuv420p','-c:a','aac',media]);
  await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=yellow:s=160x90','-frames:v','1','-threads','1',image]);
  await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=6.006',audio]);
});
after(async()=>{await (await import('node:fs/promises')).mkdir('.desktop-test',{recursive:true});await writeFile('.desktop-test/export-unit-measurements.json',JSON.stringify(reports,null,2));await rm(directory,{recursive:true,force:true});});
const revision=(s:ProjectSession)=>({sessionId:s.sessionId,expectedRevision:s.project.revision});
async function setup(width=320,height=180) {
  const projects=new ProjectService();let state=await projects.create({name:'Export test',settings:{...defaultSettings,width,height,fps}});
  state=(await projects.importMedia(revision(state),async()=>[media,image,audio])).session;
  const assets=Object.values(state.project.mediaAssets),video=assets.find(a=>a.kind==='video')!,still=assets.find(a=>a.kind==='image')!,sound=assets.find(a=>a.kind==='audio')!;
  const service=new ExportService(()=>projects.current());
  const edit=async(operation:Operation)=>projects.edit({sessionId:projects.current()!.sessionId,command:{id:randomUUID(),projectId:state.project.id,expectedRevision:projects.current()!.project.revision,origin:'ui',intent:operation.type,operation}});
  const start=(file=join(directory,randomUUID()+'.mp4'),quality:'draft'|'balanced'|'high'='balanced')=>{const s=projects.current()!,dest=service.destination(file,s.sessionId);return service.start({...revision(s),destinationId:dest.id,quality});};
  const render=async(file?:string)=>{start(file);const job=(await service.settled())!;assert.equal(job.status,'succeeded',job.error??'');reports.push(job);return job;};
  return {projects,service,edit,start,render,video,still,sound};
}
async function rgb(file:string,frame:number){const {stdout}=await execute('ffmpeg',['-v','error','-i',file,'-vf',`select=eq(n\\,${frame}),scale=1:1`,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer'});assert.equal(stdout.length,3);return [...stdout];}
function color(rgb:number[],expected:string){const[r,g,b]=rgb;assert.ok(expected==='red'?r>180&&g<40&&b<40:expected==='green'?g>80&&r<40&&b<40:expected==='blue'?b>180&&r<40&&g<40:expected==='yellow'?r>180&&g>180&&b<40:Math.max(r,g,b)<8,`${expected}: ${rgb}`);}
async function pcm(file:string,start=0,duration=.1){return (await execute('ffmpeg',['-v','error','-ss',String(start),'-i',file,'-t',String(duration),'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer'})).stdout;}
function rms(buffer:Buffer){let sum=0;for(let i=0;i<buffer.length;i+=4)sum+=buffer.readFloatLE(i)**2;return Math.sqrt(sum/(buffer.length/4));}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
test('full original-resolution export has exact NTSC count, codecs, duration and immutable source; preview parity',async t=>{
  const f=await setup(1280,720);t.after(()=>f.service.dispose());const original=await readFile(media),mtime=(await stat(media)).mtimeMs;
  const state=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});
  const job=await f.render();assert.deepEqual(job.metadata,{width:1280,height:720,fps:'30000/1001',frames:180,duration:6.006,videoCodec:'h264',audioCodec:'aac',sampleRate:48000,channels:2,bytes:job.metadata!.bytes});assert.ok(job.sourceHashes.length&&job.snapshotHash.length===64);
  const preview=new PreviewService(join(directory,randomUUID()),()=>f.projects.current());t.after(()=>preview.dispose());
  const segment=await preview.request({...revision(state),sequence:1,kind:'segment',frame:0}),path=preview.resolve(new URL(segment.url).pathname.slice(1))!.file;
  for(const frame of [0,59,60,119,120,149]){const expected=frame<60?'red':frame<120?'green':'blue';color(await rgb(job.path,frame),expected);const a=await rgb(job.path,frame),b=await rgb(path,frame);assert.ok(a.every((v,i)=>Math.abs(v-b[i])<=5));}
  const a=await pcm(job.path,.5,3),b=await pcm(path,.5,3);assert.equal(a.length,b.length);let diff=0,total=0;for(let i=0;i<a.length;i+=4){diff+=(a.readFloatLE(i)-b.readFloatLE(i))**2;total+=b.readFloatLE(i)**2;}assert.ok(diff/total<.01,'Audio parity within 1% energy error');
  assert.deepEqual(await readFile(media),original);assert.equal((await stat(media)).mtimeMs,mtime);
});
test('trim/split/reorder uses same graph semantics and save/reopen exports same edit',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});
  const clip=Object.values(s.project.timelines[s.project.activeTimelineId].clips).find(c=>s.project.timelines[s.project.activeTimelineId].tracks[c.trackId].kind==='video')!;
  await f.edit({type:'trimClip',clipId:clip.id,start:at(60),sourceIn:at(60),duration:at(120)});await f.edit({type:'moveClips',clipId:clip.id,start:zero});s=await f.edit({type:'splitClips',clipId:clip.id,at:at(60)});
  const right=Object.values(s.project.timelines[s.project.activeTimelineId].clips).find(c=>c.start.numerator===at(60).numerator&&s.project.timelines[s.project.activeTimelineId].tracks[c.trackId].kind==='video')!;
  await f.edit({type:'moveClips',clipId:clip.id,start:at(120)});await f.edit({type:'moveClips',clipId:right.id,start:zero});s=await f.edit({type:'moveClips',clipId:clip.id,start:at(60)});
  const first=await f.render();color(await rgb(first.path,0),'blue');color(await rgb(first.path,59),'blue');color(await rgb(first.path,60),'green');color(await rgb(first.path,119),'green');
  const saved=join(directory,randomUUID()+'.json');await f.projects.save(revision(s),async()=>saved);s=await f.projects.open(saved);const second=await f.render();assert.deepEqual(await readFile(second.path),await readFile(first.path));
  const exported=compileExport(s.project),preview=compilePreview(s.project,'segment',0),scale=preview.width/exported.width;
  // Target dimensions and the project-pixel-to-output-pixel offset factor are the only differences for this <5s timeline.
  assert.equal(exported.graph,preview.graph.replaceAll(`${preview.width}x${preview.height}`,`${exported.width}x${exported.height}`).replaceAll(`${preview.width}:${preview.height}`,`${exported.width}:${exported.height}`).replaceAll(`)*${scale}`,`)*1`));
});
test('images, black/silent gaps, linked audio exactly once and disabled tracks',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:at(30),duration:at(60)});await f.edit({type:'addClip',assetId:f.still.id,trackKind:'video',start:at(100),duration:at(20)});
  let job=await f.render();for(const[frame,c]of [[0,'black'],[29,'black'],[30,'red'],[89,'red'],[90,'black'],[100,'yellow'],[119,'yellow']]as const)color(await rgb(job.path,frame),c);
  assert.ok(rms(await pcm(job.path,.2))<.0001);assert.ok(rms(await pcm(job.path,3.4))<.0001);const ratio=rms(await pcm(job.path,1.4))/rms(await pcm(media,.4));assert.ok(ratio>.95&&ratio<1.05,'Linked audio must not double');
  await f.edit({type:'setTrackEnabled',trackKind:'video',enabled:false});job=await f.render();color(await rgb(job.path,45),'black');assert.ok(rms(await pcm(job.path,1.4))>.02);
  await f.edit({type:'setTrackEnabled',trackKind:'audio',enabled:false});job=await f.render();assert.equal(job.metadata!.frames,120);assert.ok(rms(await pcm(job.path,1.4))<.0001);
});
test('independent audio-only timeline exports black picture and audio with silence',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());await f.edit({type:'addClip',assetId:f.sound.id,trackKind:'audio',start:at(30),sourceIn:at(30),duration:at(60)});const job=await f.render();color(await rgb(job.path,45),'black');assert.ok(rms(await pcm(job.path,.2))<.0001);assert.ok(rms(await pcm(job.path,1.4))>.02);assert.equal(job.metadata!.frames,90);
});
test('frozen snapshot survives active editing; stale starts and duplicate jobs rejected; real progress',async t=>{
  const f=await setup(1920,1080);t.after(()=>f.service.dispose());let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});const before=s.project.revision;
  const dest=f.service.destination(join(directory,randomUUID()+'.mp4'),s.sessionId);assert.throws(()=>f.service.start({...revision(s),expectedRevision:before-1,destinationId:dest.id,quality:'balanced'}),/older project/);
  const job=f.service.start({...revision(s),destinationId:dest.id,quality:'high'});assert.throws(()=>f.start(),/already running/);
  s=await f.edit({type:'setTrackEnabled',trackKind:'video',enabled:false});assert.ok(s.project.revision>before);
  let progress=false;while(f.service.status(job.id).status==='running'){const state=f.service.status(job.id);progress ||= state.progress>0&&state.progress<100;await sleep(40);}
  const result=(await f.service.settled())!;assert.equal(result.status,'succeeded',result.error??'');assert.equal(result.revision,before);color(await rgb(result.path,0),'red');assert.ok(progress,'Observed real intermediate FFmpeg progress');reports.push({...result,progressObserved:progress});
});
test('cancel active FFmpeg export removes partials and never creates final destination',async t=>{
  const f=await setup(1920,1080);t.after(()=>f.service.dispose());await f.edit({type:'addClip',assetId:f.still.id,trackKind:'video',start:zero,duration:at(1800)});const job=f.start(undefined,'high');
  for(let i=0;i<100&&f.service.status(job.id).phase!=='Rendering frozen timeline';i++)await sleep(20);
  assert.equal(f.service.status(job.id).phase,'Rendering frozen timeline');await sleep(100);f.service.cancel(job.id);const result=(await f.service.settled())!;assert.equal(result.status,'cancelled');await assert.rejects(stat(job.path),{code:'ENOENT'});assert.ok(!(await readdir(directory)).some(n=>n.includes(job.id)));
});
test('missing/modified sources and existing or raced destinations are preserved safely',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(60)});
  const existing=join(directory,'preserved.mp4');await writeFile(existing,'previous valid content');f.start(existing);assert.equal((await f.service.settled())!.status,'failed');assert.equal(await readFile(existing,'utf8'),'previous valid content');
  await rename(media,media+'.away');try{f.start();const result=(await f.service.settled())!;assert.equal(result.status,'failed');assert.match(result.error!,/missing/);}finally{await rename(media+'.away',media);}
  const bytes=await readFile(media);try{await appendFile(media,'modified');f.start();const result=(await f.service.settled())!;assert.equal(result.status,'failed');assert.match(result.error!,/changed/);}finally{await writeFile(media,bytes);}
  // Fresh import after restoring the fixture's identity.
  const g=await setup(1920,1080);t.after(()=>g.service.dispose());await g.edit({type:'addClip',assetId:g.video.id,trackKind:'video',start:zero,duration:at(180)});
  const job=g.start(undefined,'high');for(let i=0;i<100&&g.service.status(job.id).phase!=='Rendering frozen timeline';i++)await sleep(20);await writeFile(job.path,'raced destination');const result=(await g.service.settled())!;assert.equal(result.status,'failed');assert.equal(await readFile(job.path,'utf8'),'raced destination');assert.ok(!(await readdir(directory)).some(n=>n.includes(job.id)));
});
test('empty and odd-size export rejects explicitly without changing preview sizing',async t=>{
  const f=await setup(321,181);t.after(()=>f.service.dispose());assert.throws(()=>f.start(),/empty timeline/);const s=await f.edit({type:'addClip',assetId:f.still.id,trackKind:'video',start:zero,duration:at(30)});assert.throws(()=>compileExport(s.project),/even project dimensions/);assert.equal(compilePreview(s.project,'still',0).height%2,0);
  const g=await setup();t.after(()=>g.service.dispose());assert.throws(()=>g.start(),/empty timeline/);
});

test('exported A/V marker remains synchronized within one rational output frame',async t=>{
  const marker=join(directory,'sync.mkv');
  await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=black:s=160x90:r=30000/1001:d=1','-f','lavfi','-i',"aevalsrc='if(between(t,0.1001,0.1201),0.8*sin(2*PI*1000*t),0)':s=48000:d=1",'-vf',"drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='gte(t,0.1001)'",'-c:v','ffv1','-threads','1','-c:a','pcm_s16le',marker]);
  const f=await setup();t.after(()=>f.service.dispose());const s=(await f.projects.importMedia(revision(f.projects.current()!),async()=>[marker])).session;
  const asset=Object.values(s.project.mediaAssets).find(a=>a.label==='sync.mkv')!;
  await f.edit({type:'addClip',assetId:asset.id,trackKind:'video',start:zero,duration:at(27)});const job=await f.render();
  const video=(await execute('ffmpeg',['-v','error','-i',job.path,'-vf','scale=1:1','-pix_fmt','gray','-f','rawvideo','pipe:1'],{encoding:'buffer'})).stdout;
  const audio=await pcm(job.path,0,.8);const firstVideo=video.findIndex(v=>v>128);let firstAudio=-1;for(let i=0;i<audio.length;i+=4)if(Math.abs(audio.readFloatLE(i))>.1){firstAudio=i/4;break;}
  assert.ok(firstVideo>=0&&firstAudio>=0);const offset=firstAudio/48000-firstVideo*1001/30000;assert.ok(Math.abs(offset)<=1001/30000);reports.push({syncOffsetSeconds:offset,firstVideoFrame:firstVideo,firstAudioSample:firstAudio});
});
test('source mutation during rendering fails publication and cleans partial output',async t=>{
  const f=await setup(1920,1080);t.after(()=>f.service.dispose());await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(180)});const bytes=await readFile(media);const job=f.start(undefined,'high');
  try{for(let i=0;i<100&&f.service.status(job.id).phase!=='Rendering frozen timeline';i++)await sleep(20);assert.equal(f.service.status(job.id).phase,'Rendering frozen timeline');await appendFile(media,'source mutation');const result=(await f.service.settled())!;assert.equal(result.status,'failed');assert.match(result.error!,/changed/);await assert.rejects(stat(job.path),{code:'ENOENT'});assert.ok(!(await readdir(directory)).some(n=>n.includes(job.id)));}finally{await writeFile(media,bytes);}
});
test('missing required encoder is reported before any output is created',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(30)});
  const bin=join(directory,'encoder-probe');await (await import('node:fs/promises')).mkdir(bin);await writeFile(join(bin,'ffmpeg'),'#!/bin/sh\nif [ "$1" = "-version" ]; then echo "test FFmpeg without encoders"; else echo "Encoders:"; fi\n',{mode:0o700});
  const previous=process.env.PATH;
  try{process.env.PATH=bin;const job=f.start();const result=(await f.service.settled())!;assert.equal(result.status,'failed');assert.match(result.error!,/does not provide libx264/);await assert.rejects(stat(job.path),{code:'ENOENT'});}finally{process.env.PATH=previous;}
});
test('successful FFmpeg exit cannot publish output with incomplete validation metadata',async t=>{
  const f=await setup();t.after(()=>f.service.dispose());await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(30)});
  const original=(await execute('sh',['-c','command -v ffprobe'])).stdout.trim(),bin=join(directory,'invalid-output-probe');await (await import('node:fs/promises')).mkdir(bin);
  const invalid={streams:[{codec_type:'video',codec_name:'h264',pix_fmt:'yuv420p',color_range:'tv',width:320,height:180,nb_read_frames:'30',avg_frame_rate:'30000/1001',start_time:'0',color_space:'bt709',color_transfer:'bt709',color_primaries:'bt709'},{codec_type:'audio',codec_name:'aac',channels:2,sample_rate:'48000',start_time:'0',duration:'1.001'}],format:{format_name:'mov,mp4',duration:'1.001'}};
  await writeFile(join(bin,'ffprobe'),`#!${process.execPath}\nconst {spawnSync}=require('node:child_process');if(process.argv.includes('-count_frames'))console.log(${JSON.stringify(JSON.stringify(invalid))});else{const r=spawnSync(${JSON.stringify(original)},process.argv.slice(2),{stdio:'inherit'});process.exit(r.status??1);}\n`,{mode:0o700});
  const previous=process.env.PATH;try{process.env.PATH=bin+':'+previous;const job=f.start();const result=(await f.service.settled())!;assert.equal(result.status,'failed');assert.match(result.error!,/failed validation/);await assert.rejects(stat(job.path),{code:'ENOENT'});assert.ok(!(await readdir(directory)).some(n=>n.includes(job.id)));}finally{process.env.PATH=previous;}
});
