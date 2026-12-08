// Drives the packaged AppImage over the Chrome DevTools Protocol. The other acceptance drivers
// replace the Electron main process, which is impossible for a sealed AppImage, so this one
// attaches to the running window instead.
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.cwd();
const out = join(root, '.desktop-test/packaged-smoke');
const appimage = join(root, 'dist-appimage/ELMA-Studio-1.0.0-rc.1-x86_64.AppImage');
const port = 9333;

await mkdir(out, { recursive: true });
await rm(join(out, 'profile'), { recursive: true, force: true });

const child = spawn(appimage, [
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${join(out, 'profile')}`,
  '--no-sandbox',
  '--software-video',
], { env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, ELMA_DEV_URL: undefined }, stdio: ['ignore', 'pipe', 'pipe'] });

let log = '';
child.stdout.on('data', chunk => { log += chunk; });
child.stderr.on('data', chunk => { log += chunk; });

// Registered before anything else so an early exit is never missed: the process can die while the
// debugging target is still being discovered, and that must be reported rather than hung on.
let exited = null;
const exitPromise = new Promise(resolve => {
  child.once('exit', (code, signal) => { exited = { code, signal }; resolve(exited); });
  child.once('error', error => { exited = { code: null, signal: null, error: error.message }; resolve(exited); });
});
const waitForExit = ms => Promise.race([exitPromise, pause(ms).then(() => null)]);

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (value, message) => { if (!value) throw Error(message); };

async function target() {
  for (let i = 0; i < 240; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(entry => entry.type === 'page' && entry.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* the port is not open yet */ }
    await pause(250);
  }
  throw Error('The packaged window never exposed a debugging target');
}

const page = await target();
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(Error('CDP socket failed')); });

let nextId = 0;
const pending = new Map();
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id);
  if (message.error) entry.reject(Error(message.error.message)); else entry.resolve(message.result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});

const js = async expression => {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? 'Renderer evaluation failed');
  return result.result.value;
};
const wait = async (expression, tries = 400) => {
  for (let i = 0; i < tries; i++) { if (await js(expression)) return; await pause(50); }
  throw Error('Timed out: ' + expression);
};
const click = async text => {
  const done = await js(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b)return 'missing';if(b.disabled)return 'disabled';b.click();return 'ok';})()`);
  check(done === 'ok', `Button ${text}: ${done}`);
};

try {
  await send('Runtime.enable');
  await wait(`!!document.querySelector('.project-actions button')`);
  const url = await js('location.href');
  check(url.startsWith('file://'), 'Renderer loaded from the packaged bundle, not a dev server: ' + url);
  console.log('PACKAGED PASS renderer', JSON.stringify({ url: url.split('/').slice(-2).join('/') }));

  await click('New project');
  await wait(`!!document.querySelector('[role="dialog"]')`);
  await js(`(()=>{const f=document.querySelector('[role="dialog"]');const i=f.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Packaged smoke');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('Create project');
  await wait(`!!document.querySelector('.timeline-clip')||!!document.querySelector('.track-lane')`);
  console.log('PACKAGED PASS project', JSON.stringify(await js(`document.querySelector('.document-title')?.textContent??null`)));

  for (const panel of ['Maps', 'Animate', 'Photos', 'Voice']) {
    await click(panel);
    await pause(400);
    const open = await js(`document.querySelectorAll('.panel').length`);
    check(open > 0, `Panel ${panel} did not open`);
  }
  await click('Photos');
  await pause(300);
  const stacked = await js(`document.querySelectorAll('.historical-studio').length`);
  check(stacked === 1, 'Only one studio panel is mounted at a time');
  console.log('PACKAGED PASS panels', JSON.stringify({ exclusive: stacked === 1 }));

  const engines = await js(`window.elma.generationEngines().then(r=>r.ok?r.value.map(e=>({id:e.id,status:e.status})):null)`);
  check(Array.isArray(engines), 'Engine status is reported');
  console.log('PACKAGED PASS engines', JSON.stringify(engines));

  const banner = await js(`document.querySelector('.error-banner')?.textContent??null`);
  check(!banner, 'No error banner after opening every studio: ' + banner);

  await js('window.close()');
} finally {
  try { socket.close(); } catch { /* the socket is already gone after an early exit */ }
  // Shutdown must be the application closing itself. A signal is only timeout cleanup and is
  // reported as a failure, because it proves nothing about how the application exits.
  let forced = null;
  let result = exited ?? await waitForExit(20000);
  if (!result) {
    forced = 'SIGTERM';
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
    result = await waitForExit(10000);
  }
  if (!result) {
    forced = 'SIGKILL';
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    result = await waitForExit(5000);
  }
  const code = result?.code ?? null;
  console.log('PACKAGED EXIT', JSON.stringify({ code, signal: result?.signal ?? null, forced }));
  if (log.trim()) console.log('PACKAGED LOG', log.trim().split('\n').slice(-6).join(' | '));
  if (forced || code !== 0) process.exitCode = 1;
}
