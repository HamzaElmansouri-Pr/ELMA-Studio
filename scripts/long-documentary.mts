import { documentaryFixture } from './long-documentary-fixture.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { ProjectService } from '../src/main/projects.ts';
import { ProjectRepository } from '../src/main/persistence.ts';
import { parseProject, defaultSettings } from '../src/shared/project.ts';
import { compilePreview, compileExport } from '../src/domain/preview-plan.ts';
import { PreviewService } from '../src/main/preview.ts';
import { ExportService } from '../src/main/export.ts';
import { frameTime, add, compare, zero } from '../src/shared/time.ts';
import { treeRssKiB } from '../tools/preview-spike/process.mjs';
const execute=promisify(execFile),directory=resolve('.desktop-test/long-documentary'),fps={numerator:30000,denominator:1001},at=(n:number)=>frameTime(n,fps);
await mkdir(directory,{recursive:true});const mode=process.argv[2]??'baseline';
if(mode==='generate'){
 for(const[name,filter]of [['footage','testsrc2=size=320x180:rate=30000/1001:duration=11.011'],['screen','testsrc=size=480x270:rate=30000/1001:duration=11.011']])await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i',filter,'-f','lavfi','-i','sine=frequency=700:sample_rate=48000:duration=11.011','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-g','30','-c:a','aac',join(directory,name+'.mp4')]);
 await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=blue:s=320x180,format=rgba','-vf',"geq=r=20:g=100:b=240:a='if(lt(X,160),230,110)'",'-frames:v','1','-threads','1',join(directory,'evidence.png')]);
 for(const[name,frequency,duration]of [['narration',330,'21.021'],['music',220,'46.046'],['effect',880,'3.003']])await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i',`sine=frequency=${frequency}:sample_rate=48000:duration=${duration}`,'-ac','2',join(directory,name+'.wav')]);
 const service=new ProjectService();let s=await service.create({name:'Long documentary acceptance',settings:{...defaultSettings,width:1920,height:1080,fps}});s=(await service.importMedia({sessionId:s.sessionId,expectedRevision:0},async()=>['footage.mp4','screen.mp4','evidence.png','narration.wav','music.wav','effect.wav'].map(n=>join(directory,n)))).session;
 const parsed=documentaryFixture(Object.values(s.project.mediaAssets));await rm(join(directory,'project.elma.json'),{force:true});await new ProjectRepository().save(join(directory,'project.elma.json'),parsed,null);console.log('Generated',Object.keys(parsed.timelines[parsed.activeTimelineId].clips).length,'clips, 5400 frames, 180.18 seconds');process.exit(0);
}
const project=parseProject(JSON.parse(await readFile(join(directory,'project.elma.json'),'utf8'))),t=project.timelines[project.activeTimelineId],positions=[30,2730,5280],report:any={mode,clips:Object.keys(t.clips).length,frames:5400,durationSeconds:180.18,trials:[],plans:[]};
for(let i=0;i<3;i++){
 const start=performance.now();parseProject(project);const validationMs=performance.now()-start;
 const service=new ProjectService(),began=performance.now();let s=await service.open(join(directory,'project.elma.json'));const loadMs=performance.now()-began;
 const marker=Object.values(t.markers!)[0],before=performance.now();s=await service.edit({sessionId:s.sessionId,command:{id:randomUUID(),projectId:s.project.id,expectedRevision:s.project.revision,origin:'ui',intent:'Benchmark marker edit',operation:{type:'updateMarker',markerId:marker.id,name:marker.name,notes:'Measured edit '+i}}});
 report.trials.push({validationMs,loadMs,editMs:performance.now()-before});
}
for(const frame of positions){const start=performance.now();try{const plan=compilePreview(project,'segment',frame);report.plans.push({frame,ms:performance.now()-start,inputs:plan.args.filter(x=>x==='-i').length,graphBytes:Buffer.byteLength(plan.graph)});}catch(e:any){report.plans.push({frame,ms:performance.now()-start,code:e.code,error:e.message});}}
try{const start=performance.now(),plan=compileExport(project);report.exportPlan={ms:performance.now()-start,inputs:plan.args.filter(x=>x==='-i').length,graphBytes:Buffer.byteLength(plan.graph)};}catch(e:any){report.exportPlan={code:e.code,error:e.message};}
// Diagnostic control: same sources/times/properties in the sampled windows,
// omitted other clips. It must pass the UNMODIFIED production admission checks.
const reference=structuredClone(project),rt=reference.timelines[reference.activeTimelineId];
const keep=new Set(Object.values(t.clips).filter(c=>positions.some(f=>compare(c.start,at(f+150))<0&&compare(add(c.start,c.duration),at(f))>0)).map(c=>c.id));
for(const c of Object.values(t.clips))if(c.linkGroupId&&Object.values(t.clips).some(x=>keep.has(x.id)&&x.linkGroupId===c.linkGroupId))keep.add(c.id);
rt.clips=Object.fromEntries(Object.entries(rt.clips).filter(([key])=>keep.has(key)));parseProject(reference);report.referenceClips=keep.size;
if(mode==='baseline'||mode==='acceptance'){
 report.previewTrials=[];
 for(let trial=0;trial<(mode==='acceptance'?3:1);trial++){
 const session={sessionId:randomUUID(),project:mode==='baseline'?reference:project,filePath:null,savedRevision:null,dirty:false,warning:null,history:{undo:0,redo:0}},service=new PreviewService(join(directory,mode+'-cache-'+randomUUID()),()=>session);let sequence=0,peak=treeRssKiB();const sample=setInterval(()=>{peak=Math.max(peak,treeRssKiB());},100);report.previews=[];
 try{for(const frame of positions){const plan=compilePreview(session.project,'segment',frame),still=await service.request({sessionId:session.sessionId,expectedRevision:session.project.revision,sequence:++sequence,kind:'still',frame}),segment=await service.request({sessionId:session.sessionId,expectedRevision:session.project.revision,sequence:++sequence,kind:'segment',frame}),cached=await service.request({sessionId:session.sessionId,expectedRevision:session.project.revision,sequence:++sequence,kind:'segment',frame});console.log('Preview trial',trial+1,'frame',frame,'segment ms',segment.totalMs);report.previews.push({frame,inputs:plan.args.filter(x=>x==='-i').length,graphBytes:Buffer.byteLength(plan.graph),still,segment,cached});}}
 finally{clearInterval(sample);await service.dispose();}report.peakHarnessRssKiB=Math.max(report.peakHarnessRssKiB??0,peak);report.previewTrials.push(report.previews);
 }
}
if(mode==='reference-export'||mode.startsWith('full-export')){
 const session={sessionId:randomUUID(),project:mode==='reference-export'?reference:project,filePath:null,savedRevision:null,dirty:false,warning:null,history:{undo:0,redo:0}},exporter=new ExportService(()=>session);const path=join(directory,mode==='reference-export'?'reference.mp4':'documentary.mp4');await rm(path,{force:true});
 const d=exporter.destination(path,session.sessionId);let peak=treeRssKiB();report.workerSamples=[];const sampler=setInterval(()=>{peak=Math.max(peak,treeRssKiB());for(const name of readdirSync('/proc').filter(n=>/^\d+$/.test(n)))try{const raw=readFileSync(`/proc/${name}/status`,'utf8');if(/^Name:\s+ffmpeg$/m.test(raw)&&Number(raw.match(/^PPid:\s+(\d+)/m)?.[1])===process.pid)report.workerSamples.push({ms:performance.now(),rssKiB:Number(raw.match(/^VmRSS:\s+(\d+)/m)?.[1]),virtualKiB:Number(raw.match(/^VmSize:\s+(\d+)/m)?.[1]),threads:Number(raw.match(/^Threads:\s+(\d+)/m)?.[1])});}catch{}},100);
 const fast=setInterval(()=>{try{for(const pid of readFileSync(`/proc/${process.pid}/task/${process.pid}/children`,'utf8').trim().split(/\s+/)){if(!pid)continue;const raw=readFileSync(`/proc/${pid}/status`,'utf8');if(/^Name:\s+ffmpeg$/m.test(raw))report.workerSamples.push({ms:performance.now(),rssKiB:Number(raw.match(/^VmRSS:\s+(\d+)/m)?.[1]),virtualKiB:Number(raw.match(/^VmSize:\s+(\d+)/m)?.[1]),threads:Number(raw.match(/^Threads:\s+(\d+)/m)?.[1])});}}catch{}},5);const fastStop=setTimeout(()=>clearInterval(fast),2000);
 const progress=setInterval(()=>console.log(mode,exporter.status(job.id).progress.toFixed(1)+'%'),10000);
 const job=exporter.start({sessionId:session.sessionId,expectedRevision:session.project.revision,destinationId:d.id,quality:'balanced'});
 try{report.export=await exporter.settled();report.peakHarnessRssKiB=peak;}finally{clearInterval(sampler);clearInterval(fast);clearTimeout(fastStop);clearInterval(progress);await exporter.dispose();}
}
await writeFile(join(directory,mode+'.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({mode,trials:report.trials,plans:report.plans,exportPlan:report.exportPlan,export:report.export?{status:report.export.status,elapsedMs:report.export.elapsedMs,renderMs:report.export.renderMs,metadata:report.export.metadata}:undefined,error:report.export?.error,peakRssKiB:report.peakHarnessRssKiB,worker:report.workerSamples?.reduce((m:any,x:any)=>({rssKiB:Math.max(m.rssKiB,x.rssKiB||0),virtualKiB:Math.max(m.virtualKiB,x.virtualKiB||0),threads:Math.max(m.threads,x.threads)}),{rssKiB:0,virtualKiB:0,threads:0})},null,2));

if(report.export && report.export.status!=='succeeded') process.exitCode=1;
