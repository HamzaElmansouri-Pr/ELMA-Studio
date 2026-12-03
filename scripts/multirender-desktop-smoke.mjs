import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
const execute = promisify(execFile), require = createRequire(import.meta.url);
await mkdir('.desktop-test/multirender', { recursive: true });
await rm('.desktop-test/multirender/profile/cache/previews', { recursive: true, force: true });
await rm('.desktop-test/multirender/project.elma.json', { force: true });
for(const phase of ['create','reopen'])for(const i of [1,2])await rm(`.desktop-test/multirender/${phase}-${i}.mp4`,{force:true});
await execute('ffmpeg', ['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=6.006','-f','lavfi','-i','sine=frequency=700:sample_rate=48000:duration=6.006','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-g','30','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-c:a','aac','.desktop-test/multirender/source.mp4']);
await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=yellow:s=160x90','-frames:v','1','-threads','1','.desktop-test/multirender/evidence.png']);
await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=blue:s=160x90,format=rgba','-vf',"geq=r=0:g=0:b=255:a='if(lt(X,80),255,128)'",'-frames:v','1','-threads','1','.desktop-test/multirender/alpha.png']);
for(const [name,frequency]of [['voice',300],['music',500],['ambience',900]])await execute('ffmpeg',['-v','error','-y','-f','lavfi','-i',`sine=frequency=${frequency}:sample_rate=48000:duration=6.006`,'-ac','2',`.desktop-test/multirender/${name}.wav`]);
for (const phase of ['create','reopen']) {
  await new Promise((resolve,reject)=>{
    const env={...process.env,ELMA_MULTIRENDER_PHASE:phase};delete env.ELECTRON_RUN_AS_NODE;delete env.ELMA_DEV_URL;
    const child=spawn(require('electron'),['scripts/multirender-desktop-driver.cjs','--software-video'],{env,stdio:'inherit'});
    const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Composite desktop smoke timed out'));},180000);
    child.once('error',reject);child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error(`Composite desktop ${phase} failed: ${code}`));});
  });
}
