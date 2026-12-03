import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
const execute = promisify(execFile), require = createRequire(import.meta.url);
await mkdir('.desktop-test/export', { recursive: true });
await rm('.desktop-test/export/profile/cache/previews', { recursive: true, force: true });
await rm('.desktop-test/export/project.elma.json', { force: true });
for(const phase of ['create','reopen'])for(const i of [1,2])await rm(`.desktop-test/export/${phase}-${i}.mp4`,{force:true});
await execute('ffmpeg', ['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=6.006','-f','lavfi','-i','sine=frequency=700:sample_rate=48000:duration=6.006','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-g','30','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-c:a','aac','.desktop-test/export/source.mp4']);
for (const phase of ['create','reopen']) {
  await new Promise((resolve,reject)=>{
    const env={...process.env,ELMA_EXPORT_PHASE:phase};delete env.ELECTRON_RUN_AS_NODE;delete env.ELMA_DEV_URL;
    const child=spawn(require('electron'),['scripts/export-desktop-driver.cjs','--software-video'],{env,stdio:'inherit'});
    const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Export desktop smoke timed out'));},90000);
    child.once('error',reject);child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error(`Export desktop ${phase} failed: ${code}`));});
  });
}
