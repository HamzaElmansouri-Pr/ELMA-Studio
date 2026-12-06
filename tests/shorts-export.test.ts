import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,stat} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {ProjectService} from '../src/main/projects.ts';
import {ShortsExportService} from '../src/main/shorts-export.ts';
import {defaultSettings} from '../src/shared/project.ts';
import {ShortEditSchema,ShortProjectSchema} from '../src/shared/shorts.ts';
import {frameTime} from '../src/shared/time.ts';
import type {Operation} from '../src/domain/commands.ts';
const run=promisify(execFile),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-shorts-export-'));});
after(async()=>rm(directory,{recursive:true,force:true}));
async function fixture(){
 const video=join(directory,'scene.mp4'),music=join(directory,'music.wav');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=8','-c:v','libx264','-pix_fmt','yuv420p',video]);
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:duration=8','-ar','48000','-ac','2',music]);
 const service=new ProjectService();
 await service.create({name:'Doc',settings:{...defaultSettings,width:320,height:180,fps}});
 const rev=()=>({sessionId:service.current()!.sessionId,expectedRevision:service.current()!.project.revision});
 const edit=(operation:Operation)=>service.edit({sessionId:rev().sessionId,command:{id:randomUUID(),projectId:service.current()!.project.id,expectedRevision:rev().expectedRevision,origin:'ui',intent:operation.type,operation}});
 await service.importMedia(rev(),async()=>[video,music]);
 const assets=Object.values(service.current()!.project.mediaAssets);
 const videoAsset=assets.find(a=>a.kind==='video')!,audioAsset=assets.find(a=>a.kind==='audio')!;
 await edit({type:'addTrack',kind:'video',name:'Video 1'});
 await edit({type:'addTrack',kind:'audio',name:'Audio 1'});
 const timeline=()=>service.current()!.project.timelines[service.current()!.project.activeTimelineId];
 const videoTrack=timeline().trackIds.find(id=>timeline().tracks[id].kind==='video')!;
 const audioTrack=timeline().trackIds.find(id=>timeline().tracks[id].kind==='audio')!;
 await edit({type:'addClip',assetId:videoAsset.id,trackKind:'video',trackId:videoTrack,start:at(0),sourceIn:at(0),duration:at(60)});
 await edit({type:'addClip',assetId:videoAsset.id,trackKind:'video',trackId:videoTrack,start:at(60),sourceIn:at(90),duration:at(90)});
 await edit({type:'addClip',assetId:audioAsset.id,trackKind:'audio',trackId:audioTrack,start:at(0),sourceIn:at(0),duration:at(150)});
 return{service,rev,edit};
}
const edit=(over:Record<string,unknown>={})=>ShortEditSchema.parse({candidateId:randomUUID(),startFrame:0,frameCount:24,aspect:'9:16',layout:'center',offsetX:0,offsetY:0,scale:1,captionPreset:'clean-documentary',approved:true,...over});
async function waitFor(service:ShortsExportService,timeout=180000){
 const began=Date.now();
 for(;;){const batch=service.status();if(batch&&batch.status!=='running')return batch;if(Date.now()-began>timeout)throw Error('shorts export timed out');await new Promise(r=>setTimeout(r,150));}
}
test('three approved Shorts export as validated vertical MP4s with audio',async()=>{
 const f=await fixture(),project=f.service.current()!.project,timelineId=project.activeTimelineId;
 const edits=Object.fromEntries([edit({startFrame:0,frameCount:24}),edit({startFrame:30,frameCount:30}),edit({startFrame:90,frameCount:36})].map(e=>[e.candidateId,e]));
 const short=ShortProjectSchema.parse({id:randomUUID(),name:'Doc Shorts',timelineId,edits,updatedAt:new Date().toISOString()});
 await f.edit({type:'saveShort',short});
 const output=join(directory,'out');await run('mkdir',['-p',output]);
 const service=new ShortsExportService(()=>({sessionId:f.service.current()!.sessionId,project:f.service.current()!.project}));
 const started=service.start({sessionId:f.service.current()!.sessionId,expectedRevision:f.service.current()!.project.revision,shortId:short.id,directory:output,prefix:'doc'});
 assert.equal(started.jobs.length,3);
 assert.ok(started.jobs.every(j=>['queued','running','succeeded'].includes(j.status)),'jobs start queued and may already be running');
 const batch=await waitFor(service);
 assert.equal(batch.status,'succeeded',JSON.stringify(batch.jobs.map(j=>j.error)));
 const files=(await readdir(output)).filter(n=>n.endsWith('.mp4')).sort();
 assert.equal(files.length,3);
 for(const [index,job] of batch.jobs.entries()){
  assert.equal(job.status,'succeeded');
  assert.equal(job.metadata!.width,1080);assert.equal(job.metadata!.height,1920);
  assert.equal(job.metadata!.frames,[24,30,36][index]);
  const raw=JSON.parse((await run('ffprobe',['-v','error','-count_frames','-show_streams','-show_format','-of','json','-i',job.path])).stdout);
  const video=raw.streams.find((s:{codec_type:string})=>s.codec_type==='video'),audio=raw.streams.find((s:{codec_type:string})=>s.codec_type==='audio');
  assert.equal(video.codec_name,'h264');assert.equal(video.pix_fmt,'yuv420p');
  assert.equal(video.width,1080);assert.equal(video.height,1920);
  assert.equal(Number(video.nb_read_frames),[24,30,36][index]);
  assert.equal(audio.codec_name,'aac');assert.equal(Number(audio.sample_rate),48000);assert.equal(audio.channels,2);
  const expected=[24,30,36][index]*1001/30000;
  assert.ok(Math.abs(Number(video.duration)-expected)<0.001,`video duration ${video.duration} vs ${expected}`);
  assert.ok(Math.abs(Number(audio.duration)-expected)<0.05,`audio duration ${audio.duration} vs ${expected}`);
  assert.ok((await stat(job.path)).size>1000);
 }
 await service.dispose();
});
test('an existing destination is never overwritten',async()=>{
 const f=await fixture(),project=f.service.current()!.project,timelineId=project.activeTimelineId;
 const one=edit({startFrame:0,frameCount:12});
 const short=ShortProjectSchema.parse({id:randomUUID(),name:'One',timelineId,edits:{[one.candidateId]:one},updatedAt:new Date().toISOString()});
 await f.edit({type:'saveShort',short});
 const output=join(directory,'collide');await run('mkdir',['-p',output]);
 const service=new ShortsExportService(()=>({sessionId:f.service.current()!.sessionId,project:f.service.current()!.project}));
 const request={sessionId:f.service.current()!.sessionId,expectedRevision:f.service.current()!.project.revision,shortId:short.id,directory:output,prefix:'dup'};
 const first=service.start(request);const batch=await waitFor(service);
 assert.equal(batch.status,'succeeded');
 const original=(await stat(first.jobs[0].path)).size;
 const again=new ShortsExportService(()=>({sessionId:f.service.current()!.sessionId,project:f.service.current()!.project}));
 again.start(request);const second=await waitFor(again);
 assert.equal(second.status,'failed');
 assert.match(second.jobs[0].error!,/already exists/i);
 assert.equal((await stat(first.jobs[0].path)).size,original,'existing output must be untouched');
 await service.dispose();await again.dispose();
});
test('cancellation stops the batch and leaves no partial files',async()=>{
 const f=await fixture(),project=f.service.current()!.project,timelineId=project.activeTimelineId;
 const edits=Object.fromEntries([edit({startFrame:0,frameCount:60}),edit({startFrame:60,frameCount:60})].map(e=>[e.candidateId,e]));
 const short=ShortProjectSchema.parse({id:randomUUID(),name:'Cancel',timelineId,edits,updatedAt:new Date().toISOString()});
 await f.edit({type:'saveShort',short});
 const output=join(directory,'cancel');await run('mkdir',['-p',output]);
 const service=new ShortsExportService(()=>({sessionId:f.service.current()!.sessionId,project:f.service.current()!.project}));
 service.start({sessionId:f.service.current()!.sessionId,expectedRevision:f.service.current()!.project.revision,shortId:short.id,directory:output,prefix:'c'});
 assert.equal(service.cancel(),true);
 const batch=await waitFor(service);
 assert.ok(['cancelled','partial','failed'].includes(batch.status),batch.status);
 assert.ok(batch.jobs.some(j=>j.status==='cancelled'||j.status==='failed'));
 const leftovers=(await readdir(output)).filter(n=>n.includes('.part.'));
 assert.deepEqual(leftovers,[],'no partial files may remain');
 await service.dispose();
});
test('a stale revision or missing Short is rejected before any render starts',async()=>{
 const f=await fixture(),project=f.service.current()!.project;
 const service=new ShortsExportService(()=>({sessionId:f.service.current()!.sessionId,project:f.service.current()!.project}));
 assert.throws(()=>service.start({sessionId:f.service.current()!.sessionId,expectedRevision:0,shortId:randomUUID(),directory:directory}),{code:'STALE_REVISION'});
 assert.throws(()=>service.start({sessionId:'nope',expectedRevision:project.revision,shortId:randomUUID(),directory:directory}),{code:'STALE_REVISION'});
 assert.throws(()=>service.start({sessionId:f.service.current()!.sessionId,expectedRevision:project.revision,shortId:randomUUID(),directory:directory}),{code:'MISSING_SHORT'});
 await service.dispose();
});
