const {app,dialog}=require('electron');
const {join}=require('node:path');
const {mkdirSync,readFileSync,writeFileSync,renameSync}=require('node:fs');
const {createHash}=require('node:crypto');
const root=process.cwd(), output=join(root,'.desktop-test/preview'), phase=process.env.ELMA_PREVIEW_PHASE;
mkdirSync(output,{recursive:true});app.setPath('userData',join(output,'profile'));
const file=join(output,'project.elma.json');
dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
dialog.showOpenDialog=async(_,options)=>({canceled:false,filePaths:[options.title==='Import media'?join(output,'source.mp4'):file]});
dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.on('browser-window-created',(_,win)=>{
  const contents=win.webContents;
  contents.once('did-finish-load',async()=>{
    const js=code=>contents.executeJavaScript(code,true);
    const check=(ok,label)=>{if(!ok)throw Error(label);};
    const wait=async expression=>{for(let i=0;i<300;i++){if(await js(expression))return;await pause(50);}throw Error('Timed out: '+expression);};
    const click=text=>js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
    let peakRssKiB=0,audible=false;const audioEvents=[];let monitor;
    try {
      const {treeRssKiB}=await import('../tools/preview-spike/process.mjs');
      monitor=setInterval(()=>{peakRssKiB=Math.max(peakRssKiB,treeRssKiB());audible ||= contents.isCurrentlyAudible();},100);
      contents.on('audio-state-changed',(_event,state)=>audioEvents.push({time:performance.now(),audible:contents.isCurrentlyAudible(),state:state??null}));
      await wait(`!!document.querySelector('.project-actions button')`);
      win.show();win.focus();contents.focus();await wait(`document.hasFocus()`);
      if(phase==='create'){
        await click('New project');await wait(`!!document.querySelector('[role="dialog"]')`);
        await js(`(()=>{const s=document.querySelector('[role="dialog"] select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'30000/1001');s.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[role="dialog"]').requestSubmit();})()`);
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
      } else {await click('Open');await wait(`document.querySelectorAll('.timeline-clip').length===2`);}
      const snapshot=await js('window.elma.current()');check(snapshot.ok,'Project state');
      const clips=Object.values(snapshot.value.project.timelines[snapshot.value.project.activeTimelineId].clips);
      check(clips.every(c=>c.sourceIn.numerator!=='0'),'Trim persisted');
      // A real ruler click seeks to project frame 20.
      contents.debugger.attach('1.3');const r=await js(`(()=>{const b=document.querySelector('.time-ruler').getBoundingClientRect();return{x:b.x+140+20*1001/30000*100,y:b.y+15};})()`);
      for(const type of ['mousePressed','mouseReleased'])await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,...r,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
      contents.debugger.detach();
      await wait(`document.querySelector('.preview-media[alt="Timeline frame 20"]')?.complete`);
      const stillUrl=await js(`document.querySelector('.preview-media').src`);
      const stillHash=await js(`fetch(${JSON.stringify(stillUrl)}).then(r=>r.arrayBuffer()).then(b=>crypto.subtle.digest('SHA-256',b)).then(b=>Array.from(new Uint8Array(b)).map(v=>v.toString(16).padStart(2,'0')).join(''))`);
      if(phase==='reopen')check(stillHash===JSON.parse(readFileSync(join(output,'create.json'),'utf8')).stillHash,'Saved/reopened exact frame identity');
      await js(`(()=>{window.__playback={segments:[],events:[],started:performance.now()};const observer=new MutationObserver(()=>{const v=document.querySelector('video');if(!v||v.dataset.measured)return;v.dataset.measured='true';const m={startFrame:Number(v.dataset.startFrame),expectedFrames:Number(v.dataset.frameCount),renderMs:Number(v.dataset.renderMs),totalMs:Number(v.dataset.totalMs),cacheHit:v.dataset.cacheHit==='true',frames:[],prepared:[],events:[]};v.addEventListener('elma-buffered',e=>{m.prepared.push({...e.detail,url:undefined});m.renderMs=m.prepared.reduce((n,s)=>n+s.renderMs,0);m.totalMs=m.prepared.reduce((n,s)=>n+s.totalMs,0);m.cacheHit=m.prepared.every(s=>s.cacheHit)});window.__playback.segments.push(m);let playing=false,active=true;const callback=(now,meta)=>{if(!active)return;m.frames.push({now,mediaTime:meta.mediaTime,presentedFrames:meta.presentedFrames});v.requestVideoFrameCallback(callback);};v.requestVideoFrameCallback(callback);for(const type of ['loadedmetadata','playing','waiting','stalled','ended','error'])v.addEventListener(type,()=>{m.events.push({type,now:performance.now(),afterPlaying:playing});if(type==='playing'){playing=true;m.playingAt=performance.now();}if(type==='ended'){active=false;const q=v.getVideoPlaybackQuality();Object.assign(m,{endedAt:performance.now(),ended:v.ended,decoded:v.webkitDecodedFrameCount,dropped:q.droppedVideoFrames,total:q.totalVideoFrames,audioBytes:v.webkitAudioDecodedByteCount,muted:v.muted,volume:v.volume});}});});observer.observe(document.querySelector('.preview'),{childList:true,subtree:true});})()`);
      await click('Play');
      await wait(`window.__playback.segments.some(s=>s.events.some(e=>e.type==='playing'))`);
      const bounds=await js(`(()=>{const v=document.querySelector('video'),p=document.querySelector('.real-preview');return{height:v.getBoundingClientRect().height,limit:p.getBoundingClientRect().height,fit:getComputedStyle(v).objectFit};})()`);check(bounds.height<=bounds.limit+1&&bounds.fit==='contain','Entire video fits the resized preview viewport');
      await pause(200);writeFileSync(join(output,phase+'-playing.png'),(await contents.capturePage()).toPNG());
      await wait(`document.querySelector('[aria-label="Play preview"]') && window.__playback.segments.length===1 && window.__playback.segments.every(s=>s.ended)`);
      const playback=await js('window.__playback');
      check(playback.segments.length===1&&playback.segments[0].prepared.length===2,'One media clock crosses both prepared segments');
      for(const segment of playback.segments){check(segment.decoded===segment.expectedFrames,'Decoded expected segment frames');check(segment.dropped===0,'No reported dropped frames');check(!segment.events.some(e=>e.afterPlaying&&['waiting','stalled','error'].includes(e.type)),'No in-segment stalls');check(segment.audioBytes>0&&!segment.muted&&segment.volume>0,'Audio decoded and unmuted');}
      check(audible,'Electron reports audible playback');
      const boundary=playback.segments[0].prepared[0].frameCount*1001/30000,frames=playback.segments[0].frames,index=frames.findIndex((f,i)=>i>0&&frames[i-1].mediaTime<boundary&&f.mediaTime>=boundary);check(index>0,'Presentation callbacks cross the exact segment boundary');playback.boundaryPauseMs=Math.max(0,frames[index].now-frames[index-1].now-(frames[index].mediaTime-frames[index-1].mediaTime)*1000);check(playback.boundaryPauseMs<1001/30,'Boundary adds less than one unexpected frame interval');
      // Pause a cached replay and verify it returns to a freshly generated exact still.
      await click('Play');await wait(`document.querySelector('video')?.currentTime>0.1`);await click('Pause');
      await wait(`document.querySelector('[aria-label="Play preview"]') && document.querySelector('img.preview-media')?.complete`);
      for(let i=0;i<30&&contents.isCurrentlyAudible();i++)await pause(100);
      check(!contents.isCurrentlyAudible(),'Pause stops audible playback');
      await pause(150);writeFileSync(join(output,phase+'-paused.png'),(await contents.capturePage()).toPNG());
      if(phase==='reopen'){
        const source=join(output,'source.mp4'), moved=join(output,'temporarily-missing.mp4');renameSync(source,moved);
        try{
          await click('Open');await wait(`document.querySelector('.asset-warning')?.textContent==='missing'`);
          contents.debugger.attach('1.3');const seek=await js(`(()=>{const b=document.querySelector('.time-ruler').getBoundingClientRect();return{x:b.x+140+20*1001/30000*100,y:b.y+15};})()`);
          for(const type of ['mousePressed','mouseReleased'])await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,...seek,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
          contents.debugger.detach();await wait(`document.querySelector('.preview-error')?.textContent.toLowerCase().includes('missing')`);
        }finally{renameSync(moved,source);}
      }
      const report={pass:true,phase,electron:process.versions.electron,softwareVideo:true,stillHash,peakRssKiB,audible,audioEvents,playback};
      writeFileSync(join(output,phase+'.json'),JSON.stringify(report,null,2));
      clearInterval(monitor);console.log('PREVIEW DESKTOP PASS',phase,JSON.stringify({segments:playback.segments.map(s=>({frames:s.decoded,dropped:s.dropped,audioBytes:s.audioBytes,callbacks:s.frames.length,totalMs:s.totalMs,renderMs:s.renderMs,cacheHit:s.cacheHit})),boundaryPauseMs:playback.boundaryPauseMs,peakRssKiB,audible}));
      app.exit(0);
    }catch(error){clearInterval(monitor);console.error(error);console.error(await js('document.body.innerText'));writeFileSync(join(output,'failure.png'),(await contents.capturePage()).toPNG());app.exit(1);}
  });
});
require(join(root,'dist/electron/main.cjs'));
