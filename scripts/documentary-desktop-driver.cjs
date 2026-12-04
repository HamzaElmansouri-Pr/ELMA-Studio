const {app,dialog}=require('electron');
const {join}=require('node:path');
const {mkdirSync,readFileSync,writeFileSync,renameSync}=require('node:fs');
const output=join(process.cwd(),'.desktop-test/documentary'),phase=process.env.ELMA_DOCUMENTARY_PHASE;
mkdirSync(output,{recursive:true});app.setPath('userData',join(output,'profile'));
const file=join(output,'project.elma.json'),sources=['relocated','short','different','different'];let pick=0,prompts=0;
const confirmations=[];
dialog.showOpenDialog=async(_,options)=>({canceled:false,filePaths:[options.title==='Import media'?join(output,'source.mp4'):options.title==='Relink source'?join(output,sources[pick++]+'.mp4'):file]});
dialog.showSaveDialog=async(_,options)=>({canceled:false,filePath:options.title==='Export MP4 video'?join(output,phase+'.mp4'):file});
dialog.showMessageBox=async(_,options)=>{
 if(options.title==='Confirm source replacement'){
  if(!options.detail.includes('OLD SOURCE')||!options.detail.includes('NEW SOURCE')||!options.detail.includes('SHA-256:')||options.defaultId!==0)throw Error('Incomplete/silent content confirmation');
  confirmations.push(options.detail);return{response:prompts++===0?0:1};
 }return{response:1};
};
const pause=ms=>new Promise(r=>setTimeout(r,ms));let started=false;
app.on('browser-window-created',(_,win)=>{if(started)return;started=true;const contents=win.webContents;
contents.once('did-finish-load',async()=>{
 const js=code=>contents.executeJavaScript(code,true),check=(ok,label)=>{if(!ok)throw Error(label);};
 const wait=async expression=>{for(let i=0;i<600;i++){if(await js(expression))return;await pause(50);}throw Error('Timed out: '+expression);};
 const state=()=>js('window.elma.current().then(r=>r.value)'),ready=()=>wait(`!document.querySelector('.project-actions button').disabled`);
 let pressed=false;const mouse=async(type,x,y)=>{if(type==='mousePressed')pressed=true;if(type==='mouseReleased')pressed=false;await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'&&!pressed?'none':'left',buttons:pressed?1:0,clickCount:type==='mouseMoved'?0:1});await pause(60);};
 const clickSelector=async selector=>{await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);await pause(80);const b=await js(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2};})()`);await mouse('mousePressed',b.x,b.y);await mouse('mouseReleased',b.x,b.y);};
 const click=async text=>{await js(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button');b.dataset.testTarget='true';})()`);await clickSelector('[data-test-target="true"]');await js(`document.querySelector('[data-test-target="true"]')?.removeAttribute('data-test-target')`);};
 const input=async(selector,value,tag='HTMLInputElement',event='input')=>js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();Object.getOwnPropertyDescriptor(${tag}.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));})()`);
 const seek=async frame=>{await js(`document.querySelector('.timeline-scroll').scrollLeft=0`);const b=await js(`(()=>{const b=document.querySelector('.time-ruler').getBoundingClientRect();return{x:b.x+140+${frame}*1001/30000*100,y:b.y+5};})()`);await mouse('mousePressed',b.x,b.y);await mouse('mouseReleased',b.x,b.y);await wait(`document.querySelector('.time-readout').textContent.includes('Frame ${frame} ·')`);};
 const key=async key=>{contents.sendInputEvent({type:'keyDown',keyCode:key});contents.sendInputEvent({type:'keyUp',keyCode:key});await pause(150);};
 try{
  await wait(`!!document.querySelector('.project-actions button')`);win.show();win.focus();contents.focus();contents.debugger.attach('1.3');
  if(phase==='create'){
   await click('New project');await wait(`!!document.querySelector('[role="dialog"]')`);
   await input('[role="dialog"] [name="width"]',320);await input('[role="dialog"] [name="height"]',180);await input('[role="dialog"] [name="fps"]','30000/1001','HTMLSelectElement','change');await click('Create project');await wait(`!document.querySelector('[role="dialog"]')`);
   await click('＋ Import Media');await wait(`document.querySelectorAll('.asset-row').length===1&&!document.querySelector('.import-button').disabled`);
   await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:true});let payload;const listener=(_,method,params)=>{if(method==='Input.dragIntercepted')payload=params.data;};contents.debugger.on('message',listener);
   const b=await js(`(()=>{const b=document.querySelector('.asset-row').getBoundingClientRect();return{x:b.right-12,y:b.y+b.height/2};})()`);
   await mouse('mouseMoved',b.x,b.y);await mouse('mousePressed',b.x,b.y);for(let i=1;i<=8;i++)await mouse('mouseMoved',b.x-i*8,b.y+i*3);for(let i=0;i<40&&!payload;i++)await pause(50);check(payload?.items.some(x=>x.mimeType==='application/x-elma-asset'),'Native asset drag');
   const lane=await js(`(()=>{const b=document.querySelector('[data-track-kind="video"]').getBoundingClientRect();return{x:b.x+140,y:b.y+40};})()`);
   for(const type of ['dragEnter','dragOver','drop'])await contents.debugger.sendCommand('Input.dispatchDragEvent',{type,...lane,data:payload});await mouse('mouseReleased',lane.x,lane.y);await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:false});contents.debugger.removeListener('message',listener);
   await wait(`document.querySelectorAll('.timeline-clip').length===2`);await click('Save project');await ready();
   const initial=await state(),assetId=Object.keys(initial.project.mediaAssets)[0],clips=initial.project.timelines[initial.project.activeTimelineId].clips;
   renameSync(join(output,'source.mp4'),join(output,'source.missing.mp4'));await click('Open');await ready();await wait(`!!document.querySelector('.asset-warning')`);await clickSelector('.asset-row');await click('Relink Missing Media');await ready();
   let current=await state();check(current.project.mediaAssets[assetId].locator.path.endsWith('/relocated.mp4')&&prompts===0,'Identical missing source relink without content prompt');check(JSON.stringify(current.project.timelines[current.project.activeTimelineId].clips)===JSON.stringify(clips),'Relink preserves all clip IDs/ranges/links');
   await clickSelector('[aria-label="Undo"]');await ready();check((await state()).project.mediaAssets[assetId].availability.status==='missing','Undo relink');await clickSelector('[aria-label="Redo"]');await ready();
   await click('Relink source…');await ready();await wait(`document.querySelector('.error-banner')?.textContent.includes('too short')`);check((await state()).project.mediaAssets[assetId].locator.path.endsWith('/relocated.mp4'),'Short replacement rejected');await clickSelector('[aria-label="Dismiss error"]');
   await click('Relink source…');await ready();check((await state()).project.mediaAssets[assetId].locator.path.endsWith('/relocated.mp4'),'Cancel content confirmation preserves source');
   await click('Relink source…');await ready();check((await state()).project.mediaAssets[assetId].locator.path.endsWith('/different.mp4')&&prompts===2,'Different content explicitly confirmed');
   await seek(31);await click('Add marker');await ready();await clickSelector('.ruler-marker');await wait(`!!document.querySelector('[aria-label="Marker name"]')`);
   await input('[aria-label="Marker name"]','Introduction revised');await input('[aria-label="Marker notes"]','Witness source; verify timecode','HTMLTextAreaElement');await key('Delete');check(Object.keys((await state()).project.timelines[current.project.activeTimelineId].markers).length===1,'Typing Delete in notes does not delete marker');
   await click('Apply marker details');await ready();await input('[aria-label="Marker frame"]',45);await click('Move marker');await ready();
   await seek(60);await input('[aria-label="New marker section"]','Evidence','HTMLSelectElement','change');await click('Add marker');await ready();
   current=await state();const markers=Object.values(current.project.timelines[current.project.activeTimelineId].markers),evidence=markers.find(m=>m.name==='Evidence');
   await input('[aria-label="Marker list"]',evidence.id,'HTMLSelectElement','change');await wait(`document.querySelector('.time-readout').textContent.includes('Frame 60 ·')`);await clickSelector('[aria-label="Previous marker"]');await wait(`document.querySelector('.time-readout').textContent.includes('Frame 45 ·')`);await clickSelector('[aria-label="Next marker"]');await wait(`document.querySelector('.time-readout').textContent.includes('Frame 60 ·')`);
   await clickSelector(`[data-marker-id="${evidence.id}"]`);await key('Delete');await ready();check(Object.keys((await state()).project.timelines[current.project.activeTimelineId].markers).length===1,'Keyboard deletes selected marker, not clips');await clickSelector('[aria-label="Undo"]');await ready();check(Object.keys((await state()).project.timelines[current.project.activeTimelineId].clips).length===2,'Marker edits leave linked clips alone');
   await click('Save project');await ready();writeFileSync(join(output,'expected.json'),JSON.stringify(await state(),null,2));
  }else{await click('Open');await ready();await wait(`document.querySelectorAll('.ruler-marker').length===2`);const expected=JSON.parse(readFileSync(join(output,'expected.json'),'utf8')),actual=await state();check(JSON.stringify(actual.project)===JSON.stringify(expected.project),'Project, relink, markers and notes survive restart');}
  const snapshot=await state(),markers=Object.values(snapshot.project.timelines[snapshot.project.activeTimelineId].markers);check(markers.length===2&&markers.some(m=>m.position.numerator==='3003'&&m.position.denominator===2000),'Exact NTSC marker position');
  await clickSelector(`[data-marker-id="${markers.find(m=>m.name==='Introduction revised').id}"]`);await wait(`document.querySelector('.preview-media[alt="Timeline frame 45"]')?.complete`);
  await click('Export Video');await click('Choose output location');await wait(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Start export').disabled`);await click('Start export');await wait(`document.querySelector('.export-progress')?.dataset.exportStatus==='succeeded'`);const job=await js(`window.elma.exportStatus(document.querySelector('.export-progress').dataset.exportId).then(r=>r.value)`);check(job.metadata.frames===90,'Post-relink full export');await click('Close');
  writeFileSync(join(output,phase+'.png'),(await contents.capturePage()).toPNG());writeFileSync(join(output,phase+'.json'),JSON.stringify({pass:true,electron:process.versions.electron,prompts,confirmations,project:snapshot.project,export:job},null,2));console.log('DOCUMENTARY DESKTOP PASS',phase,JSON.stringify({markers:markers.length,prompts,frames:job.metadata.frames}));app.exit(0);
 }catch(error){console.error(error);writeFileSync(join(output,'failure.png'),(await contents.capturePage()).toPNG());app.exit(1);}
});});
require('../dist/electron/main.cjs');
