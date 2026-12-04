import { compileExport } from '../src/domain/preview-plan.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, copyFile, rename, readFile, writeFile, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, createHash } from 'node:crypto';
import { ProjectService } from '../src/main/projects.ts';
import { PreviewService } from '../src/main/preview.ts';
import { ExportService } from '../src/main/export.ts';
import { probeMedia } from '../src/main/media.ts';
import { sourceDescription } from '../src/main/relink.ts';
import { validateRelink } from '../src/domain/relink.ts';
import { defaultSettings, parseProject } from '../src/shared/project.ts';
import type { ProjectSession } from '../src/shared/project.ts';
import type { Operation } from '../src/domain/commands.ts';
import { frameTime, time, zero } from '../src/shared/time.ts';
const exec=promisify(execFile),fps={numerator:30000,denominator:1001},at=(f:number)=>frameTime(f,fps);
const rev=(s:ProjectSession)=>({sessionId:s.sessionId,expectedRevision:s.project.revision});
let directory:string,original:string,replacement:string,short:string,reordered:string,audio:string;
before(async()=>{
 directory=await mkdtemp(join(tmpdir(),'elma-relink-'));[original,replacement,short,reordered,audio]=['original.mp4','replacement.mp4','short.mp4','reordered.mp4','tone.wav'].map(n=>join(directory,n));
 for(const[file,color,duration]of [[original,'red','3.003'],[replacement,'green','4.004'],[short,'blue','0.5005']])await exec('ffmpeg',['-v','error','-y','-f','lavfi','-i',`color=${color}:s=160x90:r=30000/1001:d=${duration}`,'-f','lavfi','-i',`sine=frequency=440:sample_rate=48000:duration=${duration}`,'-c:v','libx264','-threads','1','-c:a','aac',file]);
 await exec('ffmpeg',['-v','error','-y','-i',replacement,'-map','0:a','-map','0:v','-c','copy',reordered]);
 await exec('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=sample_rate=48000:duration=1',audio]);
});
after(()=>rm(directory,{recursive:true,force:true}));
async function setup(){const service=new ProjectService();let s=await service.create({name:'Documentary',settings:{...defaultSettings,width:320,height:180,fps}});s=(await service.importMedia(rev(s),async()=>[original])).session;const asset=Object.values(s.project.mediaAssets)[0];
 const edit=(operation:Operation)=>{const s=service.current()!;return service.edit({sessionId:s.sessionId,command:{id:randomUUID(),projectId:s.project.id,expectedRevision:s.project.revision,origin:'ui',intent:operation.type,operation}});};
 s=await edit({type:'addClip',assetId:asset.id,trackKind:'video',start:zero,sourceIn:at(6),duration:at(60)});
 const relink=(file:string,confirm:()=>Promise<boolean>=async()=>true)=>service.relinkMedia({...rev(service.current()!),assetId:asset.id},async()=>file,confirm);
 return{service,asset,edit,relink};}
const timeline=(s:ProjectSession)=>s.project.timelines[s.project.activeTimelineId];
test('missing-file identical relink retains IDs/ranges/links, needs no content confirmation, and survives history/save/reopen/preview/export',async t=>{
 const f=await setup(),saved=join(directory,'project.json'),copy=join(directory,'moved.mp4');await copyFile(original,copy);
 await f.service.save(rev(f.service.current()!),async()=>saved);await rename(original,original+'.missing');t.after(()=>rename(original+'.missing',original));
 let s=await f.service.open(saved);assert.equal(s.project.mediaAssets[f.asset.id].availability.status,'missing');const clips=structuredClone(timeline(s).clips);let confirmations=0;
 s=await f.relink(copy,async()=>{confirmations++;return false;});assert.equal(confirmations,0);assert.equal(s.history.undo,1);assert.deepEqual(timeline(s).clips,clips);assert.equal(s.project.mediaAssets[f.asset.id].locator.path,copy);
 s=await f.service.history(rev(s),'undo');assert.equal(s.project.mediaAssets[f.asset.id].locator.path,original);assert.equal(s.project.mediaAssets[f.asset.id].availability.status,'missing');assert.deepEqual(timeline(s).clips,clips);
 s=await f.service.history(rev(s),'redo');await f.service.save(rev(s),async()=>saved);s=await f.service.open(saved);assert.deepEqual(timeline(s).clips,clips);assert.equal(s.project.mediaAssets[f.asset.id].availability.status,'online');assert.equal(s.project.mediaAssets[f.asset.id].contentHash,f.asset.contentHash);
 const preview=new PreviewService(join(directory,'previews'),()=>f.service.current()),exporter=new ExportService(()=>f.service.current());t.after(()=>Promise.all([preview.dispose(),exporter.dispose()]));
 const still=await preview.request({...rev(s),sequence:1,kind:'still',frame:10});assert.equal(still.frameCount,1);const segment=await preview.request({...rev(s),sequence:2,kind:'segment',frame:0});assert.equal(segment.frameCount,60);
 const dest=exporter.destination(join(directory,'relinked.mp4'),s.sessionId);exporter.start({...rev(s),destinationId:dest.id,quality:'balanced'});const job=(await exporter.settled())!;assert.equal(job.status,'succeeded',job.error??'');assert.equal(job.metadata!.frames,60);
});
test('different-content replacement requires confirmation with both file records; cancellation is a no-op and confirmed changes are one undo step',async()=>{
 const f=await setup(),before=f.service.current()!;let prompts=0;
 let s=await f.service.relinkMedia({...rev(before),assetId:f.asset.id},async()=>replacement,async(old,next)=>{prompts++;assert.notEqual(old.contentHash,next.contentHash);assert.match(sourceDescription(old),/original.mp4/);assert.match(sourceDescription(next),/replacement.mp4/);return false;});assert.deepEqual(s,before);
 s=await f.relink(replacement,async()=>{prompts++;return true;});assert.equal(prompts,2);assert.equal(s.history.undo,before.history.undo+1);assert.deepEqual(timeline(s),timeline(before));assert.equal(s.project.mediaAssets[f.asset.id].id,f.asset.id);
 s=await f.service.history(rev(s),'undo');assert.equal(s.project.mediaAssets[f.asset.id].locator.path,original);s=await f.service.history(rev(s),'redo');assert.equal(s.project.mediaAssets[f.asset.id].locator.path,replacement);
});
test('incompatible type/index/layout/clock, shortened sources and locked references reject without mutation or confirmation',async()=>{
 const f=await setup();for(const[file,code]of [[audio,'INCOMPATIBLE_SOURCE'],[reordered,'INCOMPATIBLE_STREAM'],[short,'SOURCE_TOO_SHORT']]){
 const before=f.service.current();await assert.rejects(f.relink(file,async()=>assert.fail('Invalid source reached confirmation')),{code});assert.deepEqual(f.service.current(),before);}
 const s=f.service.current()!,candidate={...await probeMedia(replacement),id:f.asset.id};
 for(const kind of ['audio','video']){const changed=structuredClone(candidate),stream=changed.streams.find(x=>x.kind===kind)!;if(kind==='audio')stream.channels=2;else stream.startTime=at(1);assert.throws(()=>validateRelink(s.project,f.asset.id,changed),{code:'INCOMPATIBLE_STREAM'});}
 const changedRate=structuredClone(candidate);changedRate.streams.find(x=>x.kind==='video')!.fps={numerator:30,denominator:1};assert.throws(()=>validateRelink(s.project,f.asset.id,changedRate),{code:'INCOMPATIBLE_STREAM'});
 const track=timeline(s).trackIds[0];await f.edit({type:'setTrackLocked',trackKind:'video',trackId:track,locked:true});await assert.rejects(f.relink(replacement),{code:'TRACK_LOCKED'});
});
test('stale requests, fabricated renderer metadata and replacement changes during confirmation cannot commit',async()=>{
 const f=await setup(),stale=f.service.current()!;await f.edit({type:'addMarker',name:'Evidence',position:at(7)});
 await assert.rejects(f.service.relinkMedia({...rev(stale),assetId:f.asset.id},async()=>assert.fail('Stale request opened picker'),async()=>true),{code:'STALE_REVISION'});
 const candidate={...await probeMedia(replacement),id:f.asset.id};await assert.rejects(f.edit({type:'relinkAsset',assetId:f.asset.id,replacement:candidate}),{code:'RELINK_REQUIRED'});
 const changed=join(directory,'changed-during-dialog.mp4');await copyFile(replacement,changed);const before=f.service.current()!;
 await assert.rejects(f.relink(changed,async()=>{const info=await stat(changed),data=await readFile(changed);data[data.length-1]^=1;await writeFile(changed,data);await utimes(changed,info.atime,info.mtimeMs/1000);return true;}),{code:'SOURCE_CHANGED'});assert.deepEqual(f.service.current(),before);
});
test('legacy assets without a stored hash require confirmation when original cannot be verified; history preserves later imports',async()=>{
 const f=await setup(),file=join(directory,'legacy.json'),project=structuredClone(f.service.current()!.project);delete project.mediaAssets[f.asset.id].contentHash;await writeFile(file,JSON.stringify(project));await f.service.open(file);let unknownPrompts=0;const oldState=f.service.current();await f.relink(original,async()=>{unknownPrompts++;return false;});assert.equal(unknownPrompts,1);assert.deepEqual(f.service.current(),oldState);project.mediaAssets[f.asset.id].locator.path=join(directory,'absent.mp4');await writeFile(file,JSON.stringify(project));await f.service.open(file);let prompts=0;
 await f.relink(replacement,async()=>{prompts++;return true;});assert.equal(prompts,1);
 let s=(await f.service.importMedia(rev(f.service.current()!),async()=>[audio])).session;const imported=Object.values(s.project.mediaAssets).find(a=>a.kind==='audio')!;s=await f.service.history(rev(s),'undo');assert.ok(s.project.mediaAssets[imported.id]);assert.equal(s.project.mediaAssets[f.asset.id].locator.path,project.mediaAssets[f.asset.id].locator.path);
});
test('marker CRUD, exact NTSC positions, revision-safe history and persistence preserve clips and asset content',async()=>{
 const f=await setup(),initial=f.service.current()!,clips=structuredClone(timeline(initial).clips),hash=createHash('sha256').update(await readFile(original)).digest('hex');
 let s=await f.edit({type:'addMarker',name:'Introduction',position:at(31)});const marker=Object.values(timeline(s).markers!)[0];assert.deepEqual(marker.position,{numerator:'31031',denominator:30000});
 s=await f.edit({type:'updateMarker',markerId:marker.id,name:'Evidence',notes:'Primary source notes'});s=await f.edit({type:'moveMarker',markerId:marker.id,position:at(17)});const positioned=structuredClone(timeline(s).markers);
 s=await f.edit({type:'deleteMarker',markerId:marker.id});assert.equal(Object.keys(timeline(s).markers!).length,0);s=await f.service.history(rev(s),'undo');assert.deepEqual(timeline(s).markers,positioned);const revision=s.project.revision;s=await f.service.history(rev(s),'redo');assert.equal(s.project.revision,revision+1);s=await f.service.history(rev(s),'undo');
 const file=join(directory,'markers.json');await f.service.save(rev(s),async()=>file);s=await f.service.open(file);assert.deepEqual(timeline(s).markers,positioned);assert.deepEqual(timeline(s).clips,clips);assert.deepEqual(compileExport(s.project).args,compileExport(initial.project).args);assert.equal(createHash('sha256').update(await readFile(original)).digest('hex'),hash);
 const before=s;await assert.rejects(f.edit({type:'moveMarker',markerId:marker.id,position:time(1,10)}),{code:'INVALID_PROJECT'});assert.deepEqual(f.service.current(),before);
 await assert.rejects(f.service.update({...rev(s),changes:{name:s.project.name,settings:{...s.project.settings,fps:{numerator:30,denominator:1}}}}),{code:'SETTINGS_LOCKED'});
 await assert.rejects(f.service.history(rev(initial),'undo'),{code:'STALE_REVISION'});
});
test('old empty and populated projects stay additive-compatible; malformed markers reject without rewriting data',async()=>{
 const f=await setup(),project=f.service.current()!.project,parsed=parseProject(project);assert.equal(timeline(f.service.current()!).markers,undefined);assert.deepEqual(parsed,project);
 const t=project.timelines[project.activeTimelineId],id=randomUUID();t.markers={[id]:{id,name:'Analysis',position:at(1001)}};assert.deepEqual(parseProject(project).timelines[t.id].markers,t.markers);
 t.markers[id].notes='x'.repeat(1001);assert.throws(()=>parseProject(project),{code:'INVALID_PROJECT'});delete t.markers[id].notes;t.markers[id].id=randomUUID();assert.throws(()=>parseProject(project),{code:'INVALID_PROJECT'});
});
