const {app,dialog,BrowserWindow}=require('electron');
const {join}=require('node:path');
const {mkdirSync,readFileSync,writeFileSync,renameSync}=require('node:fs');
const {createHash}=require('node:crypto');
const root=process.cwd(), output=join(root,'.desktop-test/multirender'), phase=process.env.ELMA_MULTIRENDER_PHASE;
mkdirSync(output,{recursive:true});app.setPath('userData',join(output,'profile'));
const file=join(output,'project.elma.json');
let destinationIndex=0,imports=0;
dialog.showSaveDialog=async(_,options)=>({canceled:false,filePath:options.title==='Export MP4 video'?join(output,`${phase}-${++destinationIndex}.mp4`):file});
dialog.showOpenDialog=async(_,options)=>({canceled:false,filePaths:options.title==='Import media'?(++imports===1?[join(output,'source.mp4')]:['evidence.png','alpha.png','voice.wav','music.wav','ambience.wav'].map(n=>join(output,n))):[file]});
dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let started=false;
app.on('browser-window-created',(_,win)=>{
  if(started)return;started=true;
  const contents=win.webContents;
  contents.once('did-finish-load',async()=>{
    const js=code=>contents.executeJavaScript(code,true);
    const check=(ok,label)=>{if(!ok)throw Error(label);};
    const wait=async expression=>{for(let i=0;i<1200;i++){if(await js(expression))return;await pause(50);}throw Error('Timed out: '+expression);};
    const click=text=>js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
    let peakRssKiB=0,audible=false;const audioEvents=[];let monitor;
    try {
      const {treeRssKiB}=await import('../tools/preview-spike/process.mjs');
      monitor=setInterval(()=>{peakRssKiB=Math.max(peakRssKiB,treeRssKiB());audible ||= contents.isCurrentlyAudible();},100);
      contents.on('audio-state-changed',(_event,state)=>audioEvents.push({time:performance.now(),audible:contents.isCurrentlyAudible(),state:state??null}));
      await wait(`!!document.querySelector('.project-actions button')`);
      win.setAlwaysOnTop(true);win.show();win.focus();contents.focus();await wait(`document.hasFocus()`);
      if(phase==='create'){
        await click('New project');await wait(`!!document.querySelector('[role="dialog"]')`);
        await js(`(()=>{const s=document.querySelector('[role="dialog"] select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'30000/1001');s.dispatchEvent(new Event('change',{bubbles:true}));for(const [name,value]of [['width','1280'],['height','720']]){const e=document.querySelector('[role="dialog"] input[name='+name+']');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));}document.querySelector('[role="dialog"]').requestSubmit();})()`);
        await wait(`!document.querySelector('[role="dialog"]')`);await click('＋ Import Media');await wait(`document.querySelectorAll('.asset-row').length===1&&!document.querySelector('.import-button').disabled`);
        contents.debugger.attach('1.3');
        let pressed=false;
        const mouse=async(type,x,y)=>{if(type==='mousePressed')pressed=true;if(type==='mouseReleased')pressed=false;await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'&&!pressed?'none':'left',buttons:pressed?1:0,clickCount:type==='mouseMoved'?0:1});await pause(70);};
        const box=selector=>js(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height};})()`);
        await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:true});let data;
        contents.debugger.on('message',(_,method,params)=>{if(method==='Input.dragIntercepted')data=params.data;});
        const a=await box('.asset-row');
        for(let attempt=0;attempt<3&&!data;attempt++){
          await mouse('mouseMoved',a.x+a.w-12,a.y+a.h/2);await mouse('mousePressed',a.x+a.w-12,a.y+a.h/2);
          for(let i=1;i<=5;i++)await mouse('mouseMoved',a.x+a.w-12-i*8,a.y+a.h/2+i*3);
          for(let i=0;i<20&&!data;i++)await pause(50);
          if(!data)await mouse('mouseReleased',a.x+a.w-52,a.y+a.h/2+15);
        }
        check(data?.items.some(item=>item.mimeType==='application/x-elma-asset'),'Real asset drag payload');
        const lane=await box('[data-track-kind="video"]'),x=lane.x+150,y=lane.y+lane.h/2;
        for(const type of ['dragEnter','dragOver','drop'])await contents.debugger.sendCommand('Input.dispatchDragEvent',{type,x,y,data});
        await mouse('mouseReleased',x,y);await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:false});
        await wait(`document.querySelectorAll('.timeline-clip').length===2`);
        for(const edge of ['end','start']){
          const b=await box(`[data-track-kind="video"] .trim-handle.${edge}`),x=b.x+b.w/2,y=b.y+b.h/2,delta=edge==='end'?-7:7;
          await mouse('mouseMoved',x,y);await mouse('mousePressed',x,y);await mouse('mouseMoved',x+delta,y);await mouse('mouseReleased',x+delta,y);
          await wait(`!document.querySelector('.project-actions button').disabled`);
        }
        contents.debugger.detach();
        await click('Save project');await wait(`document.querySelector('.statusbar').textContent.includes('Project saved')`);
      } else {await click('Open');await wait(`document.querySelectorAll('.timeline-clip').length===7`);}
      const snapshot=await js('window.elma.current()');check(snapshot.ok,'Project state');
      const clips=Object.values(snapshot.value.project.timelines[snapshot.value.project.activeTimelineId].clips);
      check(clips.filter(c=>c.sourceIn.numerator!=='0').length===2,'Original trimmed linked pair persisted');
      // A real ruler click seeks to project frame 20.
      contents.debugger.attach('1.3');const r=await js(`(()=>{const b=document.querySelector('.time-ruler').getBoundingClientRect();return{x:b.x+140+20*1001/30000*100,y:b.y+15};})()`);
      for(const type of ['mousePressed','mouseReleased'])await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,...r,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
      contents.debugger.detach();
      await wait(`document.querySelector('.preview-media[alt="Timeline frame 20"]')?.complete`);
      const stillUrl=await js(`document.querySelector('.preview-media').src`);
      const stillHash=await js(`fetch(${JSON.stringify(stillUrl)}).then(r=>r.arrayBuffer()).then(b=>crypto.subtle.digest('SHA-256',b)).then(b=>Array.from(new Uint8Array(b)).map(v=>v.toString(16).padStart(2,'0')).join(''))`);
      const ready=()=>wait(`!document.querySelector('.project-actions button').disabled`);
      const current=()=>js('window.elma.current().then(r=>r.value)');
      if(phase==='create'){
        contents.debugger.attach('1.3');let pressed=false;
        const mouse=async(type,x,y)=>{if(type==='mousePressed')pressed=true;if(type==='mouseReleased')pressed=false;await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'&&!pressed?'none':'left',buttons:pressed?1:0,clickCount:type==='mouseMoved'?0:1});await pause(75);};
        const box=selector=>js(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height};})()`);
        const divider=await box('[aria-label="Resize timeline"]');await mouse('mousePressed',divider.x+divider.w/2,divider.y+divider.h/2);await mouse('mouseMoved',divider.x+divider.w/2,divider.y-170);await mouse('mouseReleased',divider.x+divider.w/2,divider.y-170);
        for(const text of ['+ Video track','+ Video track','+ Audio track','+ Audio track','+ Audio track']){await click(text);await ready();}
        await click('＋ Import Media');await wait(`document.querySelectorAll('.asset-row').length===6&&!document.querySelector('.import-button').disabled`);
        let state=await current(),t=state.project.timelines[state.project.activeTimelineId],v=t.trackIds.filter(id=>t.tracks[id].kind==='video'),a=t.trackIds.filter(id=>t.tracks[id].kind==='audio');
        const drop=async(name,id)=>{
          const selector='.asset-row[title="'+name+'"]';await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'});document.querySelector('[data-track-id="${id}"]').scrollIntoView({block:'nearest'});`);await pause(150);
          await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:true});let payload;const listener=(_,method,params)=>{if(method==='Input.dragIntercepted')payload=params.data;};contents.debugger.on('message',listener);
          const b=await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect(),v=e.closest('.asset-list').getBoundingClientRect(),left=Math.max(r.left,v.left),right=Math.min(r.right,v.right),top=Math.max(r.top,v.top),bottom=Math.min(r.bottom,v.bottom);if(bottom<=top||document.elementFromPoint(right-12,(top+bottom)/2)?.closest('.asset-row')!==e)throw Error('Asset drag start is not visible');return{x:left,y:top,w:right-left,h:bottom-top};})()`);for(let attempt=0;attempt<3&&!payload;attempt++){await mouse('mousePressed',b.x+b.w-12,b.y+b.h/2);for(let i=1;i<=5;i++)await mouse('mouseMoved',b.x+b.w-12-i*8,b.y+b.h/2+i*3);for(let i=0;i<20&&!payload;i++)await pause(50);if(!payload)await mouse('mouseReleased',b.x+20,b.y+10);}
          check(payload?.items.some(i=>i.mimeType==='application/x-elma-asset'),'Native '+name+' drag');const target=await box(`[data-track-id="${id}"]`);for(const type of ['dragEnter','dragOver','drop'])await contents.debugger.sendCommand('Input.dispatchDragEvent',{type,x:target.x+145,y:target.y+50,data:payload});await mouse('mouseReleased',target.x+145,target.y+50);await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:false});contents.debugger.removeListener('message',listener);await ready();
        };
        for(const [name,id]of [['evidence.png',v[1]],['alpha.png',v[2]],['voice.wav',a[1]],['music.wav',a[2]],['ambience.wav',a[3]]])await drop(name,id);
        await wait(`document.querySelectorAll('.timeline-clip').length===7`);state=await current();t=state.project.timelines[state.project.activeTimelineId];
        const input=async(selector,value)=>js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        const select=async id=>{await js(`document.querySelector('[data-clip-id="${id}"]').scrollIntoView({block:'nearest'})`);await pause(100);const b=await box(`[data-clip-id="${id}"]`);await mouse('mousePressed',b.x+40,b.y+b.h/2);await mouse('mouseReleased',b.x+40,b.y+b.h/2);};
        for(const [id,x,scale,rotation,opacity]of [[v[1],-260,.45,15,.8],[v[2],260,.35,-25,.7]]){const c=Object.values(t.clips).find(c=>c.trackId===id);await select(c.id);for(const [key,value]of [['x',x],['scale',scale],['rotation',rotation],['opacity',opacity]])await input('[aria-label="'+key+'"]',value);await click('Apply video properties');await ready();}
        for(const id of a){const c=Object.values(t.clips).find(c=>c.trackId===id);await select(c.id);await input('[aria-label="Audio gain"]',id===a[0]?-6:-12);await click('Apply gain');await ready();await input('[aria-label="fadeIn"]',.2);await input('[aria-label="fadeOut"]',.3);await click('Apply fades');await ready();}
        contents.debugger.detach();await click('Save project');await wait(`document.querySelector('.statusbar').textContent.includes('Project saved')`);
      }
      const final=await current(),t=final.project.timelines[final.project.activeTimelineId];check(Object.keys(t.clips).length===7,'Three video/four audio clips');
      await wait(`document.querySelector('img.preview-media')?.complete&&document.querySelector('img.preview-media')?.naturalWidth>0`);
      const compositeHash=await js(`fetch(document.querySelector('img.preview-media').src).then(r=>r.arrayBuffer()).then(b=>crypto.subtle.digest('SHA-256',b)).then(b=>Array.from(new Uint8Array(b)).map(v=>v.toString(16).padStart(2,'0')).join(''))`);
      if(phase==='reopen')check(compositeHash===JSON.parse(readFileSync(join(output,'create.json'),'utf8')).compositeHash,'Save/reopen composite paused-frame hash');
      await js(`(()=>{window.__playback={segments:[]};new MutationObserver(()=>{const v=document.querySelector('.preview video');if(!v||v.dataset.measured)return;v.dataset.measured='yes';const m={expected:Number(v.dataset.frameCount),renderMs:Number(v.dataset.renderMs),totalMs:Number(v.dataset.totalMs),cacheHit:v.dataset.cacheHit==='true',events:[],callbacks:[],prepared:[]};v.addEventListener('elma-buffered',e=>{m.prepared.push({...e.detail,url:undefined});m.renderMs=m.prepared.reduce((n,s)=>n+s.renderMs,0);m.totalMs=m.prepared.reduce((n,s)=>n+s.totalMs,0);m.cacheHit=m.prepared.every(s=>s.cacheHit)});__playback.segments.push(m);let playing=false,active=true;const cb=(now,d)=>{if(!active)return;m.callbacks.push({now,mediaTime:d.mediaTime,presentedFrames:d.presentedFrames});v.requestVideoFrameCallback(cb);};v.requestVideoFrameCallback(cb);for(const type of ['playing','waiting','stalled','ended','error'])v.addEventListener(type,()=>{m.events.push({type,afterPlaying:playing,now:performance.now()});if(type==='playing'){playing=true;m.playingAt=performance.now();}if(type==='ended'){active=false;Object.assign(m,{ended:true,endedAt:performance.now(),decoded:v.webkitDecodedFrameCount,dropped:v.getVideoPlaybackQuality().droppedVideoFrames,audioBytes:v.webkitAudioDecodedByteCount});}});}).observe(document.querySelector('.preview'),{childList:true,subtree:true});})()`);
      await click('Play');await wait(`document.querySelector('video')?.currentTime>.1`);writeFileSync(join(output,phase+'-preview.png'),(await contents.capturePage()).toPNG());
      await wait(`window.__playback.segments.length===1&&__playback.segments.every(s=>s.ended)`);
      const preview=await js('window.__playback');check(preview.segments[0].prepared.length===2,'Both segments appended to one media clock');for(const s of preview.segments){check(s.decoded===s.expected&&s.dropped===0,'All composite preview frames decoded without drops');check(!s.events.some(e=>e.afterPlaying&&['waiting','stalled','error'].includes(e.type)),'No in-segment composite stalls');check(s.audioBytes>0,'Mixed preview audio decoded');}check(audible,'Preview audible');
      const frames=preview.segments[0].callbacks,boundary=preview.segments[0].prepared[0].frameCount*1001/30000,index=frames.findIndex((f,i)=>i>0&&frames[i-1].mediaTime<boundary&&f.mediaTime>=boundary);check(index>0,'Layered frame callbacks cross the boundary');preview.boundaryPauseMs=Math.max(0,frames[index].now-frames[index-1].now-(frames[index].mediaTime-frames[index-1].mediaTime)*1000);check(preview.boundaryPauseMs<1001/30,'No extra boundary interval');
      await click('Export Video');await click('Choose output location');await wait(`document.querySelector('.export-location p').textContent.includes('${phase}-1.mp4')`);await click('Start export');await wait(`!!document.querySelector('[data-export-status="running"]')`);
      for(let i=0;i<1800;i++){const status=await js(`document.querySelector('.export-progress')?.dataset.exportStatus`);check(status!=='failed',await js(`document.querySelector('.export-progress')?.textContent`));if(status==='succeeded')break;await pause(50);if(i===1799)throw Error('Composite export timed out');}
      const exportResult=await js(`window.elma.exportStatus(document.querySelector('.export-progress').dataset.exportId)`);check(exportResult.ok,'Composite export result');const job=exportResult.value;check(job.metadata.frames===181&&job.metadata.width===1280&&job.metadata.height===720,'Full composite export metadata');
      writeFileSync(join(output,phase+'-export.png'),(await contents.capturePage()).toPNG());
      const exported=join(output,phase+'-1.mp4'),html=join(output,'playback.html');writeFileSync(html,'<html><body style="background:#101216"><video controls style="width:960px" src="'+phase+'-1.mp4"></video></body></html>');const playbackWindow=new BrowserWindow({width:1000,height:650,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});playbackWindow.setAlwaysOnTop(true);await playbackWindow.loadFile(html);playbackWindow.show();playbackWindow.focus();const player=playbackWindow.webContents;
      // Reuse the proven buffered-start approach: starting a newly opened replay
      // window before media/paint readiness can drop initial presentation frames.
      await player.executeJavaScript(`(async()=>{const v=document.querySelector('video');v.preload='auto';if(v.readyState<4)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Export replay readiness timeout')),10000);v.addEventListener('canplaythrough',()=>{clearTimeout(timer);resolve();},{once:true});v.load();});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));window.measure={events:[],callbacks:0,visibility:[{now:performance.now(),state:document.visibilityState}]};document.addEventListener('visibilitychange',()=>measure.visibility.push({now:performance.now(),state:document.visibilityState}));let playing=false;const cb=()=>{measure.callbacks++;if(!v.ended)v.requestVideoFrameCallback(cb);};v.requestVideoFrameCallback(cb);for(const type of ['playing','waiting','stalled','ended','error'])v.addEventListener(type,()=>{measure.events.push({type,afterPlaying:playing,now:performance.now(),mediaTime:v.currentTime});if(type==='playing')playing=true;if(type==='ended')Object.assign(measure,{ended:true,decoded:v.webkitDecodedFrameCount,dropped:v.getVideoPlaybackQuality().droppedVideoFrames,audioBytes:v.webkitAudioDecodedByteCount});});return v.play();})()`,true);
      let exportAudible=false;for(let i=0;i<400;i++){exportAudible ||= player.isCurrentlyAudible();if(await player.executeJavaScript('Boolean(window.measure?.ended)'))break;await pause(50);if(i===399){
        const diagnostic={phase,window:{visible:playbackWindow.isVisible(),minimized:playbackWindow.isMinimized(),focused:playbackWindow.isFocused(),rendererCrashed:player.isCrashed()},media:await player.executeJavaScript(`(()=>{const v=document.querySelector('video');return{measure:window.measure,visibility:document.visibilityState,time:v.currentTime,duration:v.duration,ready:v.readyState,network:v.networkState,paused:v.paused,seeking:v.seeking,ended:v.ended,rate:v.playbackRate,decoded:v.webkitDecodedFrameCount,quality:(q=>({totalVideoFrames:q.totalVideoFrames,droppedVideoFrames:q.droppedVideoFrames,corruptedVideoFrames:q.corruptedVideoFrames}))(v.getVideoPlaybackQuality()),buffered:Array.from({length:v.buffered.length},(_,i)=>[v.buffered.start(i),v.buffered.end(i)]),error:v.error?{code:v.error.code,message:v.error.message}:null}})()`)};
        writeFileSync(join(output,phase+'-replay-timeout.json'),JSON.stringify(diagnostic,null,2));
        writeFileSync(join(output,phase+'-replay-timeout.png'),(await player.capturePage()).toPNG());
        throw Error('Export playback timeout: '+JSON.stringify(diagnostic));
      }}const playback=await player.executeJavaScript('window.measure');writeFileSync(join(output,phase+'-playback.json'),JSON.stringify({...playback,audible:exportAudible},null,2));check(playback.ended&&playback.decoded===181&&playback.dropped===0&&playback.audioBytes>0&&exportAudible,'Complete audible composite MP4 playback');check(!playback.events.some(e=>e.afterPlaying&&['waiting','stalled','error'].includes(e.type)),'No export stalls');playbackWindow.destroy();
      const report={pass:true,phase,electron:process.versions.electron,compositeHash,peakRssKiB,preview,exportJob:job,playback,previewAudible:audible,exportAudible};writeFileSync(join(output,phase+'.json'),JSON.stringify(report,null,2));clearInterval(monitor);console.log('MULTIRENDER DESKTOP PASS',phase,JSON.stringify({preview:preview.segments.map(s=>({frames:s.decoded,dropped:s.dropped,totalMs:s.totalMs,renderMs:s.renderMs,cacheHit:s.cacheHit})),boundaryPauseMs:preview.boundaryPauseMs,exportMs:job.elapsedMs,renderMs:job.renderMs,peakRssKiB}));app.exit(0);
    }catch(error){clearInterval(monitor);console.error(error);console.error(await js('document.body.innerText'));writeFileSync(join(output,'failure.png'),(await contents.capturePage()).toPNG());app.exit(1);}
  });
});
require(join(root,'dist/electron/main.cjs'));
