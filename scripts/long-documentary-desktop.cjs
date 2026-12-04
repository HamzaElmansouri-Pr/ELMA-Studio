const{app,dialog}=require('electron');const{join}=require('node:path');const{readFileSync,writeFileSync,mkdirSync,rmSync}=require('node:fs');
const directory=join(process.cwd(),'.desktop-test/long-documentary'),mode=process.env.ELMA_LONG_PHASE||'baseline';mkdirSync(directory,{recursive:true});app.setPath('userData',join(directory,'profile-'+mode));
// Only this generated acceptance output is replaced; production never overwrites.
if(mode==='acceptance')rmSync(join(directory,'electron-documentary.mp4'),{force:true});
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[join(directory,'project.elma.json')]});dialog.showSaveDialog=async(_,o)=>({canceled:false,filePath:o.title==='Export MP4 video'?join(directory,'electron-documentary.mp4'):join(directory,'project.elma.json')});dialog.showMessageBox=async()=>({response:1});
const pause=ms=>new Promise(r=>setTimeout(r,ms));let started=false;
app.on('browser-window-created',(_,win)=>{if(started)return;started=true;const web=win.webContents;web.once('did-finish-load',async()=>{
 const js=c=>web.executeJavaScript(c,true),check=(x,label)=>{if(!x)throw Error(label);};const wait=async c=>{for(let i=0;i<1200;i++){if(await js(c))return;await pause(25);}throw Error('Timed out: '+c);};
 const click=text=>js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
 let peak=0,monitor;try{
 const{treeRssKiB}=await import('../tools/preview-spike/process.mjs');monitor=setInterval(()=>peak=Math.max(peak,treeRssKiB()),100);
 await wait(`!!document.querySelector('.project-actions button')`);win.show();win.focus();web.focus();const start=performance.now();await click('Open');await wait(`document.querySelectorAll('.timeline-clip').length===64&&!document.querySelector('.project-actions button').disabled`);const loadMs=performance.now()-start;
 const expected=JSON.parse(readFileSync(join(directory,'project.elma.json'),'utf8')),get=()=>js('window.elma.current().then(r=>r.value)');let state=await get();check(JSON.stringify(state.project)===JSON.stringify(expected),'Full project reopened without loss');
 const raf=await js(`new Promise(resolve=>{const times=[];let previous;const step=now=>{if(previous!==undefined)times.push(now-previous);previous=now;if(times.length===120)resolve(times);else requestAnimationFrame(step)};requestAnimationFrame(step);})`);
 // Real pointer moves of a linked background pair, followed by UI undo.
 web.debugger.attach('1.3');const native=[];const t=state.project.timelines[state.project.activeTimelineId],clip=Object.values(t.clips).find(c=>c.label==='Footage 1 picture');
 for(let trial=0;trial<3;trial++){
  await js(`document.querySelector('[data-clip-id="${clip.id}"]').scrollIntoView({block:'nearest'})`);await pause(100);const b=await js(`(()=>{const b=document.querySelector('[data-clip-id="${clip.id}"]').getBoundingClientRect();return{x:b.x+40,y:b.y+b.height/2}})()`),revision=(await get()).project.revision,began=performance.now();
  for(const[type,x]of [['mousePressed',b.x],['mouseMoved',b.x+7],['mouseReleased',b.x+7]])await web.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y:b.y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
  await wait(`window.elma.current().then(r=>r.value.project.revision>${revision})`);native.push(performance.now()-began);await js(`document.querySelector('[aria-label="Undo"]').click()`);await wait(`window.elma.current().then(r=>r.value.project.revision>${revision+1})`);
 }
 web.debugger.detach();state=await get();check(JSON.stringify(state.project.timelines)===JSON.stringify(expected.timelines),'Editing and undo preserve the complete documentary');
 if(mode==='baseline'){await click('Export Video');await wait(`!!document.querySelector('.export-unsupported')`);check((await js(`document.querySelector('.export-unsupported').textContent`)).includes('32'),'Original admission explicitly blocks export');await click('Close');}
 else{
  await click('Save project');await wait(`document.querySelector('.statusbar').textContent.includes('Project saved')`);await click('Open');await wait(`document.querySelectorAll('.timeline-clip').length===64&&!document.querySelector('.project-actions button').disabled`);
  for(const[name,frame]of [['Introduction',0],['Demonstration',2160],['Conclusion',4320]]){await js(`Array.from(document.querySelectorAll('.ruler-marker')).find(b=>b.getAttribute('aria-label')===${JSON.stringify('Marker '+name)}).click()`);await wait(`document.querySelector('.preview-media[alt="Timeline frame ${frame}"]')?.complete`);}
  await click('Export Video');await click('Choose output location');await wait(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Start export').disabled`);await click('Start export');
  for(let i=0;i<3600;i++){const status=await js(`document.querySelector('.export-progress')?.dataset.exportStatus`);if(status==='succeeded')break;if(i%20===0)console.log('Electron export',await js(`document.querySelector('.export-progress')?.textContent`));if(status==='failed'||status==='cancelled'||i===3599)throw Error(await js(`document.querySelector('.export-progress')?.textContent`));await pause(500);}
  const result=await js(`window.elma.exportStatus(document.querySelector('.export-progress').dataset.exportId).then(r=>r.value)`);check(result.metadata.frames===5400&&result.metadata.width===1920,'Full documentary exported in Electron');writeFileSync(join(directory,'electron-export.json'),JSON.stringify(result,null,2));await click('Close');
 }
 writeFileSync(join(directory,'ui-'+mode+'.png'),(await web.capturePage()).toPNG());writeFileSync(join(directory,'ui-'+mode+'.json'),JSON.stringify({pass:true,mode,electron:process.versions.electron,loadMs,nativePointerEditMs:native,rafMs:raf,peakApplicationRssKiB:peak,clips:64},null,2));clearInterval(monitor);console.log('LONG DOCUMENTARY UI PASS',mode,JSON.stringify({loadMs,nativePointerEditMs:native,peakApplicationRssKiB:peak}));app.exit(0);
 }catch(e){clearInterval(monitor);console.error(e);writeFileSync(join(directory,'ui-failure.png'),(await web.capturePage()).toPNG());app.exit(1);}
});});require('../dist/electron/main.cjs');
