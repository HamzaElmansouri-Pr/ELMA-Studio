// Test-process driver only: real production UI/IPC with deterministic native file chooser answers.
const { app, dialog } = require('electron');
const { writeFileSync, readFileSync, mkdirSync, readdirSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const root = process.cwd(), output = join(root, '.desktop-test'), phase = process.env.ELMA_TEST_PHASE;
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
const file = join(output, 'historical.elma.json'), generated = join(output, 'profile', 'generated');
const media = join(output, 'historical-media'), photo = join(media, 'photo.png');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
dialog.showOpenDialog = async (_, options) => ({ canceled: false, filePaths: options.title === 'Import media' ? [photo] : [file] });
dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const mp4s = () => { try { return readdirSync(generated).filter(name => name.endsWith('.mp4')).length; } catch { return 0; } };

app.on('browser-window-created', (_, win) => {
  win.webContents.on('console-message', event => { if (event.level === 'error') console.error('Renderer:', event.message); });
  win.webContents.once('did-finish-load', async () => {
    const js = code => win.webContents.executeJavaScript(code, true);
    const check = (condition, text) => { if (!condition) throw Error(text); };
    const wait = async (expression, tries = 200) => {
      for (let i = 0; i < tries; i++) { if (await js(expression)) return; await pause(50); }
      throw Error('Timed out: ' + expression);
    };
    const click = text => js(`(() => { const b = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) throw Error('no button ' + ${JSON.stringify(text)}); b.click(); return true; })()`);
    const field = text => `Array.from(document.querySelectorAll('.historical-studio label')).find(l => l.textContent.trim().startsWith(${JSON.stringify(text)}))`;
    const setField = (text, value, tag = 'select') => js(`(() => {
      const label = ${field(text)};
      if (!label) throw Error('no field ' + ${JSON.stringify(text)});
      const el = label.querySelector(${JSON.stringify(tag)});
      if (!el) throw Error('no control in ' + ${JSON.stringify(text)});
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(value))});
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value;
    })()`);
    const readout = () => js(`document.querySelector('.framing-preview span.hint').textContent`);
    const job = () => js(`window.elma.generationStatus()`).then(result => result.value.jobs.reduce((newest, entry) => !newest || entry.startedAt > newest.startedAt ? entry : newest, null));
    const waitJob = async status => { let last = null; for (let i = 0; i < 240; i++) { const entry = await job(); last = entry; if (entry && entry.status === status) return entry; await pause(250); } const extra = await js(`({ timer: window.__timerMs ?? null, samples: window.__samples ?? null })`); throw Error('job never reached ' + status + ': ' + JSON.stringify({ last, extra })); };
    const mouse = async (type, x, y) => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
    const box = selector => js(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:b.x,y:b.y,width:b.width,height:b.height}; })()`);
    const openStudio = async () => { await click('Photos'); await wait(`!!document.querySelector('.historical-studio')`); const panel = await box('.historical-studio'); check(panel.width > 250 && panel.height > 200, 'the studio panel is usable, got ' + Math.round(panel.width) + 'x' + Math.round(panel.height)); };

    try {
      await wait(`document.querySelector('.project-actions button') && !document.querySelector('.project-actions button').disabled`);
      check(await js(`typeof require === 'undefined' && typeof window.elma.startGeneration === 'function'`), 'Renderer isolation');
      if (phase === 'create') {
        await click('New project');
        await wait(`!!document.querySelector('[role="dialog"]')`);
        await js(`(() => { const e = document.querySelector('[role="dialog"] input[name="projectName"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, 'Historical GUI'); e.dispatchEvent(new Event('input', {bubbles:true})); const s = document.querySelector('[role="dialog"] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '30000/1001'); s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
        await js(`document.querySelector('[role="dialog"]').requestSubmit()`);
        await wait(`!document.querySelector('[role="dialog"]') && document.querySelector('.document-title').textContent.includes('Historical GUI')`);
        await click('＋ Import Media');
        await wait(`document.querySelectorAll('.asset-row').length === 1`);
        await openStudio();
        await wait(`!!document.querySelector('.framing-preview img') && document.querySelector('.framing-preview img').naturalWidth > 0`);
        check(await js(`document.querySelector('.historical-studio select').options.length === 1`), 'the imported photograph is the only source');

        // Preset and mode changes must reach the scene, not just the control.
        await setField('Preset', 'investigation-pan');
        await wait(`document.querySelector('.framing-preview span.hint').textContent.includes('300 frames')`);
        await setField('Mode', 'parallax');
        await wait(`Array.from(document.querySelectorAll('.historical-studio legend')).some(l => l.textContent === 'Depth')`);
        check(await js(`!!${field('Invert depth')} && !!${field('Invert depth')}.querySelector('input[type="checkbox"]')`), 'depth controls appear in parallax mode');
        await setField('Mode', 'motion');
        await wait(`!Array.from(document.querySelectorAll('.historical-studio legend')).some(l => l.textContent === 'Depth')`);

        // Zoom and focus sliders.
        await setField('Start zoom', '1.3', 'input');
        await wait(`${field('Start zoom')}.textContent.includes('1.30')`);
        await setField('End zoom', '1.6', 'input');
        await wait(`${field('End zoom')}.textContent.includes('1.60')`);
        await setField('Start focus X', '0.3', 'input');
        await setField('End focus X', '0.7', 'input');
        await wait(`${field('End focus X')}.textContent.includes('0.70')`);

        // Scrub must move the preview, not only the label.
        const transform = () => js(`document.querySelector('.framing-preview img').style.transform`);
        const atStart = await transform(), startText = await readout();
        await setField('Scrub', '0.5', 'input');
        await pause(120);
        const atMiddle = await transform(), middleText = await readout();
        check(atStart !== atMiddle, 'scrubbing changes the preview transform');
        check(startText !== middleText, 'scrubbing changes the frame readout');
        await setField('Scrub', '1', 'input');
        await pause(120);
        check(await transform() !== atMiddle, 'scrubbing to the end changes the preview again');

        // An out-of-range value must report the field and keep the last valid scene.
        await setField('Seconds', '1', 'input');
        await wait(`!!document.querySelector('.error-banner')`);
        const banner = await js(`document.querySelector('.error-banner').textContent`);
        check(/duration/i.test(banner), 'the invalid duration is named: ' + banner);
        check(await js(`${field('Seconds')}.querySelector('input').value`) === '10', 'the rejected value does not replace the scene');
        check(await js(`!!document.querySelector('.historical-studio')`), 'the renderer survives an invalid value');
        await js(`document.querySelector('[aria-label="Dismiss error"]').click()`);

        // Cancellation through the real button.
        await setField('Seconds', '20', 'input');
        await setField('FPS', '30');
        const beforeCancel = mp4s();
        await js(`(() => { window.__statusCalls = 0; const original = window.elma.generationStatus; window.elma.generationStatus = (...args) => { window.__statusCalls++; return original(...args); }; return true; })()`);
        const renderButton = `Array.from(document.querySelectorAll('.historical-studio button')).find(b => b.textContent.trim() === 'Render MP4')`;
        const engines = await js(`window.elma.generationEngines()`);
        const buttons = await js(`Array.from(document.querySelectorAll('.historical-studio button')).map(b => [b.textContent.trim(), b.disabled])`);
        const studioState = await js(`(() => ({ engine: document.querySelector('.historical-studio header span').className, engineText: document.querySelector('.historical-studio header span').textContent, job: document.querySelector('.historical-studio .job')?.textContent ?? null, hints: Array.from(document.querySelectorAll('.historical-studio p.hint')).map(p => p.textContent), source: document.querySelector('.historical-studio select').value, options: document.querySelector('.historical-studio select').options.length, preview: !!document.querySelector('.framing-preview img') }))()`);
        check(buttons.some(([text, disabled]) => text === 'Render MP4' && !disabled), 'Render MP4 is enabled: ' + JSON.stringify({ engines, buttons, studioState }));
        await click('Render MP4');
        await pause(1500);
        const diagnostic = await js(`(async () => { const result = await window.elma.generationStatus(); return { ok: result.ok, error: result.ok ? null : result.error, jobs: result.ok ? result.value.jobs.length : null, banner: document.querySelector('.error-banner')?.textContent ?? null, status: document.querySelector('.statusbar').textContent }; })()`);
        check(diagnostic.jobs > 0, 'clicking Render MP4 queues a job: ' + JSON.stringify(diagnostic));
        await wait(`!!Array.from(document.querySelectorAll('.historical-studio button')).find(b => b.textContent.trim() === 'Cancel')`);
        await pause(1200);
        await click('Cancel');
        const samples = [];
        for (let i = 0; i < 8; i++) { samples.push(await js(`document.querySelector('.historical-studio .job')?.textContent ?? null`)); await pause(300); }
        await js(`window.__samples = ${JSON.stringify(samples)}`);
        const cancelled = await waitJob('cancelled');
        check(cancelled.output === null, 'a cancelled job publishes no output');
        check(mp4s() === beforeCancel, 'a cancelled render leaves no file behind');
        check(await js(`!!document.querySelector('.historical-studio')`), 'the renderer survives cancellation');

        // Short real render.
        await setField('Seconds', '2', 'input');
        await setField('FPS', '15');
        await wait(`${field('Seconds')}.querySelector('input').value === '2'`);
        const beforeRender = await js(`(async () => { const started = Date.now(); await new Promise(resolve => setTimeout(resolve, 1200)); window.__timerMs = Date.now() - started; return { buttons: Array.from(document.querySelectorAll('.historical-studio button')).map(b => [b.textContent.trim(), b.disabled]), job: (await window.elma.generationStatus()).value.jobs.at(-1)?.status ?? null, jobText: document.querySelector('.historical-studio .job')?.textContent ?? null, timerMs: window.__timerMs, banner: document.querySelector('.error-banner')?.textContent ?? null }; })()`);
        check(beforeRender.buttons.some(([text, disabled]) => text === 'Render MP4' && !disabled), 'Render MP4 is enabled for the short render: ' + JSON.stringify(beforeRender));
        await js(`(() => { window.__rejections = []; window.addEventListener('unhandledrejection', event => window.__rejections.push(String(event.reason))); return true; })()`);
        await click('Render MP4');
        await pause(1500);
        const afterClick = await js(`(async () => ({ jobs: (await window.elma.generationStatus()).value.jobs.length, rejections: window.__rejections, jobText: document.querySelector('.historical-studio .job')?.textContent ?? null, banner: document.querySelector('.error-banner')?.textContent ?? null }))()`);
        check(afterClick.jobs > 1, 'the second render enqueues: ' + JSON.stringify(afterClick));
        const done = await waitJob('succeeded');
        check(done.output && done.output.width === 1920 && done.output.height === 1080, 'rendered 1920x1080');
        check(done.output.frames === 30, 'rendered 30 frames, got ' + done.output.frames);
        check(done.provenance && done.provenance.engineId === 'historical', 'provenance names the engine');
        check(/^[a-f0-9]{64}$/.test(done.provenance.outputSha256), 'provenance carries the output checksum');
        await wait(`!!Array.from(document.querySelectorAll('.historical-studio button')).find(b => b.textContent.trim() === 'Import')`);
        writeFileSync(join(output, 'historical-panel.png'), (await win.webContents.capturePage()).toPNG());

        await click('Import');
        await wait(`document.querySelectorAll('.asset-row').length === 2`);
        check(await js(`document.querySelector('.statusbar').textContent.includes('imported')`), 'import is reported');
        await click('+ Video track');
        await wait(`document.querySelectorAll('[data-track-kind="video"]').length === 1`);

        // Seek with the real ruler, then insert at the playhead.
        const ruler = await box('.time-ruler');
        await mouse('mouseDown', ruler.x + 500, ruler.y + 15);
        await mouse('mouseUp', ruler.x + 500, ruler.y + 15);
        await pause(150);
        const playhead = Number(/Frame (\d+)/.exec(await js(`document.querySelector('.time-readout').textContent`))[1]);
        check(playhead > 0, 'the ruler moved the playhead to frame ' + playhead);
        await click('Insert at playhead');
        await wait(`document.querySelectorAll('[data-track-kind="video"] .timeline-clip').length === 1`);
        const state = (await js(`window.elma.current()`)).value;
        const timeline = state.project.timelines[state.project.activeTimelineId];
        const clip = Object.values(timeline.clips)[0];
        const fps = state.project.settings.fps;
        const clipFrame = Math.round(Number(clip.start.numerator) / Number(clip.start.denominator) * fps.numerator / fps.denominator);
        check(clipFrame === playhead, `clip starts at the playhead frame ${playhead}, got ${clipFrame}`);
        const asset = Object.values(state.project.mediaAssets).find(entry => entry.id === clip.source.assetId);
        check(asset.locator.path === done.output.path, 'the clip points at the rendered file');
        check(asset.provenance.engineId === 'historical', 'the imported asset keeps the engine provenance');
        check(/investigation-pan/.test(String(asset.provenance.parameters.recipe)), 'the regeneration recipe is stored');

        await click('Save project');
        await wait(`document.querySelector('.statusbar').textContent.includes('Project saved')`);
        writeFileSync(join(output, 'historical-create.json'), JSON.stringify({ pass: true, electron: process.versions.electron, playhead, clipFrame, output: done.output, sha256: done.provenance.outputSha256, recipe: asset.provenance.parameters.recipe, checks: ['preset change', 'mode change', 'depth controls', 'zoom and focus sliders', 'preview scrub', 'invalid value reported', 'UI cancellation', 'real render', 'import', 'insert at playhead', 'save'] }, null, 2));
      } else {
        await click('Open');
        await wait(`document.querySelector('.document-title').textContent.includes('Historical GUI')`);
        await wait(`document.querySelectorAll('.asset-row').length === 2`);
        await openStudio();
        const state = (await js(`window.elma.current()`)).value;
        const timeline = state.project.timelines[state.project.activeTimelineId];
        const clip = Object.values(timeline.clips)[0];
        const asset = Object.values(state.project.mediaAssets).find(entry => entry.id === clip.source.assetId);
        const saved = JSON.parse(readFileSync(join(output, 'historical-create.json'), 'utf8'));
        const fps = state.project.settings.fps;
        const clipFrame = Math.round(Number(clip.start.numerator) / Number(clip.start.denominator) * fps.numerator / fps.denominator);
        check(clipFrame === saved.clipFrame, 'clip placement survives reopen');
        check(asset.locator.path === saved.output.path, 'source identity survives reopen');
        check(asset.provenance.parameters.recipe === saved.recipe, 'the regeneration recipe survives reopen');
        check(asset.provenance.outputSha256 === saved.sha256, 'the output checksum survives reopen');

        // The photograph is gone on disk: the studio must report it, not crash.
        await wait(`!!document.querySelector('.framing-preview')`);
        check(await js(`!!document.querySelector('.historical-studio')`), 'the studio opens with a missing source');
        await wait(`!!document.querySelector('.historical-studio .engine-ok')`, 120);
        const reopenState = await js(`(async () => { const engines = await window.elma.generationEngines(); return { ok: engines.ok, error: engines.ok ? null : engines.error, historical: engines.ok ? engines.value.find(entry => entry.id === 'historical') : null, buttons: Array.from(document.querySelectorAll('.historical-studio button')).map(b => [b.textContent.trim(), b.disabled]), engine: document.querySelector('.historical-studio header span').className, hints: Array.from(document.querySelectorAll('.historical-studio p.hint')).map(p => p.textContent), jobs: (await window.elma.generationStatus()).value.jobs.length }; })()`);
        check(reopenState.buttons.some(([text, disabled]) => text === 'Render MP4' && !disabled), 'Render MP4 is enabled with a missing source: ' + JSON.stringify(reopenState));
        await click('Render MP4');
        const failed = await waitJob('failed');
        check(/no longer available/.test(failed.error ?? ''), 'a missing source fails with a sentence: ' + failed.error);
        await wait(`(document.querySelector('.historical-studio .job')?.textContent ?? '').includes('no longer available')`, 60);
        const missingState = await js(`(() => ({ studio: !!document.querySelector('.historical-studio'), job: document.querySelector('.historical-studio .job')?.textContent ?? null, banner: document.querySelector('.error-banner')?.textContent ?? null }))()`);
        check(missingState.studio && (missingState.job ?? '').includes('no longer available'), 'the renderer survives a missing source: ' + JSON.stringify(missingState));
        writeFileSync(join(output, 'historical-reopen.png'), (await win.webContents.capturePage()).toPNG());
        writeFileSync(join(output, 'historical-reopen.json'), JSON.stringify({ pass: true, clipFrame, checks: ['reopen', 'clip placement', 'source identity', 'recipe', 'checksum', 'missing source reported'] }, null, 2));
      }
      console.log('HISTORICAL GUI PASS:', phase); app.exit(0);
    } catch (error) { console.error(error); console.error(await js('document.body.innerText')); writeFileSync(join(output, 'historical-failure.png'), (await win.webContents.capturePage()).toPNG()); app.exit(1); }
  });
});
require(join(root, 'dist/electron/main.cjs'));
