import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir, readdir, appendFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, createHash } from 'node:crypto';
import { ProjectService } from '../src/main/projects.ts';
import { PreviewService } from '../src/main/preview.ts';
import { ExportService } from '../src/main/export.ts';
import { compilePreview, compileExport, previewPlanVersion } from '../src/domain/preview-plan.ts';
import { renderUnsupportedReason } from '../src/domain/render-support.ts';
import { defaultSettings } from '../src/shared/project.ts';
import type { ProjectSession } from '../src/shared/project.ts';
import type { Operation } from '../src/domain/commands.ts';
import { frameTime, zero, time } from '../src/shared/time.ts';
const execute=promisify(execFile),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps),rev=(s:ProjectSession)=>({sessionId:s.sessionId,expectedRevision:s.project.revision});
let directory:string,files:string[];
const reports:unknown[]=[];
before(async()=>{
 directory=await mkdtemp(join(tmpdir(),'elma-multirender-'));files=['red.mp4','green.png','blue.png','alpha.png','tone.wav'].map(n=>join(directory,n));
 await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=red:s=160x90:r=30000/1001:d=2.002','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=2.002','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-c:a','aac',files[0]]);
 for(const [i,color]of [[1,'green'],[2,'blue']]as const)await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i',`color=${color}:s=160x90`,'-frames:v','1','-threads','1',files[i]]);
 // Opaque / half-alpha blue plus a fully transparent strip; padding and rotation retain alpha.
 await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=blue:s=160x90,format=rgba','-vf',"geq=r=0:g=0:b=255:a='if(lt(X,80),255,if(lt(X,150),128,0))'",'-frames:v','1','-threads','1',files[3]]);
 await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=2.002','-ac','2',files[4]]);
});
after(async()=>{await mkdir('.desktop-test',{recursive:true});await writeFile('.desktop-test/multirender-unit.json',JSON.stringify(reports,null,2));await rm(directory,{recursive:true,force:true});});
const active=(s:ProjectSession)=>s.project.timelines[s.project.activeTimelineId];
async function setup(width=320,height=180){
 const projects=new ProjectService();let s=await projects.create({name:'Multi render',settings:{...defaultSettings,width,height,fps}});s=(await projects.importMedia(rev(s),async()=>files)).session;
 for(const kind of ['video','video','video','audio','audio','audio','audio']as const)s=await projects.edit({sessionId:s.sessionId,command:{id:randomUUID(),projectId:s.project.id,expectedRevision:s.project.revision,origin:'ui',intent:'track',operation:{type:'addTrack',kind,name:kind}}});
 const t=active(s),v=t.trackIds.filter(id=>t.tracks[id].kind==='video'),a=t.trackIds.filter(id=>t.tracks[id].kind==='audio');
 const assets=Object.values(s.project.mediaAssets),video=assets.find(x=>x.label==='red.mp4')!,green=assets.find(x=>x.label==='green.png')!,blue=assets.find(x=>x.label==='blue.png')!,alpha=assets.find(x=>x.label==='alpha.png')!,tone=assets.find(x=>x.kind==='audio')!;
 const edit=async(operation:Operation)=>projects.edit({sessionId:projects.current()!.sessionId,command:{id:randomUUID(),projectId:s.project.id,expectedRevision:projects.current()!.project.revision,origin:'ui',intent:operation.type,operation}});
 const service=new PreviewService(join(directory,randomUUID()),()=>projects.current());let sequence=0;
 const preview=async(kind:'still'|'segment',frame=0)=>{const result=await service.request({...rev(projects.current()!),sequence:++sequence,kind,frame});reports.push(result);return {result,path:service.resolve(new URL(result.url).pathname.slice(1))!.file};};
 const exporter=new ExportService(()=>projects.current());
 const start=(path=join(directory,randomUUID()+'.mp4'))=>{const s=projects.current()!,dest=exporter.destination(path,s.sessionId);return exporter.start({...rev(s),destinationId:dest.id,quality:'balanced'});};
 const render=async()=>{start();const job=(await exporter.settled())!;assert.equal(job.status,'succeeded',job.error??'');reports.push(job);return job;};
 const insert=async(assetId:string,trackId:string,start=zero,duration=at(60),audioTrackId?:string)=>{const s=await edit({type:'addClip',assetId,trackId,trackKind:t.tracks[trackId].kind,start,duration,...(audioTrackId?{audioTrackId}:{})});return Object.values(active(s).clips).filter(c=>c.trackId===trackId).sort((x,y)=>Number(y.start.numerator)-Number(x.start.numerator))[0];};
 const visual=(clipId:string,x=0,y=0,scale=1,rotation=0,opacity=1)=>edit({type:'setTransform',clipId,transform:{x,y,scale,rotation},opacity});
 return {projects,service,exporter,edit,preview,start,render,insert,visual,v,a,video,green,blue,alpha,tone};
}
async function pixels(path:string,frame=0,width=320,height=180){return(await execute('ffmpeg',['-v','error','-i',path,'-vf',`select=eq(n\\,${frame}),scale=${width}:${height}`,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer',maxBuffer:8*1024*1024})).stdout;}
const pixel=(p:Buffer,x:number,y:number,w=320)=>[...p.subarray((y*w+x)*3,(y*w+x)*3+3)];
function near(actual:number[],expected:number[],tolerance=12){assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<=tolerance),`${actual} ≈ ${expected}`);}
async function pcm(path:string,start=0,duration=.1){return(await execute('ffmpeg',['-v','error','-ss',String(start),'-i',path,'-t',String(duration),'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer',maxBuffer:4*1024*1024})).stdout;}
function rms(p:Buffer){let sum=0;for(let i=0;i<p.length;i+=4)sum+=p.readFloatLE(i)**2;return Math.sqrt(sum/(p.length/4));}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
test('three video layers, order, scale/position, opacity and alpha affect actual pixels',async t=>{
 const f=await setup();t.after(()=>Promise.all([f.service.dispose(),f.exporter.dispose()]));await f.insert(f.video.id,f.v[0],zero,at(60),f.a[0]);const green=await f.insert(f.green.id,f.v[1]),blue=await f.insert(f.blue.id,f.v[2]);await f.visual(green.id,-80,0,.5);await f.visual(blue.id,80,0,.5);
 let p=await pixels((await f.preview('still',10)).path);near(pixel(p,10,10),[255,0,0]);near(pixel(p,80,90),[0,128,0]);near(pixel(p,240,90),[0,0,255]);
 await f.visual(blue.id,-80,0,.5,0,.5);p=await pixels((await f.preview('still',10)).path);near(pixel(p,80,90),[0,64,128]);
 let s=f.projects.current()!,ids=[...active(s).trackIds];[ids[1],ids[2]]=[ids[2],ids[1]];await f.edit({type:'reorderTracks',trackIds:ids});p=await pixels((await f.preview('still',10)).path);near(pixel(p,80,90),[0,128,0]);
 await f.edit({type:'deleteClips',clipId:blue.id});const alpha=await f.insert(f.alpha.id,f.v[2]);await f.visual(alpha.id,0,0,.5);ids=[...active(f.projects.current()!).trackIds];[ids[1],ids[2]]=[ids[2],ids[1]];await f.edit({type:'reorderTracks',trackIds:ids});p=await pixels((await f.preview('still',10)).path);near(pixel(p,130,90),[0,0,255]);near(pixel(p,200,90),[127,0,128]);near(pixel(p,235,90),[255,0,0]);near(pixel(p,10,10),[255,0,0]);
 await f.visual(alpha.id,0,0,.5,0,.5);p=await pixels((await f.preview('still',10)).path);near(pixel(p,130,90),[0,64,128]);near(pixel(p,200,90),[191,0,64]);
 await f.visual(alpha.id,0,0,.5,90);p=await pixels((await f.preview('still',10)).path);near(pixel(p,160,30),[0,0,255]);near(pixel(p,160,150),[127,0,128]);near(pixel(p,100,90),[0,128,0]);
});
test('four audio tracks sum without normalization; gain and fades follow exact clip-relative samples',async t=>{
 const f=await setup();t.after(()=>Promise.all([f.service.dispose(),f.exporter.dispose()]));for(const a of f.a)await f.insert(f.tone.id,a,at(3),at(54));
 const source=rms(await pcm(files[4],.3)),full=(await f.preview('segment')).path;const mixed=rms(await pcm(full,.5));reports.push({fourTrackAmplitudeRatio:mixed/source});assert.ok(mixed/source>3.9&&mixed/source<4.1,`Four-track amplitude ratio ${mixed/source}`);assert.ok(rms(await pcm(full,0,.05))<.0001);
 const s=f.projects.current()!,clips=Object.values(active(s).clips);for(const c of clips)await f.edit({type:'setGain',clipId:c.id,gainDb:-6.020599913279624});let output=(await f.preview('segment')).path;assert.ok(Math.abs(rms(await pcm(output,.5))/source-2)<.08);
 for(const a of f.a.slice(1))await f.edit({type:'setTrackEnabled',trackKind:'audio',trackId:a,enabled:false});const c=clips[0];await f.edit({type:'setGain',clipId:c.id,gainDb:0});await f.edit({type:'setFades',clipId:c.id,fadeIn:time(1,2),fadeOut:time(1,2)});output=(await f.preview('segment')).path;
 const early=rms(await pcm(output,.2,.05)),plateau=rms(await pcm(output,.9,.05)),late=rms(await pcm(output,1.8,.05));assert.ok(early/plateau>.18&&early/plateau<.32);assert.ok(late/plateau>.1&&late/plateau<.32);
 const middle=(await f.preview('segment',6)).path,p1=await pcm(output,.2002,.5),p2=await pcm(middle,0,.5);let difference=0,energy=0;for(let i=0;i<Math.min(p1.length,p2.length);i+=4){difference+=(p1.readFloatLE(i)-p2.readFloatLE(i))**2;energy+=p1.readFloatLE(i)**2;}reports.push({fadeWindowAudioErrorEnergy:difference/energy});assert.ok(difference/energy<.03,`Fade window parity ${difference/energy}`);
 const p=await pixels((await f.preview('still',10)).path);near(pixel(p,160,90),[0,0,0]);
});
test('trim/split/move, gaps and disabled clips/tracks preserve frame boundaries and do not double linked audio',async t=>{
 const f=await setup();t.after(()=>Promise.all([f.service.dispose(),f.exporter.dispose()]));const video=await f.insert(f.video.id,f.v[0],at(6),at(48),f.a[0]);await f.edit({type:'trimClip',clipId:video.id,start:at(9),sourceIn:at(3),duration:at(42)});await f.edit({type:'splitClips',clipId:video.id,at:at(30)});await f.edit({type:'moveClips',clipId:video.id,start:at(60)});const image=await f.insert(f.blue.id,f.v[2],at(36),at(6));await f.visual(image.id,0,0,.5);
 let p=await pixels((await f.preview('still',0)).path);near(pixel(p,160,90),[0,0,0]);p=await pixels((await f.preview('still',35)).path);near(pixel(p,160,90),[255,0,0]);p=await pixels((await f.preview('still',36)).path);near(pixel(p,160,90),[0,0,255]);p=await pixels((await f.preview('still',42)).path);near(pixel(p,160,90),[255,0,0]);
 const output=(await f.preview('segment')).path,ratio=rms(await pcm(output,1.1))/rms(await pcm(files[0],.5));assert.ok(ratio>.95&&ratio<1.05,`Linked audio ratio ${ratio}`);assert.ok(rms(await pcm(output,.2))<.0001);
 await f.edit({type:'setTrackEnabled',trackKind:'video',trackId:f.v[0],enabled:false});p=await pixels((await f.preview('still',35)).path);near(pixel(p,160,90),[0,0,0]);
 const snapshot=structuredClone(f.projects.current()!);snapshot.project.timelines[snapshot.project.activeTimelineId].clips[image.id].enabled=false;const direct=new PreviewService(join(directory,randomUUID()),()=>snapshot);t.after(()=>direct.dispose());const r=await direct.request({...rev(snapshot),sequence:1,kind:'still',frame:36});p=await pixels(direct.resolve(new URL(r.url).pathname.slice(1))!.file);near(pixel(p,160,90),[0,0,0]);
});
test('multi-track preview/export pixels, decoded audio and saved/reopened snapshot agree',async t=>{
 const f=await setup(1280,720);t.after(()=>Promise.all([f.service.dispose(),f.exporter.dispose()]));await f.insert(f.video.id,f.v[0],zero,at(60),f.a[0]);const green=await f.insert(f.green.id,f.v[1]),blue=await f.insert(f.alpha.id,f.v[2]);await f.visual(green.id,-200,-80,.4,20,.7);await f.visual(blue.id,250,100,.3,-35,.8);for(const a of f.a.slice(1))await f.insert(f.tone.id,a,at(6),at(48));for(const c of Object.values(active(f.projects.current()!).clips).filter(c=>active(f.projects.current()!).tracks[c.trackId].kind==='audio')){await f.edit({type:'setGain',clipId:c.id,gainDb:-8});await f.edit({type:'setFades',clipId:c.id,fadeIn:at(6),fadeOut:at(6)});}
 const preview=await f.preview('segment'),job=await f.render();assert.equal(job.metadata!.frames,60);assert.equal(job.metadata!.fps,'30000/1001');
 for(const frame of [0,6,30,53,59]){const a=await pixels(preview.path,frame),b=await pixels(job.path,frame);let difference=0;for(let i=0;i<a.length;i++)difference+=Math.abs(a[i]-b[i]);assert.ok(difference/a.length<2,`Mean RGB error ${difference/a.length}`);for(const[x,y]of [[10,10],[160,90],[80,60],[240,120]])near(pixel(a,x,y),pixel(b,x,y),12);reports.push({frame,meanRgbError:difference/a.length});}
 const a=await pcm(preview.path,.3,1),b=await pcm(job.path,.3,1);let difference=0,energy=0;for(let i=0;i<a.length;i+=4){difference+=(a.readFloatLE(i)-b.readFloatLE(i))**2;energy+=a.readFloatLE(i)**2;}assert.ok(difference/energy<.01);reports.push({audioErrorEnergy:difference/energy});
 const saved=join(directory,'rendered-project.json'),s=f.projects.current()!;await f.projects.save(rev(s),async()=>saved);await f.projects.open(saved);const again=await f.render();assert.deepEqual(await readFile(again.path),await readFile(job.path));
 const still=await f.preview('still',30),p=await pixels(still.path),v=await pixels(preview.path,30);for(const[x,y]of [[10,10],[160,90],[80,60],[240,120]])near(pixel(p,x,y),pixel(v,x,y),12);
});
test('headroom overload rejects instead of clipping or normalizing; cancellation, source and destination safety survive multi-track rendering',async t=>{
 const f=await setup();t.after(()=>Promise.all([f.service.dispose(),f.exporter.dispose()]));for(const a of f.a)await f.insert(f.tone.id,a);for(const c of Object.values(active(f.projects.current()!).clips))await f.edit({type:'setGain',clipId:c.id,gainDb:12});await assert.rejects(f.preview('segment'),{code:'AUDIO_HEADROOM'});const overload=f.start();assert.equal((await f.exporter.settled())!.status,'failed');await assert.rejects(stat(overload.path),{code:'ENOENT'});assert.ok(!(await readdir(directory)).some(n=>n.includes('.part.')));
 for(const c of Object.values(active(f.projects.current()!).clips))await f.edit({type:'setGain',clipId:c.id,gainDb:-6});for(let i=0;i<3;i++){const c=await f.insert([f.green.id,f.blue.id,f.alpha.id][i],f.v[i],zero,at(300));await f.visual(c.id,0,0,.5,i*15,.6);}
 const existing=join(directory,'protected.mp4');await writeFile(existing,'keep me');f.start(existing);assert.equal((await f.exporter.settled())!.status,'failed');assert.equal(await readFile(existing,'utf8'),'keep me');
 const cancel=f.start();for(let i=0;i<100&&f.exporter.status(cancel.id).phase!=='Rendering frozen timeline';i++)await sleep(20);f.exporter.cancel(cancel.id);assert.equal((await f.exporter.settled())!.status,'cancelled');await assert.rejects(stat(cancel.path),{code:'ENOENT'});
 const original=await readFile(files[1]),mtime=(await stat(files[1])).mtimeMs,hash=createHash('sha256').update(original).digest('hex');try{await appendFile(files[1],'changed');await assert.rejects(f.preview('still'),{code:'SOURCE_CHANGED'});const changed=f.start();assert.equal((await f.exporter.settled())!.status,'failed');await assert.rejects(stat(changed.path),{code:'ENOENT'});}finally{await writeFile(files[1],original);await (await import('node:fs/promises')).utimes(files[1],new Date(),mtime/1000);}assert.equal(createHash('sha256').update(await readFile(files[1])).digest('hex'),hash);
});
test('resource admission limits reject expensive transforms/source counts without changing project data',async t=>{
 const f=await setup();t.after(()=>Promise.all([f.service.dispose(),f.exporter.dispose()]));const c=await f.insert(f.green.id,f.v[0]);await f.visual(c.id,0,0,100,45);const s=f.projects.current()!,bytes=JSON.stringify(s.project);assert.match(renderUnsupportedReason(s.project)!,/transformed canvas/);assert.throws(()=>compileExport(s.project),{code:'UNSUPPORTED_RENDER'});assert.equal(JSON.stringify(f.projects.current()!.project),bytes);await f.visual(c.id,0,0,1);
 const project=structuredClone(f.projects.current()!.project),timeline=project.timelines[project.activeTimelineId];for(let i=1;i<65;i++){const id=randomUUID();timeline.clips[id]={...timeline.clips[c.id],id,start:at(i*60)};}assert.match(renderUnsupportedReason(project)!,/64 source clip inputs/);assert.doesNotThrow(()=>compilePreview(project,'still',0));assert.throws(()=>compileExport(project),{code:'UNSUPPORTED_RENDER'});assert.notEqual(previewPlanVersion,'elma-render-2');
});
test('transformed still reuse matches repeated decoding for every frame and audio sample',async t=>{
 const f=await setup(1280,720);t.after(()=>Promise.all([f.service.dispose(),f.exporter.dispose()]));
 await f.insert(f.video.id,f.v[0],zero,at(60),f.a[0]);
 const image=await f.insert(f.alpha.id,f.v[2],at(3),at(54));await f.visual(image.id,135,-65,.37,27,.63);
 // Reference is the previous execution recipe, with the exact same composition
 // chain and codec settings: repeat the source instead of its transformed frame.
 for(const kind of ['still','segment','export']as const){
  const plan=kind==='export'?compileExport(f.projects.current()!.project):compilePreview(f.projects.current()!.project,kind,6);
  const previous=[...plan.args];for(let i=0;i<previous.length;i++)if(previous[i]==='-pattern_type'){previous.splice(i+2,0,'-loop','1');i+=3;}
  const graphIndex=previous.indexOf('-filter_complex')+1;assert.match(previous[graphIndex],/loop=loop=-1:size=1:start=0/);previous[graphIndex]=previous[graphIndex].replaceAll('loop=loop=-1:size=1:start=0,','');
  const ext=kind==='still'?'png':'mp4',before=join(directory,`${kind}-reference.${ext}`),after=join(directory,`${kind}-reuse.${ext}`);
  await execute('prlimit',['--as=4294967296','--','ffmpeg',...previous,before],{maxBuffer:4*1024*1024});
  await execute('prlimit',['--as=4294967296','--','ffmpeg',...plan.args,after],{maxBuffer:4*1024*1024});
  assert.deepEqual(await readFile(after),await readFile(before),`${kind}: byte-identical output across all frames and encoded audio`);
 }
});
