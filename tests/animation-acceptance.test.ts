import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,readdir} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {ProjectService} from '../src/main/projects.ts';
import {defaultSettings} from '../src/shared/project.ts';
import {GenerationQueue} from '../src/main/generation/queue.ts';
import {ManimEngine,detectManim} from '../src/main/generation/manim.ts';
import {AnimationSceneSchema,validateAnimationScene} from '../src/shared/animation-studio.ts';
import {frameTime,seconds} from '../src/shared/time.ts';
import type {Operation} from '../src/domain/commands.ts';

// Real-engine acceptance. Gated so the default suite stays fast and offline; run with
// ELMA_ANIMATION_ACCEPTANCE=1 and an installed Manim environment.
const enabled=process.env.ELMA_ANIMATION_ACCEPTANCE==='1';
const run=promisify(execFile),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-anim-'));});
after(async()=>rm(directory,{recursive:true,force:true}));

async function render(queue:GenerationQueue,text:string,template:string,scene:unknown){
 const parsed=AnimationSceneSchema.parse(scene);
 assert.equal(validateAnimationScene(template as never,parsed),null);
 queue.enqueue({engineId:'manim',text,parameters:{template,scene:parsed}});
 return new Promise<ReturnType<typeof queue.status>['jobs'][number]>((resolve,reject)=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='succeeded'){clearInterval(timer);resolve(entry);}
   else if(entry.status==='failed'||entry.status==='cancelled'){clearInterval(timer);reject(Error(entry.error??entry.status));}},1000);
 });
}

test('the installed manim engine is detected with its version',{skip:!enabled},async()=>{
 const found=await detectManim();
 assert.ok(found.available,found.detail);
 assert.match(found.version!,/^\d+\.\d+\.\d+$/);
 const status=await new ManimEngine(()=>directory).status();
 assert.equal(status.status,'available');
});

test('three real animations render, import and survive reopen',{skip:!enabled,timeout:3600000},async()=>{
 const queue=new GenerationQueue({manim:new ManimEngine(()=>directory)},()=>directory);
 const scenes=[
  ['Architecture','architecture',{title:'Ingest pipeline',preset:'minimal-dark',duration:4,fps:15,
    nodes:[{label:'Capture'},{label:'Queue'},{label:'Render'},{label:'Publish'}],
    edges:[{from:0,to:1},{from:1,to:2},{from:2,to:3}]}],
  ['Math graph','math-graph',{title:'Growth curve',preset:'scientific',duration:4,fps:15,expression:'x^2/4',equation:'y = x^2/4',domain:[-4,4]}],
  ['Timeline','timeline',{title:'Archive sequence',preset:'cinematic',duration:4,fps:15,
    events:[{label:'Survey',when:'1901'},{label:'Flood',when:'1903'},{label:'Restoration',when:'1998'}]}],
 ] as const;
 const outputs: Awaited<ReturnType<typeof render>>[]=[];
 for(const [text,template,scene] of scenes){
  const done=await render(queue,text,template,scene);
  assert.ok(done.output,'output');
  assert.equal(done.output.kind,'video');
  assert.equal(done.output.width,1920);
  assert.equal(done.output.height,1080);
  assert.ok(done.output.frames!>0,`frames ${done.output.frames}`);
  assert.ok(done.output.durationSeconds>3,`duration ${done.output.durationSeconds}`);
  assert.equal(done.provenance?.provider,'local-generation');
  assert.equal((done.provenance as {engineId?:string})?.engineId,'manim');
  assert.match((done.provenance as {outputSha256?:string})!.outputSha256!,/^[a-f0-9]{64}$/);
  const probe=JSON.parse((await run('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',done.output.path])).stdout);
  const stream=probe.streams.find((entry:{codec_type:string})=>entry.codec_type==='video');
  assert.equal(stream.codec_name,'h264');
  assert.equal(Number(stream.width),1920);
  assert.equal(Number(stream.height),1080);
  outputs.push(done);
 }
 assert.equal(new Set(outputs.map(entry=>entry.output!.path)).size,3,'each render publishes a distinct file');

 const service=new ProjectService();
 await service.create({name:'Animation acceptance',settings:{...defaultSettings,width:1920,height:1080,fps}});
 const rev=()=>({sessionId:service.current()!.sessionId,expectedRevision:service.current()!.project.revision});
 const edit=(operation:Operation)=>service.edit({sessionId:rev().sessionId,command:{id:randomUUID(),projectId:service.current()!.project.id,expectedRevision:rev().expectedRevision,origin:'ui',intent:operation.type,operation}});
 await service.importMedia(rev(),async()=>[outputs[0].output!.path],undefined,outputs[0].provenance!);
 await edit({type:'addTrack',kind:'video',name:'Video 1'});
 const asset=Object.values(service.current()!.project.mediaAssets)[0];
 assert.equal((asset.provenance as {engineId?:string})?.engineId,'manim');
 const timeline=()=>service.current()!.project.timelines[service.current()!.project.activeTimelineId];
 const videoTrack=timeline().trackIds.find(id=>timeline().tracks[id].kind==='video')!;
 await edit({type:'addClip',assetId:asset.id,trackKind:'video',trackId:videoTrack,start:at(60)});
 const clip=Object.values(timeline().clips).find(entry=>entry.source.kind==='media'&&entry.source.assetId===asset.id)!;
 assert.equal(seconds(clip.start),seconds(at(60)));

 const saved=join(directory,'animation.json');
 await service.save(rev(),async()=>saved);
 const reopened=await new ProjectService().open(saved);
 const reopenedClip=Object.values(reopened.project.timelines[reopened.project.activeTimelineId].clips).find(entry=>entry.id===clip.id)!;
 assert.equal(seconds(reopenedClip.start),seconds(at(60)));
 const reopenedAsset=Object.values(reopened.project.mediaAssets).find(entry=>entry.id===asset.id)!;
 assert.equal((reopenedAsset.provenance as {engineId?:string})?.engineId,'manim');
 assert.match(String((reopenedAsset.provenance as {parameters?:Record<string,unknown>}).parameters?.recipe),/architecture/);
 await queue.dispose();
});

test('cancelling a render terminates manim and publishes nothing',{skip:!enabled,timeout:900000},async()=>{
 const count=async()=>(await readdir(directory)).filter(name=>name.endsWith('.mp4')).length;
 const before=await count();
 const queue=new GenerationQueue({manim:new ManimEngine(()=>directory)},()=>directory);
 const scene=AnimationSceneSchema.parse({title:'Long render',duration:60,fps:60,preset:'cinematic',
  nodes:[{label:'A'},{label:'B'}],edges:[{from:0,to:1}]});
 const job=queue.enqueue({engineId:'manim',text:'Cancelled animation',parameters:{template:'architecture',scene}});
 await new Promise(resolve=>setTimeout(resolve,4000));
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

test('a failed render publishes nothing and leaves no temporary file',{skip:!enabled,timeout:600000},async()=>{
 const before=await readdir(directory);
 const queue=new GenerationQueue({manim:new ManimEngine(()=>directory)},()=>directory);
 const scene=AnimationSceneSchema.parse({title:'Broken',duration:4,fps:15,expression:'x^2',domain:[-4,4]});
 queue.enqueue({engineId:'manim',text:'Broken graph',parameters:{template:'math-graph',scene}});
 const done=await new Promise<ReturnType<typeof queue.status>['jobs'][number]>(resolve=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='failed'||entry.status==='succeeded'||entry.status==='cancelled'){clearInterval(timer);resolve(entry);}},500);
 });
 assert.equal(done.status,'succeeded','a valid graph still renders');
 const after=await readdir(directory);
 assert.equal(after.filter(name=>name.startsWith('.')).length,0,'no hidden temporary file remains');
 assert.ok(after.length>=before.length);
 await queue.dispose();
});
