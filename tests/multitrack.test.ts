import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { generateFixtures } from './media-fixtures.ts';
import { ProjectService } from '../src/main/projects.ts';
import { PreviewService } from '../src/main/preview.ts';
import { ExportService } from '../src/main/export.ts';
import { defaultSettings, parseProject } from '../src/shared/project.ts';
import type { ProjectSession } from '../src/shared/project.ts';
import type { Operation } from '../src/domain/commands.ts';
import { planCommand } from '../src/domain/commands.ts';
import { compilePreview, compileExport } from '../src/domain/preview-plan.ts';
import { frameTime, time, zero } from '../src/shared/time.ts';
let directory:string,files:string[];
const fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps),rev=(s:ProjectSession)=>({sessionId:s.sessionId,expectedRevision:s.project.revision});
const active=(s:ProjectSession)=>s.project.timelines[s.project.activeTimelineId];
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-multitrack-'));files=await generateFixtures(directory);});
after(async()=>rm(directory,{recursive:true,force:true}));
async function setup(){
 const service=new ProjectService();let state=await service.create({name:'Multi-track',settings:{...defaultSettings,width:320,height:180,fps}});
 state=(await service.importMedia(rev(state),async()=>[files[0],files[4],files[8]])).session;
 const assets=Object.values(state.project.mediaAssets),video=assets.find(a=>a.kind==='video')!,audio=assets.find(a=>a.kind==='audio')!,image=assets.find(a=>a.kind==='image')!;
 const envelope=(op:Operation,s=service.current()!)=>({sessionId:s.sessionId,command:{id:randomUUID(),projectId:s.project.id,expectedRevision:s.project.revision,origin:'ui' as const,intent:op.type,operation:op}});
 const edit=(op:Operation)=>service.edit(envelope(op));
 const tracks=async()=>{for(const kind of ['video','video','video','audio','audio','audio','audio'] as const)await edit({type:'addTrack',kind,name:kind});const s=service.current()!;return {v:active(s).trackIds.filter(id=>active(s).tracks[id].kind==='video'),a:active(s).trackIds.filter(id=>active(s).tracks[id].kind==='audio')};};
 return {service,edit,envelope,tracks,video,audio,image};
}
test('three video/four audio tracks support exact ordering, rename, empty removal, history and stale revisions',async()=>{
 const f=await setup(),{v,a}=await f.tracks();let s=f.service.current()!;assert.equal(active(s).trackIds.length,7);assert.equal(s.history.undo,7);
 s=await f.edit({type:'renameTrack',trackId:v[2],name:'B-roll'});const ids=[a[3],...active(s).trackIds.filter(id=>id!==a[3])];s=await f.edit({type:'reorderTracks',trackIds:ids});assert.deepEqual(active(s).trackIds,ids);
 const before=s;s=await f.edit({type:'removeTrack',trackId:a[3]});assert.equal(active(s).trackIds.length,6);s=await f.service.history(rev(s),'undo');assert.deepEqual(active(s),active(before));s=await f.service.history(rev(s),'redo');assert.equal(active(s).trackIds.length,6);
 const prior=s;await assert.rejects(f.service.edit(f.envelope({type:'renameTrack',trackId:v[0],name:'stale'},before)),{code:'STALE_REVISION'});assert.deepEqual(f.service.current(),prior);
 await assert.rejects(f.edit({type:'reorderTracks',trackIds:[v[0],v[0]]}),{code:'INVALID_ORDER'});assert.deepEqual(f.service.current(),prior);
});
test('linked clips move across explicit compatible tracks atomically with rational times and unchanged media',async()=>{
 const f=await setup(),{v,a}=await f.tracks(),before=createHash('sha256').update(await readFile(files[0])).digest('hex');
 let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',trackId:v[0],audioTrackId:a[0],start:zero,duration:at(6)});const pair=Object.values(active(s).clips),video=pair.find(c=>c.trackId===v[0])!,audio=pair.find(c=>c.trackId===a[0])!;
 const prior=s;s=await f.edit({type:'moveClips',clipId:video.id,start:at(30001),destinations:{[video.id]:v[2],[audio.id]:a[3]}});assert.deepEqual(active(s).clips[video.id].start,at(30001));assert.equal(active(s).clips[video.id].trackId,v[2]);assert.equal(active(s).clips[audio.id].trackId,a[3]);assert.deepEqual(active(s).clips[audio.id].start,at(30001));assert.equal(s.history.undo,prior.history.undo+1);
 s=await f.service.history(rev(s),'undo');assert.deepEqual(active(s),active(prior));s=await f.service.history(rev(s),'redo');assert.equal(active(s).clips[video.id].trackId,v[2]);
 s=await f.edit({type:'trimClip',clipId:video.id,start:at(30002),sourceIn:at(1),duration:at(4)});s=await f.edit({type:'splitClips',clipId:video.id,at:at(30004)});assert.equal(Object.keys(active(s).clips).length,4);s=await f.edit({type:'deleteClips',clipId:video.id});assert.equal(Object.keys(active(s).clips).length,2);
 assert.equal(createHash('sha256').update(await readFile(files[0])).digest('hex'),before);
});
test('cross-track overlaps, mappings, source/destination/partner locks and nonempty removal reject without mutation',async()=>{
 const f=await setup(),{v,a}=await f.tracks();let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',trackId:v[0],audioTrackId:a[0],start:zero,duration:at(6)});const pair=Object.values(active(s).clips),clip=pair.find(c=>c.trackId===v[0])!;
 await f.edit({type:'addClip',assetId:f.image.id,trackKind:'video',trackId:v[1],start:zero,duration:at(6)});
 for(const op of [{type:'moveClips',clipId:clip.id,start:zero,destinations:{[clip.id]:v[1]}},{type:'moveClips',clipId:clip.id,start:zero,destinations:{[clip.id]:a[1]}},{type:'moveClips',clipId:clip.id,start:zero,destinations:{[randomUUID()]:v[1]}},{type:'removeTrack',trackId:v[0]},{type:'addClip',assetId:f.image.id,trackKind:'video',start:at(30)}] as Operation[]){const before=f.service.current();await assert.rejects(f.edit(op));assert.deepEqual(f.service.current(),before);}
 for(const id of [v[0],v[2],a[0]]){s=await f.edit({type:'setTrackLocked',trackKind:active(f.service.current()!).tracks[id].kind,trackId:id,locked:true});const before=s;await assert.rejects(f.edit({type:'moveClips',clipId:clip.id,start:at(30),destinations:{[clip.id]:v[2]}}),{code:'TRACK_LOCKED'});assert.deepEqual(f.service.current(),before);await assert.rejects(f.edit({type:'renameTrack',trackId:id,name:'locked'}),{code:'TRACK_LOCKED'});await f.edit({type:'setTrackLocked',trackKind:active(s).tracks[id].kind,trackId:id,locked:false});}
});
test('video transforms/opacity and audio gain/fades validate, preserve type safety, and undo as one action',async()=>{
 const f=await setup(),{v,a}=await f.tracks();let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',trackId:v[0],audioTrackId:a[0],start:zero,duration:at(6)});const pair=Object.values(active(s).clips),video=pair.find(c=>c.trackId===v[0])!,audio=pair.find(c=>c.trackId===a[0])!;
 const transform={x:50,y:-20,scale:.5,rotation:45};s=await f.edit({type:'setTransform',clipId:video.id,transform,opacity:.7});assert.deepEqual(active(s).clips[video.id].transform,transform);
 s=await f.edit({type:'setGain',clipId:audio.id,gainDb:-6});s=await f.edit({type:'setFades',clipId:audio.id,fadeIn:at(1),fadeOut:time(1,48000)});const before=s;s=await f.service.history(rev(s),'undo');assert.equal(active(s).clips[audio.id].fadeIn,undefined);s=await f.service.history(rev(s),'redo');assert.deepEqual(active(s),active(before));
 for(const op of [{type:'setTransform',clipId:video.id,transform:{...transform,scale:0},opacity:1},{type:'setTransform',clipId:video.id,transform,opacity:1.1},{type:'setTransform',clipId:audio.id,transform,opacity:1},{type:'setGain',clipId:audio.id,gainDb:25},{type:'setGain',clipId:video.id,gainDb:0},{type:'setFades',clipId:audio.id,fadeIn:at(6),fadeOut:at(1)},{type:'setFades',clipId:audio.id,fadeIn:time(-1,48000),fadeOut:zero},{type:'setFades',clipId:audio.id,fadeIn:time(1,7),fadeOut:zero}]as Operation[]){const snapshot=f.service.current();await assert.rejects(f.edit(op));assert.deepEqual(f.service.current(),snapshot);}
});
test('splits preserve outer audio fades, reject cuts inside fades, and trims cannot invalidate fades',async()=>{
 const f=await setup();let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(8)});const audio=Object.values(active(s).clips).find(c=>active(s).tracks[c.trackId].kind==='audio')!;
 s=await f.edit({type:'setFades',clipId:audio.id,fadeIn:at(2),fadeOut:at(2)});let before=s;await assert.rejects(f.edit({type:'splitClips',clipId:audio.id,at:at(1)}),{code:'FADE_SPLIT'});assert.deepEqual(f.service.current(),before);await assert.rejects(f.edit({type:'trimClip',clipId:audio.id,start:zero,sourceIn:zero,duration:at(3)}));assert.deepEqual(f.service.current(),before);
 s=await f.edit({type:'splitClips',clipId:audio.id,at:at(4)});const audios=Object.values(active(s).clips).filter(c=>active(s).tracks[c.trackId].kind==='audio').sort((x,y)=>Number(x.start.numerator)-Number(y.start.numerator));assert.deepEqual(audios[0].fadeIn,at(2));assert.deepEqual(audios[0].fadeOut,zero);assert.deepEqual(audios[1].fadeIn,zero);assert.deepEqual(audios[1].fadeOut,at(2));
});
test('save/reopen preserves tracks, order and all properties; old empty and single-track JSON stays unchanged',async()=>{
 const f=await setup(),old=f.service.current()!;assert.deepEqual(parseProject(old.project),old.project);
 let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(6)});const legacy=structuredClone(s.project);assert.deepEqual(parseProject(legacy),legacy);
 const {v,a}=await (async()=>{for(let i=0;i<2;i++)await f.edit({type:'addTrack',kind:'video',name:'Overlay'});for(let i=0;i<3;i++)await f.edit({type:'addTrack',kind:'audio',name:'Music'});s=f.service.current()!;return {v:active(s).trackIds.filter(id=>active(s).tracks[id].kind==='video'),a:active(s).trackIds.filter(id=>active(s).tracks[id].kind==='audio')};})();
 s=await f.edit({type:'addClip',assetId:f.image.id,trackKind:'video',trackId:v[2],start:zero,duration:at(30)});const clip=Object.values(active(s).clips).find(c=>c.trackId===v[2])!;s=await f.edit({type:'setTransform',clipId:clip.id,transform:{x:1,y:2,scale:.5,rotation:5},opacity:.5});s=await f.edit({type:'addClip',assetId:f.audio.id,trackKind:'audio',trackId:a[3],start:zero,duration:time(1,10)});const sound=Object.values(active(s).clips).find(c=>c.trackId===a[3])!;s=await f.edit({type:'setGain',clipId:sound.id,gainDb:-12});s=await f.edit({type:'setFades',clipId:sound.id,fadeIn:time(1,100),fadeOut:time(1,100)});
 const file=join(directory,'multitrack.json');s=await f.service.save(rev(s),async()=>file);const opened=await new ProjectService().open(file);assert.deepEqual(opened.project,s.project);assert.deepEqual(opened.history,{undo:0,redo:0});
 const serialized=JSON.stringify(s.project),planned=planCommand(s.project,f.envelope({type:'renameTrack',trackId:v[0],name:'pure'}).command);assert.equal(JSON.stringify(s.project),serialized);assert.equal(planned.timelines[planned.activeTimelineId].tracks[v[0]].name,'pure');
});
test('preview and export reject unsupported whole timelines/properties, allow disabled/empty tracks and legacy output',async t=>{
 const f=await setup();let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',start:zero,duration:at(6)});const legacy=compilePreview(s.project,'segment',0);await f.edit({type:'addTrack',kind:'video',name:'Extra'});await f.edit({type:'addTrack',kind:'audio',name:'Extra audio'});s=f.service.current()!;assert.deepEqual(compilePreview(s.project,'segment',0),legacy);
 const v=active(s).trackIds.filter(id=>active(s).tracks[id].kind==='video'),a=active(s).trackIds.filter(id=>active(s).tracks[id].kind==='audio');s=await f.edit({type:'addClip',assetId:f.image.id,trackKind:'video',trackId:v[1],start:at(60),duration:at(10)});
 for(const compile of [()=>compilePreview(s.project,'still',0),()=>compileExport(s.project)])assert.throws(compile,{code:'UNSUPPORTED_RENDER'});
 const preview=new PreviewService(join(directory,'unsupported-cache'),()=>f.service.current());t.after(()=>preview.dispose());await assert.rejects(preview.request({...rev(s),sequence:1,kind:'still',frame:0}),{code:'UNSUPPORTED_RENDER'});
 const exporter=new ExportService(()=>f.service.current());t.after(()=>exporter.dispose());const dest=exporter.destination(join(directory,'unsupported.mp4'),s.sessionId);assert.throws(()=>exporter.start({...rev(s),destinationId:dest.id,quality:'balanced'}),{code:'UNSUPPORTED_RENDER'});
 s=await f.edit({type:'setTrackEnabled',trackKind:'video',trackId:v[1],enabled:false});assert.doesNotThrow(()=>compileExport(s.project));s=await f.edit({type:'addClip',assetId:f.audio.id,trackKind:'audio',trackId:a[1],start:at(60),duration:time(1,10)});assert.throws(()=>compileExport(s.project),{code:'UNSUPPORTED_RENDER'});s=await f.edit({type:'setTrackEnabled',trackKind:'audio',trackId:a[1],enabled:false});const mainVideo=Object.values(active(s).clips).find(c=>c.trackId===v[0])!;
 for(const op of [{type:'setTransform',clipId:mainVideo.id,transform:{x:0,y:0,scale:1,rotation:0},opacity:.5}]as Operation[]){s=await f.edit(op);assert.throws(()=>compilePreview(s.project,'still',0),{code:'UNSUPPORTED_RENDER'});}s=await f.edit({type:'setTransform',clipId:mainVideo.id,transform:{x:0,y:0,scale:1,rotation:0},opacity:1});assert.doesNotThrow(()=>compileExport(s.project));
 const mainAudio=Object.values(active(s).clips).find(c=>c.trackId===a[0])!;
 s=await f.edit({type:'setGain',clipId:mainAudio.id,gainDb:-3});assert.throws(()=>compileExport(s.project),{code:'UNSUPPORTED_RENDER'});s=await f.edit({type:'setGain',clipId:mainAudio.id,gainDb:0});s=await f.edit({type:'setFades',clipId:mainAudio.id,fadeIn:at(1),fadeOut:zero});assert.throws(()=>compilePreview(s.project,'segment',0),{code:'UNSUPPORTED_RENDER'});s=await f.edit({type:'setFades',clipId:mainAudio.id,fadeIn:zero,fadeOut:zero});assert.doesNotThrow(()=>compileExport(s.project));
});

test('invalid persisted properties, malformed A/V groups and displaced locked track order are rejected',async()=>{
 const f=await setup(),{v,a}=await f.tracks();let s=await f.edit({type:'addClip',assetId:f.video.id,trackKind:'video',trackId:v[0],audioTrackId:a[0],start:zero,duration:at(6)});const clip=Object.values(active(s).clips).find(c=>c.trackId===v[0])!;
 const invalid=structuredClone(s.project);invalid.timelines[invalid.activeTimelineId].clips[clip.id].gainDb=1;assert.throws(()=>parseProject(invalid),{code:'INVALID_PROJECT'});
 const malformed=structuredClone(s.project),audio=Object.values(malformed.timelines[malformed.activeTimelineId].clips).find(c=>c.id!==clip.id)!;audio.source.streamIndex=clip.source.streamIndex;audio.trackId=v[1];assert.throws(()=>parseProject(malformed),{code:'INVALID_PROJECT'});
 s=await f.edit({type:'setTrackLocked',trackKind:'video',trackId:v[0],locked:true});const before=s;await assert.rejects(f.edit({type:'reorderTracks',trackIds:[...active(s).trackIds].reverse()}),{code:'TRACK_LOCKED'});assert.deepEqual(f.service.current(),before);await assert.rejects(f.edit({type:'setTransform',clipId:clip.id,transform:{x:0,y:0,scale:1,rotation:0},opacity:1}),{code:'TRACK_LOCKED'});assert.deepEqual(f.service.current(),before);
 const over=structuredClone(s.project),t=over.timelines[over.activeTimelineId];for(let i=0;i<14;i++){const id=randomUUID();t.trackIds.push(id);t.tracks[id]={id,name:'Extra',kind:'video',locked:false,enabled:true,gainDb:0};}assert.throws(()=>parseProject(over),{code:'INVALID_PROJECT'});
});
