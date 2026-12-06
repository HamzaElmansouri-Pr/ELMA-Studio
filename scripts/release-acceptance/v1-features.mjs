import{spawn}from'node:child_process';import{createRequire}from'node:module';import{rm}from'node:fs/promises';
const require=createRequire(import.meta.url),directory='.desktop-test/release-acceptance/v1';
// Replaces only this harness's fixed generated project/export, never user files.
for(const file of ['v1-features.json','v1-features.json.bak','v1-features.mp4'])await rm(`${directory}/${file}`,{force:true});
await new Promise((resolve,reject)=>{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.ELMA_DEV_URL;
 const child=spawn(require('electron'),['scripts/release-acceptance/v1-features.cjs','--software-video'],{env,stdio:'inherit'}),timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('v1 feature acceptance timed out'));},900000);
 child.once('error',reject);child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('v1 feature acceptance failed: code '+code));});
});
