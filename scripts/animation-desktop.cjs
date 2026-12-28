// Exercise the bundled main process, real Manim and default Chromium playback.
const { app } = require('electron');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const profile = mkdtempSync(join(tmpdir(), 'elma-animation-test-'));
app.setPath('userData', profile);
app.on('quit', () => rmSync(profile, { recursive: true, force: true }));
app.on('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    const js = code => window.webContents.executeJavaScript(code, true);
    async function wait(condition, timeout = 30000) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const error = await js("document.querySelector('[role=alert]')?.textContent");
        if (error) throw Error(error);
        if (await js('Boolean(' + condition + ')')) return;
        await delay(100);
      }
      throw Error('Timed out waiting for ' + condition);
    }
    async function click(label) {
      const button = `Array.from(document.querySelectorAll('button')).find(b => !b.disabled && b.textContent.trim() === ${JSON.stringify(label)})`;
      await wait(button);
      await js(button + '.click()');
    }
    try {
      await click('New project');
      await wait("document.querySelector('[role=dialog]')");
      await js("document.querySelector('[role=dialog]').requestSubmit()");
      await click('Animate');
      await wait("document.querySelector('.animation-studio .engine-ok')");
      // Clearing a required field is a normal intermediate edit.
      const node = `document.querySelector('[aria-label="Node 1 label"]')`;
      async function setLabel(value) {
        await js(`(() => {
          const input = ${node};
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
          input.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
      }
      await setLabel('');
      await wait("document.querySelector('.animation-studio button.primary').disabled");
      await setLabel('Capture footage');
      await click('Generate MP4');
      await wait("document.querySelector('.animation-studio .succeeded')", 180000);
      await click('Insert at playhead');
      await wait("document.querySelectorAll('.asset-row').length === 1 && document.querySelectorAll('.timeline-clip').length === 1");
      await click('Play');
      await wait("document.querySelector('.preview video')?.currentTime > 0.5");
      await click('Pause');
      await click('↶');
      await wait("!document.querySelector('.timeline-clip') && document.querySelector('.asset-row')");
      console.log('Manim render, import, insert, playback and undo passed');
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
require('../dist/electron/main.cjs');
