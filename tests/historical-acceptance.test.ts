import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,readdir} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {ProjectService} from '../src/main/projects.ts';
import {defaultSettings} from '../src/shared/project.ts';
import {GenerationQueue} from '../src/main/generation/queue.ts';
import {HistoricalEngine} from '../src/main/generation/historical.ts';
import {HistoricalSceneSchema,frameCount,historicalPresets} from '../src/shared/historical.ts';
import {frameTime,seconds} from '../src/shared/time.ts';
import type {Operation} from '../src/domain/commands.ts';

// Real FFmpeg acceptance. Gated so the default suite stays fast; run with
// ELMA_HISTORICAL_ACCEPTANCE=1.
const enabled=process.env.ELMA_HISTORICAL_ACCEPTANCE==='1';
const run=promisify(execFile),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-hist-'));});
after(async()=>rm(directory,{recursive:true,force:true}));

async function render(queue:GenerationQueue,text:string,preset:keyof typeof historicalPresets,source:string){
 const scene=historicalPresets[preset];
 queue.enqueue({engineId:'historical',text,parameters:{preset,scene,source}});
 return new Promise<ReturnType<typeof queue.status>['jobs'][number]>((resolve,reject)=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='succeeded'){clearInterval(timer);resolve(entry);}
   else if(entry.status==='failed'||entry.status==='cancelled'){clearInterval(timer);reject(Error(entry.error??entry.status));}},500);
 });
}

test('three real photo animations render, import, insert and survive reopen',{skip:!enabled,timeout:1800000},async()=>{
 const portrait=join(directory,'portrait.png'),landscape=join(directory,'landscape.png');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=2400x3000:duration=1:rate=1','-frames:v','1',portrait]);
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=3200x1800:duration=1:rate=1','-frames:v','1',landscape]);
 const beforePortrait=await stat(portrait),beforeLandscape=await stat(landscape);

 const queue=new GenerationQueue({historical:new HistoricalEngine(()=>directory)},()=>directory);
 const cases=[
  ['Archival portrait','archival-push-in',portrait],
  ['Landscape pan','investigation-pan',landscape],
  ['Parallax','gentle-parallax',landscape],
 ] as const;
 const outputs: Awaited<ReturnType<typeof render>>[]=[];
 for(const [text,preset,source] of cases){
  const done=await render(queue,text,preset,source);
  assert.ok(done.output,'output');
  assert.equal(done.output.kind,'video');
  assert.equal(done.output.width,1920);
  assert.equal(done.output.height,1080);
  assert.equal(done.output.frames,frameCount(historicalPresets[preset]),`${preset} frame count is exact`);
  assert.equal((done.provenance as {engineId?:string})?.engineId,'historical');
  assert.match((done.provenance as {outputSha256?:string})!.outputSha256!,/^[a-f0-9]{64}$/);
  assert.equal((done.provenance as {requiresNetwork?:boolean})?.requiresNetwork,false);
  const probe=JSON.parse((await run('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',done.output.path])).stdout);
  const stream=probe.streams.find((entry:{codec_type:string})=>entry.codec_type==='video');
  assert.equal(stream.codec_name,'h264');
  assert.equal(Number(stream.width),1920);
  assert.equal(Number(stream.height),1080);
  assert.equal(Number(stream.nb_read_frames),done.output.frames);
  outputs.push(done);
 }
 assert.equal(new Set(outputs.map(entry=>entry.output!.path)).size,3,'each render publishes a distinct file');

 const service=new ProjectService();
 await service.create({name:'Historical acceptance',settings:{...defaultSettings,width:1920,height:1080,fps}});
 const rev=()=>({sessionId:service.current()!.sessionId,expectedRevision:service.current()!.project.revision});
 const edit=(operation:Operation)=>service.edit({sessionId:rev().sessionId,command:{id:randomUUID(),projectId:service.current()!.project.id,expectedRevision:rev().expectedRevision,origin:'ui',intent:operation.type,operation}});
 await service.importMedia(rev(),async()=>[outputs[0].output!.path],undefined,outputs[0].provenance!);
 await edit({type:'addTrack',kind:'video',name:'Video 1'});
 const asset=Object.values(service.current()!.project.mediaAssets)[0];
 assert.equal((asset.provenance as {engineId?:string})?.engineId,'historical');
 const timeline=()=>service.current()!.project.timelines[service.current()!.project.activeTimelineId];
 const videoTrack=timeline().trackIds.find(id=>timeline().tracks[id].kind==='video')!;
 await edit({type:'addClip',assetId:asset.id,trackKind:'video',trackId:videoTrack,start:at(90)});
 const clip=Object.values(timeline().clips).find(entry=>entry.source.kind==='media'&&entry.source.assetId===asset.id)!;
 assert.equal(seconds(clip.start),seconds(at(90)));

 const saved=join(directory,'historical.json');
 await service.save(rev(),async()=>saved);
 const reopened=await new ProjectService().open(saved);
 const reopenedClip=Object.values(reopened.project.timelines[reopened.project.activeTimelineId].clips).find(entry=>entry.id===clip.id)!;
 assert.equal(seconds(reopenedClip.start),seconds(at(90)));
 const reopenedAsset=Object.values(reopened.project.mediaAssets).find(entry=>entry.id===asset.id)!;
 assert.match(String((reopenedAsset.provenance as {parameters?:Record<string,unknown>}).parameters?.recipe),/archival-push-in/);

 const afterPortrait=await stat(portrait),afterLandscape=await stat(landscape);
 assert.equal(afterPortrait.size,beforePortrait.size,'source portrait is unchanged');
 assert.equal(afterPortrait.mtimeMs,beforePortrait.mtimeMs);
 assert.equal(afterLandscape.size,beforeLandscape.size,'source landscape is unchanged');
 assert.equal(afterLandscape.mtimeMs,beforeLandscape.mtimeMs);
 await queue.dispose();
});

test('cancelling a render terminates ffmpeg and publishes nothing',{skip:!enabled,timeout:600000},async()=>{
 const source=join(directory,'cancel.png');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=2400x1800:duration=1:rate=1','-frames:v','1',source]);
 const count=async()=>(await readdir(directory)).filter(name=>name.endsWith('.mp4')).length;
 const before=await count();
 const queue=new GenerationQueue({historical:new HistoricalEngine(()=>directory)},()=>directory);
 const scene=HistoricalSceneSchema.parse({duration:60,fps:60,aspect:'16:9'});
 const job=queue.enqueue({engineId:'historical',text:'Cancelled',parameters:{preset:'archival-push-in',scene,source}});
 await new Promise(resolve=>setTimeout(resolve,2500));
 assert.equal(queue.cancel(job.id),true);
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>(resolve=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='cancelled'||entry.status==='failed'||entry.status==='succeeded'){clearInterval(timer);resolve(entry);}},500);
 });
 assert.notEqual(done.status,'succeeded');
 assert.equal(done.output,null);
 assert.equal(await count(),before,'a cancelled render publishes no new file');
 await queue.dispose();
});

test('a missing source fails cleanly and publishes nothing',{skip:!enabled,timeout:300000},async()=>{
 const count=async()=>(await readdir(directory)).filter(name=>name.endsWith('.mp4')).length;
 const before=await count();
 const queue=new GenerationQueue({historical:new HistoricalEngine(()=>directory)},()=>directory);
 queue.enqueue({engineId:'historical',text:'Missing',parameters:{preset:'archival-push-in',scene:historicalPresets['archival-push-in'],source:join(directory,'absent.png')}});
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>(resolve=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='failed'||entry.status==='succeeded'||entry.status==='cancelled'){clearInterval(timer);resolve(entry);}},300);
 });
 assert.equal(done.status,'failed');
 assert.match(done.error??'',/no longer available/);
 assert.equal(await count(),before);
 await queue.dispose();
});
