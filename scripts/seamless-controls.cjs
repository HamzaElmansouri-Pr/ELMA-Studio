const { app, dialog } = require('electron');
const { join, resolve } = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');
const root=process.cwd(),output=join(root,'.desktop-test/seamless');mkdirSync(output,{recursive:true});
app.setPath('userData',join(output,'controls-profile'));
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[resolve(process.env.ELMA_PLAYBACK_PROJECT||'.desktop-test/release-acceptance/documentary.json')]});
let started=false;
app.on('browser-window-created',(_,win)=>{if(started)return;started=true;const web=win.webContents;
web.once('did-finish-load',async()=>{
 const js=c=>web.executeJavaScript(c,true),pause=ms=>new Promise(r=>setTimeout(r,ms)),check=(v,m)=>{if(!v)throw Error(m)},wait=async c=>{for(let i=0;i<2400;i++){if(await js(c))return;await pause(25)}throw Error('Timed out: '+c)};
 const click=t=>js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(t)}).click()`);
 const seek=async frame=>{await js(`document.querySelector('.timeline-scroll').scrollTop=0;document.querySelector('.timeline-scroll').scrollLeft=${Math.max(0,frame/30*100-250)}`);const p=await js(`(()=>{const b=document.querySelector('.time-ruler').getBoundingClientRect();return{x:b.x+140+${frame}/30*100,y:b.y+5}})()`);for(const type of ['mousePressed','mouseReleased'])await web.debugger.sendCommand('Input.dispatchMouseEvent',{type,...p,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});await wait(`document.querySelector('img.preview-media[alt="Timeline frame ${frame}"]')?.complete`)};
 try{
  win.show();win.focus();web.focus();await wait(`!!document.querySelector('.project-actions button')`);await click('Open');await wait(`document.querySelectorAll('.asset-row').length===8&&!document.querySelector('.project-actions button').disabled`);web.debugger.attach('1.3');const before=await js('window.elma.current().then(r=>r.value)');
  const traces=[];
  for(const frame of [300,600,1200,30,300]){
   await seek(frame);await click('Play');await pause(30);await click('Pause');await wait(`document.querySelector('img.preview-media[alt="Timeline frame ${frame}"]')?.complete`);await pause(200);check(await js(`!document.querySelector('video')&&document.querySelector('img.preview-media').alt==='Timeline frame ${frame}'`),'Cancelled preparation must not replace exact paused frame');traces.push({frame,rapidPause:true});
  }
  await click('Play');await pause(50);await seek(1830);await pause(300);check(await js(`!document.querySelector('video')&&document.querySelector('img.preview-media').alt==='Timeline frame 1830'`),'Seeking cancels and detaches obsolete playback');
  await seek(300);await click('Play');await wait(`document.querySelector('video')?.currentTime>.2`);
  writeFileSync(join(output,'continuous-playing.png'),(await web.capturePage()).toPNG());
  await js(`window.oldVideo=document.querySelector('video');window.oldBlob=oldVideo.src;document.querySelector('[data-track-kind="video"] .timeline-clip').focus()`);web.sendInputEvent({type:'keyDown',keyCode:'Enter'});web.sendInputEvent({type:'keyUp',keyCode:'Enter'});await wait(`!!document.querySelector('.clip-properties')`);
  await js(`const e=document.querySelector('[aria-label="opacity"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'0.8');e.dispatchEvent(new Event('input',{bubbles:true}));`);await click('Apply video properties');await wait(`!document.querySelector('video')&&!!document.querySelector('img.preview-media')?.complete`);
  check(await js(`oldVideo.paused&&!oldVideo.getAttribute('src')`),'Edit releases old media element');check(await js(`fetch(oldBlob).then(()=>false,()=>true)`),'Edit revokes obsolete blob');let state=await js('window.elma.current().then(r=>r.value)');check(state.project.revision===before.project.revision+1,'Revision-checked UI edit applied');
  await js(`document.querySelector('[aria-label="Undo"]').click()`);await wait(`!document.querySelector('.project-actions button').disabled`);state=await js('window.elma.current().then(r=>r.value)');check(JSON.stringify(state.project.timelines)===JSON.stringify(before.project.timelines),'Undo restores all clip data after playback edit');
  writeFileSync(join(output,'controls.png'),(await web.capturePage()).toPNG());writeFileSync(join(output,'controls.json'),JSON.stringify({pass:true,electron:process.versions.electron,traces,seekCancellation:true,revisionEditCancellation:true,obsoleteBlobRevoked:true,undoRestoredTimeline:true,savedProjectModified:false},null,2));console.log('PLAYBACK CONTROLS PASS');app.exit(0);
 }catch(e){console.error(e);console.error(await js('document.body.innerText'));writeFileSync(join(output,'controls-failure.png'),(await web.capturePage()).toPNG());app.exit(1)}
});});require(join(root,'dist/electron/main.cjs'));
