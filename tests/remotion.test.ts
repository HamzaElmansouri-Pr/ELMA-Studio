import { existsSync } from 'node:fs';
import { RemotionMetadataSchema, remotionProvenance } from '../src/shared/media.ts';
import type { TestContext } from 'node:test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ProjectService } from '../src/main/projects.ts';
import { PreviewService } from '../src/main/preview.ts';
import { ExportService } from '../src/main/export.ts';
import { ThumbnailCache } from '../src/main/thumbnails.ts';
import { defaultSettings, parseProject } from '../src/shared/project.ts';
import type { ProjectSession } from '../src/shared/project.ts';
import type { Operation } from '../src/domain/commands.ts';
import { frameTime, zero } from '../src/shared/time.ts';
const fixtures=resolve('.desktop-test/remotion'),exec=promisify(execFile),fps={numerator:30,denominator:1},at=(f:number)=>frameTime(f,fps),metadata={projectId:'local-documentary',compositionId:'PHP2Shell-SceneA',label:'Introduction graphic',notes:'User-supplied test attribution',renderedAt:'2026-12-04T12:00:00Z'};
const rev=(s:ProjectSession)=>({sessionId:s.sessionId,expectedRevision:s.project.revision});
const fixtureAvailable=existsSync(join(fixtures,'fixture.json'));
const sceneTest = (name: string, body: (t: TestContext) => void | Promise<void>) => test(name, {skip: fixtureAvailable ? false : 'Prepare local fixtures with ELMA_REMOTION_FIXTURE and scripts/remotion-fixture.mjs'}, body);
let dir:string;
before(async()=>{if(!fixtureAvailable)return;await readFile(join(fixtures,'fixture.json'));dir=await mkdtemp(join(tmpdir(),'elma-remotion-'));});after(()=>dir ? rm(dir,{recursive:true,force:true}) : undefined);
async function setup(file='scene.mp4',details=metadata){const service=new ProjectService();let s=await service.create({name:'Remotion scene',settings:{...defaultSettings,width:1280,height:720,fps}});const result=await service.importRemotionRender({...rev(s),metadata:details},async()=>[join(fixtures,file)]);assert.equal(result.issues.length,0,JSON.stringify(result.issues));s=result.session;const asset=Object.values(s.project.mediaAssets)[0];const edit=(operation:Operation)=>{const s=service.current()!;return service.edit({sessionId:s.sessionId,command:{id:randomUUID(),projectId:s.project.id,expectedRevision:s.project.revision,origin:'ui',intent:operation.type,operation}});};return{service,asset,edit};}
const timeline=(s:ProjectSession)=>s.project.timelines[s.project.activeTimelineId];
sceneTest('real existing Remotion picture and audio derivative import through probe/hash; duplicates retain stable identity and ordinary imports remain ordinary',async()=>{
 for(const file of ['scene.mp4','scene-audio.mp4']){const f=await setup(file),a=f.asset;assert.equal(a.kind,'video');assert.equal(a.streams[0].width,1920);assert.equal(a.streams[0].height,1080);assert.deepEqual(a.streams[0].fps,fps);assert.equal(a.contentHash,createHash('sha256').update(await readFile(join(fixtures,file))).digest('hex'));assert.equal(remotionProvenance(a)!.compositionId,metadata.compositionId);assert.equal(a.streams.some(s=>s.kind==='audio'),file==='scene-audio.mp4');
 const duplicate=await f.service.importRemotionRender({...rev(f.service.current()!),metadata:{}},async()=>[join(fixtures,file)]);assert.equal(duplicate.duplicates,1);assert.deepEqual(Object.values(duplicate.session.project.mediaAssets)[0],a);
 assert.match((await new ThumbnailCache(join(dir,randomUUID())).get(duplicate.session.sessionId,a))!,/^data:image\/jpeg/);
 }
 const service=new ProjectService();let s=await service.create({name:'Ordinary',settings:defaultSettings});s=(await service.importMedia(rev(s),async()=>[join(fixtures,'scene.mp4')])).session;const id=Object.keys(s.project.mediaAssets)[0];assert.equal(s.project.mediaAssets[id].provenance,undefined);assert.doesNotThrow(()=>parseProject(s.project));
 const promoted=await service.importRemotionRender({...rev(s),metadata:{compositionId:'Explicit attribution'}},async()=>[join(fixtures,'scene.mp4')]);assert.equal(promoted.imported,0);assert.equal(promoted.duplicates,1);assert.deepEqual(Object.keys(promoted.session.project.mediaAssets),[id]);assert.equal(remotionProvenance(promoted.session.project.mediaAssets[id])!.compositionId,'Explicit attribution');
});
sceneTest('scene insertion, linked audio, trim/split/move, save/reopen, decoded preview/export parity and source immutability',async t=>{
 const f=await setup('scene-audio.mp4'),original=await readFile(f.asset.locator.path);let s=await f.edit({type:'addClip',assetId:f.asset.id,trackKind:'video',start:zero,sourceIn:at(15),duration:at(60)});assert.equal(Object.keys(timeline(s).clips).length,2);const video=Object.values(timeline(s).clips).find(c=>timeline(s).tracks[c.trackId].kind==='video')!;assert.equal(new Set(Object.values(timeline(s).clips).map(c=>c.linkGroupId)).size,1);
 s=await f.edit({type:'trimClip',clipId:video.id,start:at(3),sourceIn:at(18),duration:at(54)});s=await f.edit({type:'moveClips',clipId:video.id,start:zero});s=await f.edit({type:'splitClips',clipId:video.id,at:at(30)});s=await f.edit({type:'moveClips',clipId:video.id,start:at(60)});s=await f.service.history(rev(s),'undo');assert.equal(Object.keys(timeline(s).clips).length,4);
 const file=join(dir,randomUUID()+'.json');await f.service.save(rev(s),async()=>file);const expected=structuredClone(s.project);s=await f.service.open(file);assert.deepEqual(s.project,expected);
 const previews=new PreviewService(join(dir,randomUUID()),()=>f.service.current()),exporter=new ExportService(()=>f.service.current());t.after(()=>Promise.all([previews.dispose(),exporter.dispose()]));const result=await previews.request({...rev(s),sequence:1,kind:'segment',frame:0}),preview=previews.resolve(new URL(result.url).pathname.slice(1))!.file;
 const destination=exporter.destination(join(dir,randomUUID()+'.mp4'),s.sessionId);exporter.start({...rev(s),destinationId:destination.id,quality:'balanced'});const job=(await exporter.settled())!;assert.equal(job.status,'succeeded',job.error??'');assert.equal(job.metadata!.frames,54);assert.equal(job.metadata!.audioCodec,'aac');
 const rgb=async(file:string,frame:number)=>(await exec('ffmpeg',['-v','error','-threads','1','-i',file,'-vf',`select=eq(n\\,${frame}),scale=160:90`,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer',maxBuffer:1024*1024})).stdout;
 for(const frame of [0,29,30,53]){const a=await rgb(job.path,frame),b=await rgb(preview,frame),source=await rgb(f.asset.locator.path,frame+18);let difference=0,sourceError=0;for(let i=0;i<a.length;i++){difference+=Math.abs(a[i]-b[i]);sourceError+=Math.abs(a[i]-source[i]);}assert.ok(difference/a.length<4);assert.ok(sourceError/a.length<6,'Edited frame matches original source in-point');}
 const pcm=async(file:string)=>(await exec('ffmpeg',['-v','error','-ss','0.8','-i',file,'-t','0.1','-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer'})).stdout;const rms=(b:Buffer)=>{let sum=0;for(let i=0;i<b.length;i+=4)sum+=b.readFloatLE(i)**2;return Math.sqrt(sum/(b.length/4));};assert.ok(Math.abs(rms(await pcm(job.path))/rms(await pcm(f.asset.locator.path))-1)<.1,'Linked audio plays once, at original gain');assert.deepEqual(await readFile(f.asset.locator.path),original);
});
sceneTest('changed render refresh confirms explicitly, preserves clips/IDs/provenance and supports undo/redo; invalid sources reject atomically',async()=>{
 const f=await setup();let s=await f.edit({type:'addClip',assetId:f.asset.id,trackKind:'video',start:zero,duration:at(60)}),before=structuredClone(s),prompts=0;
 const refresh=(file:string,accept:boolean)=>f.service.relinkMedia({...rev(f.service.current()!),assetId:f.asset.id},async()=>join(fixtures,file),async(old,next)=>{prompts++;assert.notEqual(old.contentHash,next.contentHash);return accept;});
 s=await refresh('updated.mp4',false);assert.deepEqual(s,before);s=await refresh('updated.mp4',true);assert.equal(prompts,2);assert.deepEqual(timeline(s),timeline(before));assert.equal(remotionProvenance(s.project.mediaAssets[f.asset.id])!.compositionId,metadata.compositionId);assert.equal(remotionProvenance(s.project.mediaAssets[f.asset.id])!.renderedAt,undefined);assert.equal(remotionProvenance(s.project.mediaAssets[f.asset.id])!.sourceRenderPath,join(fixtures,'updated.mp4'));
 s=await f.service.history(rev(s),'undo');assert.deepEqual(s.project.mediaAssets[f.asset.id],f.asset);s=await f.service.history(rev(s),'redo');
 for(const[file,code]of [['short.mp4','SOURCE_TOO_SHORT'],['rate.mp4','INCOMPATIBLE_STREAM']]){const before=f.service.current();await assert.rejects(refresh(file,true),{code});assert.deepEqual(f.service.current(),before);}
 const saved=join(dir,randomUUID()+'.json');await f.service.save(rev(s),async()=>saved);assert.deepEqual((await f.service.open(saved)).project,s.project);
 const av=await setup('scene-audio.mp4');await av.edit({type:'addClip',assetId:av.asset.id,trackKind:'video',start:zero,duration:at(60)});await assert.rejects(av.service.relinkMedia({...rev(av.service.current()!),assetId:av.asset.id},async()=>join(fixtures,'scene.mp4'),async()=>assert.fail('Incompatible stream reached confirmation')),{code:'INCOMPATIBLE_STREAM'});
});
sceneTest('missing source retains provenance and relinks identically; stale revisions and fabricated provenance reject',async()=>{
 const path=join(dir,'missing.mp4');await copyFile(join(fixtures,'scene.mp4'),path);const f=await setup(),request=rev(f.service.current()!);await assert.rejects(f.service.importRemotionRender({...request,expectedRevision:0,metadata:{}},async()=>assert.fail('Stale picker opened')),{code:'STALE_REVISION'});
 assert.throws(()=>f.service.importRemotionRender({...request,metadata:{contentHash:'fabricated'}},async()=>[]));
 const service=new ProjectService();let s=await service.create({name:'Missing scene',settings:defaultSettings});s=(await service.importRemotionRender({...rev(s),metadata:{}},async()=>[path])).session;const id=Object.keys(s.project.mediaAssets)[0],saved=join(dir,randomUUID()+'.json');await service.save(rev(s),async()=>saved);const moved=join(dir,'moved.mp4');await rename(path,moved);s=await service.open(saved);assert.equal(s.project.mediaAssets[id].availability.status,'missing');assert.equal(s.project.mediaAssets[id].provenance!.provider,'remotion');assert.equal(remotionProvenance(s.project.mediaAssets[id])!.compositionId,undefined);s=await service.relinkMedia({...rev(s),assetId:id},async()=>moved,async()=>assert.fail('Same content requires no confirmation'));assert.equal(s.project.mediaAssets[id].availability.status,'online');
});

sceneTest('MP4 attribution never overrides probed container/type and rejects unsupported, unreadable and missing sources',async()=>{
 const service=new ProjectService();let s=await service.create({name:'Reject invalid scenes',settings:defaultSettings});
 for(const file of ['not-mp4.mp4','audio-only.mp4','quicktime.mp4','absent.mp4']){const result=await service.importRemotionRender({...rev(s),metadata:{}},async()=>[join(fixtures,file)]);assert.equal(result.imported,0);assert.equal(result.issues.length,1);assert.equal(Object.keys(result.session.project.mediaAssets).length,0);s=result.session;}
 const unreadable=await service.importRemotionRender({...rev(s),metadata:{}},async()=>[dir]);assert.equal(unreadable.issues[0].code,'UNREADABLE_SOURCE');
 const f=await setup();const invalid=structuredClone(f.service.current()!.project);delete invalid.mediaAssets[f.asset.id].contentHash;assert.throws(()=>parseProject(invalid));
});
sceneTest('Remotion scenes remain ordinary video layers with shared transform/opacity and preview/export composition',async t=>{
 const f=await setup();let s=await f.edit({type:'addClip',assetId:f.asset.id,trackKind:'video',start:zero,duration:at(60)});s=await f.edit({type:'addTrack',kind:'video',name:'Scene overlay'});const trackId=timeline(s).trackIds.find(id=>timeline(s).tracks[id].name==='Scene overlay')!;
 s=await f.edit({type:'addClip',assetId:f.asset.id,trackKind:'video',trackId,start:at(15),sourceIn:at(30),duration:at(30)});const overlay=Object.values(timeline(s).clips).find(c=>c.trackId===trackId)!;s=await f.edit({type:'setTransform',clipId:overlay.id,transform:{x:100,y:-40,scale:.5,rotation:10},opacity:.65});
 const preview=new PreviewService(join(dir,randomUUID()),()=>f.service.current()),exporter=new ExportService(()=>f.service.current());t.after(()=>Promise.all([preview.dispose(),exporter.dispose()]));const result=await preview.request({...rev(s),sequence:1,kind:'still',frame:20}),path=preview.resolve(new URL(result.url).pathname.slice(1))!.file,destination=exporter.destination(join(dir,randomUUID()+'.mp4'),s.sessionId);exporter.start({...rev(s),destinationId:destination.id,quality:'balanced'});const job=(await exporter.settled())!;assert.equal(job.status,'succeeded',job.error??'');
 const rgb=async(file:string,frame:number)=>(await exec('ffmpeg',['-v','error','-threads','1','-i',file,'-vf',`select=eq(n\\,${frame}),scale=160:90`,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer',maxBuffer:1024*1024})).stdout;const a=await rgb(path,0),b=await rgb(job.path,20);let error=0;for(let i=0;i<a.length;i++)error+=Math.abs(a[i]-b[i]);assert.ok(error/a.length<4,'Shared composition pixel parity');
});

test('optional provenance input rejects executable/unknown fields, invalid timestamps and unbounded metadata',()=>{
 assert.deepEqual(RemotionMetadataSchema.parse({}),{});
 for(const value of [{script:'npm run render'},{props:{}},{renderedAt:'unknown'},{projectPath:'relative/project'},{notes:'x'.repeat(1001)}])assert.throws(()=>RemotionMetadataSchema.parse(value));
});

sceneTest('legacy unhashed ordinary assets require relink confirmation before provenance promotion',async()=>{
 const service=new ProjectService();let s=await service.create({name:'Legacy source',settings:defaultSettings});s=(await service.importMedia(rev(s),async()=>[join(fixtures,'scene.mp4')])).session;const id=Object.keys(s.project.mediaAssets)[0],file=join(dir,randomUUID()+'.json');delete s.project.mediaAssets[id].contentHash;await writeFile(file,JSON.stringify(s.project));s=await service.open(file);
 const result=await service.importRemotionRender({...rev(s),metadata:{}},async()=>[join(fixtures,'scene.mp4')]);assert.equal(result.issues[0].code,'RELINK_REQUIRED');assert.deepEqual(result.session,s);
 let confirmed=false;s=await service.relinkMedia({...rev(s),assetId:id},async()=>join(fixtures,'scene.mp4'),async()=>{confirmed=true;return true;});assert.ok(confirmed);
 const promoted=await service.importRemotionRender({...rev(s),metadata:{}},async()=>[join(fixtures,'scene.mp4')]);assert.equal(promoted.issues.length,0);assert.equal(promoted.session.project.mediaAssets[id].provenance!.provider,'remotion');
});
