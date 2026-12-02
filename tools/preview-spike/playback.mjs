import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { treeRssKiB } from './process.mjs';

const page = `<!doctype html><meta charset="utf-8"><title>ELMA-002 measured playback</title>
<style>body{margin:24px;background:#15171b;color:#eee;font:16px system-ui}video{width:960px;max-width:95vw;background:black}pre{white-space:pre-wrap}</style>
<h1>ELMA-002 · cached FFmpeg preview</h1><video id="video" controls preload="auto" src="/media.mp4"></video><pre id="result">Measurement in progress</pre>
<script>
window.benchmark = async () => {
 const v=document.querySelector('video');
 const event=(name,action,timeout=15000)=>new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{cleanup();reject(Error(name+' timed out'))},timeout);
   const done=()=>{cleanup();resolve()}; const fail=()=>{cleanup();reject(Error(v.error?.message||'media error'))};
   function cleanup(){clearTimeout(timer);v.removeEventListener(name,done);v.removeEventListener('error',fail)}
   v.addEventListener(name,done,{once:true});v.addEventListener('error',fail,{once:true});action?.();
 });
 if(v.readyState<2)await event('loadeddata');
 const seeks=[];
 for(const t of [.2,4.7,1.5,3.8,.5,2.5,4,1,3,.1]){
   const begin=performance.now();await event('seeked',()=>v.currentTime=t);
   seeks.push({target:t,actual:v.currentTime,ms:performance.now()-begin});
 }
 await event('seeked',()=>v.currentTime=0);
 const qualityBefore=v.getVideoPlaybackQuality();let callbacks=0,waiting=0;const intervals=[];let previous;
 let active=true;const frame=(now,meta)=>{if(!active)return;callbacks++;if(previous!==undefined)intervals.push(now-previous);previous=now;v.requestVideoFrameCallback(frame)};
 v.requestVideoFrameCallback(frame);v.addEventListener('waiting',()=>waiting++);
 const begin=performance.now();await event('ended',()=>v.play().catch(e=>{throw e}),20000);active=false;
 const wallMs=performance.now()-begin;const q=v.getVideoPlaybackQuality();
 const result={userAgent:navigator.userAgent,canPlayH264:v.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
   duration:v.duration,width:v.videoWidth,height:v.videoHeight,seeks,wallMs,callbacks,waiting,
   decodedFrames:q.totalVideoFrames-qualityBefore.totalVideoFrames,droppedFrames:q.droppedVideoFrames-qualityBefore.droppedVideoFrames,
   meanCallbackFps:intervals.length/(intervals.reduce((a,b)=>a+b,0)/1000),maxCallbackGapMs:Math.max(...intervals),
   audioMuted:v.muted,audioVolume:v.volume};
 document.querySelector('#result').textContent=JSON.stringify(result,null,2);
 await event('seeked',()=>v.currentTime=1);
 return result;
};</script>`;

export async function playback({ binary, media, output, headed = false, noSandbox = false, softwareVideo = false }) {
  if (!existsSync(binary)) throw new Error(`Chromium not found: ${binary}`);
  const server = createServer((req, res) => {
    if (req.url !== '/media.mp4') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page); return; }
    const size = statSync(media).size;
    const match = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? +match[1] : 0, end = match?.[2] ? Math.min(+match[2], size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
    res.writeHead(match ? 206 : 200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1, ...(match ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
    const stream = createReadStream(media, { start, end });
    stream.pipe(res); res.once('close', () => stream.destroy());
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const profile = join(output, `chromium-profile-${Date.now()}`); mkdirSync(profile, { recursive: true });
  const url = `http://127.0.0.1:${server.address().port}`;
  const args = [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required', '--window-size=1280,1000',
    ...(!headed ? ['--headless=new'] : []), ...(softwareVideo ? ['--disable-gpu', '--disable-accelerated-video-decode'] : []), ...(noSandbox ? ['--no-sandbox'] : []), 'about:blank'];
  const begin = performance.now();
  const browser = spawn(binary, args, { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '', peakTreeRssKiB = treeRssKiB(), socket;
  browser.stderr.on('data', b => { stderr = (stderr + b).slice(-128 * 1024); });
  const sample = setInterval(() => { peakTreeRssKiB = Math.max(peakTreeRssKiB, treeRssKiB()); }, 50);
  let browserError;
  browser.once('error', error => { browserError = error; });
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    const deadline = Date.now() + 20000;
    while (!existsSync(portFile)) {
      if (browserError || browser.exitCode !== null || Date.now() > deadline) throw new Error(`Chromium launch failed: ${browserError?.message ?? stderr}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = targets.find(t => t.type === 'page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let id = 0; const pending = new Map(); let onLoad = () => {};
    socket.addEventListener('message', event => {
      const msg = JSON.parse(event.data); if (msg.method === 'Page.loadEventFired') onLoad(); const waiter = pending.get(msg.id);
      if (waiter) { pending.delete(msg.id); clearTimeout(waiter.timer); msg.error ? waiter.reject(Error(msg.error.message)) : waiter.resolve(msg.result); }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const requestId = ++id;
      const timer = setTimeout(() => { pending.delete(requestId); reject(Error(`CDP timeout: ${method}`)); }, 45000);
      pending.set(requestId, { resolve, reject, timer }); socket.send(JSON.stringify({ id: requestId, method, params }));
    });
    await send('Page.enable');
    const loaded = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Page load timed out')), 15000);
      onLoad = () => { clearTimeout(timer); resolve(); };
    });
    await send('Page.navigate', { url });
    await loaded;
    const startupMs = performance.now() - begin;
    const response = await send('Runtime.evaluate', { expression: 'window.benchmark()', awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    const result = response.result.value;
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(output, 'playback.png'), Buffer.from(shot.data, 'base64'));
    return { ...result, binary, headed, noSandbox, softwareVideo, startupMs, peakTreeRssKiB,
      screenshot: 'playback.png', stderrLog: 'chromium.stderr.log' };
  } finally {
    clearInterval(sample); socket?.close();
    try { process.kill(-browser.pid, 'SIGTERM'); } catch {}
    await new Promise(resolve => { if (browser.exitCode !== null) resolve(); else { browser.once('close', resolve); setTimeout(() => { try { process.kill(-browser.pid, 'SIGKILL'); } catch {} resolve(); }, 2000).unref(); } });
    writeFileSync(join(output, 'chromium.stderr.log'), stderr);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
}
