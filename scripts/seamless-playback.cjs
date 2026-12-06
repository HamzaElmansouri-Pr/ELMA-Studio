// Real Electron measurement against an existing deterministic saved project.
// No editing IPC, source changes or project writes. Audio is captured before the
// device through WebAudio; this does not establish physical speaker continuity.
const { app, dialog } = require('electron');
const { join, resolve } = require('node:path');
const { mkdirSync, writeFileSync, existsSync, openSync, writeSync, closeSync } = require('node:fs');
const root = process.cwd(), output = join(root, '.desktop-test/seamless');
const project = resolve(process.env.ELMA_PLAYBACK_PROJECT || '.desktop-test/release-acceptance/documentary.json');
if (!existsSync(project)) throw Error('Supply ELMA_PLAYBACK_PROJECT: a deterministic 150-second documentary fixture (see report).');
mkdirSync(output, { recursive: true });
const mode = process.env.ELMA_PLAYBACK_MODE || 'after';
const duration = Number(process.env.ELMA_PLAYBACK_SECONDS || 25);
if(!Number.isFinite(duration)||duration<=0||duration>181)throw Error('Measurement duration must be within 181 seconds.');
const positions = JSON.parse(process.env.ELMA_PLAYBACK_POSITIONS || '[10,35,10]');
app.setPath('userData', join(output, mode + '-profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
let started = false;
app.on('browser-window-created', (_, win) => {
  if (started) return; started = true;
  const web = win.webContents;
  web.once('did-finish-load', async () => {
    const js = code => web.executeJavaScript(code, true), pause = ms => new Promise(r => setTimeout(r, ms));
    let audioFd=null,audioSamples=0,lastDrain=0,trialAudible=false;
    const drain=async()=>{if(audioFd===null)return;const blocks=await js('trace.audio.splice(0)');for(const block of blocks){const bytes=Buffer.alloc(block.length*4);for(let i=0;i<block.length;i++)bytes.writeFloatLE(block[i],i*4);writeSync(audioFd,bytes);audioSamples+=block.length;}lastDrain=performance.now();};
    const wait = async code => { for (let i = 0; i < 12000; i++) { if (await js(code)) return; if(audioFd!==null&&performance.now()-lastDrain>=250)await drain();await pause(50); } throw Error('Timed out: ' + code); };
    const report = { electron: process.versions.electron, mode, trials: [], memory: [], peakRssKiB: 0 };
    let monitor;
    try {
      const { treeRssKiB } = await import('../tools/preview-spike/process.mjs');
      monitor = setInterval(() => { trialAudible ||= web.isCurrentlyAudible(); const rss = treeRssKiB(); report.peakRssKiB = Math.max(report.peakRssKiB, rss); report.memory.push({ now: performance.now(), rssKiB: rss }); }, 100);
      win.show(); win.focus(); web.focus();
      win.setAlwaysOnTop(true); // Foreground presentation benchmark; never alter the editor's production window policy.
      await wait(`!!document.querySelector('.project-actions button')`);
      await js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Open').click()`);
      await wait(`document.querySelectorAll('.asset-row').length===8&&!document.querySelector('.project-actions button').disabled`);
      web.debugger.attach('1.3');
      for (const seconds of positions) {
        await js(`document.querySelector('.timeline-scroll').scrollTop=0;document.querySelector('.timeline-scroll').scrollLeft=${Math.max(0, seconds * 100 - 250)}`);
        const point = await js(`(()=>{const r=document.querySelector('.time-ruler').getBoundingClientRect();return{x:r.x+140+${seconds}*100,y:r.y+5}})()`);
        for (const type of ['mousePressed', 'mouseReleased']) await web.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
        await wait(`document.querySelector('img.preview-media[alt="Timeline frame ${seconds * 30}"]')?.complete`);
        audioSamples=0;trialAudible=false;audioFd=openSync(join(output,`${mode}-${report.trials.length}.f32`),'w');
        await js(`(() => {
          window.trace={requestedAt:performance.now(),segments:[],longTasks:[],audio:[],prepared:[],visibility:[{now:performance.now(),state:document.visibilityState}]};
          window.visibilityListener=()=>trace.visibility.push({now:performance.now(),state:document.visibilityState});document.addEventListener('visibilitychange',visibilityListener);
          const capture=${JSON.stringify(mode !== 'before')};window.audioContext=capture?new AudioContext({sampleRate:48000}):null;if(capture){
          window.mixer=audioContext.createGain();const processor=audioContext.createScriptProcessor(4096,2,2);mixer.connect(processor);processor.connect(audioContext.destination);processor.onaudioprocess=e=>{if(trace.started){if(trace.audio.length<8)trace.audio.push(Array.from(e.inputBuffer.getChannelData(0)));else trace.audioOverflow=true;};for(let c=0;c<2;c++)e.outputBuffer.getChannelData(c).set(e.inputBuffer.getChannelData(c))};void audioContext.resume();}
          window.tasks=new PerformanceObserver(l=>trace.longTasks.push(...l.getEntries().map(e=>({start:e.startTime,duration:e.duration}))));tasks.observe({type:'longtask'});
          window.observer=new MutationObserver(()=>{
            const v=document.querySelector('video');if(!v||v.dataset.trace)return;v.dataset.trace='yes';
            const m={start:Number(v.dataset.startFrame),renderMs:Number(v.dataset.renderMs),totalMs:Number(v.dataset.totalMs),cacheHit:v.dataset.cacheHit==='true',created:performance.now(),events:[],frames:[]};trace.segments.push(m);
            v.addEventListener('elma-buffered',e=>trace.prepared.push({...e.detail,url:undefined,now:performance.now()}));
            const audioSource=audioContext?.createMediaElementSource(v);audioSource?.connect(mixer);
            const cb=(now,d)=>{m.frames.push({now,mediaTime:d.mediaTime,expectedDisplayTime:d.expectedDisplayTime,presentedFrames:d.presentedFrames});if(!v.ended)v.requestVideoFrameCallback(cb)};v.requestVideoFrameCallback(cb);
            for(const type of ['loadstart','loadeddata','canplay','playing','waiting','stalled','ended','error'])v.addEventListener(type,()=>{m.events.push({type,now:performance.now(),time:v.currentTime});if(type==='playing'){m.started=true;trace.started=true;}if(type==='ended'){audioSource?.disconnect();Object.assign(m,{ended:true,endTime:v.currentTime,decoded:v.webkitDecodedFrameCount,dropped:v.getVideoPlaybackQuality().droppedVideoFrames});}});
          });observer.observe(document.querySelector('.preview'),{childList:true,subtree:true});document.querySelector('[aria-label="Play preview"]').click();
        })()`);
        await wait(`trace.segments.some(m=>m.ended&&m.start/30+m.endTime-${seconds}>=${duration}) || (trace.segments.at(-1)?.frames.at(-1)?.mediaTime||0)+(trace.segments.at(-1)?.start||0)/30-${seconds}>=${duration} || !!document.querySelector('.preview-error')`);
        const error = await js(`document.querySelector('.preview-error')?.textContent`); if (error) throw Error(error);
        await pause(100);
        await js(`const v=document.querySelector('video');if(v){Object.assign(trace.segments.at(-1),{decoded:v.webkitDecodedFrameCount,dropped:v.getVideoPlaybackQuality().droppedVideoFrames});document.querySelector('[aria-label="Pause preview"]').click();}observer.disconnect();tasks.disconnect();`);
        await drain();closeSync(audioFd);audioFd=null;
        const trial=await js('({...trace,audio:undefined})');if(trial.audioOverflow)throw Error('Bounded audio capture overflowed; measurement invalid.');
        const index=report.trials.length;report.trials.push({...trial,startSeconds:seconds,audioSamples,audible:trialAudible});
        await js('document.removeEventListener("visibilitychange",visibilityListener);audioContext?.close()');console.log('Measured trial',index,seconds,trial.segments.length,'elements');
      }
      writeFileSync(join(output,mode+'-workspace.png'),(await web.capturePage()).toPNG());
      clearInterval(monitor);writeFileSync(join(output,mode+'-trace.json'),JSON.stringify(report,null,2));console.log('PLAYBACK MEASUREMENT COMPLETE');app.exit(0);
    } catch(error) { if(audioFd!==null)closeSync(audioFd);clearInterval(monitor);console.error(error);console.error(await js('document.body.innerText'));writeFileSync(join(output,mode+'-failure.png'),(await web.capturePage()).toPNG());app.exit(1); }
  });
});
require(join(root,'dist/electron/main.cjs'));
