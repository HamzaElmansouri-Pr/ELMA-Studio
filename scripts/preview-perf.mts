// Run after test:multirender-desktop to reuse its exact saved edit and source files.
// Reports and renders are ignored; no production service instrumentation is needed.
import { readFile, writeFile, mkdir, rm, copyFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PreviewService } from '../src/main/preview.ts';
import { ExportService } from '../src/main/export.ts';
import { compilePreview } from '../src/domain/preview-plan.ts';
import { runMediaProcess } from '../src/main/media-process.ts';
import { sourceIdentity, probeMedia } from '../src/main/media.ts';
import { treeRssKiB } from '../tools/preview-spike/process.mjs';
const label=process.argv[2]??'current',directory=resolve('.desktop-test/perf',label);
if(!/^[a-z0-9-]+$/.test(label))throw Error('Use a simple report label.');
await mkdir(directory,{recursive:true});
const project=JSON.parse(await readFile(process.argv[3]??'.desktop-test/multirender/project.elma.json','utf8'));
const session={sessionId:randomUUID(),path:null,dirty:false,project};
const execute=promisify(execFile),signal=new AbortController().signal,report:any={label,node:process.version,trials:[],profile:[]};
const timed=async(fn:()=>Promise<unknown>)=>{const t=performance.now();await fn();return performance.now()-t;};
const plan=compilePreview(project,'segment',20),idx=plan.args.indexOf('-filter_complex'),inputs=plan.args.slice(0,idx),parts=plan.graph.split(';');
await writeFile(join(directory,'plan.json'),JSON.stringify(plan,null,2));
// Prefix/ablation runs isolate work but are NOT additive CPU attribution: removing
// sinks changes FFmpeg scheduling. All use the same sources, clock and dimensions.
const profile=async(name:string,args:string[])=>{
 const t=performance.now();const r=await execute('/usr/bin/time',['-f','PERF %e %M','prlimit','--as=4294967296','--','ffmpeg',...args],{maxBuffer:8*1024*1024});
 report.profile.push({name,ms:performance.now()-t,resource:r.stderr.match(/PERF (.+)/)?.[1]});
};
for(let trial=0;trial<Number(process.env.PERF_TRIALS??3);trial++){
 let peak=treeRssKiB();const sampler=setInterval(()=>{peak=Math.max(peak,treeRssKiB());},50);
 const cache=join(directory,`cache-${trial}`);await rm(cache,{recursive:true,force:true});
 const preview=new PreviewService(cache,()=>session),exporter=new ExportService(()=>session);let sequence=0;
 const request=(kind:'still'|'segment')=>preview.request({sessionId:session.sessionId,expectedRevision:project.revision,sequence:++sequence,kind,frame:20});
 try{
 const still=await request('still'),segment=await request('segment'),hit=await request('segment');
 for(const [name,result]of [['still',still],['segment',segment]]as const)await copyFile(preview.resolve(new URL(result.url).pathname.slice(1))!.file,join(directory,`${name}-${trial}.${name==='still'?'png':'mp4'}`));
 const path=join(directory,`export-${trial}.mp4`);await rm(path,{force:true});const destination=exporter.destination(path,session.sessionId);
 exporter.start({sessionId:session.sessionId,expectedRevision:project.revision,destinationId:destination.id,quality:'balanced'});
 const job=(await exporter.settled())!;if(job.status!=='succeeded')throw Error(job.error??'Export failed');
 report.trials.push({trial,still,segment,hit,exportMs:job.elapsedMs,exportRenderMs:job.renderMs,peakRssKiB:peak});
 console.log(label,trial,JSON.stringify({still:still.totalMs,segment:segment.totalMs,hit:hit.totalMs,exportMs:job.elapsedMs,peakRssKiB:peak}));
 }finally{clearInterval(sampler);await preview.dispose();await exporter.dispose();}
}
if(process.env.PERF_SKIP_PROFILE!=='1'){
for(const id of plan.assetIds){const file=project.mediaAssets[id].locator.path;report.profile.push({name:`identity:${id}`,ms:await timed(()=>sourceIdentity(file))},{name:`hash:${id}`,ms:await timed(()=>runMediaProcess('sha256sum',['--zero','--',file],signal))},{name:`probe:${id}`,ms:await timed(()=>probeMedia(file,'ffprobe',10000,signal))});}
await profile('startup',['-v','error','-f','lavfi','-i','color=s=16x16','-frames:v','1','-f','null','-']);
await profile('decode',[...inputs,'-map','0:0','-frames:v','150','-an','-f','null','-']);
// Each layer's exact transform chain to null, stopping at successive boundaries.
for(const layer of parts.filter(p=>/^\[\d+:\d+\]settb/.test(p))){
 const input=layer.match(/^\[(\d+):/)![1];
 const boundaries=[['scale','pad='],['rotation','colorchannelmixer='],['conversion','trim=end_frame=']];
 for(const[name,marker]of boundaries){const stop=layer.indexOf(marker);if(stop<0)continue;const graph=layer.slice(0,stop).replace(/,$/,'')+'[out]';await profile(`layer${input}:${name}`,[...inputs,'-filter_complex',graph,'-map','[out]','-frames:v','150','-an','-f','null','-']);}
}
const boundary=plan.graph.indexOf('[v];')+4;
await profile('video-composite',[...inputs,'-filter_complex',plan.graph.slice(0,boundary-1),'-map','[v]','-frames:v','150','-an','-f','null','-']);
await profile('audio-filter-mix',[...inputs,'-filter_complex',plan.graph.slice(boundary),'-map','[a]','-c:a','pcm_f32le','-ac','2','-ar','48000','-t','5.005','-f','null','-']);
await profile('audio-with-aac',[...inputs,'-filter_complex',plan.graph.slice(boundary),'-map','[a]','-c:a','aac','-ac','2','-ar','48000','-t','5.005','-f','null','-']);
await profile('encode-only',['-v','error','-y','-threads','1','-i',join(directory,'segment-0.mp4'),'-an','-c:v','libx264','-threads','2','-preset','ultrafast','-crf','20','-f','null','-']);
report.validationMs=await timed(()=>runMediaProcess('ffprobe',['-v','error','-show_streams','-of','json','-i',join(directory,'segment-0.mp4')],signal));
// One timed overlay per process makes generic FFmpeg bench log IDs unambiguous.
// Wall timers can include waiting for upstream frames; these are upper bounds,
// not isolated overlay CPU times or quantities to subtract from service totals.
report.overlayTimers=[];
for(const part of parts.filter(f=>/^\[base\d+\]\[layer\d+\]overlay/.test(f))){
 const n=part.match(/^\[base(\d+)\]/)![1],args=[...plan.args];args[args.indexOf('-loglevel')+1]='info';
 const timedPart=part.replace(`[base${n}]`,`[base${n}]bench=start[timed];[timed]`).replace(/\[base\d+\]$/,m=>`,bench=stop${m}`);
 args[args.indexOf('-filter_complex')+1]=plan.graph.replace(part,timedPart);
 const result=await execute('prlimit',['--as=4294967296','--','ffmpeg',...args,join(directory,`overlay-${n}.mp4`)],{maxBuffer:8*1024*1024});
 const values=[...result.stderr.matchAll(/\[bench @[^\]]+\] t:([0-9.]+)/g)].map(m=>Number(m[1]));
 if(!values.length)throw Error('FFmpeg bench emitted no overlay timing evidence.');
 report.overlayTimers.push({layer:Number(n),calls:values.length,wallSeconds:values.reduce((a,b)=>a+b,0)});
}
await copyFile(join(directory,'segment-0.mp4'),join(directory,'publish.part.mp4'));
report.renameMs=await timed(()=>rename(join(directory,'publish.part.mp4'),join(directory,'publish.mp4')));

}
await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));
console.log('Report:',join(directory,'report.json'));
