import {test} from 'node:test';import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {discoverShorts,reframeCrop,shortFormats,aspectRatios,ShortCandidateSchema} from '../src/shared/shorts.ts';
import {time,frameTime,seconds,add,compare} from '../src/shared/time.ts';
import type {Segment,Transcript} from '../src/shared/transcript.ts';
const fps={numerator:30000,denominator:1001};
const segment=(startSeconds:number,durationSeconds:number,text:string):Segment=>({id:randomUUID(),start:time(Math.round(startSeconds*1000),1000),duration:time(Math.round(durationSeconds*1000),1000),text});
const transcript=(segments:Segment[]):Transcript=>({id:randomUUID(),assetId:randomUUID(),language:'en',model:'ggml-base.bin',createdAt:new Date().toISOString(),source:{size:1,mtimeMs:1},segments});
// A short documentary narration: a hook, an explanation, a pause, a conclusion.
const narration=transcript([
 segment(0,4,'Why do so many documentaries fail to explain the evidence?'),
 segment(4,5,'Because the narration arrives before the viewer understands the question.'),
 segment(9,6,'We rebuilt the timeline so every claim is anchored to a visible source.'),
 segment(15,5,'The archive confirms the sequence of events in the original footage.'),
 segment(20,4,'So the conclusion follows from what the viewer can actually see.'),
 segment(24,6,'Every cut in the sequence was checked against the original recording.'),
 segment(30,5,'Where the record was incomplete we said so on screen.'),
 segment(35,5,'That honesty is what makes the argument hold together.'),
 segment(40,4,'In short, the evidence leads and the narration follows.'),
]);
test('discovery returns frame-exact, non-overlapping, schema-valid candidates inside the requested format',()=>{
 const total=seconds(add(narration.segments.at(-1)!.start,narration.segments.at(-1)!.duration));
 for(const format of shortFormats){
  const candidates=discoverShorts(narration,fps,format.id);
  // A format longer than the material cannot yield a candidate; that is a correct empty result.
  if(format.min>total){assert.deepEqual(candidates,[],`${format.id} must not invent material`);continue;}
  assert.ok(candidates.length>=1,`${format.id} produced no candidates`);
  for(const candidate of candidates){
   ShortCandidateSchema.parse(candidate);
   const span=seconds(candidate.duration);
   assert.ok(span>=format.min-1e-9&&span<=format.max+1e-9,`${format.id} span ${span}`);
   assert.ok(compare(candidate.start,time(0,1))>=0);
   assert.ok(candidate.segmentIds.length>=1);
   assert.equal(candidate.score,candidate.criteria.hook+candidate.criteria.completeness+candidate.criteria.density+candidate.criteria.boundary);
   assert.ok(candidate.score>=0&&candidate.score<=100);
  }
  for(let i=1;i<candidates.length;i++)assert.ok(compare(add(candidates[i-1].start,candidates[i-1].duration),candidates[i].start)<=0,'candidates must not overlap');
 }
});
test('candidates are ordered by start, capped by limit, and stable across runs',()=>{
 const first=discoverShorts(narration,fps,'short-15-30',2),second=discoverShorts(narration,fps,'short-15-30',2);
 assert.ok(first.length<=2);
 const projection=(list:typeof first)=>list.map(c=>JSON.stringify([c.start,c.duration,c.score,c.criteria,c.segmentIds]));
 assert.deepEqual(projection(first),projection(second));
 assert.deepEqual(discoverShorts(narration,fps,'short-15-30',0),[]);
});
test('hook and completeness criteria respond to the actual narration text',()=>{
 const hooked=discoverShorts(narration,fps,'short-30-60')[0];
 assert.equal(hooked.criteria.hook,25,'“Why …?” must score as a hook');
 assert.equal(hooked.criteria.completeness,25,'closing sentence ends with a full stop');
 const flat=transcript([segment(0,20,'the archive contains several boxes of documents and photographs from the period under review')]);
 const plain=discoverShorts(flat,fps,'short-15-30')[0];
 assert.ok(plain.criteria.hook<25);
 assert.ok(plain.criteria.completeness<25);
 assert.match(plain.reason,/ends mid-thought/);
});
test('empty and unusable transcripts yield no candidates instead of throwing',()=>{
 assert.deepEqual(discoverShorts(transcript([]),fps,'short-15-30'),[]);
 assert.deepEqual(discoverShorts(transcript([segment(0,1,'   ')]),fps,'short-15-30'),[]);
});
test('reframing keeps full height and centres the crop for every supported aspect',()=>{
 const source={width:1920,height:1080};
 const vertical=reframeCrop('9:16',source);
 assert.deepEqual({x:vertical.x,y:vertical.y,width:vertical.width,height:vertical.height},{x:656,y:0,width:608,height:1080});
 assert.ok(Math.abs(vertical.width/vertical.height-9/16)<0.01);
 const square=reframeCrop('1:1',source);
 assert.equal(square.width,1080);assert.equal(square.x,420);
 const portrait=reframeCrop('4:5',source);
 assert.equal(portrait.width,864);assert.equal(portrait.x,528);
 for(const aspect of aspectRatios){const crop=reframeCrop(aspect.id,source);assert.ok(crop.x>=0&&crop.x+crop.width<=source.width);assert.ok(crop.scale>0);}
 const small=reframeCrop('9:16',{width:640,height:360});
 assert.ok(small.x>=0&&small.x+small.width<=640);
});
