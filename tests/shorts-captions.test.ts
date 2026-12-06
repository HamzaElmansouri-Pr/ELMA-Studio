import {test} from 'node:test';import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {captionPresets,captionStyle,wrapCaption,shortCaptions,ShortEditSchema} from '../src/shared/shorts.ts';
import {TextStyleSchema} from '../src/shared/text.ts';
import {time,frameTime,framesFloor,seconds} from '../src/shared/time.ts';
import type {Segment,Transcript} from '../src/shared/transcript.ts';
const fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
const segment=(startSeconds:number,durationSeconds:number,text:string):Segment=>({id:randomUUID(),start:time(Math.round(startSeconds*1000),1000),duration:time(Math.round(durationSeconds*1000),1000),text});
const transcript=(segments:Segment[]):Transcript=>({id:randomUUID(),assetId:randomUUID(),language:'en',model:'fixture',createdAt:new Date().toISOString(),source:{size:1,mtimeMs:1},segments});
const edit=(over:Record<string,unknown>={})=>ShortEditSchema.parse({candidateId:randomUUID(),startFrame:0,frameCount:120,aspect:'9:16',layout:'center',offsetX:0,offsetY:0,scale:1,captionPreset:'clean-documentary',approved:true,...over});
test('every caption preset produces a schema-valid style the drawtext compiler already supports',()=>{
 for(const preset of captionPresets){
  const style=captionStyle(preset.id,'A caption that must render');
  TextStyleSchema.parse(style);
  assert.equal(style.content,'A caption that must render');
  assert.ok(['sans','serif','mono'].includes(style.font));
  assert.ok(style.fontSize>=8&&style.fontSize<=256);
  assert.match(style.color,/^#[0-9a-fA-F]{6}$/);
  assert.ok(['left','center','right'].includes(style.alignment));
  assert.ok(['center','bottom'].includes(style.anchor));
 }
 assert.equal(captionStyle('bold-highlight','x').color,'#ffe066');
 assert.equal(captionStyle('high-contrast','x').background,true);
 // The drawtext compiler draws a fixed black@0.65 box, so black text would be invisible.
 for(const preset of captionPresets) if(preset.style.background) assert.notEqual(captionStyle(preset.id,'x').color.toLowerCase(),'#000000',`${preset.id} text must contrast with the black box`);
 assert.equal(captionStyle('unknown-preset','x').fontSize,44,'unknown presets fall back to the first preset');
});
test('wrapping is deterministic, bounded and never splits a word',()=>{
 const text='We rebuilt the timeline so every claim is anchored';
 const wrapped=wrapCaption(text,24);
 const lines=wrapped.split('\n');
 assert.ok(lines.length<=4);
 for(const line of lines)assert.ok(line.length<=24||line.split(' ').length===1,`line too long: ${line}`);
 assert.equal(lines.join(' '),text);
 assert.equal(wrapCaption('   '),'');
 assert.equal(wrapCaption('short'),'short');
 const long=wrapCaption(Array.from({length:200},(_,i)=>`word${i}`).join(' '),20);
 assert.equal(long.split('\n').length,4,'wrapping is capped at four lines');
 assert.ok(!long.includes('word199'),'overflow beyond four lines is dropped, not silently merged');
});
test('short captions are re-based onto frame 0 and clipped to the range',()=>{
 const source=transcript([segment(0,2,'Before the range'),segment(2,2,'Inside the range'),segment(4,2,'Also inside'),segment(6,2,'After the range')]);
 const cues=shortCaptions(source,edit({startFrame:60,frameCount:120}),fps);
 // Range is frames 60..180, i.e. 2.002 s .. 6.006 s. The segment starting at 6.0 s
 // still intersects the range, so it is clipped to its single remaining frame.
 assert.equal(cues.length,3);
 assert.deepEqual(cues.map(c=>c.text.content),['Inside the range','Also inside','After the range']);
 assert.deepEqual(cues.map(c=>Number(framesFloor(c.start,fps))),[0,59,119]);
 assert.equal(Number(framesFloor(cues[2].duration,fps)),1);
 for(const cue of cues){assert.ok(Number(framesFloor(cue.start,fps))>=0);assert.ok(Number(framesFloor(cue.start,fps))+Number(framesFloor(cue.duration,fps))<=120);}
});
test('captions are ordered, non-overlapping and capped at 512',()=>{
 const many=transcript(Array.from({length:700},(_,i)=>segment(i*0.5,0.5,`Cue number ${i}`)));
 const cues=shortCaptions(many,edit({startFrame:0,frameCount:9000}),fps);
 assert.equal(cues.length,512);
 for(let i=1;i<cues.length;i++)assert.ok(Number(framesFloor(cues[i].start,fps))>=Number(framesFloor(cues[i-1].start,fps))+Number(framesFloor(cues[i-1].duration,fps)));
});
test('captions use the selected preset and never claim word-level timing',()=>{
 const source=transcript([segment(0,3,'Highlighted words here')]);
 const cues=shortCaptions(source,edit({captionPreset:'bold-highlight'}),fps);
 assert.equal(cues[0].text.color,'#ffe066');
 assert.equal(cues[0].text.background,true);
 assert.equal(Object.keys(cues[0]).sort().join(','),'duration,start,text','no per-word timing field is produced');
});
test('caption wrapping narrows as the output scale grows so text stays inside the frame',async()=>{
 const text='Why do so many documentaries fail to explain the evidence?';
 const longest=(value:string)=>Math.max(...value.split('\n').map(line=>line.length));
 const wide=captionStyle('bold-highlight',text,1),narrow=captionStyle('bold-highlight',text,1080/640);
 assert.ok(longest(narrow.content)<longest(wide.content),'scaled captions wrap earlier');
 assert.ok(longest(narrow.content)<=32,`scaled caption lines stay bounded, got ${longest(narrow.content)}`);
});
