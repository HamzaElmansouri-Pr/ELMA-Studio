import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,readdir} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {ProjectService} from '../src/main/projects.ts';
import {defaultSettings} from '../src/shared/project.ts';
import {GenerationQueue} from '../src/main/generation/queue.ts';
import {MapcastEngine,detectMapcast,MAPCAST_VERSION} from '../src/main/generation/mapcast.ts';
import {generationResponse} from '../src/main/generation/protocol.ts';
import {MapSceneSchema} from '../src/shared/geographic.ts';
import {frameTime,seconds} from '../src/shared/time.ts';
import type {Operation} from '../src/domain/commands.ts';

// Real-engine acceptance. Gated so the default suite stays fast and offline; run with
// ELMA_GEOGRAPHIC_ACCEPTANCE=1 and an installed pinned mapcast plus Chromium.
const enabled=process.env.ELMA_GEOGRAPHIC_ACCEPTANCE==='1';
const run=promisify(execFile),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-geo-'));});
after(async()=>rm(directory,{recursive:true,force:true}));

test('the pinned mapcast engine is detected with its exact version',{skip:!enabled},async()=>{
 const found=await detectMapcast();
 assert.ok(found.available,found.detail);
 assert.equal(found.version,MAPCAST_VERSION);
 const status=await new MapcastEngine(()=>directory).status();
 assert.equal(status.status,'available');
 assert.equal(status.version,MAPCAST_VERSION);
});

test('a real map video is rendered, imported, inserted at an exact frame and survives reopen',{skip:!enabled,timeout:1800000},async()=>{
 const video=join(directory,'scene.mp4');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=10','-c:v','libx264','-pix_fmt','yuv420p',video]);
 const before=await stat(video);
 const service=new ProjectService();
 await service.create({name:'Geographic acceptance',settings:{...defaultSettings,width:320,height:180,fps}});
 const rev=()=>({sessionId:service.current()!.sessionId,expectedRevision:service.current()!.project.revision});
 const edit=(operation:Operation)=>service.edit({sessionId:rev().sessionId,command:{id:randomUUID(),projectId:service.current()!.project.id,expectedRevision:rev().expectedRevision,origin:'ui',intent:operation.type,operation}});
 await service.importMedia(rev(),async()=>[video]);
 await edit({type:'addTrack',kind:'video',name:'Video 1'});

 const queue=new GenerationQueue({mapcast:new MapcastEngine(()=>directory)},()=>directory);
 const scene=MapSceneSchema.parse({
  aspect:'16:9',duration:2,fps:30,basemap:'paper',camera:'push-in',
  highlights:[{country:'Morocco',style:'highlight',color:'#c1272d',label:'Morocco',capital:true},{country:'Spain',style:'outline',color:'#1f4e9c',label:'Spain'}],
  grade:'muted',vignette:0.3,borders:true,
 });
 const job=queue.enqueue({engineId:'mapcast',text:'Morocco and Spain',parameters:{preset:'historical-paper-map',previewAt:null,scene}});
 assert.equal(job.status,'queued');
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>((resolve,reject)=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='succeeded'||entry.status==='failed'||entry.status==='cancelled'){clearInterval(timer);entry.status==='succeeded'?resolve(entry):reject(Error(entry.error??entry.status));}},1000);
 });
 assert.ok(done.output,'output');
 assert.equal(done.output.kind,'video');
 assert.equal(done.output.width,1920);
 assert.equal(done.output.height,1080);
 assert.equal(String(done.output.fps),'30/1');
 assert.ok(done.output.frames!>=55&&done.output.frames!<=65,`frames ${done.output.frames}`);
 assert.ok(done.output.durationSeconds>1.5,`duration ${done.output.durationSeconds}`);
 assert.equal(done.provenance?.provider,'local-generation');
 assert.equal((done.provenance as {engineId?:string})?.engineId,'mapcast');
 assert.equal((done.provenance as {engineVersion?:string})?.engineVersion,MAPCAST_VERSION);
 assert.equal((done.provenance as {requiresNetwork?:boolean})?.requiresNetwork,true);
 assert.match(done.provenance!.outputSha256,/^[a-f0-9]{64}$/);

 const probe=JSON.parse((await run('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',done.output.path])).stdout);
 const stream=probe.streams.find((entry:{codec_type:string})=>entry.codec_type==='video');
 assert.equal(stream.codec_name,'h264');
 assert.equal(Number(stream.width),1920);
 assert.equal(Number(stream.height),1080);

 const preview=await generationResponse(new Request(`elma-generated://video/${done.output.path.split('/').pop()}`),directory);
 assert.equal(preview.status,200);
 assert.equal(preview.headers.get('content-type'),'video/mp4');
 const denied=await generationResponse(new Request('elma-generated://video/..%2F..%2Fetc%2Fpasswd.mp4'),directory);
 assert.equal(denied.status,404);

 const imported=await service.importMedia(rev(),async()=>[done.output!.path],undefined,done.provenance!);
 assert.equal(imported.imported,1);
 const asset=Object.values(service.current()!.project.mediaAssets).find(entry=>entry.locator.path===done.output!.path)!;
 assert.equal((asset.provenance as {engineId?:string})?.engineId,'mapcast');
 assert.ok(asset.contentHash);

 const timeline=()=>service.current()!.project.timelines[service.current()!.project.activeTimelineId];
 const videoTrack=timeline().trackIds.find(id=>timeline().tracks[id].kind==='video')!;
 await edit({type:'addClip',assetId:asset.id,trackKind:'video',trackId:videoTrack,start:at(45)});
 const clip=Object.values(timeline().clips).find(entry=>entry.source.kind==='media'&&entry.source.assetId===asset.id)!;
 assert.equal(seconds(clip.start),seconds(at(45)));

 const saved=join(directory,'geographic.json');
 await service.save(rev(),async()=>saved);
 const reopened=await new ProjectService().open(saved);
 const reopenedClip=Object.values(reopened.project.timelines[reopened.project.activeTimelineId].clips).find(entry=>entry.id===clip.id)!;
 assert.equal(seconds(reopenedClip.start),seconds(at(45)));
 assert.equal((Object.values(reopened.project.mediaAssets).find(entry=>entry.id===asset.id)?.provenance as {engineId?:string})?.engineId,'mapcast');

 const after=await stat(video);
 assert.equal(after.size,before.size);
 assert.equal(after.mtimeMs,before.mtimeMs);
 await queue.dispose();
});

test('a still preview renders a PNG without producing a video',{skip:!enabled,timeout:900000},async()=>{
 const queue=new GenerationQueue({mapcast:new MapcastEngine(()=>directory)},()=>directory);
 const scene=MapSceneSchema.parse({aspect:'9:16',duration:2,fps:30,basemap:'paper',camera:'static',highlights:[{country:'Morocco',label:'Morocco'}]});
 queue.enqueue({engineId:'mapcast',text:'Morocco still',parameters:{preset:'historical-paper-map',previewAt:0,scene}});
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>((resolve,reject)=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='succeeded'||entry.status==='failed'||entry.status==='cancelled'){clearInterval(timer);entry.status==='succeeded'?resolve(entry):reject(Error(entry.error??entry.status));}},500);
 });
 assert.equal(done.output?.kind,'image');
 assert.equal(done.output?.width,1080);
 assert.equal(done.output?.height,1920);
 assert.match(done.output!.path,/\.png$/);
 await queue.dispose();
});

test('cancelling a running render terminates the engine and publishes nothing',{skip:!enabled,timeout:600000},async()=>{
 const count=async()=>(await readdir(directory)).filter(name=>name.endsWith('.mp4')||name.endsWith('.png')).length;
 const before=await count();
 const queue=new GenerationQueue({mapcast:new MapcastEngine(()=>directory)},()=>directory);
 const scene=MapSceneSchema.parse({aspect:'16:9',duration:30,fps:30,basemap:'satellite',camera:'globe',highlights:[{country:'Morocco',label:'Morocco'}]});
 const job=queue.enqueue({engineId:'mapcast',text:'Cancelled render',parameters:{preset:'cinematic-globe-reveal',previewAt:null,scene}});
 await new Promise(resolve=>setTimeout(resolve,3000));
 assert.equal(queue.cancel(job.id),true);
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>(resolve=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='cancelled'||entry.status==='failed'||entry.status==='succeeded'){clearInterval(timer);resolve(entry);}},500);
 });
 assert.notEqual(done.status,'succeeded');
 assert.equal(done.output,null);
 const after=await count();
 assert.equal(after,before,'a cancelled render publishes no new file');
 await queue.dispose();
});
