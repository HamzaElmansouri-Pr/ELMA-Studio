const{app,dialog}=require('electron');const{join}=require('node:path');const{writeFileSync,readFileSync,mkdirSync}=require('node:fs');
const root=process.cwd(),out=join(root,'.desktop-test/shorts-acceptance'),project=join(out,'shorts.json'),srt=join(out,'narration.srt'),video=join(out,'scene.mp4'),music=join(out,'music.wav'),outDir=join(out,'exports');
mkdirSync(outDir,{recursive:true});app.setPath('userData',join(out,'profile'));let started=false;
dialog.showOpenDialog=async(_,o)=>({canceled:false,filePaths:o.title==='Import media'?[video,music]:o.title==='Import SRT transcript'?[srt]:o.title==='Choose Shorts output folder'?[outDir]:[project]});
dialog.showSaveDialog=async(_,o)=>({canceled:false,filePath:project});
dialog.showMessageBox=async()=>({response:1});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.on('browser-window-created',(_,win)=>{if(started)return;started=true;const web=win.webContents;web.once('did-finish-load',async()=>{
const js=async c=>{try{return await web.executeJavaScript(c,true)}catch(e){throw Error('Renderer operation '+c.slice(0,160)+': '+e.message)}},check=(x,m)=>{if(!x)throw Error(m);},wait=async c=>{for(let i=0;i<2400;i++){if(await js(c))return;await pause(30);}throw Error('Timed out: '+c);},state=()=>js('window.elma.current().then(r=>r.value)'),ready=()=>wait(`!document.querySelector('.project-actions button').disabled`),click=t=>js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(t)});if(!b)throw Error('Missing button '+${JSON.stringify(t)});if(b.disabled)throw Error('Disabled button '+${JSON.stringify(t)});b.click();})()`),input=(q,v)=>js(`(()=>{const e=document.querySelector(${JSON.stringify(q)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(v))});e.dispatchEvent(new Event('input',{bubbles:true}));})()`),select=(q,v)=>js(`(()=>{const s=document.querySelector(${JSON.stringify(q)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(String(v))});s.dispatchEvent(new Event('change',{bubbles:true}));})()`),snapshot=async name=>{await pause(120);writeFileSync(join(out,name+'.png'),(await web.capturePage()).toPNG());};
let pressed=false;const mouse=async(type,x,y)=>{if(type==='mousePressed')pressed=true;if(type==='mouseReleased')pressed=false;await web.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'&&!pressed?'none':'left',buttons:pressed?1:0,clickCount:type==='mouseMoved'?0:1});await pause(45);};
const box=q=>js(`(()=>{const b=document.querySelector(${JSON.stringify(q)}).getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height}})()`);
const scroll=async seconds=>js(`document.querySelector('.timeline-scroll').scrollLeft=${Math.max(0,seconds*25-250)}`);
const drop=async(label,trackName,time)=>{await js(`document.querySelector('.asset-row[title=${JSON.stringify(label)}]').scrollIntoView({block:'nearest'});document.querySelector('[aria-label=${JSON.stringify('Rename '+trackName)}]').closest('.track-lane').scrollIntoView({block:'nearest'});`);await scroll(time);await pause(80);let data;const handler=(_,m,p)=>{if(m==='Input.dragIntercepted')data=p.data;};web.debugger.on('message',handler);await web.debugger.sendCommand('Input.setInterceptDrags',{enabled:true});const b=await box('.asset-row[title='+JSON.stringify(label)+']');for(let a=0;a<3&&!data;a++){await mouse('mouseMoved',b.x+b.w-15,b.y+b.h/2);await mouse('mousePressed',b.x+b.w-15,b.y+b.h/2);for(let i=1;i<=6;i++)await mouse('mouseMoved',b.x+b.w-15-i*8,b.y+b.h/2+i*3);for(let i=0;i<20&&!data;i++)await pause(25);if(!data)await mouse('mouseReleased',b.x+b.w-65,b.y+b.h/2+15);}check(data,'Actual asset drag');const q='[aria-label='+JSON.stringify('Rename '+trackName)+']',r=await js(`(()=>{const b=document.querySelector(${JSON.stringify(q)}).closest('.track-lane').getBoundingClientRect();return{x:b.x,y:b.y,h:b.height}})()`),x=r.x+140+time*25;for(const type of ['dragEnter','dragOver','drop'])await web.debugger.sendCommand('Input.dispatchDragEvent',{type,x,y:r.y+r.h/2,data});await mouse('mouseReleased',x,r.y+r.h/2);await web.debugger.sendCommand('Input.setInterceptDrags',{enabled:false});web.debugger.off('message',handler);await ready();await pause(80);check(!(await js(`document.querySelector('.error-banner')?.textContent`)),'Drop error');};
const metrics={};try{await wait(`!!document.querySelector('.project-actions button')`);win.setAlwaysOnTop(true);win.show();win.focus();web.focus();web.debugger.attach('1.3');
 await click('New project');await input('[role="dialog"] [name="projectName"]','shorts acceptance');await js(`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(document.querySelector('[role="dialog"] [name="width"]'),'640')`);await js(`document.querySelector('[role="dialog"]').requestSubmit()`);await wait(`!document.querySelector('[role="dialog"]')`);
 await click('＋ Import Media');await ready();await wait(`document.querySelectorAll('.asset-row').length===2`);
 await click('+ Video track');await ready();await click('+ Audio track');await ready();
 await drop('scene.mp4','Video 1',0);await drop('music.wav','Audio 1',0);
 // Transcript fixture: a clearly labelled SRT import, because no Whisper model is installed.
 await click('Transcript');await wait(`!!document.querySelector('.panel.transcript')`);
 await select('[aria-label="Transcription source"]',await js(`window.elma.current().then(r=>Object.values(r.value.project.mediaAssets).find(a=>a.kind==='video').id)`));
 await click('Import SRT');await ready();await wait(`document.querySelectorAll('.transcript-segments li').length>0`);
 const imported=await state();check(Object.values(imported.project.transcripts??{})[0]?.segments.length>=4,'SRT transcript imported');
 await click('Shorts');await wait(`!!document.querySelector('.panel.shorts')`);
 await select('[aria-label="Shorts transcript"]',Object.values(imported.project.transcripts)[0].id);
 await select('[aria-label="Shorts format"]','short-15-30');
 await click('Discover Shorts');await wait(`document.querySelectorAll('.shorts-candidates li').length>=3`);
 const found=await js(`document.querySelectorAll('.shorts-candidates li').length`);metrics.candidates=found;check(found>=3,'at least three candidates');
 await snapshot('shorts-candidates');
 // Approve the first three and customise each independently.
 const ids=await js(`[...document.querySelectorAll('.shorts-candidates li')].slice(0,3).map(li=>li.querySelector('[aria-label^="Start frame "]').getAttribute('aria-label').replace('Start frame ',''))`);
 for(const [index,id] of ids.entries()){
  await input(`[aria-label="Start frame ${id}"]`,index*30);
  await input(`[aria-label="Frame count ${id}"]`,60+index*6);
  await input(`[aria-label="Scale ${id}"]`,1.1+index*0.05);
  await select(`[aria-label="Layout ${id}"]`,['center','fit','split'][index]);
  await select(`[aria-label="Captions ${id}"]`,['clean-documentary','bold-highlight','high-contrast'][index]);
  await js(`(()=>{const li=[...document.querySelectorAll('.shorts-candidates li')].find(li=>li.querySelector('[aria-label="Start frame ${id}"]'));[...li.querySelectorAll('button')].find(b=>b.textContent.trim()==='Approve').click();})()`);
  await pause(60);
 }
 await click('Save Shorts');await ready();
 const saved=await state();const short=Object.values(saved.project.shorts??{})[0];check(short,'Shorts project saved');check(Object.values(short.edits).filter(e=>e.approved).length===3,'three approved');
 metrics.edits=Object.values(short.edits).map(e=>({start:e.startFrame,frames:e.frameCount,aspect:e.aspect,layout:e.layout,scale:e.scale,preset:e.captionPreset}));
 await click('Choose folder');await ready();await wait(`document.body.innerText.includes('Output: ')`);
 await input('[aria-label="Shorts filename prefix"]','acceptance');
 await click('Export 3 approved');
 await wait(`document.querySelector('.shorts-jobs')&&[...document.querySelectorAll('.shorts-jobs li')].every(li=>!li.className.includes('running')&&!li.className.includes('queued'))`,240000);
 const batch=await js(`window.elma.shortsExportStatus().then(r=>r.value)`);metrics.batch={status:batch.status,jobs:batch.jobs.map(j=>({status:j.status,error:j.error,metadata:j.metadata,path:j.path}))};
 check(batch.status==='succeeded','batch succeeded: '+JSON.stringify(batch.jobs.map(j=>j.error)));
 await snapshot('shorts-exported');
 // Reopen and confirm customisation survives.
 await click('Save project');await ready();await click('Open');await ready();await wait(`document.querySelectorAll('.asset-row').length===2`);
 const reopened=await state();check(JSON.stringify(reopened.project.shorts)===JSON.stringify(saved.project.shorts),'reopen preserves Shorts customisation');
 writeFileSync(join(out,'metrics.json'),JSON.stringify(metrics,null,2));console.log('SHORTS ACCEPTANCE PASS');app.exit(0);
}catch(e){console.error(e);console.error(await js('document.body.innerText'));await snapshot('shorts-failure');app.exit(1);}
});});require('../../dist/electron/main.cjs');
