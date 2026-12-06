import {test} from 'node:test';import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {suggestShortEdits,ShortEditSchema} from '../src/shared/shorts.ts';
import {time,frameTime,framesFloor} from '../src/shared/time.ts';
import type {Segment,Transcript} from '../src/shared/transcript.ts';
const fps={numerator:30000,denominator:1001};
const segment=(startSeconds:number,durationSeconds:number,text:string):Segment=>({id:randomUUID(),start:time(Math.round(startSeconds*1000),1000),duration:time(Math.round(durationSeconds*1000),1000),text});
const transcript=(segments:Segment[]):Transcript=>({id:randomUUID(),assetId:randomUUID(),language:'en',model:'fixture',createdAt:new Date().toISOString(),source:{size:1,mtimeMs:1},segments});
const edit=(over:Record<string,unknown>={})=>ShortEditSchema.parse({candidateId:randomUUID(),startFrame:0,frameCount:120,aspect:'9:16',layout:'center',offsetX:0,offsetY:0,scale:1,captionPreset:'clean-documentary',approved:true,...over});
test('leading and trailing silence produce bounded, frame-exact trim proposals',()=>{
 const source=transcript([segment(1,2,'Why the archive matters'),segment(3,2,'Because the record is incomplete')]);
 const proposals=suggestShortEdits(source,edit({startFrame:0,frameCount:180}),fps);
 const leading=proposals.find(p=>p.id==='trim-silence')!,trailing=proposals.find(p=>p.id==='trim-tail')!;
 assert.ok(leading&&trailing);
 assert.equal(leading.patch.startFrame,Number(framesFloor(time(1000,1000),fps)));
 assert.ok(leading.patch.frameCount!>0);
 assert.equal(trailing.patch.frameCount,Number(framesFloor(time(5000,1000),fps)));
 assert.ok(trailing.patch.frameCount!>0);
 for(const proposal of proposals)for(const [key,value] of Object.entries(proposal.patch))if(key.endsWith('Frame')||key==='frameCount')assert.ok(Number.isInteger(value),`${key} must be an integer frame`);
});
test('a hook line produces a better-start proposal and an incomplete ending is flagged',()=>{
 const source=transcript([segment(0,2,'Some background first'),segment(2,2,'Why the archive matters'),segment(4,2,'and then the record stops')]);
 const proposals=suggestShortEdits(source,edit({startFrame:0,frameCount:180}),fps);
 const hook=proposals.find(p=>p.id==='better-start')!;
 assert.ok(hook);
 assert.equal(hook.patch.startFrame,Number(framesFloor(time(2000,1000),fps)));
 assert.match(hook.detail,/Why the archive matters/);
 const incomplete=proposals.find(p=>p.id==='incomplete-ending')!;
 assert.ok(incomplete);
 assert.deepEqual(incomplete.patch,{},'an incomplete ending is advisory only, never an automatic cut');
});
test('a complete ending and a strong opening produce no corrective proposals',()=>{
 const source=transcript([segment(0,2,'Why the archive matters.'),segment(2,2,'Because the record is complete.')]);
 const proposals=suggestShortEdits(source,edit({startFrame:0,frameCount:120,scale:1.2}),fps);
 assert.equal(proposals.find(p=>p.id==='better-start'),undefined);
 assert.equal(proposals.find(p=>p.id==='incomplete-ending'),undefined);
 assert.equal(proposals.find(p=>p.id==='trim-silence'),undefined);
 assert.equal(proposals.find(p=>p.id==='zoom'),undefined,'a scale above 1.15 needs no push-in');
});
test('framing proposals are reversible patches, not destructive changes',()=>{
 const source=transcript([segment(0,2,'Why the archive matters.')]);
 const proposals=suggestShortEdits(source,edit({offsetX:40,offsetY:-20}),fps);
 const zoom=proposals.find(p=>p.id==='zoom')!,highlight=proposals.find(p=>p.id==='highlight')!;
 assert.equal(zoom.patch.scale,1.15);
 assert.deepEqual(highlight.patch,{offsetX:0,offsetY:0});
 // Applying a patch is a plain object merge; the original edit is untouched.
 const base=edit({offsetX:40,offsetY:-20});
 const stable=(value:typeof base)=>JSON.stringify({...value,candidateId:'fixed'});
 const before=stable(base);
 const applied={...base,...zoom.patch};
 assert.equal(applied.scale,1.15);
 assert.equal(stable(base),before);
 ShortEditSchema.parse(applied);
});
test('an empty range yields no proposals instead of throwing',()=>{
 assert.deepEqual(suggestShortEdits(transcript([]),edit(),fps),[]);
 assert.deepEqual(suggestShortEdits(transcript([segment(10,2,'Later')]),edit({startFrame:0,frameCount:60}),fps),[]);
});
