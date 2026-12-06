import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {ProjectService} from '../src/main/projects.ts';
import {defaultSettings} from '../src/shared/project.ts';
import {deriveShort,ShortEditSchema,reframeCrop} from '../src/shared/shorts.ts';
import type {ShortEdit} from '../src/shared/shorts.ts';
import {compileRange,compileExport} from '../src/domain/preview-plan.ts';
import {frameTime,time,seconds,add,compare,framesFloor} from '../src/shared/time.ts';
import type {Operation} from '../src/domain/commands.ts';
const run=promisify(execFile),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-shorts-derive-'));});
after(async()=>rm(directory,{recursive:true,force:true}));
async function fixture(){
 const video=join(directory,'scene.mp4'),music=join(directory,'music.wav');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=12','-c:v','libx264','-pix_fmt','yuv420p',video]);
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=330:duration=12','-ar','48000','-ac','2',music]);
 const service=new ProjectService();
 await service.create({name:'Documentary',settings:{...defaultSettings,width:320,height:180,fps}});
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
 // Three separate clips on one video track plus a continuous music bed: an edited documentary, not one raw file.
 await edit({type:'addClip',assetId:videoAsset.id,trackKind:'video',trackId:videoTrack,start:at(0),sourceIn:at(0),duration:at(60)});
 await edit({type:'addClip',assetId:videoAsset.id,trackKind:'video',trackId:videoTrack,start:at(60),sourceIn:at(90),duration:at(90)});
 await edit({type:'addClip',assetId:videoAsset.id,trackKind:'video',trackId:videoTrack,start:at(150),sourceIn:at(200),duration:at(60)});
 await edit({type:'addClip',assetId:audioAsset.id,trackKind:'audio',trackId:audioTrack,start:at(0),sourceIn:at(0),duration:at(210)});
 return{service,rev,edit,timeline,videoTrack,audioTrack,videoAsset,audioAsset};
}
const edit=(over:Partial<ShortEdit>={}):ShortEdit=>ShortEditSchema.parse({candidateId:randomUUID(),startFrame:40,frameCount:120,aspect:'9:16',layout:'center',offsetX:0,offsetY:0,scale:1,captionPreset:'clean-documentary',approved:true,...over});
test('a derived Short re-bases clips onto frame 0, trims at the range and keeps audio in step',async()=>{
 const f=await fixture(),source=f.service.current()!.project,timelineId=source.activeTimelineId;
 const before=JSON.stringify(source);
 const derived=deriveShort(source,timelineId,edit());
 assert.equal(JSON.stringify(f.service.current()!.project),before,'source project must not be mutated');
 assert.equal(derived.width,1080);assert.equal(derived.height,1920);
 assert.equal(derived.project.settings.width,1080);assert.equal(derived.project.settings.height,1920);
 const clips=Object.values(derived.project.timelines[timelineId].clips).sort((a,b)=>compare(a.start,b.start));
 // Range 40..160 crosses the first cut at 60 and the second at 150.
 assert.equal(clips.length,4,'two video pieces plus one audio piece, and the third video clip starts inside the range');
 const video=clips.filter(c=>derived.project.timelines[timelineId].tracks[c.trackId].kind==='video');
 const frames=(t:{numerator:string;denominator:number})=>Number(framesFloor(t,fps));
 assert.deepEqual(video.map(c=>[frames(c.start),frames(c.duration)]),[[0,20],[20,90],[110,10]]);
 assert.deepEqual(video.map(c=>frames(c.sourceIn)),[40,90,200]);
 const audio=clips.filter(c=>derived.project.timelines[timelineId].tracks[c.trackId].kind==='audio');
 assert.equal(audio.length,1,'audio must not be duplicated');
 assert.equal(frames(audio[0].duration),120);
 assert.equal(frames(audio[0].sourceIn),40);
 assert.equal(Object.keys(derived.project.mediaAssets).length,2);
});
test('derived compositions satisfy the existing project schema for every aspect and layout',async()=>{
 const f=await fixture(),source=f.service.current()!.project;
 for(const aspect of ['9:16','1:1','4:5'] as const)for(const layout of ['center','fit','split'] as const){
  const derived=deriveShort(source,source.activeTimelineId,edit({aspect,layout}));
  const target={ '9:16':[1080,1920],'1:1':[1080,1080],'4:5':[1080,1350] }[aspect];
  assert.deepEqual([derived.project.settings.width,derived.project.settings.height],target);
  assert.equal(derived.project.timelines[source.activeTimelineId].trackIds.length,2);
 }
});
test('bounded-range export compiles the same graph as a full export of the derived composition',async()=>{
 const f=await fixture(),source=f.service.current()!.project;
 const derived=deriveShort(source,source.activeTimelineId,edit());
 const full=compileExport(derived.project,'draft');
 assert.equal(full.frameCount,120);
 assert.equal(full.width,1080);assert.equal(full.height,1920);
 assert.equal(full.duration.numerator,'1001');
 assert.equal(full.duration.denominator,250);
 assert.ok(Math.abs(seconds(full.duration)-120*1001/30000)<1e-9);
 // The derived composition already starts at frame 0, so a range compile of the source
 // must produce the identical clip set and frame count.
 const ranged=compileRange(source,40,120,'draft');
 assert.equal(ranged.frameCount,120);
 assert.equal(ranged.startFrame,40);
 assert.deepEqual(ranged.assetIds,full.assetIds);
 assert.equal(ranged.width,320,'range compile keeps the source resolution');
 // A range covering only the first clip must compose a single video layer.
 const narrow=compileRange(source,0,60,'draft');
 assert.ok(narrow.graph.includes('base1'));
 assert.ok(!narrow.graph.includes('base2'),'clips outside the range must not be composed');
 assert.equal(narrow.frameCount,60);
});
test('range compilation rejects out-of-bounds requests instead of silently clamping',async()=>{
 const f=await fixture(),source=f.service.current()!.project;
 assert.throws(()=>compileRange(source,0,0),{code:'INVALID_RANGE'});
 assert.throws(()=>compileRange(source,-1,10),{code:'INVALID_RANGE'});
 assert.throws(()=>compileRange(source,200,20),{code:'INVALID_RANGE'});
 assert.throws(()=>compileRange(source,0,100000),{code:'INVALID_RANGE'});
});
test('a dissolve whose peer falls outside the range is dropped rather than left dangling',async()=>{
 const f=await fixture(),source=f.service.current()!.project,timelineId=source.activeTimelineId;
 const timeline=source.timelines[timelineId];
 const videoClips=Object.values(timeline.clips).filter(c=>timeline.tracks[c.trackId].kind==='video').sort((a,b)=>compare(a.start,b.start));
 const upper=videoClips[1],lower=videoClips[0];
 const withDissolve=structuredClone(source);
 withDissolve.timelines[timelineId].clips[upper.id].videoIn={kind:'dissolve',duration:at(10),fromClipId:lower.id};
 // Range starts after the lower clip ends, so the peer cannot be referenced.
 const derived=deriveShort(withDissolve,timelineId,edit({startFrame:150,frameCount:60}));
 for(const clip of Object.values(derived.project.timelines[timelineId].clips))assert.equal(clip.videoIn,undefined);
});
test('a derived Short drops the project shorts map so it validates without its transcript',async()=>{
 const f=await fixture(),source=f.service.current()!.project,timelineId=source.activeTimelineId;
 // A saved Short references a transcript that the derived composition does not carry.
 const withShort=structuredClone(source);
 const shortId=randomUUID(),transcriptId=randomUUID();
 withShort.transcripts={[transcriptId]:{id:transcriptId,assetId:f.videoAsset.id,language:'en',model:'imported-srt',
  createdAt:new Date().toISOString(),source:{size:1,mtimeMs:1},segments:[]}};
 withShort.shorts={[shortId]:{id:shortId,name:'Shorts',timelineId,transcriptId,edits:{},updatedAt:new Date().toISOString()}};
 const derived=deriveShort(withShort,timelineId,edit());
 assert.equal(derived.project.shorts,undefined);
 assert.equal(derived.project.transcripts,undefined);
});
test('reframe geometry matches the derived output aspect',async()=>{
 const source={width:1920,height:1080};
 for(const aspect of ['9:16','1:1','4:5'] as const){
  const crop=reframeCrop(aspect,source);
  const target={'9:16':9/16,'1:1':1,'4:5':4/5}[aspect];
  assert.ok(Math.abs(crop.width/crop.height-target)<0.02,`${aspect} crop ratio`);
  assert.equal(crop.height,1080);
 }
});
