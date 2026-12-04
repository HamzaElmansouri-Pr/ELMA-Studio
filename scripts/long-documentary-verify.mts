import { readFile, writeFile, mkdir, readdir, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { parseProject } from '../src/shared/project.ts';
import { PreviewService } from '../src/main/preview.ts';
import { add, subtract, seconds, framesFloor } from '../src/shared/time.ts';
const execute=promisify(execFile),dir=resolve('.desktop-test/long-documentary'),project=parseProject(JSON.parse(await readFile(join(dir,'project.elma.json'),'utf8'))),t=project.timelines[project.activeTimelineId],file=process.argv[2]?resolve(process.argv[2]):join(dir,'documentary.mp4');
const output=join(dir,'verification');await mkdir(output,{recursive:true});
const sample=(v:{numerator:string;denominator:number})=>Number((BigInt(v.numerator)*48000n*2n+BigInt(v.denominator))/(2n*BigInt(v.denominator)));
const frames=new Set<number>([30,2730,5280]);for(const c of Object.values(t.clips).filter(c=>t.tracks[c.trackId].kind==='video'))for(const boundary of [c.start,add(c.start,c.duration)])for(const delta of [-1,0,1]){const f=Number(framesFloor(boundary,project.settings.fps))+delta;if(f>=0&&f<5400)frames.add(f);}
const positions=[...frames].sort((a,b)=>a-b),pixelsDir=join(output,'frames');await mkdir(pixelsDir,{recursive:true});for(const name of await readdir(pixelsDir))if(/^\d+\.png$/.test(name))await (await import('node:fs/promises')).unlink(join(pixelsDir,name));
await execute('ffmpeg',['-v','error','-y','-threads','1','-i',file,'-vf',`select='${positions.map(f=>`eq(n,${f})`).join('+')}',scale=320:180`,'-vsync','0','-threads','1',join(pixelsDir,'%04d.png')],{maxBuffer:1024*1024});
assert.equal((await readdir(pixelsDir)).filter(n=>n.endsWith('.png')).length,positions.length);
const rgb=async(path:string)=>(await execute('ffmpeg',['-v','error','-threads','1','-i',path,'-vf','scale=320:180','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer',maxBuffer:1024*1024})).stdout;
const session={sessionId:randomUUID(),project,filePath:null,savedRevision:null,dirty:false,warning:null,history:{undo:0,redo:0}},previews=new PreviewService(join(output,'cache'),()=>session),pixelResults:any[]=[];let sequence=0;
try{for(const[index,frame]of positions.entries()){
 const r=await previews.request({sessionId:session.sessionId,expectedRevision:project.revision,sequence:++sequence,kind:'still',frame}),path=previews.resolve(new URL(r.url).pathname.slice(1))!.file;
 const a=await rgb(path),b=await rgb(join(pixelsDir,String(index+1).padStart(4,'0')+'.png'));let error=0;for(let i=0;i<a.length;i++)error+=Math.abs(a[i]-b[i]);const mean=error/a.length;pixelResults.push({frame,meanRgbError:mean});assert.ok(mean<=4,`Preview/export RGB error ${mean} at frame ${frame}`);
 if(index%20===0)console.log('Pixel boundaries verified',index+1,'/',positions.length);
}}finally{await previews.dispose();}
const raw=JSON.parse((await execute('ffprobe',['-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp','-of','json',file],{maxBuffer:8*1024*1024})).stdout);assert.equal(raw.frames.length,5400);for(let i=0;i<5400;i++)assert.equal(Number(raw.frames[i].best_effort_timestamp),i*1001,'Continuous exact MP4 frame clock');
// A separate sample-domain oracle sums the real decoded fixture streams. It does
// not use the FFmpeg filtergraph. Whole-timeline PCM stays on disk; RAM holds only
// the short reused source fixtures and a 4096-sample verification block.
const clips=Object.values(t.clips).filter(c=>t.tracks[c.trackId].kind==='audio'),sources=new Map<string,Buffer>();
for(const c of clips){const key=c.source.assetId+':'+c.source.streamIndex;if(sources.has(key))continue;const a=project.mediaAssets[c.source.assetId],path=join(output,c.source.assetId+'-'+c.source.streamIndex+'.f32');await execute('ffmpeg',['-v','error','-y','-threads','1','-i',a.locator.path,'-map',`0:${c.source.streamIndex}`,'-ac','2','-ar','48000','-c:a','pcm_f32le','-f','f32le',path],{maxBuffer:1024*1024});sources.set(key,await readFile(path));}
const definitions=clips.map(c=>({start:sample(c.start),end:sample(add(c.start,c.duration)),sourceIn:Math.ceil(seconds(c.sourceIn)*48000-1e-8),source:sources.get(c.source.assetId+':'+c.source.streamIndex)!,gain:10**((c.gainDb??0)/20),fadeIn:sample(add(c.start,c.fadeIn??{numerator:'0',denominator:1}))-sample(c.start),fadeOut:sample(add(c.start,c.duration))-sample(subtract(add(c.start,c.duration),c.fadeOut??{numerator:'0',denominator:1}))}));
const expected=(start:number,length:number)=>{const data=new Float64Array(length*2);for(const c of definitions){const left=Math.max(start,c.start),right=Math.min(start+length,c.end);for(let n=left;n<right;n++){const offset=n-c.start,index=(c.sourceIn+offset)*8,gain=c.gain*(c.fadeIn?Math.min(1,offset/c.fadeIn):1)*(c.fadeOut?Math.min(1,(c.end-n)/c.fadeOut):1);if(index+8>c.source.length)throw Error('Oracle source unexpectedly short');data[(n-start)*2]+=c.source.readFloatLE(index)*gain;data[(n-start)*2+1]+=c.source.readFloatLE(index+4)*gain;}}return data;};
const pcmPath=join(output,'documentary.f32');await execute('ffmpeg',['-v','error','-y','-threads','1','-i',file,'-map','0:a:0','-ac','2','-ar','48000','-c:a','pcm_f32le','-f','f32le',pcmPath],{maxBuffer:1024*1024});const pcm=await open(pcmPath,'r'),total=8648640,actual=(await pcm.stat()).size/8;assert.ok(actual>=total&&actual-total<=1024,'Only terminal AAC padding is allowed');let energy=0,error=0,maxError=0;const block=Buffer.alloc(4096*8);
try{
 for(let start=0;start<total;start+=4096){const length=Math.min(4096,total-start),read=await pcm.read(block,0,length*8,start*8);assert.equal(read.bytesRead,length*8);const exp=expected(start,length);for(let i=0;i<length*2;i++){const a=block.readFloatLE(i*4),d=a-exp[i];energy+=exp[i]**2;error+=d*d;maxError=Math.max(maxError,Math.abs(d));}}
 assert.ok(error/energy<.005,`Audio oracle error energy ${error/energy}`);
 const boundaryResults=[];for(const boundary of [...new Set(definitions.flatMap(c=>[c.start,c.end]))].filter(n=>n>0&&n<total-48000)){
  const start=boundary+12000,length=24000,buffer=Buffer.alloc(length*8);await pcm.read(buffer,0,buffer.length,start*8);const exp=expected(start-3,length+6),losses=[];
  for(let lag=-3;lag<=3;lag++){let loss=0;for(let i=0;i<length*2;i++)loss+=(buffer.readFloatLE(i*4)-exp[i+(lag+3)*2])**2;losses.push(loss);}const best=losses.indexOf(Math.min(...losses))-3;boundaryResults.push({sample:boundary,bestLagSamples:best});assert.equal(best,0,`Audio sample shift at boundary ${boundary}`);
 }
 const result={pass:true,videoFrames:5400,frameClock:'n*1001 / 30000',pixelBoundaries:pixelResults,audioExpectedSamples:total,audioDecodedSamples:actual,terminalAacPaddingSamples:actual-total,audioErrorEnergy:error/energy,maxAudioError:maxError,audioBoundaries:boundaryResults};await writeFile(join(dir,'verification.json'),JSON.stringify(result,null,2));console.log('DOCUMENTARY DECODED VERIFICATION PASS',JSON.stringify({sampledFrames:positions.length,maxRgbError:Math.max(...pixelResults.map(r=>r.meanRgbError)),audioErrorEnergy:error/energy,audioBoundaries:boundaryResults.length,terminalAacPadding:actual-total}));
}finally{await pcm.close();}
