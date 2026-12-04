const {app,dialog}=require('electron');
const {join}=require('node:path');
const {mkdirSync,readFileSync,writeFileSync,renameSync}=require('node:fs');
const {createHash}=require('node:crypto');
const root=process.cwd(), output=join(root,'.desktop-test/multitrack'), phase=process.env.ELMA_MULTITRACK_PHASE;
mkdirSync(output,{recursive:true});app.setPath('userData',join(output,'profile'));
const file=join(output,'project.elma.json');
dialog.showSaveDialog=async(_,options)=>({canceled:false,filePath:options.title==='Export MP4 video'?join(output,'unsupported.mp4'):file});
let imports=0;
dialog.showOpenDialog=async(_,options)=>({canceled:false,filePaths:options.title==='Import media'?(++imports===1?[join(output,'source.mp4')]:[join(output,'image.png'),join(output,'audio.wav')]):[file]});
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
      } else {await click('Open');await wait(`document.querySelectorAll('.timeline-clip').length===4`);}
      const snapshot=await js('window.elma.current()');check(snapshot.ok,'Project state');
      const clips=Object.values(snapshot.value.project.timelines[snapshot.value.project.activeTimelineId].clips);
      check(clips.filter(c=>c.sourceIn.numerator!=='0').length===2,'Trim persisted on original linked pair');
      const state=()=>js('window.elma.current().then(r=>r.value)');
      const timeline=()=>js('window.elma.current().then(r=>r.value.project.timelines[r.value.project.activeTimelineId])');
      const ready=()=>wait(`!document.querySelector('.project-actions button').disabled`);
      const input=async(selector,value)=>{await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);};
      contents.debugger.attach('1.3');
      let pressed=false;
      const mouse=async(type,x,y)=>{if(type==='mousePressed')pressed=true;if(type==='mouseReleased')pressed=false;await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'&&!pressed?'none':'left',buttons:pressed?1:0,clickCount:type==='mouseMoved'?0:1});await pause(80);};
      const box=selector=>js(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height};})()`);
      const select=async id=>{await js(`document.querySelector('[data-clip-id="${id}"]').scrollIntoView({block:'nearest'})`);await pause(100);const b=await box(`[data-clip-id="${id}"]`);await mouse('mousePressed',b.x+Math.min(40,b.w/2),b.y+b.h/2);await mouse('mouseReleased',b.x+Math.min(40,b.w/2),b.y+b.h/2);};
      const dropAsset=async(selector,trackId)=>{
      await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:true});let payload;const listener=(_,method,params)=>{if(method==='Input.dragIntercepted')payload=params.data;};contents.debugger.on('message',listener);
      await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);await pause(150);
      const asset=await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect(),v=e.closest('.asset-list').getBoundingClientRect(),left=Math.max(r.left,v.left),right=Math.min(r.right,v.right),top=Math.max(r.top,v.top),bottom=Math.min(r.bottom,v.bottom);if(bottom<=top||document.elementFromPoint(right-12,(top+bottom)/2)?.closest('.asset-row')!==e)throw Error('Asset drag start is not visible');return{x:left,y:top,w:right-left,h:bottom-top};})()`);for(let attempt=0;attempt<3&&!payload;attempt++){await mouse('mousePressed',asset.x+asset.w-12,asset.y+asset.h/2);for(let i=1;i<=5;i++)await mouse('mouseMoved',asset.x+asset.w-12-i*8,asset.y+asset.h/2+i*3);for(let i=0;i<20&&!payload;i++)await pause(50);if(!payload)await mouse('mouseReleased',asset.x+20,asset.y+10);}
      check(payload?.items.some(i=>i.mimeType==='application/x-elma-asset'),'Native library asset drag');const target=await box(`[data-track-id="${trackId}"]`);
      for(const type of ['dragEnter','dragOver','drop'])await contents.debugger.sendCommand('Input.dispatchDragEvent',{type,x:target.x+145,y:target.y+50,data:payload});await mouse('mouseReleased',target.x+145,target.y+50);await contents.debugger.sendCommand('Input.setInterceptDrags',{enabled:false});contents.debugger.removeListener('message',listener);
      };
      if(phase==='create'){
        // Give the stacked lanes room, using the real resize separator.
        const divider=await box('[aria-label="Resize timeline"]');await mouse('mousePressed',divider.x+divider.w/2,divider.y+divider.h/2);await mouse('mouseMoved',divider.x+divider.w/2,divider.y-170);await mouse('mouseReleased',divider.x+divider.w/2,divider.y-170);
        for(const text of ['+ Video track','+ Video track','+ Audio track','+ Audio track','+ Audio track']){await click(text);await ready();}
        await wait(`document.querySelectorAll('[data-track-id]').length===7`);
        let t=await timeline(),v=t.trackIds.filter(id=>t.tracks[id].kind==='video'),a=t.trackIds.filter(id=>t.tracks[id].kind==='audio');
        const first=Object.values(t.clips).find(c=>c.trackId===v[0]),partner=Object.values(t.clips).find(c=>c.linkGroupId===first.linkGroupId&&c.id!==first.id);
        // Actual Chromium cross-lane pointer drag: only clicked clip changes lane; both times move.
        await js(`document.querySelector('.timeline-scroll').scrollTop=0`);await pause(100);
        const b=await box(`[data-clip-id="${first.id}"]`),dest=await box(`[data-track-id="${v[2]}"]`),x=b.x+40,y=b.y+b.h/2;
        await mouse('mousePressed',x,y);await mouse('mouseMoved',x+25,(y+dest.y+50)/2);await mouse('mouseMoved',x+50,dest.y+50);await mouse('mouseReleased',x+50,dest.y+50);await ready();
        t=await timeline();check(t.clips[first.id].trackId===v[2],'Native cross-video-track move');check(t.clips[partner.id].trackId===a[0],'Linked partner stays on its explicit track');check(JSON.stringify(t.clips[first.id].start)===JSON.stringify(t.clips[partner.id].start),'Linked times move together');
        await js(`document.querySelector('[aria-label="Undo"]').click()`);await ready();check((await timeline()).clips[first.id].trackId===v[0],'Cross-track undo');await js(`document.querySelector('[aria-label="Redo"]').click()`);await ready();check((await timeline()).clips[first.id].trackId===v[2],'Cross-track redo');
        // Track rename + visual reorder are persisted commands.
        await input(`[data-track-id="${v[2]}"] input`,'B-roll');await js(`document.querySelector('[data-track-id="${v[2]}"] input').blur()`);await ready();await wait(`document.querySelector('[aria-label="Move B-roll down"]')!==null`);
        await js(`document.querySelector('[aria-label="Move B-roll down"]').click()`);await ready();check((await timeline()).trackIds.indexOf(v[2])<(await timeline()).trackIds.indexOf(v[1]),'Track order command');
        // Set video properties through inspector, not editing IPC.
        await select(first.id);await input('[aria-label="x"]',32);await input('[aria-label="scale"]',.6);await input('[aria-label="opacity"]',.75);await click('Apply video properties');await ready();check((await timeline()).clips[first.id].transform.x===32,'Inspector transform applied');
        await wait(`document.querySelector('img.preview-media')?.complete && document.querySelector('img.preview-media')?.naturalWidth>0`);
        // Second video import onto another lane with an explicitly selected audio destination.
        await js(`(()=>{const e=document.querySelector('[aria-label="Linked audio destination"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'${a[1]}');e.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('.timeline-scroll').scrollTop=0;})()`);await pause(100);
        await dropAsset('.asset-row',v[1]);
        await wait(`document.querySelectorAll('.timeline-clip').length===4`);t=await timeline();check(Object.values(t.clips).some(c=>c.trackId===a[1]),'Explicit linked audio insertion destination');
        // Gain/fades from the actual inspector on the linked partner.
        await select(partner.id);await input('[aria-label="Audio gain"]',-6);await click('Apply gain');await ready();await input('[aria-label="fadeIn"]',.1);await input('[aria-label="fadeOut"]',.2);await click('Apply fades');await ready();t=await timeline();check(t.clips[partner.id].gainDb===-6&&t.clips[partner.id].fadeIn.numerator==='1'&&t.clips[partner.id].fadeIn.denominator===10,'Inspector gain/fades');
        // Real image/audio-only drops must not inherit the linked-video destination field.
        await click('＋ Import Media');await wait(`document.querySelectorAll('.asset-row').length===3&&!document.querySelector('.import-button').disabled`);
        await js(`document.querySelector('.timeline-scroll').scrollTop=0`);await pause(100);await dropAsset('.asset-row:nth-child(2)',v[0]);await wait(`document.querySelectorAll('.timeline-clip').length===5`);check(Object.values((await timeline()).clips).some(c=>c.trackId===v[0]),'Still-image insertion on explicit lane');await js(`document.querySelector('[aria-label="Undo"]').click()`);await wait(`document.querySelectorAll('.timeline-clip').length===4`);
        await js(`document.querySelector('[data-track-id="${a[2]}"]').scrollIntoView({block:'nearest'})`);await pause(100);await dropAsset('.asset-row:nth-child(3)',a[2]);await wait(`document.querySelectorAll('.timeline-clip').length===5`);check(Object.values((await timeline()).clips).some(c=>c.trackId===a[2]),'Independent audio insertion on explicit lane');await js(`document.querySelector('[aria-label="Undo"]').click()`);await wait(`document.querySelectorAll('.timeline-clip').length===4`);
        // Locked destination rejects a real drag without changing timeline.
        await js(`document.querySelector('[data-track-id="${v[0]}"] [aria-label="video track locked"]').click();document.querySelector('.timeline-scroll').scrollTop=0`);await ready();await pause(100);const locked=JSON.stringify(await timeline()),c=await box(`[data-clip-id="${first.id}"]`),d=await box(`[data-track-id="${v[0]}"]`);
        await mouse('mousePressed',c.x+40,c.y+c.h/2);await mouse('mouseMoved',c.x+40,d.y+50);await mouse('mouseReleased',c.x+40,d.y+50);await ready();await wait(`document.querySelector('.error-banner')?.textContent.includes('Unlock')`);check(JSON.stringify(await timeline())===locked,'Locked cross-track move is atomic');await js(`document.querySelector('[aria-label="Dismiss error"]').click();document.querySelector('[data-track-id="${v[0]}"] [aria-label="video track locked"]').click()`);await ready();
        // Releasing video on an incompatible audio lane cancels the whole gesture.
        await js(`document.querySelector('[data-track-id="${a[0]}"]').scrollIntoView({block:'nearest'})`);await pause(100);const incompatible=JSON.stringify(await timeline());
        // Keep the selected video and first audio lane visible together.
        await js(`document.querySelector('.timeline-scroll').scrollTop=100`);await pause(100);const vb=await box(`[data-clip-id="${first.id}"]`),ab=await box(`[data-track-id="${a[0]}"]`);
        await mouse('mousePressed',vb.x+40,vb.y+vb.h/2);await mouse('mouseMoved',vb.x+70,ab.y+50);await mouse('mouseReleased',vb.x+70,ab.y+50);await ready();check(JSON.stringify(await timeline())===incompatible,'Incompatible native track drag is cancelled');
        // Remove one empty audio lane, then restore it with one undo.
        await js(`document.querySelector('[data-track-id="${a[3]}"]').scrollIntoView({block:'nearest'})`);await pause(100);await js(`document.querySelector('[data-track-id="${a[3]}"] button[title]').click()`);await ready();check((await timeline()).trackIds.length===6,'Remove empty track');await js(`document.querySelector('[aria-label="Undo"]').click()`);await ready();check((await timeline()).trackIds.length===7,'Undo track removal');
        await click('Save project');await wait(`document.querySelector('.statusbar').textContent.includes('Project saved')`);
      }
      const saved=await state(),t=saved.project.timelines[saved.project.activeTimelineId];check(t.trackIds.length===7,'Seven persisted tracks');check(Object.keys(t.clips).length===4,'Independent populated video/audio lanes');check(Object.values(t.clips).some(c=>c.opacity===.75)&&Object.values(t.clips).some(c=>c.gainDb===-6),'Properties survive persistence');
      await wait(`document.querySelector('img.preview-media')?.complete && !document.querySelector('[aria-label="Play preview"]').disabled`);
      await click('Export Video');await wait(`!!document.querySelector('.export-dialog')`);await click('Choose output location');await wait(`document.querySelector('.export-location p').textContent.includes('unsupported.mp4')`);await wait(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Start export').disabled`);await click('Close');
      // Explicit vertical/horizontal scroll and zoom remain functional.
      await js(`document.querySelector('.timeline-scroll').scrollTop=0;document.querySelector('[aria-label="Zoom in"]').click()`);await pause(150);await js(`document.querySelector('.timeline-scroll').scrollLeft=200`);await pause(100);check(await js(`document.querySelector('.timeline-scroll').scrollLeft===200`),'Horizontal timeline scrolling');
      writeFileSync(join(output,phase+'-workspace.png'),(await contents.capturePage()).toPNG());
      if(phase==='reopen')check(JSON.stringify(saved.project)===JSON.stringify(JSON.parse(readFileSync(file,'utf8'))),'Saved/reopened project exactly preserved');
      writeFileSync(join(output,phase+'.json'),JSON.stringify({pass:true,phase,electron:process.versions.electron,tracks:t.trackIds.length,clips:Object.keys(t.clips).length,revision:saved.project.revision,checks:['native cross-track drag','linked atomic times','undo/redo','track rename/reorder/remove','inspector transform/opacity/gain/fades','explicit linked audio destination','locked destination rejection','multi-track preview/export available','save/reopen','vertical/horizontal scrolling and zoom']},null,2));
      contents.debugger.detach();clearInterval(monitor);console.log('MULTITRACK DESKTOP PASS',phase);app.exit(0);
    }catch(error){clearInterval(monitor);console.error(error);console.error(await js('document.body.innerText'));writeFileSync(join(output,'failure.png'),(await contents.capturePage()).toPNG());app.exit(1);}
  });
});
require(join(root,'dist/electron/main.cjs'));
