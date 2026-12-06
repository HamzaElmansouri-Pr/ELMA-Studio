import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {parseWhisperJson} from '../src/main/transcribe.ts';
import {transcriptCues,toSrt,toVtt,suggestCuts,transcriptText,TranscriptSchema} from '../src/shared/transcript.ts';
import type {Segment,Transcript} from '../src/shared/transcript.ts';
import {parseSrt} from '../src/shared/text.ts';
import {frameTime,time,zero,seconds} from '../src/shared/time.ts';
import {ProjectService} from '../src/main/projects.ts';
import {defaultSettings,parseProject} from '../src/shared/project.ts';
import type {Operation} from '../src/domain/commands.ts';
const fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps),run=promisify(execFile);let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-transcript-test-'));});after(async()=>rm(directory,{recursive:true,force:true}));
// Verbatim shape of whisper.cpp `-oj` output: transcription[].offsets are integer milliseconds.
const whisperJson={systeminfo:'AVX = 1',model:{type:'base',multilingual:true,mels:80,ftype:1},params:{model:'ggml-base.bin',language:'en',translate:false},
 result:{language:'en'},transcription:[
  {timestamps:{from:'00:00:00,000',to:'00:00:02,000'},offsets:{from:0,to:2000},text:' Hello and welcome to the investigation.'},
  {timestamps:{from:'00:00:02,000',to:'00:00:03,500'},offsets:{from:2000,to:3500},text:' Um, we begin with the evidence.'},
  {timestamps:{from:'00:00:05,000',to:'00:00:06,000'},offsets:{from:5000,to:6000},text:' The archive confirms it.'},
  {timestamps:{from:'00:00:06,000',to:'00:00:06,000'},offsets:{from:6000,to:6000},text:'Zero length'},
 ]};
const identity={size:1024,mtimeMs:1700000000000};
test('whisper.cpp JSON offsets become exact rational times and unusable entries are dropped',()=>{
 const transcript=parseWhisperJson(whisperJson,'ggml-base.bin','en',identity);
 assert.equal(transcript.segments.length,3);
 assert.deepEqual(transcript.segments[0].start,time(0,1000));
 assert.deepEqual(transcript.segments[0].duration,time(2000,1000));
 assert.deepEqual(transcript.segments[1].start,time(2000,1000));
 assert.deepEqual(transcript.segments[1].duration,time(1500,1000));
 assert.equal(transcript.segments[1].text,'Um, we begin with the evidence.');
 assert.equal(transcript.language,'en');assert.equal(transcript.model,'ggml-base.bin');
 assert.deepEqual(transcript.source,identity);
 for(const bad of [null,{},{transcription:'x'}])assert.throws(()=>parseWhisperJson(bad,'m','en',identity));
 assert.equal(parseWhisperJson({transcription:[{offsets:{from:'0',to:1},text:'x'}]},'m','en',identity).segments.length,0);
});
test('cues are frame-aligned, ordered, non-overlapping, capped and survive an SRT round trip',()=>{
 const transcript=parseWhisperJson(whisperJson,'ggml-base.bin','en',identity);
 const cues=transcriptCues(transcript,fps);
 assert.equal(cues.length,3);
 assert.deepEqual(cues[0].start,at(0));assert.deepEqual(cues[0].duration,at(59));
 assert.deepEqual(cues[1].start,at(59));assert.deepEqual(cues[1].duration,at(45));
 assert.deepEqual(cues[2].start,at(149));assert.deepEqual(cues[2].duration,at(30));
 assert.equal(cues[0].text.fontSize,40);assert.equal(cues[0].text.anchor,'bottom');assert.equal(cues[0].text.background,true);
 const srt=toSrt(transcript.segments),vtt=toVtt(transcript.segments);
 assert.match(srt,/^1\n00:00:00,000 --> 00:00:02,000\nHello and welcome/);
 assert.match(vtt,/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:02\.000\n/);
 const reparsed=parseSrt(srt,fps);
 // SRT stores milliseconds, so a round trip re-rounds to the nearest frame: content must match and timing may differ by at most one frame.
 assert.equal(reparsed.length,cues.length);
 const frame=1/(fps.numerator/fps.denominator);
 reparsed.forEach((cue,index)=>{assert.equal(cue.text.content,cues[index].text.content);assert.ok(Math.abs(seconds(cue.start)-seconds(cues[index].start))<=frame+1e-9);});
 const many:Segment[]=Array.from({length:600},(_,i)=>({id:randomUUID(),start:time(i*1000,1000),duration:time(500,1000),text:`Cue ${i}`}));
 assert.equal(transcriptCues({...transcript,segments:many},fps).length,512);
});
test('cut suggestions report pauses and filler words without mutating the transcript',()=>{
 const transcript=parseWhisperJson(whisperJson,'ggml-base.bin','en',identity);
 const snapshot=JSON.stringify(transcript);
 const suggestions=suggestCuts(transcript,fps);
 assert.deepEqual(suggestions.map(s=>s.kind),['filler','pause']);
 assert.equal(suggestions[0].reason,'Filler word “Um,”.');
 assert.deepEqual(suggestions[1].start,time(3500,1000));
 assert.ok(seconds(suggestions[1].duration)>1.4);
 assert.equal(JSON.stringify(transcript),snapshot);
 assert.deepEqual(transcriptText(transcript,'EVIDENCE'),[transcript.segments[1].id]);
 assert.deepEqual(transcriptText(transcript,'  '),[]);
});
async function setup(){const wav=join(directory,'narration.wav');await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:duration=2','-ar','48000','-ac','2',wav]);
 const service=new ProjectService();await service.create({name:'Transcript',settings:{...defaultSettings,width:320,height:180,fps}});
 const rev=()=>({sessionId:service.current()!.sessionId,expectedRevision:service.current()!.project.revision});
 const edit=(operation:Operation)=>service.edit({sessionId:rev().sessionId,command:{id:randomUUID(),projectId:service.current()!.project.id,expectedRevision:rev().expectedRevision,origin:'ui',intent:operation.type,operation}});
 await service.importMedia(rev(),async()=>[wav]);
 const assetId=Object.keys(service.current()!.project.mediaAssets)[0];
 const transcript=TranscriptSchema.parse({...parseWhisperJson(whisperJson,'ggml-base.bin','en',identity),assetId});
 return{service,rev,edit,assetId,transcript};}
test('transcript commands are validated, undoable, persisted and legacy projects still load',async()=>{
 const f=await setup(),legacy=f.service.current()!.project;
 assert.equal(legacy.transcripts,undefined);
 assert.deepEqual(parseProject(legacy),legacy);
 const original=f.service.current()!;
 await assert.rejects(f.edit({type:'addTranscript',transcript:{...f.transcript,assetId:randomUUID()}}),{code:'MISSING_ASSET'});
 assert.deepEqual(f.service.current(),original);
 await f.edit({type:'addTranscript',transcript:f.transcript});
 assert.equal(f.service.current()!.project.transcripts![f.transcript.id].segments.length,3);
 await f.edit({type:'updateTranscriptSegment',transcriptId:f.transcript.id,segmentId:f.transcript.segments[1].id,text:'We begin with the evidence.'});
 assert.equal(f.service.current()!.project.transcripts![f.transcript.id].segments[1].text,'We begin with the evidence.');
 await assert.rejects(f.edit({type:'updateTranscriptSegment',transcriptId:f.transcript.id,segmentId:f.transcript.segments[1].id,duration:zero}),{code:'INVALID_SEGMENT'});
 await assert.rejects(f.edit({type:'updateTranscriptSegment',transcriptId:randomUUID(),segmentId:f.transcript.segments[1].id,text:'x'}),{code:'MISSING_TRANSCRIPT'});
 await f.service.history(f.rev(),'undo');
 assert.equal(f.service.current()!.project.transcripts![f.transcript.id].segments[1].text,'Um, we begin with the evidence.');
 await f.service.history(f.rev(),'redo');
 assert.equal(f.service.current()!.project.transcripts![f.transcript.id].segments[1].text,'We begin with the evidence.');
 const saved=await f.service.save(f.rev(),async()=>join(directory,'transcript.elma.json'));
 const reopened=await new ProjectService().open(saved.filePath!);
 assert.deepEqual(reopened.project.transcripts,saved.project.transcripts);
 await assert.rejects(f.service.edit({sessionId:f.rev().sessionId,command:{id:randomUUID(),projectId:f.service.current()!.project.id,expectedRevision:0,origin:'ui',intent:'deleteTranscript',operation:{type:'deleteTranscript',transcriptId:f.transcript.id}}}),{code:'STALE_REVISION'});
 await f.edit({type:'deleteTranscript',transcriptId:f.transcript.id});
 assert.equal(f.service.current()!.project.transcripts?.[f.transcript.id],undefined);
 await f.service.history(f.rev(),'undo');
 assert.ok(f.service.current()!.project.transcripts![f.transcript.id]);
});
test('generated subtitle clips stay inside the existing text-clip contract and undo as one action',async()=>{
 const f=await setup();await f.edit({type:'addTranscript',transcript:f.transcript});
 const before=f.service.current()!;
 const cues=transcriptCues(f.transcript,fps);
 await f.edit({type:'addTextClips',cues});
 const clips=Object.values(f.service.current()!.project.timelines[f.service.current()!.project.activeTimelineId].clips);
 assert.equal(clips.length,3);
 assert.ok(clips.every(c=>c.source.kind==='text'&&c.sourceIn.numerator==='0'&&!c.linkGroupId));
 await f.service.history(f.rev(),'undo');
 assert.deepEqual(f.service.current()!.project.timelines,before.project.timelines);
 assert.ok(f.service.current()!.project.transcripts![f.transcript.id]);
});
