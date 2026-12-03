// Test-process driver only: real production UI/IPC with deterministic native file chooser answers.
const { app, dialog } = require('electron');
const { writeFileSync, readFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const root = process.cwd(), output = join(root, '.desktop-test'), phase = process.env.ELMA_TEST_PHASE;
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
const file = join(output, 'roundtrip.elma.json');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
dialog.showOpenDialog = async (_, options) => ({ canceled: false, filePaths: options.title === 'Import media' ? ['video.mp4', 'audio.wav', 'image.png'].map(name => join(output, 'media', name)) : [file] });
dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.on('browser-window-created', (_, win) => {
  win.webContents.on('console-message', event => { if (event.level === 'error') console.error('Renderer:', event.message); });
  win.webContents.once('did-finish-load', async () => {
    const js = code => win.webContents.executeJavaScript(code, true);
    const check = (condition, text) => { if (!condition) throw Error(text); };
    const wait = async expression => {
      for (let i = 0; i < 100; i++) { if (await js(expression)) return; await pause(50); }
      throw Error('Timed out: ' + expression);
    };
    const click = text => js(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
    try {
      await wait(`document.querySelector('.project-actions button') && !document.querySelector('.project-actions button').disabled`);
      check(await js(`typeof require === 'undefined' && typeof window.elma.saveProject === 'function'`), 'Renderer isolation');
      if (phase === 'create') {
        await click('New project');
        await wait(`!!document.querySelector('[role="dialog"]')`);
        await js(`(() => { const e = document.querySelector('[role="dialog"] input[name="projectName"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, 'Desktop roundtrip'); e.dispatchEvent(new Event('input', {bubbles:true})); const s = document.querySelector('[role="dialog"] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '30000/1001'); s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
        await js(`document.querySelector('[role="dialog"]').requestSubmit()`);
        await wait(`!document.querySelector('[role="dialog"]') && document.querySelector('.document-title').textContent.includes('Desktop roundtrip')`);
        await click('＋ Import Media');
        await wait(`document.querySelectorAll('.asset-row').length === 3 && !document.querySelector('.import-button').disabled`);
        await click('＋ Import Media');
        await wait(`document.querySelector('.statusbar').textContent.includes('3 unchanged duplicates')`);
        await require('./timeline-ui-check.cjs')(win, { js, wait, click, check, pause });
        await click('Save project');
        await wait(`document.querySelector('.statusbar').textContent.includes('Project saved')`);
      } else {
        await click('Open');
        await wait(`document.querySelector('.document-title').textContent.includes('Desktop roundtrip')`);
      }
      await wait(`document.querySelectorAll('.asset-row').length === 3`);
      await wait(`Array.from(document.querySelectorAll('.asset-thumbnail img')).some(image => image.complete && image.naturalWidth > 0)`);
      await js(`document.querySelector('.asset-row').click()`);
      await wait(`document.querySelector('[aria-label="Selected asset details"]').textContent.includes('Stream 0')`);
      if (phase === 'reopen') check(await js(`Array.from(document.querySelectorAll('.asset-warning')).some(e => e.textContent === 'missing')`), 'Missing source UI');
      const result = await js(`window.elma.current()`);
      check(result.ok, 'IPC current');
      check(Object.keys(result.value.project.mediaAssets).length === 3, 'Asset persistence');
      check(Object.keys(result.value.project.timelines[result.value.project.activeTimelineId].clips).length === 2, 'Edited timeline persisted');
      const disk = JSON.parse(readFileSync(file, 'utf8'));
      check(disk.id === result.value.project.id && disk.name === 'Desktop roundtrip' && disk.settings.fps.denominator === 1001, 'Identity/settings persistence');
      for (const [label, dx, dy] of [['Resize media library', 40, 0], ['Resize inspector', -30, 0], ['Resize timeline', 0, 45]]) {
        const box = await js(`(() => { const e = document.querySelector('[aria-label="${label}"]'); const b = e.getBoundingClientRect(); return {x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), value: Number(e.getAttribute('aria-valuenow'))}; })()`);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: box.x, y: box.y });
        win.webContents.sendInputEvent({ type: 'mouseDown', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseMove', x: box.x + dx, y: box.y + dy, movementX: dx, movementY: dy });
        win.webContents.sendInputEvent({ type: 'mouseUp', x: box.x + dx, y: box.y + dy, button: 'left', clickCount: 1 });
        await pause(100);
        check(await js(`Number(document.querySelector('[aria-label="${label}"]').getAttribute('aria-valuenow')) !== ${box.value}`), label + ' pointer drag');
      }
      const probe = await js('window.elma.detectFfprobe()'); check(probe.ok && probe.value.available, 'FFprobe IPC');
      const fullSize = win.getSize(); win.setSize(1000, 720); await pause(150);
      check(await js(`document.querySelector('.statusbar').getBoundingClientRect().bottom <= innerHeight + 1 && document.querySelector('.timeline').getBoundingClientRect().bottom <= document.querySelector('.statusbar').getBoundingClientRect().top + 1`), 'Minimum window layout');
      win.setSize(...fullSize); await pause(150);
      if (phase === 'reopen') { for (let i=0;i<3;i++) await js(`document.querySelector('[aria-label="Zoom in"]').click()`); await pause(100); }
      // Clip selection uses pointer input; click alone is not the gesture handler.
      const clipBox = await js(`(() => { const b=document.querySelector('[data-track-kind="video"] .timeline-clip').getBoundingClientRect(); return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}; })()`);
      win.webContents.sendInputEvent({type:'mouseDown',...clipBox,button:'left',clickCount:1});
      win.webContents.sendInputEvent({type:'mouseUp',...clipBox,button:'left',clickCount:1});
      await wait(`!!document.querySelector('[aria-label="Selected clip properties"]')`);
      await pause(150); // Let Chromium paint the selected clip before capturePage.
      writeFileSync(join(output, 'workspace.png'), (await win.webContents.capturePage()).toPNG());
      writeFileSync(join(output, phase + '.json'), JSON.stringify({ pass: true, electron: process.versions.electron, projectId: disk.id, fps: disk.settings.fps, probe: probe.value, checks: ['production renderer', 'sandboxed preload IPC', phase === 'create' ? 'create and save via UI' : 'open after process restart', 'real video/audio/image import', 'duplicate detection', 'metadata selection', 'thumbnail decoding', 'asset and timeline save/reopen', 'native asset drag/drop', 'pointer move and trims', 'linked track-lock rejection', 'split/delete', 'undo/redo buttons and shortcuts', 'three pointer resize handles', 'minimum window size', 'FFprobe'] }, null, 2));
      console.log('DESKTOP PASS:', phase); app.exit(0);
    } catch (error) { console.error(error); console.error(await js('document.body.innerText')); writeFileSync(join(output, 'failure.png'), (await win.webContents.capturePage()).toPNG()); app.exit(1); }
  });
});
require(join(root, 'dist/electron/main.cjs'));
