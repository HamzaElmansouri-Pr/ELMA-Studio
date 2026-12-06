import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {ProjectService} from '../src/main/projects.ts';
import {defaultSettings} from '../src/shared/project.ts';
import {GenerationQueue} from '../src/main/generation/queue.ts';
import {VoxcpmEngine,detectVoxcpm} from '../src/main/generation/voxcpm.ts';
import {generationResponse} from '../src/main/generation/protocol.ts';
import {frameTime,seconds} from '../src/shared/time.ts';
import type {Operation} from '../src/domain/commands.ts';

// Real-engine acceptance. Gated so the default suite stays fast; run with
// ELMA_VOICE_ACCEPTANCE=1 and a configured ELMA_VOXCPM_PYTHON / ELMA_VOXCPM_MODEL.
const enabled=process.env.ELMA_VOICE_ACCEPTANCE==='1';
const run=promisify(execFile),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-voice-'));});
after(async()=>rm(directory,{recursive:true,force:true}));

test('the installed VoxCPM2 engine is detected with its interpreter and weights',{skip:!enabled},async()=>{
 const found=await detectVoxcpm();
 assert.ok(found.python,'interpreter');
 assert.ok(found.model,'model directory');
 const engine=new VoxcpmEngine(()=>directory),status=await engine.status();
 assert.equal(status.status,'available');
});

test('a real paragraph is generated, imported, inserted at an exact frame and survives reopen',{skip:!enabled,timeout:1800000},async()=>{
 const video=join(directory,'scene.mp4');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=10','-c:v','libx264','-pix_fmt','yuv420p',video]);
 const before=await stat(video);
 const service=new ProjectService();
 await service.create({name:'Voice acceptance',settings:{...defaultSettings,width:320,height:180,fps}});
 const rev=()=>({sessionId:service.current()!.sessionId,expectedRevision:service.current()!.project.revision});
 const edit=(operation:Operation)=>service.edit({sessionId:rev().sessionId,command:{id:randomUUID(),projectId:service.current()!.project.id,expectedRevision:rev().expectedRevision,origin:'ui',intent:operation.type,operation}});
 await service.importMedia(rev(),async()=>[video]);
 await edit({type:'addTrack',kind:'audio',name:'Audio 1'});

 const queue=new GenerationQueue({voxcpm2:new VoxcpmEngine(()=>directory)},()=>directory);
 const job=queue.enqueue({engineId:'voxcpm2',text:'The archive confirms the sequence of events in the original footage.',
  parameters:{preset:'documentary-narrator',cfg:2,timesteps:10,seed:1234,normalize:false,referenceAudio:null}});
 assert.equal(job.status,'queued');
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>((resolve,reject)=>{
  const timer=setInterval(()=>{const state=queue.status(),entry=state.jobs[0];
   if(entry.status==='succeeded'||entry.status==='failed'||entry.status==='cancelled'){clearInterval(timer);entry.status==='succeeded'?resolve(entry):reject(Error(entry.error??entry.status));}},1000);
 });
 assert.ok(done.output,'output');
 assert.equal(done.output.sampleRate,48000);
 assert.equal(done.output.channels,1);
 assert.ok(done.output.durationSeconds>1,`duration ${done.output.durationSeconds}`);
 assert.equal(done.provenance?.provider,'local-generation');
 assert.equal(done.provenance?.engineId,'voxcpm2');
 assert.match(done.provenance!.outputSha256,/^[a-f0-9]{64}$/);

 const probe=JSON.parse((await run('ffprobe',['-v','error','-show_streams','-of','json',done.output.path])).stdout);
 const audio=probe.streams.find((stream:{codec_type:string})=>stream.codec_type==='audio');
 assert.equal(audio.codec_name,'pcm_s16le');
 assert.equal(Number(audio.sample_rate),48000);

 const preview=await generationResponse(new Request(`elma-generated://audio/${done.output.path.split('/').pop()}`),directory);
 assert.equal(preview.status,200);
 assert.equal(preview.headers.get('content-type'),'audio/wav');
 const denied=await generationResponse(new Request('elma-generated://audio/..%2F..%2Fetc%2Fpasswd.wav'),directory);
 assert.equal(denied.status,404);

 const imported=await service.importMedia(rev(),async()=>[done.output!.path],undefined,done.provenance!);
 assert.equal(imported.imported,1);
 const asset=Object.values(service.current()!.project.mediaAssets).find(entry=>entry.locator.path===done.output!.path)!;
 assert.equal(asset.provenance?.provider,'local-generation');
 assert.ok(asset.contentHash);

 const timeline=()=>service.current()!.project.timelines[service.current()!.project.activeTimelineId];
 const audioTrack=timeline().trackIds.find(id=>timeline().tracks[id].kind==='audio')!;
 await edit({type:'addClip',assetId:asset.id,trackKind:'audio',trackId:audioTrack,start:at(45)});
 const clip=Object.values(timeline().clips).find(entry=>entry.source.kind==='media'&&entry.source.assetId===asset.id)!;
 assert.equal(seconds(clip.start),seconds(at(45)));

 const saved=join(directory,'voice.json');
 await service.save(rev(),async()=>saved);
 const reopened=await new ProjectService().open(saved);
 const reopenedClip=Object.values(reopened.project.timelines[reopened.project.activeTimelineId].clips).find(entry=>entry.id===clip.id)!;
 assert.equal(seconds(reopenedClip.start),seconds(at(45)));
 assert.equal(Object.values(reopened.project.mediaAssets).find(entry=>entry.id===asset.id)?.provenance?.provider,'local-generation');

 const after=await stat(video);
 assert.equal(after.size,before.size);
 assert.equal(after.mtimeMs,before.mtimeMs);
 await queue.dispose();
});

test('cancelling a running generation terminates the engine and publishes nothing',{skip:!enabled,timeout:600000},async()=>{
 const queue=new GenerationQueue({voxcpm2:new VoxcpmEngine(()=>directory)},()=>directory);
 const job=queue.enqueue({engineId:'voxcpm2',text:'This paragraph is cancelled before it can finish.',
  parameters:{preset:'documentary-narrator',cfg:2,timesteps:10,seed:null,normalize:false,referenceAudio:null}});
 await new Promise(resolve=>setTimeout(resolve,4000));
 assert.equal(queue.cancel(job.id),true);
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>(resolve=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='cancelled'||entry.status==='failed'||entry.status==='succeeded'){clearInterval(timer);resolve(entry);}},500);
 });
 assert.equal(done.status,'cancelled');
 assert.equal(done.output,null);
 await queue.dispose();
});
