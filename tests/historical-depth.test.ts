import {test,after,before} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,readdir} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {GenerationQueue} from '../src/main/generation/queue.ts';
import {HistoricalEngine} from '../src/main/generation/historical.ts';
import {HistoricalSceneSchema,frameCount} from '../src/shared/historical.ts';
import type {GenerationRequest} from '../src/shared/generation.ts';

// Real FFmpeg acceptance for the optional external depth map. Gated so the default suite stays
// fast; run with ELMA_HISTORICAL_ACCEPTANCE=1.
const enabled=process.env.ELMA_HISTORICAL_ACCEPTANCE==='1';
const run=promisify(execFile);
let directory:string;
before(async()=>{directory=await mkdtemp(join(tmpdir(),'elma-depth-'));});
after(async()=>rm(directory,{recursive:true,force:true}));

async function render(queue:GenerationQueue,request:GenerationRequest){
 queue.enqueue(request);
 return new Promise<ReturnType<typeof queue.status>['jobs'][number]>((resolve,reject)=>{
  const timer=setInterval(()=>{const entry=queue.status().jobs[0];
   if(entry.status==='succeeded'){clearInterval(timer);resolve(entry);}
   else if(entry.status==='failed'||entry.status==='cancelled'){clearInterval(timer);reject(Error(entry.error??entry.status));}},300);
 });
}

// Average PSNR between two renders. Identical files report `inf`, so a finite value is proof the
// two filter graphs produced different pixels.
async function psnr(a:string,b:string){
 const {stderr}=await run('ffmpeg',['-v','info','-nostdin','-i',a,'-i',b,'-lavfi','psnr','-f','null','-']);
 const match=/average:([0-9.]+|inf)/.exec(stderr);
 assert.ok(match,'psnr reports an average');
 return match[1]==='inf'?Infinity:Number(match[1]);
}

test('an external depth map drives parallax and inversion swaps the layers',{skip:!enabled,timeout:600000},async()=>{
 const source=join(directory,'source.png'),depth=join(directory,'depth.png');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=2400x1350:duration=1:rate=1','-frames:v','1',source]);
 // Hard left/right split so the alpha mask is unambiguous, stored as 8-bit grayscale.
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=white:s=1200x1350:d=1','-f','lavfi','-i','color=c=black:s=1200x1350:d=1','-filter_complex','[0:v][1:v]hstack=inputs=2,format=gray','-frames:v','1',depth]);
 const beforeSource=await stat(source),beforeDepth=await stat(depth);

 const scene=HistoricalSceneSchema.parse({
  mode:'parallax',aspect:'16:9',duration:2,fps:15,background:'crop',
  camera:{startZoom:1.1,endZoom:1.2,startFocus:{x:0.3,y:0.5},endFocus:{x:0.7,y:0.5},easing:'linear'},
  parallax:{strength:0.35,invertDepth:false},
  depthMap:depth,
 });
 const inverted=HistoricalSceneSchema.parse({...scene,parallax:{strength:0.35,invertDepth:true}});
 const fallback=HistoricalSceneSchema.parse({...scene,depthMap:null});
 const queue=new GenerationQueue({historical:new HistoricalEngine(()=>directory)},()=>directory);

 const normal=await render(queue,{engineId:'historical',text:'Depth map',parameters:{preset:'gentle-parallax',scene,source}});
 assert.ok(normal.output,'output');
 assert.equal(normal.output.kind,'video');
 assert.equal(normal.output.width,1920);
 assert.equal(normal.output.height,1080);
 assert.equal(normal.output.frames,frameCount(scene));
 const probe=JSON.parse((await run('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',normal.output.path])).stdout);
 const stream=probe.streams.find((entry:{codec_type:string})=>entry.codec_type==='video');
 assert.equal(stream.codec_name,'h264');
 assert.equal(Number(stream.nb_read_frames),frameCount(scene));

 const inputs=(normal.provenance as {inputs?:{path:string}[]}).inputs??[];
 assert.deepEqual(inputs.map(entry=>entry.path),[source,depth],'provenance records both inputs');
 assert.equal((normal.provenance as {parameters?:Record<string,unknown>}).parameters?.depthMap,depth);

 const flipped=await render(queue,{engineId:'historical',text:'Depth inverted',parameters:{preset:'gentle-parallax',scene:inverted,source}});
 const radial=await render(queue,{engineId:'historical',text:'Radial fallback',parameters:{preset:'gentle-parallax',scene:fallback,source}});
 assert.equal(radial.output!.frames,frameCount(scene),'the radial fallback still renders');

 const inversion=await psnr(normal.output.path,flipped.output!.path);
 assert.ok(Number.isFinite(inversion)&&inversion<45,`inverting the depth map changes the picture (psnr ${inversion})`);
 const external=await psnr(normal.output.path,radial.output!.path);
 assert.ok(Number.isFinite(external)&&external<45,`the external map is used instead of the fallback (psnr ${external})`);

 const afterSource=await stat(source),afterDepth=await stat(depth);
 assert.equal(afterSource.size,beforeSource.size,'source image is unchanged');
 assert.equal(afterSource.mtimeMs,beforeSource.mtimeMs);
 assert.equal(afterDepth.size,beforeDepth.size,'depth map is unchanged');
 assert.equal(afterDepth.mtimeMs,beforeDepth.mtimeMs);
 assert.equal((await readdir(directory)).filter(name=>name.endsWith('.mp4')).length,3);
 await queue.dispose();
});

test('a depth map of the wrong size is refused before rendering',{skip:!enabled,timeout:300000},async()=>{
 const source=join(directory,'mismatch.png'),depth=join(directory,'mismatch-depth.png');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=2400x1350:duration=1:rate=1','-frames:v','1',source]);
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=gray:s=800x600:d=1,format=gray','-frames:v','1',depth]);
 const scene=HistoricalSceneSchema.parse({mode:'parallax',duration:2,fps:15,depthMap:depth});
 const count=async()=>(await readdir(directory)).filter(name=>name.endsWith('.mp4')).length;
 const before=await count();
 const queue=new GenerationQueue({historical:new HistoricalEngine(()=>directory)},()=>directory);
 await assert.rejects(render(queue,{engineId:'historical',text:'Mismatch',parameters:{preset:'gentle-parallax',scene,source}}),/same dimensions/);
 assert.equal(await count(),before,'a refused depth map publishes nothing');
 await queue.dispose();
});
