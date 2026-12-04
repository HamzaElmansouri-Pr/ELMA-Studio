import {spawn} from 'node:child_process';import{createRequire}from'node:module';import{rm}from'node:fs/promises';
const require=createRequire(import.meta.url),directory='.desktop-test/release-acceptance';
// Replaces only this harness's fixed generated project/export, never user files.
for(const file of ['documentary.json','documentary.json.bak','documentary.mp4'])await rm(`${directory}/${file}`,{force:true});
for(const phase of ['create','reopen'])await new Promise((resolve,reject)=>{
 const env={...process.env,ELMA_ACCEPT_PHASE:phase};delete env.ELECTRON_RUN_AS_NODE;delete env.ELMA_DEV_URL;
 const child=spawn(require('electron'),['scripts/release-acceptance/driver.cjs','--software-video'],{env,stdio:'inherit'}),timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Acceptance timed out: '+phase));},1800000);
 child.once('error',reject);child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('Acceptance failed: '+phase+' code '+code));});
});
