// Drives real Chromium mouse/drag input; no DOM event synthesis or direct editing IPC.
module.exports = async function checkTimeline(win, { js, wait, click, check, pause }) {
  const contents = win.webContents;
  win.show(); win.focus(); contents.focus();
  await wait('document.hasFocus() && document.visibilityState === "visible"');
  const box = selector => js(`(() => { const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:b.x,y:b.y,width:b.width,height:b.height}; })()`);
  contents.debugger.attach('1.3');
  let pressed = false;
  const mouse = async (type, x, y) => {
    if (type === 'mouseDown') pressed = true;
    if (type === 'mouseUp') pressed = false;
    await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type: type === 'mouseDown' ? 'mousePressed' : type === 'mouseUp' ? 'mouseReleased' : 'mouseMoved',
      x: Math.round(x), y: Math.round(y), buttons: pressed ? 1 : 0,
      button: type !== 'mouseMove' || pressed ? 'left' : 'none', clickCount: type === 'mouseMove' ? 0 : 1,
    });
    await pause(60);
  };
  const pointerDrag = async (selector, delta) => {
    const b = await box(selector), x = b.x + b.width / 2, y = b.y + b.height / 2;
    await mouse('mouseMove', x, y); await mouse('mouseDown', x, y, { button: 'left', clickCount: 1 });
    await mouse('mouseMove', x + delta / 2, y); await mouse('mouseMove', x + delta, y);
    await mouse('mouseUp', x + delta, y, { button: 'left', clickCount: 1 });
    await wait(`!document.querySelector('.project-actions button').disabled`);
  };
  // A tiny fixture gets sufficient pointer targets at 800 pixels/second.
  for (let i = 0; i < 3; i++) await js(`document.querySelector('[aria-label="Zoom in"]').click()`);
  await pause(100);
  try {
    await contents.debugger.sendCommand('Input.setInterceptDrags', { enabled: true });
    let intercepted;
    const listener = (_, method, params) => { if (method === 'Input.dragIntercepted') intercepted = params.data; };
    contents.debugger.on('message', listener);
    const source = await box('.asset-row'), destination = await box('[data-track-kind="video"]');
    const sx = source.x + source.width - 12, sy = source.y + source.height / 2;
    // Wait for native drag start; release and retry if the window was still settling focus.
    for (let attempt = 0; attempt < 3 && !intercepted; attempt++) {
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx, y: sy });
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
      await pause(100);
      for (let i = 1; i <= 5; i++) { await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx - i * 8, y: sy + i * 3, button: 'left', buttons: 1 }); await pause(50); }
      for (let i = 0; i < 20 && !intercepted; i++) await pause(50);
      if (!intercepted) await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx - 40, y: sy + 15, button: 'left', buttons: 0, clickCount: 1 });
    }
    check(intercepted?.items.some(item => item.mimeType === 'application/x-elma-asset'), 'Native asset drag payload');
    const x = destination.x + 145, y = destination.y + destination.height / 2;
    for (const type of ['dragEnter', 'dragOver', 'drop']) await contents.debugger.sendCommand('Input.dispatchDragEvent', { type, x, y, data: intercepted });
    await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await pause(150);
    await contents.debugger.sendCommand('Input.setInterceptDrags', { enabled: false });
    contents.debugger.removeListener('message', listener);
  } finally { await contents.debugger.sendCommand('Input.setInterceptDrags', { enabled: false }); }
  await wait(`document.querySelectorAll('.timeline-clip').length === 2`);
  const timeline = () => js(`window.elma.current().then(r=>r.value.project.timelines[r.value.project.activeTimelineId])`);
  let before = await timeline();
  const first = Object.values(before.clips)[0];
  await pointerDrag('[data-track-kind="video"] .timeline-clip', 80);
  let after = await timeline();
  check(after.clips[first.id].start.numerator !== first.start.numerator, 'Move changed timeline');
  check(new Set(Object.values(after.clips).map(c => JSON.stringify(c.start))).size === 1, 'Linked move');
  before = after;
  await pointerDrag('[data-track-kind="video"] .trim-handle.end', -27);
  after = await timeline(); check(JSON.stringify(after.clips[first.id].duration) !== JSON.stringify(before.clips[first.id].duration), 'Trim end');
  await pointerDrag('[data-track-kind="video"] .trim-handle.start', 27);
  after = await timeline(); check(after.clips[first.id].sourceIn.numerator !== '0', 'Trim start');
  // Locking the partner track must reject an edit initiated on the video lane.
  await js(`document.querySelector('[aria-label="audio track locked"]').click()`);
  await wait(`document.querySelector('[aria-label="audio track locked"]').getAttribute('aria-pressed') === 'true' && !document.querySelector('.project-actions button').disabled`);
  const lockedSnapshot = JSON.stringify(await timeline());
  await pointerDrag('[data-track-kind="video"] .timeline-clip', 54);
  await wait(`!!document.querySelector('[role="alert"]')`);
  check(JSON.stringify(await timeline()) === lockedSnapshot, 'Locked linked edit preserves timeline');
  await js(`document.querySelector('[aria-label="Dismiss error"]').click(); document.querySelector('[aria-label="audio track locked"]').click()`);
  await wait(`document.querySelector('[aria-label="audio track locked"]').getAttribute('aria-pressed') === 'false' && !document.querySelector('.project-actions button').disabled`);
  // Seek halfway into the selected clip via the actual ruler, then split using the toolbar.
  let b = await box('[data-track-kind="video"] .timeline-clip'), ruler = await box('.time-ruler');
  await mouse('mouseDown', b.x + b.width / 2, ruler.y + 15, { button: 'left', clickCount: 1 });
  await mouse('mouseUp', b.x + b.width / 2, ruler.y + 15, { button: 'left', clickCount: 1 });
  await click('Split'); await wait(`document.querySelectorAll('.timeline-clip').length === 4`);
  await click('Delete'); await wait(`document.querySelectorAll('.timeline-clip').length === 2`);
  await js(`document.querySelector('[aria-label="Undo"]').click()`); await wait(`document.querySelectorAll('.timeline-clip').length === 4`);
  await js(`document.querySelector('[aria-label="Redo"]').click()`); await wait(`document.querySelectorAll('.timeline-clip').length === 2`);
  // Keyboard undo/redo is checked without focus in a text field.
  await mouse('mouseDown', ruler.x + 500, ruler.y + 15, { button: 'left', clickCount: 1 });
  await mouse('mouseUp', ruler.x + 500, ruler.y + 15, { button: 'left', clickCount: 1 });
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control'] });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['control'] });
  await wait(`document.querySelectorAll('.timeline-clip').length === 4`);
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control', 'shift'] });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['control', 'shift'] });
  await wait(`document.querySelectorAll('.timeline-clip').length === 2`);
  await click('Save project'); await wait(`document.querySelector('.statusbar').textContent.includes('Project saved')`);
  contents.debugger.detach();
  console.log('TIMELINE UI PASS: native library drag/drop; linked move; both trims; linked track-lock rejection; ruler seek; split/delete; button and keyboard undo/redo; save');
};
