const {app,dialog,BrowserWindow}=require('electron');
const {join}=require('node:path');
const {mkdirSync,readFileSync,writeFileSync,renameSync}=require('node:fs');
const {createHash}=require('node:crypto');
const root=process.cwd(), output=join(root,'.desktop-test/export'), phase=process.env.ELMA_EXPORT_PHASE;
mkdirSync(output,{recursive:true});app.setPath('userData',join(output,'profile'));
const file=join(output,'project.elma.json');
let destinationIndex=0;
dialog.showSaveDialog=async(_,options)=>({canceled:false,filePath:options.title==='Export MP4 video'?join(output,`${phase}-${++destinationIndex}.mp4`):file});
dialog.showOpenDialog=async(_,options)=>({canceled:false,filePaths:[options.title==='Import media'?join(output,'source.mp4'):file]});
dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let started=false;
app.on('browser-window-created',(_,win)=>{
  if(started)return;started=true;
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
      const frozenRevision=snapshot.value.project.revision;
      await click('Export Video');await wait(`!!document.querySelector('.export-dialog')`);
      await click('Choose output location');await wait(`!document.querySelector('.export-location p').textContent.includes('Choose a new')`);
      await click('Start export');await wait(`!!document.querySelector('[data-export-status="running"]')`);
      // Close the export panel and use a real track toggle while FFmpeg owns its snapshot.
      await click('Close');
      await js(`document.querySelector('[aria-label="video track enabled"]').click()`);
      await wait(`document.querySelector('[aria-label="video track enabled"]').getAttribute('aria-pressed')==='false'`);
      const changed=await js('window.elma.current()');check(changed.value.project.revision>frozenRevision,'Timeline remains editable during export');
      await click('Export progress');
      let intermediate=false;
      for(let i=0;i<600;i++){
        const state=await js(`(()=>{const p=document.querySelector('.export-progress');return{status:p?.dataset.exportStatus,progress:Number(p?.querySelector('progress')?.value),text:p?.textContent};})()`);
        intermediate ||= state.progress>0&&state.progress<100;
        if(state.status==='succeeded')break;
        check(state.status!=='failed',state.text);if(i===599)throw Error('Export completion timeout');await pause(50);
      }
      check(intermediate,'Real intermediate FFmpeg progress observed');
      check(await js(`document.querySelector('.export-progress').textContent.includes('frozen revision ${frozenRevision}')`),'Frozen export revision reported');
      const exportJob=await js(`window.elma.exportStatus(document.querySelector('.export-progress').dataset.exportId)`);check(exportJob.ok,'Export measurements');
      const exported=join(output,`${phase}-1.mp4`);
      writeFileSync(join(output,phase+'-export.png'),(await contents.capturePage()).toPNG());
      const {execFileSync}=require('node:child_process');
      const metadata=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-show_format','-of','json',exported],{encoding:'utf8'}));
      const video=metadata.streams.find(s=>s.codec_type==='video'),audio=metadata.streams.find(s=>s.codec_type==='audio');
      check(video.width===1920&&video.height===1080&&video.avg_frame_rate==='30000/1001'&&Number(video.nb_read_frames)===181,'Full timeline export metadata');
      check(audio.codec_name==='aac'&&audio.channels===2&&audio.sample_rate==='48000','Export audio metadata');
      // A sandboxed temporary Chromium window plays the completed local MP4 directly.
      const html=join(output,'playback.html');writeFileSync(html,'<html><body style="background:#101216"><video controls style="width:960px" src="'+phase+'-1.mp4"></video></body></html>');
      const playbackWindow=new BrowserWindow({width:1000,height:650,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
      await playbackWindow.loadFile(html);const player=playbackWindow.webContents;
      await player.executeJavaScript(`(()=>{const v=document.querySelector('video');window.measure={callbacks:[],events:[]};let active=true;const cb=(now,m)=>{if(!active)return;measure.callbacks.push({now,mediaTime:m.mediaTime,presentedFrames:m.presentedFrames});v.requestVideoFrameCallback(cb);};v.requestVideoFrameCallback(cb);let playing=false;for(const type of ['playing','waiting','stalled','ended','error'])v.addEventListener(type,()=>{measure.events.push({type,playing,time:performance.now()});if(type==='playing')playing=true;if(type==='ended'){active=false;Object.assign(measure,{ended:v.ended,total:v.getVideoPlaybackQuality().totalVideoFrames,dropped:v.getVideoPlaybackQuality().droppedVideoFrames,decoded:v.webkitDecodedFrameCount,audioBytes:v.webkitAudioDecodedByteCount});}});return v.play();})()`,true);
      let playbackAudible=false;
      for(let i=0;i<300;i++){playbackAudible ||= player.isCurrentlyAudible();if(await player.executeJavaScript('document.querySelector("video").ended'))break;await pause(50);if(i===299)throw Error('Export playback timed out');}
      const playback=await player.executeJavaScript('window.measure');
      check(playback.ended&&playback.decoded===181&&playback.dropped===0,'Complete exported video playback without reported frame drops');
      check(!playback.events.some(e=>e.playing&&['waiting','stalled','error'].includes(e.type)),'No export playback stalls');
      check(playback.audioBytes>0&&playbackAudible,'Export audio decoded and audible');playbackWindow.destroy();
      // Cancel a second export through the production UI; no partial or final remains.
      await click('Choose output location');await wait(`document.querySelector('.export-location p').textContent.includes('${phase}-2.mp4') && !Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Start export').disabled`);await click('Start export');await wait(`!!document.querySelector('[data-export-status="running"]')`);
      await click('Cancel export');await wait(`!!document.querySelector('[data-export-status="cancelled"]')`);
      const {existsSync,readdirSync}=require('node:fs');check(!existsSync(join(output,`${phase}-2.mp4`)),'Cancelled final is absent');check(!readdirSync(output).some(n=>n.includes('.part.mp4')),'No export partials');
      // Restore the saved edit for restart; the first file stays unchanged.
      await click('Close');await js(`document.querySelector('[aria-label="video track enabled"]').click()`);await wait(`document.querySelector('[aria-label="video track enabled"]').getAttribute('aria-pressed')==='true'`);
      const report={pass:true,phase,electron:process.versions.electron,softwareVideo:true,frozenRevision,editedRevision:changed.value.project.revision,intermediateProgress:intermediate,exportJob:exportJob.value,peakRssKiB,metadata,playback,playbackAudible};
      writeFileSync(join(output,phase+'.json'),JSON.stringify(report,null,2));clearInterval(monitor);
      console.log('EXPORT DESKTOP PASS',phase,JSON.stringify({frames:playback.decoded,dropped:playback.dropped,audible:playbackAudible,totalMs:exportJob.value.elapsedMs,renderMs:exportJob.value.renderMs,peakRssKiB}));app.exit(0);
    }catch(error){clearInterval(monitor);console.error(error);console.error(await js('document.body.innerText'));writeFileSync(join(output,'failure.png'),(await contents.capturePage()).toPNG());app.exit(1);}
  });
});
require(join(root,'dist/electron/main.cjs'));
