import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,readFile,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {GenerationQueue,publishOutput} from '../src/main/generation/queue.ts';
import type {GenerationEngine} from '../src/main/generation/queue.ts';
import {GenerationRequestSchema,GenerationJobSchema} from '../src/shared/generation.ts';
import type {GenerationRequest} from '../src/shared/generation.ts';
import {generatedAsset} from '../src/main/generation/asset.ts';
import {MediaAssetSchema} from '../src/shared/media.ts';

let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-generation-'));});
after(async()=>rm(directory,{recursive:true,force:true}));

const request=(over:Partial<GenerationRequest>={}):GenerationRequest=>GenerationRequestSchema.parse({
 engineId:'voxcpm2',text:'The archive confirms the sequence of events.',parameters:{preset:'documentary-narrator',cfg:2,timesteps:10,seed:null,normalize:false,referenceAudio:null},...over});

function engine(behaviour:'ok'|'fail'|'hang'):GenerationEngine{
 return{
  status:async()=>({status:'available' as const,version:'1.0.0',detail:'test'}),
  generate:async(_request,signal,onProgress)=>{
   onProgress('Synthesising',40);
   if(behaviour==='fail')throw Error('engine exploded');
   if(behaviour==='hang')await new Promise<void>((_resolve,reject)=>{signal.addEventListener('abort',()=>reject(Object.assign(Error('cancelled'),{name:'AbortError'})),{once:true});});
   return{output:{path:join(directory,'out.wav'),bytes:1024,durationSeconds:1.5,sampleRate:48000,channels:1},
    provenance:{provider:'local-generation' as const,engineId:'voxcpm2' as const,engineVersion:'1.0.0',model:'test',parameters:{},generatedAt:new Date().toISOString(),inputs:[],outputSha256:'a'.repeat(64),recipe:'test'}};
  },
 };
}

test('a queued job reports progress and a validated terminal state',async()=>{
 const queue=new GenerationQueue({voxcpm2:engine('ok')},()=>directory);
 const job=queue.enqueue(request());
 assert.equal(job.status,'queued');
 await new Promise(resolve=>setTimeout(resolve,50));
 const state=queue.status();
 assert.equal(state.status,'idle');
 const done=state.jobs[0];
 assert.equal(done.status,'succeeded');
 assert.equal(done.progress,100);
 assert.equal(done.output?.sampleRate,48000);
 GenerationJobSchema.parse(done);
});

test('only one heavy job runs at a time',async()=>{
 const queue=new GenerationQueue({voxcpm2:engine('ok')},()=>directory);
 queue.enqueue(request());
 assert.throws(()=>queue.enqueue(request()),/already running/);
 await queue.dispose();
});

test('a failing engine records a clear error instead of throwing',async()=>{
 const queue=new GenerationQueue({voxcpm2:engine('fail')},()=>directory);
 queue.enqueue(request());
 await new Promise(resolve=>setTimeout(resolve,50));
 const job=queue.status().jobs[0];
 assert.equal(job.status,'failed');
 assert.match(job.error ?? '',/engine exploded/);
});

test('cancellation aborts the running job and marks it cancelled',async()=>{
 const queue=new GenerationQueue({voxcpm2:engine('hang')},()=>directory);
 const job=queue.enqueue(request());
 await new Promise(resolve=>setTimeout(resolve,30));
 assert.equal(queue.cancel(job.id),true);
 await new Promise(resolve=>setTimeout(resolve,50));
 const done=queue.status().jobs[0];
 assert.equal(done.status,'cancelled');
 assert.equal(done.phase,'Cancelled');
});

test('publishing never overwrites an existing file and leaves no temporary behind',async()=>{
 const first=await publishOutput(directory,'narration',async temporary=>writeFile(temporary,'one'));
 assert.equal(await readFile(first,'utf8'),'one');
 const second=await publishOutput(directory,'narration',async temporary=>writeFile(temporary,'two'));
 assert.notEqual(first,second);
 assert.equal(await readFile(second,'utf8'),'two');
 const leftovers=(await readdir(directory)).filter(name=>name.endsWith('.part'));
 assert.deepEqual(leftovers,[]);
});

test('a failed write removes its temporary file and publishes nothing',async()=>{
 const before=(await readdir(directory)).length;
 await assert.rejects(publishOutput(directory,'broken',async temporary=>{await writeFile(temporary,'x');throw Error('write failed');}),/write failed/);
 assert.equal((await readdir(directory)).length,before);
});

test('an empty output is rejected and nothing is published',async()=>{
 const before=(await readdir(directory)).sort();
 await assert.rejects(publishOutput(directory,'empty',async temporary=>{await writeFile(temporary,'');}),/empty file/);
 assert.deepEqual((await readdir(directory)).sort(),before);
});
test('a validation failure inside the write callback publishes nothing and leaves no temporary',async()=>{
 const before=(await readdir(directory)).sort();
 await assert.rejects(publishOutput(directory,'invalid',async temporary=>{
  await writeFile(temporary,'audio');
  throw Error('Generated audio has no usable duration');
 }),/no usable duration/);
 assert.deepEqual((await readdir(directory)).sort(),before);
});
test('a cancelled job publishes no file and records no output',async()=>{
 const queue=new GenerationQueue({voxcpm2:engine('hang')},()=>directory);
 const before=(await readdir(directory)).sort();
 const job=queue.enqueue(request());
 await new Promise(resolve=>setTimeout(resolve,30));
 queue.cancel(job.id);
 await new Promise(resolve=>setTimeout(resolve,60));
 const done=queue.status().jobs[0];
 assert.equal(done.status,'cancelled');
 assert.equal(done.output,null);
 assert.equal(done.provenance,null);
 assert.deepEqual((await readdir(directory)).sort(),before);
});
test('generated provenance is only accepted on a hashed WAV audio asset',async()=>{
 const base=MediaAssetSchema.parse({id:crypto.randomUUID(),kind:'audio',label:'Narration',locator:{kind:'external',path:join(directory,'narration.wav')},
  identity:{size:1024,mtimeMs:1},format:'wav',duration:{numerator:'3',denominator:2},availability:{status:'online',detail:'ok'},derived:{},
  streams:[{index:0,kind:'audio',codec:'pcm_s16le',duration:{numerator:'3',denominator:2},timeBase:null,width:null,height:null,fps:null,nominalFps:null,vfr:null,
   sampleAspectRatio:null,rotation:null,colorSpace:null,colorTransfer:null,colorPrimaries:null,colorRange:null,sampleRate:48000,channels:1,channelLayout:'mono',attachedPicture:false}]});
 const provenance={provider:'local-generation' as const,engineId:'voxcpm2' as const,engineVersion:'1.0.0',model:'VoxCPM2',parameters:{preset:'documentary-narrator'},
  generatedAt:new Date().toISOString(),inputs:[],outputSha256:'b'.repeat(64),recipe:'voxcpm2'};
 assert.throws(()=>generatedAsset(base,provenance),/content hash/);
 const hashed=MediaAssetSchema.parse({...base,contentHash:'c'.repeat(64)});
 const asset=generatedAsset(hashed,provenance);
 assert.equal(asset.provenance?.provider,'local-generation');
 assert.equal(asset.kind,'audio');
});
