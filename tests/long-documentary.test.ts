import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { documentaryFixture } from '../scripts/long-documentary-fixture.ts';
import { MediaAssetSchema } from '../src/shared/media.ts';
import { compilePreview, compileExport } from '../src/domain/preview-plan.ts';
import { renderUnsupportedReason } from '../src/domain/render-support.ts';
import { parseProject } from '../src/shared/project.ts';
import { frameTime, zero } from '../src/shared/time.ts';
const fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
// Synthetic metadata tests admission/planning only. The separate benchmark probes
// and hashes real generated fixtures and verifies decoded video/audio in Electron.
function fixture(){
 const assets=['footage.mp4','screen.mp4','evidence.png','narration.wav','music.wav','effect.wav'].map((label,index)=>{
  const kind=index<2?'video':index===2?'image':'audio',duration=at(index<2?330:index===3?630:index===4?1380:90);
  const stream=(type:'video'|'audio',i:number)=>({index:i,kind:type,codec:type==='video'?'h264':'pcm_s16le',startTime:zero,duration,timeBase:{numerator:'1',denominator:type==='video'?30000:48000},width:type==='video'?320:null,height:type==='video'?180:null,fps:type==='video'?fps:null,nominalFps:type==='video'?fps:null,vfr:type==='video'?'unknown':null,sampleAspectRatio:type==='video'?'1:1':null,rotation:null,colorSpace:null,colorTransfer:null,colorPrimaries:null,colorRange:null,sampleRate:type==='audio'?48000:null,channels:type==='audio'?2:null,channelLayout:type==='audio'?'stereo':null,attachedPicture:false});
  return MediaAssetSchema.parse({id:randomUUID(),kind,label,locator:{kind:'external',path:'/fixtures/'+label},identity:{size:1000,mtimeMs:1},format:kind==='image'?'png_pipe':kind==='audio'?'wav':'mov,mp4',duration:kind==='image'?null:duration,streams:kind==='video'?[stream('video',0),stream('audio',1)]:[stream(kind==='image'?'video':'audio',0)],availability:{status:'online',detail:'Pure planning fixture'},derived:{}});
 });return documentaryFixture(assets);
}
test('64 clips / three-minute documentary uses bounded seven-input preview windows and one continuous export graph',()=>{
 const p=fixture(),bytes=JSON.stringify(p);assert.equal(Object.keys(p.timelines[p.activeTimelineId].clips).length,64);assert.equal(renderUnsupportedReason(p),null);
 for(const frame of [30,2730,5280]){const plan=compilePreview(p,'segment',frame);assert.equal(plan.args.filter(x=>x==='-i').length,7);assert.ok(Buffer.byteLength(plan.graph)<64000);assert.equal(plan.totalFrames,5400);}
 const full=compileExport(p);assert.equal(full.args.filter(x=>x==='-i').length,64);assert.ok(Buffer.byteLength(full.graph)<64000);assert.equal(full.frameCount,5400);assert.deepEqual(full.duration,{numerator:'9009',denominator:50});assert.equal(full.args.filter(x=>x==='aac').length,1);assert.equal(JSON.stringify(p),bytes);
});
test('off-window expensive or missing media does not block an unrelated preview but full export remains strict',()=>{
 const p=fixture(),t=p.timelines[p.activeTimelineId],c=Object.values(t.clips).find(c=>c.label==='Screen 2')!;c.transform={x:0,y:0,rotation:45,scale:100};assert.doesNotThrow(()=>compilePreview(p,'still',30));assert.throws(()=>compileExport(p),{code:'UNSUPPORTED_RENDER'});assert.throws(()=>compilePreview(p,'still',1830),{code:'UNSUPPORTED_RENDER'});
 c.transform={x:0,y:0,rotation:0,scale:1};assert.equal(c.source.kind,'media');if(c.source.kind!=='media')throw Error('Expected media');const source=structuredClone(p.mediaAssets[c.source.assetId]);source.id=randomUUID();source.availability={status:'missing',detail:'Absent test source'};p.mediaAssets[source.id]=source;c.source.assetId=source.id;assert.doesNotThrow(()=>compilePreview(p,'still',30));assert.throws(()=>compileExport(p),{code:'UNAVAILABLE_MEDIA'});assert.throws(()=>compilePreview(p,'still',1830),{code:'UNAVAILABLE_MEDIA'});
});
test('export input ceiling and weighted pixel budgets reject unsafe invocations without changing editable data',()=>{
 const p=fixture(),t=p.timelines[p.activeTimelineId],image=Object.values(t.clips).find(c=>c.label==='Evidence 0')!,extra={...image,id:randomUUID(),start:at(6000)};t.clips[extra.id]=extra;const bytes=JSON.stringify(p);assert.match(renderUnsupportedReason(p)!,/64 source clip inputs/);assert.throws(()=>compileExport(p),{code:'UNSUPPORTED_RENDER'});assert.doesNotThrow(()=>compilePreview(p,'still',30));assert.equal(JSON.stringify(p),bytes);
 delete t.clips[extra.id];for(const c of Object.values(t.clips).filter(c=>t.tracks[c.trackId].kind==='video'))c.transform={x:0,y:0,scale:1,rotation:45};assert.match(renderUnsupportedReason(p)!,/pixel budget/);assert.doesNotThrow(()=>parseProject(p));
});
test('dense previews retain the 32-input ceiling; exact half-open windows avoid adjacent cuts',()=>{
 const p=fixture(),t=p.timelines[p.activeTimelineId],image=structuredClone(Object.values(t.clips).find(c=>c.label==='Evidence 0')!);t.clips={};
 for(let i=0;i<33;i++){const id=randomUUID();t.clips[id]={...image,id,start:at(i),duration:at(1)};}assert.doesNotThrow(()=>parseProject(p));assert.equal(compilePreview(p,'still',1).args.filter(x=>x==='-i').length,1);assert.throws(()=>compilePreview(p,'segment',0),{code:'UNSUPPORTED_RENDER'});assert.doesNotThrow(()=>compileExport(p));
});
