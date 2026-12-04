import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const execute=promisify(execFile),require=createRequire(import.meta.url),dir='.desktop-test/documentary';
await mkdir(dir,{recursive:true});await rm(`${dir}/profile`,{recursive:true,force:true});
for(const name of ['project.elma.json','project.elma.json.bak','create.mp4','reopen.mp4'])await rm(`${dir}/${name}`,{force:true});
for(const[name,color,duration]of [['source','red','3.003'],['different','green','4.004'],['short','blue','0.5005']])await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i',`color=${color}:s=160x90:r=30000/1001:d=${duration}`,'-f','lavfi','-i',`sine=frequency=440:sample_rate=48000:duration=${duration}`,'-c:v','libx264','-threads','1','-c:a','aac',`${dir}/${name}.mp4`]);
await copyFile(`${dir}/source.mp4`,`${dir}/relocated.mp4`);
for(const phase of ['create','reopen'])await new Promise((resolve,reject)=>{
 const env={...process.env,ELMA_DOCUMENTARY_PHASE:phase};delete env.ELECTRON_RUN_AS_NODE;delete env.ELMA_DEV_URL;
 const child=spawn(require('electron'),['scripts/documentary-desktop-driver.cjs','--software-video'],{env,stdio:'inherit'});
 const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Documentary desktop test timed out'));},180000);
 child.once('error',reject);child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error(`Documentary ${phase} failed: ${code}`));});
});
