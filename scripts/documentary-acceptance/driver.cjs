const { app, dialog } = require('electron');
const { join } = require('node:path');
const { mkdirSync, readFileSync, writeFileSync, unlinkSync } = require('node:fs');
const output = join(process.cwd(), '.desktop-test/documentary-acceptance');
const phase = process.env.ELMA_DOC_PHASE;
mkdirSync(output, { recursive: true });
mkdirSync(join(output, 'shorts'), { recursive: true });
app.setPath('userData', join(output, 'profile'));
const file = join(output, 'project.elma.json');
const fixtures = JSON.parse(readFileSync(join(output, 'fixtures.json'), 'utf8'));
const imports = [fixtures.geographic.path, fixtures.historical.path, fixtures.manim.path, fixtures.narration, fixtures.music, fixtures.portrait];
const srt = join(output, 'narration.srt');

dialog.showOpenDialog = async (_, options) => ({
  canceled: false,
  filePaths: options.title === 'Import media' ? imports
    : options.title === 'Import SRT subtitles' || options.title === 'Import SRT transcript' ? [srt]
    : options.title === 'Choose Shorts output folder' ? [join(output, 'shorts')]
    : [file],
});
dialog.showSaveDialog = async (_, options) => ({
  canceled: false,
  filePath: options.title === 'Export MP4 video' ? join(output, `${phase}.mp4`) : file,
});
dialog.showMessageBox = async () => ({ response: 1 });

const pause = ms => new Promise(r => setTimeout(r, ms));
let started = false;
app.on('browser-window-created', (_, win) => {
  if (started) return;
  started = true;
  const contents = win.webContents;
  contents.once('did-finish-load', async () => {
    const js = async code => { try { return await contents.executeJavaScript(code, true); } catch (error) { throw Error('js failed [' + code.slice(0, 90) + '] :: ' + error.message); } };
    const step = label => console.log('STEP', label, new Date().toISOString());
    const check = (ok, label) => { if (!ok) throw Error(label); };
    const wait = async (expression, tries = 900) => { for (let i = 0; i < tries; i++) { if (await js(expression)) return; await pause(50); } throw Error('Timed out: ' + expression); };
    const state = () => js('window.elma.current().then(r=>r.value)');
    const ready = () => wait(`!document.querySelector('.project-actions button').disabled`);
    let pressed = false;
    const mouse = async (type, x, y) => {
      if (type === 'mousePressed') pressed = true;
      if (type === 'mouseReleased') pressed = false;
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !pressed ? 'none' : 'left', buttons: pressed ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
      await pause(60);
    };
    const clickSelector = async selector => {
      await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
      await pause(80);
      const b = await js(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2};})()`);
      await mouse('mousePressed', b.x, b.y); await mouse('mouseReleased', b.x, b.y);
    };
    const click = async text => {
      const found = await js(`(()=>{try{const all=Array.from(document.querySelectorAll('button'));const b=all.find(b=>b.textContent.trim()===${JSON.stringify(text)})??all.find(b=>b.textContent.includes(${JSON.stringify(text)}));if(!b)return {ok:false,labels:all.map(b=>b.textContent.trim()).filter(Boolean)};b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return {ok:true,x:r.x+r.width/2,y:r.y+r.height/2};}catch(e){return {ok:false,error:String(e)};}})()`);
      check(found.ok, 'Missing button ' + text + ' ' + JSON.stringify(found));
      await mouse('mousePressed', found.x, found.y); await mouse('mouseReleased', found.x, found.y);
    };
    const input = async (selector, value, tag = 'HTMLInputElement', event = 'input') => js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();Object.getOwnPropertyDescriptor(${tag}.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));})()`);
    const seek = async frame => {
      await js(`document.querySelector('.timeline-scroll').scrollLeft=0`);
      const b = await js(`(()=>{const b=document.querySelector('.time-ruler').getBoundingClientRect();return{x:b.x+140+${frame}*1001/30000*100,y:b.y+5};})()`);
      await js(`(()=>{const r=document.querySelector('.time-ruler');r.dispatchEvent(new PointerEvent('pointerdown',{clientX:${b.x},clientY:${b.y},bubbles:true,pointerId:1,isPrimary:true,button:0,buttons:1}));})()`);
      await pause(300);
      const readout = await js(`document.querySelector('.time-readout').textContent`);
      console.log('SEEK', JSON.stringify({ frame, point: b, readout }));
      check(readout.includes('Frame ' + frame + ' ·'), 'Seek reached frame ' + frame + ', readout ' + readout);
    };
    const tracks = async kind => {
      const s = await state();
      const t = s.project.timelines[s.project.activeTimelineId];
      return t.trackIds.map(id => t.tracks[id]).filter(x => x.kind === kind);
    };
    const clips = async () => {
      const s = await state();
      return Object.values(s.project.timelines[s.project.activeTimelineId].clips);
    };
    const selectClip = async id => {
      await js(`(()=>{const el=document.querySelector('[data-clip-id="${id}"]');if(!el)throw Error('Missing clip ${id}');el.scrollIntoView({block:'nearest',inline:'nearest'});el.focus();el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`);
      for (let i = 0; i < 40; i++) { if (await js(`!!document.querySelector('.clip-properties')`)) { await pause(120); return; } await pause(50); }
      throw Error('Clip ' + id + ' did not select');
    }; const clipByLabel = async prefix => { const all = await clips(); const found = all.find(c => c.label.startsWith(prefix)); check(found, 'Clip ' + prefix + ' among ' + JSON.stringify(all.map(c => c.label))); return found; };
    const clipAtStart = async frame => { const all = await clips(); const found = all.find(c => Math.abs(Number(c.start.numerator) / Number(c.start.denominator) - frame * 1001 / 30000) < 1e-6); check(found, 'Clip at frame ' + frame); return found; };

    // Drops always land at frame 0 on the named track, then the clip is moved to its exact
    // frame with the inspector's own position control. Later frames sit beyond the timeline's
    // current width, so dropping there directly is not a reachable UI target.
    const dropAtZero = async (assetIndex, kind, trackName) => {
      const ordered = await tracks(kind);
      const target = ordered.find(t => t.name === trackName);
      check(target, `Track ${trackName} exists`);
      const before = await js(`document.querySelectorAll('.timeline-clip').length`);
      await contents.debugger.sendCommand('Input.setInterceptDrags', { enabled: true });
      let payload;
      const listener = (_, method, params) => { if (method === 'Input.dragIntercepted') payload = params.data; };
      contents.debugger.on('message', listener);
      const row = await js(`(()=>{const el=document.querySelectorAll('.asset-row')[${assetIndex}];el.scrollIntoView({block:'nearest'});const b=el.getBoundingClientRect();return{x:Math.min(b.right-12,innerWidth-8),y:Math.min(Math.max(b.y+b.height/2,8),innerHeight-8)};})()`);
      await pause(150);
      for (let attempt = 0; attempt < 3 && !payload; attempt++) {
        await mouse('mouseMoved', row.x, row.y); await mouse('mousePressed', row.x, row.y);
        for (let i = 1; i <= 8; i++) await mouse('mouseMoved', row.x - i * 8, row.y + i * 3);
        for (let i = 0; i < 40 && !payload; i++) await pause(50);
        if (!payload) { await mouse('mouseReleased', row.x - 64, row.y + 24); await pause(300); }
      }
      check(payload?.items.some(x => x.mimeType === 'application/x-elma-asset'), 'Native asset drag payload');
      await js(`(()=>{const s=document.querySelector('.timeline-scroll');s.scrollLeft=0;document.querySelector('[data-track-id="${target.id}"]').scrollIntoView({block:'center'});})()`);
      await pause(150);
      const box = await js(`(()=>{const b=document.querySelector('[data-track-id="${target.id}"]').getBoundingClientRect();return{x:b.x,y:b.y,h:b.height};})()`);
      const point = { x: box.x + 140 + 2, y: box.y + box.h / 2 };
      for (const type of ['dragEnter', 'dragOver', 'drop']) await contents.debugger.sendCommand('Input.dispatchDragEvent', { type, ...point, data: payload });
      await mouse('mouseReleased', point.x, point.y);
      await contents.debugger.sendCommand('Input.setInterceptDrags', { enabled: false });
      contents.debugger.removeListener('message', listener);
      await pause(900);
      const diagnostic = await js(`(()=>({count:document.querySelectorAll('.timeline-clip').length,banner:document.querySelector('.error-banner')?.textContent??null,hit:document.elementFromPoint(${point.x},${point.y})?.className??null}))()`);
      console.log('DROP', trackName, JSON.stringify({ point, box, diagnostic }));
      await wait(`document.querySelectorAll('.timeline-clip').length>${before}`);
      await pause(250);
    };
    const moveTo = async frame => {
      await wait(`!!document.querySelector('.clip-properties')`);
      await js(`(()=>{const form=Array.from(document.querySelectorAll('.clip-properties')).find(f=>f.textContent.includes('Timeline start'));if(!form)throw Error('Missing position form');const e=form.querySelector('input[type="number"]');e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(frame * 1001 / 30000))});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click('Move to time');
      await ready();
    };
    const place = async (assetIndex, kind, trackName, frame) => {
      const before = new Set((await clips()).map(c => c.id));
      await dropAtZero(assetIndex, kind, trackName);
      const added = (await clips()).find(c => !before.has(c.id));
      check(added, 'New clip added');
      const s = await state();
      const track = s.project.timelines[s.project.activeTimelineId].tracks[added.trackId];
      check(track.name === trackName, `Clip landed on ${track.name}, expected ${trackName}`);
      await selectClip(added.id);
      await moveTo(frame);
      const moved = (await clips()).find(c => c.id === added.id);
      const start = Number(moved.start.numerator) / Number(moved.start.denominator);
      const target = frame * 1001 / 30000;
      // Audio clips snap to the 48 kHz sample grid rather than the frame grid, so their start
      // may differ from the frame time by up to one frame.
      const tolerance = kind === 'audio' ? 1001 / 30000 : 0;
      check(Math.abs(start - target) <= tolerance, `Clip start is ${start}s, expected ${target}s`);
      console.log('PLACED', trackName, JSON.stringify({ frame, start }));
      return added.id;
    };

    try {
      step('boot');
      await wait(`!!document.querySelector('.project-actions button')`);
      win.show(); win.focus(); contents.focus(); contents.debugger.attach('1.3');
      step('attached');

      if (phase === 'create') {
        step('new-project');
        try { unlinkSync(file); } catch {}
        for (const stale of ['create.mp4', 'reopen.mp4']) { try { unlinkSync(join(output, stale)); } catch {} }
        for (let i = 0; i < 5 && !(await js(`!!document.querySelector('[role="dialog"]')`)); i++) { await click('New project'); await pause(400); }
        await wait(`!!document.querySelector('[role="dialog"]')`);
        await input('[role="dialog"] [name="width"]', 1920);
        await input('[role="dialog"] [name="height"]', 1080);
        await input('[role="dialog"] [name="fps"]', '30000/1001', 'HTMLSelectElement', 'change');
        await click('Create project');
        await wait(`!document.querySelector('[role="dialog"]')`);

        step('import');
        await click('＋ Import Media');
        await wait(`document.querySelectorAll('.asset-row').length===6&&!document.querySelector('.import-button').disabled`);

        await click('+ Video track'); await ready();
        await click('+ Video track'); await ready();
        await click('+ Audio track'); await ready();
        await click('+ Audio track'); await ready();
        step('tracks');

        await place(0, 'video', 'Video 1', 0);
        step('place-geographic');
        await place(2, 'video', 'Video 2', 1200);
        step('place-manim');
        await place(0, 'video', 'Video 2', 1740);
        step('place-geographic-2');
        await place(1, 'video', 'Video 2', 600);
        step('place-historical');
        await place(3, 'audio', 'Audio 1', 0);
        step('place-narration');
        await place(4, 'audio', 'Audio 2', 0);
        step('place-score');

        const placed = await clips();
        check(placed.length === 6, 'Six clips placed, found ' + placed.length);

        const score = await clipByLabel('score');
        await selectClip(score.id);
        await wait(`!!document.querySelector('[aria-label="Audio gain"]')`);
        await input('[aria-label="Audio gain"]', -18);
        await click('Apply gain');
        await ready();
        step('gain');

        const plate = await clipByLabel('Archival-plate');
        const lower = await clipAtStart(0);
        await selectClip(plate.id);
        await wait(`Array.from(document.querySelectorAll('.clip-properties legend')).some(l=>l.textContent==='Video transitions')`);
        await js(`(()=>{const s=Array.from(document.querySelectorAll('.clip-properties select')).find(e=>Array.from(e.options).some(o=>o.value==='dissolve'));if(!s)throw Error('Missing transition kind select');s.value='dissolve';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await wait(`!!document.querySelector('[aria-label="Incoming transition frames"]')`);
        await input('[aria-label="Incoming transition frames"]', 30);
        await js(`(()=>{const s=Array.from(document.querySelectorAll('.clip-properties select')).find(e=>Array.from(e.options).some(o=>o.value===${JSON.stringify(lower.id)}));if(!s)throw Error('Missing dissolve peer select');s.value=${JSON.stringify(lower.id)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await input('[aria-label="Outgoing transition frames"]', 0);
        await click('Apply transitions');
        await ready();
        step('transition');

        await seek(30);
        await click('Add title');
        await ready();
        const title = (await clips()).find(c => c.source.kind === 'text');
        check(title, 'Title clip created');
        await selectClip(title.id);
        await wait(`!!document.querySelector('.clip-properties textarea')`);
        await input('.clip-properties textarea', 'The 1932 Survey', 'HTMLTextAreaElement');
        await click('Apply text');
        await ready();
        step('title');

        await click('Import SRT');
        await ready();
        check((await clips()).filter(c => c.source.kind === 'text').length > 1, 'SRT cues imported as text clips');
        step('subtitles');

        await click('Photos');
        await wait(`!!document.querySelector('.historical-studio')`);
        const studio = await js(`(()=>{const s=document.querySelector('.historical-studio');if(!s)return {open:false};const labels=Array.from(s.querySelectorAll('label')).map(l=>l.textContent.trim().slice(0,24));const l=Array.from(s.querySelectorAll('label')).find(x=>x.textContent.trim().startsWith('Seconds'));const e=l?.querySelector('input');if(e){e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'8');e.dispatchEvent(new Event('input',{bubbles:true}));}return {open:true,labels,hasInput:!!e};})()`);
        console.log('STUDIO', JSON.stringify(studio));
        check(studio.open && studio.hasInput, 'Historical studio duration field available');
        const engineReady = await (async () => { for (let i = 0; i < 200; i++) { if (await js(`!!document.querySelector('.historical-studio header span.engine-ok')`)) return true; await pause(100); } return false; })();
        console.log('ENGINE-READY', engineReady);
        check(engineReady, 'Historical engine detected');
        await click('Render MP4');
        await pause(400);
        console.log('AFTER-CLICK', JSON.stringify(await js(`(()=>({job:document.querySelector('.historical-studio .job')?.textContent??null,status:document.querySelector('.statusbar')?.textContent??null}))()`)));
        let studioJob = null;
        for (let i = 0; i < 720; i++) {
          studioJob = await js(`(()=>{const s=document.querySelector('.historical-studio');const b=Array.from(s.querySelectorAll('button')).find(x=>x.textContent==='Import');return {importReady:!!b&&!b.disabled,job:s.querySelector('.job')?.textContent??null};})()`);
          if (studioJob.importReady) break;
          await pause(500);
        }
        console.log('STUDIO-JOB', JSON.stringify(studioJob));
        check(studioJob?.importReady, 'Historical render succeeded');
        await click('Import');
        await ready();
        await clickSelector('[aria-label="Close historical studio"]');
        await ready();
        const provenance = Object.values((await state()).project.mediaAssets).filter(a => a.provenance?.provider === 'local-generation');
        console.log('PROVENANCE', JSON.stringify(provenance.map(a => ({ label: a.label, engine: a.provenance.engineId, hash: a.contentHash }))));
        check(provenance.length === 1 && provenance[0].provenance.engineId === 'historical', 'Historical studio import records provenance');
        step('studio-provenance');

        for (let i = 0; i < 8 && !(await js(`document.querySelector('.statusbar')?.textContent.includes('Project saved')`)); i++) {
          await ready();
          await js(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Save project'));b.click();})()`);
          await pause(600);
          console.log('SAVE-TRY', i, JSON.stringify(await js(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Save project'));return {disabled:b?.disabled??null,status:document.querySelector('.statusbar')?.textContent??null,alerts:Array.from(document.querySelectorAll('[role="alert"],.error,.error-banner')).map(e=>e.textContent.slice(0,160))};})()`)));
        }
        check(await js(`document.querySelector('.statusbar')?.textContent.includes('Project saved')`), 'Project saved');
        await ready();
        writeFileSync(join(output, 'expected.json'), JSON.stringify(await state(), null, 2));
        step('saved');
      } else if (phase === 'shorts') {
        await click('Open');
        await ready();
        await wait(`document.querySelectorAll('.timeline-clip').length>6`);
        await click('Shorts');
        await wait(`!!document.querySelector('.panel.shorts')`);
        let transcripts = Object.values((await state()).project.transcripts ?? {});
        if (transcripts.length === 0) {
          await click('Transcript');
          await wait(`!!document.querySelector('.panel.transcript')`);
          const videoId = await js(`window.elma.current().then(r=>Object.values(r.value.project.mediaAssets).find(a=>a.kind==='video').id)`);
          await js(`(()=>{const s=document.querySelector('[aria-label="Transcription source"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(videoId)});s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
          await click('Import SRT');
          await ready();
          await wait(`document.querySelectorAll('.transcript-segments li').length>0`);
          transcripts = Object.values((await state()).project.transcripts ?? {});
          if (!(await js(`!!document.querySelector('.panel.shorts')`))) { await click('Shorts'); }
          await wait(`!!document.querySelector('.panel.shorts')`);
        }
        check(transcripts.length > 0, 'Transcript available for Shorts');
        await js(`(()=>{const s=document.querySelector('[aria-label="Shorts transcript"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(transcripts[0].id)});s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await js(`(()=>{const s=document.querySelector('[aria-label="Shorts format"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'short-15-30');s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await ready();
        await pause(300);
        const discovered = await js(`(()=>{const b=Array.from(document.querySelectorAll('.panel.shorts button')).find(x=>x.textContent.trim()==='Discover Shorts');if(!b)return {ok:false,why:'missing'};if(b.disabled)return {ok:false,why:'disabled'};b.click();return {ok:true};})()`);
        check(discovered.ok, 'Discover Shorts clickable: ' + JSON.stringify(discovered));
        await pause(400);
        console.log('DISCOVER', JSON.stringify(await js(`(()=>({status:document.querySelector('.statusbar')?.textContent??null,count:document.querySelectorAll('.shorts-candidates li').length}))()`)));
        await wait(`document.querySelectorAll('.shorts-candidates li').length>=1`);
        const candidate = await js(`(()=>{const li=document.querySelector('.shorts-candidates li');const b=Array.from(li.querySelectorAll('button')).find(x=>x.textContent.trim()==='Approve');if(!b)return null;b.click();return li.querySelector('[aria-label^="Start frame "]')?.getAttribute('aria-label')??'approved';})()`);
        check(candidate, 'Short approved');
        await pause(300);
        console.log('APPROVED', JSON.stringify(await js(`(()=>({buttons:Array.from(document.querySelectorAll('.shorts-candidates li button')).map(b=>b.textContent.trim()),status:document.querySelector('.statusbar')?.textContent??null}))()`)));
        await ready();
        await js(`(()=>{const b=Array.from(document.querySelectorAll('.panel.shorts button')).find(x=>x.textContent.trim()==='Save Shorts');if(!b)throw Error('Missing Save Shorts');if(b.disabled)throw Error('Save Shorts disabled');b.click();})()`);
        await ready();
        await pause(300);
        const saved = await state();
        console.log('SHORTS-SAVED', JSON.stringify({ shorts: Object.keys(saved.project.shorts ?? {}), approved: Object.values(Object.values(saved.project.shorts ?? {})[0]?.edits ?? {}).filter(e => e.approved).length }));
        const short = Object.values(saved.project.shorts ?? {})[0];
        check(short && Object.values(short.edits).some(e => e.approved), 'Shorts project saved with an approved edit');
        step('shorts-approved');

        const folder = await js(`(()=>{const b=Array.from(document.querySelectorAll('.panel.shorts button')).find(x=>x.textContent.trim()==='Choose folder');if(!b)return {ok:false,why:'missing'};if(b.disabled)return {ok:false,why:'disabled'};b.click();return {ok:true};})()`);
        check(folder.ok, 'Choose folder clickable: ' + JSON.stringify(folder));
        await ready();
        await wait(`document.body.innerText.includes('Output: ')`);
        await js(`(()=>{const e=document.querySelector('[aria-label="Shorts filename prefix"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'documentary');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await ready();
        const started = await js(`(()=>{const b=Array.from(document.querySelectorAll('.panel.shorts button')).find(x=>x.textContent.trim().startsWith('Export '));if(!b)return {ok:false,why:'missing'};if(b.disabled)return {ok:false,why:'disabled',label:b.textContent};b.click();return {ok:true,label:b.textContent};})()`);
        check(started.ok, 'Shorts export clickable: ' + JSON.stringify(started));
        await pause(600);
        console.log('SHORTS-EXPORT', JSON.stringify(await js(`(()=>({jobs:document.querySelectorAll('.shorts-jobs li').length,status:document.querySelector('.statusbar')?.textContent??null}))()`)));
        await wait(`document.querySelector('.shorts-jobs')&&[...document.querySelectorAll('.shorts-jobs li')].every(li=>!li.className.includes('running')&&!li.className.includes('queued'))`, 240000);
        const batch = await js(`window.elma.shortsExportStatus().then(r=>r.value)`);
        check(batch.status === 'succeeded', 'Shorts export succeeded: ' + JSON.stringify(batch.jobs.map(j => j.error)));
        writeFileSync(join(output, 'shorts.json'), JSON.stringify({ batch, short }, null, 2));
        step('shorts-exported');
      } else {
        for (let i = 0; i < 5 && !(await js(`document.querySelectorAll('.timeline-clip').length>6`)); i++) {
          await click('Open');
          await pause(700);
          console.log('OPEN-TRY', i, JSON.stringify(await js(`document.querySelector('.statusbar')?.textContent??null`)));
        }
        await wait(`document.querySelectorAll('.timeline-clip').length>6`);
        const expected = JSON.parse(readFileSync(join(output, 'expected.json'), 'utf8'));
        const actual = await state();
        const shape = s => ({
          settings: s.project.settings,
          assets: Object.values(s.project.mediaAssets).map(a => ({ id: a.id, label: a.label, hash: a.contentHash ?? null, engine: a.provenance?.engineId ?? null, recipe: a.provenance?.recipe ?? null })).sort((x, y) => x.id.localeCompare(y.id)),
          clips: Object.values(s.project.timelines[s.project.activeTimelineId].clips).map(c => ({ id: c.id, label: c.label, trackId: c.trackId, start: c.start, duration: c.duration, gainDb: c.gainDb ?? null, text: c.source.kind === 'text' ? c.source.text : null })).sort((x, y) => x.id.localeCompare(y.id)),
        });
        const before = JSON.stringify(shape(expected)), after = JSON.stringify(shape(actual));
        if (before !== after) {
          const b = shape(expected), a = shape(actual);
          for (const key of ['settings', 'assets', 'clips']) {
            const bs = JSON.stringify(b[key]), as = JSON.stringify(a[key]);
            if (bs !== as) console.log('DIFF', key, '\n  saved:', bs.slice(0, 1200), '\n  reopened:', as.slice(0, 1200));
          }
        }
        check(before === after, 'Project, assets, recipes and clips survive restart');
        check(Object.values(actual.project.mediaAssets).filter(a => a.provenance?.provider === 'local-generation' && a.provenance.engineId === 'historical').length === 1, 'Historical generation recipe survives reopen');
        step('reopened');

        await click('Export Video');
        await click('Choose output location');
        await wait(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Start export').disabled`);
        await click('Start export');
        let exportId = null;
        for (let i = 0; i < 200 && !exportId; i++) { exportId = await js(`document.querySelector('.export-progress')?.dataset.exportId??null`); if (!exportId) await pause(100); }
        check(exportId, 'Export job started');
        let job = null;
        for (let i = 0; i < 3600; i++) {
          job = await js(`window.elma.exportStatus(${JSON.stringify(exportId)}).then(r=>r.value)`);
          if (job && ['succeeded', 'failed', 'cancelled'].includes(job.status)) break;
          await pause(500);
        }
        check(job?.status === 'succeeded', 'Export succeeded, status ' + job?.status + ' ' + (job?.error ?? ''));
        check(job.metadata.frames >= 2400 && job.metadata.frames <= 2500, 'Export frame count ' + job.metadata.frames);
        await click('Close');
        writeFileSync(join(output, 'export.json'), JSON.stringify(job, null, 2));
        step('exported');
      }

      const snapshot = await state();
      writeFileSync(join(output, phase + '.png'), (await contents.capturePage()).toPNG());
      writeFileSync(join(output, phase + '.json'), JSON.stringify({ pass: true, electron: process.versions.electron, project: snapshot.project }, null, 2));
      console.log('DOCUMENTARY GUI PASS', phase, JSON.stringify({ clips: Object.keys(snapshot.project.timelines[snapshot.project.activeTimelineId].clips).length }));
      await pause(400);
      app.exit(0);
    } catch (error) {
      console.error(error);
      writeFileSync(join(output, 'failure.png'), (await contents.capturePage()).toPNG());
      app.exit(1);
    }
  });
});
require('../../dist/electron/main.cjs');
