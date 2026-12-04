import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { parseProject } from '../src/shared/project.ts';
import { ExportService } from '../src/main/export.ts';
import { probeMedia } from '../src/main/media.ts';
import { runMediaProcess } from '../src/main/media-process.ts';
const directory=resolve('.desktop-test/long-documentary'),project=parseProject(JSON.parse(await readFile(join(directory,'project.elma.json'),'utf8')));
const state={sessionId:randomUUID(),project,filePath:null,savedRevision:null,dirty:false,warning:null,history:{undo:0,redo:0}},service=new ExportService(()=>state),path=join(directory,'cancel-documentary.mp4'),controller=new AbortController();
const hashes=async()=>Promise.all(Object.values(project.mediaAssets).map(async a=>createHash('sha256').update(await readFile(a.locator.path)).digest('hex'))),before=await hashes();
const overhead=[];for(let trial=0;trial<3;trial++){let start=performance.now();for(const a of Object.values(project.mediaAssets))await runMediaProcess('sha256sum',['--zero','--',a.locator.path],controller.signal);const hashingMs=performance.now()-start;start=performance.now();for(const a of Object.values(project.mediaAssets))await probeMedia(a.locator.path);overhead.push({hashingMs,probingMs:performance.now()-start});}
await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e;});let dest=service.destination(path,state.sessionId),job=service.start({sessionId:state.sessionId,expectedRevision:project.revision,destinationId:dest.id,quality:'balanced'});
// Simulate another process creating the destination during rendering. Cancel
// after real progress; neither cancellation nor cleanup may remove that file.
let progress=false;for(let i=0;i<1200;i++){const current=service.status(job.id);assert.equal(current.status,'running');if(current.progress>0){progress=true;break;}await new Promise(r=>setTimeout(r,50));}assert.ok(progress,'FFmpeg must produce actual progress before cancellation');
await writeFile(path,'existing destination survives',{flag:'wx'});const began=performance.now();service.cancel(job.id);const cancelled=await service.settled();assert.equal(cancelled?.status,'cancelled');assert.equal(await readFile(path,'utf8'),'existing destination survives');assert.equal((await readdir(directory)).filter(n=>n.includes(job.id)&&n.endsWith('.part.mp4')).length,0);const cancelMs=performance.now()-began;
dest=service.destination(path,state.sessionId);job=service.start({sessionId:state.sessionId,expectedRevision:project.revision,destinationId:dest.id,quality:'balanced'});const existing=await service.settled();assert.equal(existing?.status,'failed');assert.match(existing!.error!,/already exists/);assert.equal(await readFile(path,'utf8'),'existing destination survives');await unlink(path);assert.deepEqual(await hashes(),before);await service.dispose();
const result={pass:true,overhead,cancelMs,cancelStatus:cancelled?.status,existingDestinationPreserved:true,partialsRemoved:true,sourcesUnchanged:true};await writeFile(join(directory,'safety.json'),JSON.stringify(result,null,2));console.log(result);
