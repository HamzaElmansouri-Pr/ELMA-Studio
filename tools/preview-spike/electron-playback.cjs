// ELMA-002-FIX only: one temporary Electron window; reuse already-rendered media.
// Run with Electron 45.6.0, not the host Node binary. No footage is generated.
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync, mkdirSync, existsSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');

const args = process.argv.slice(2);
const option = (key, fallback) => args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const media = resolve(option('--media', '.preview-spike/baseline-segment-5.mp4'));
const output = resolve(option('--output', '.preview-spike/electron-fix'));
const runs = Number(option('--runs', '3'));
if (!existsSync(media) || !Number.isInteger(runs) || runs < 1 || runs > 10) throw Error('Existing --media and 1..10 --runs required');
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
const softwareVideo = args.includes('--software-video');
if (softwareVideo) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-accelerated-video-decode');
}

async function measure(mediaUrl) {
  document.body.innerHTML = '<h1>ELMA-002-FIX · Electron cached preview</h1><video controls width="960"></video><pre>Measuring the existing five-second file…</pre>';
  const video = document.querySelector('video');
  const frames = [], events = [], marks = [];
  let playingStarted = false, active = true, callbackId;
  const snapshot = label => {
    const q = video.getVideoPlaybackQuality();
    const result = { label, now: performance.now(), currentTime: video.currentTime,
      decodedFrames: video.webkitDecodedFrameCount ?? null,
      webkitDroppedFrames: video.webkitDroppedFrameCount ?? null,
      qualityTotalFrames: q.totalVideoFrames, qualityDroppedFrames: q.droppedVideoFrames,
      corruptedFrames: q.corruptedVideoFrames ?? null, readyState: video.readyState,
      audioDecodedBytes: video.webkitAudioDecodedByteCount ?? null };
    marks.push(result); return result;
  };
  const frame = (now, meta) => {
    if (!active) return;
    frames.push({ now, mediaTime: meta.mediaTime, presentedFrames: meta.presentedFrames,
      presentationTime: meta.presentationTime, expectedDisplayTime: meta.expectedDisplayTime,
      processingDuration: meta.processingDuration, width: meta.width, height: meta.height });
    callbackId = video.requestVideoFrameCallback(frame);
  };
  for (const type of ['loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough', 'play', 'playing',
    'waiting', 'stalled', 'pause', 'ended', 'error', 'seeking', 'seeked']) {
    video.addEventListener(type, () => {
      events.push({ type, now: performance.now(), mediaTime: video.currentTime,
        afterPlaying: playingStarted, paused: video.paused, ended: video.ended, readyState: video.readyState });
      if (type === 'playing') playingStarted = true;
      if (['loadedmetadata', 'loadeddata', 'canplaythrough', 'playing', 'ended'].includes(type)) snapshot(type);
    });
  }
  const event = (name, action) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { clean(); reject(Error(`${name} timed out`)); }, 20000);
    const done = () => { clean(); resolve(); };
    const fail = () => { clean(); reject(Error(video.error?.message ?? 'media error')); };
    function clean() { clearTimeout(timer); video.removeEventListener(name, done); video.removeEventListener('error', fail); }
    video.addEventListener(name, done, { once: true }); video.addEventListener('error', fail, { once: true }); action?.();
  });
  video.preload = 'auto'; video.muted = false; video.volume = 1;
  const beforeLoad = snapshot('before-load');
  callbackId = video.requestVideoFrameCallback(frame);
  await event('canplaythrough', () => { video.src = mediaUrl; video.load(); });
  const beforePlay = snapshot('before-play');
  const start = performance.now();
  let playError;
  await event('ended', () => { video.play().catch(error => { playError = error.message; video.dispatchEvent(new Event('error')); }); });
  const wallMs = performance.now() - start;
  // Allow a final composition callback to arrive before ending observation.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const afterEnded = snapshot('after-ended'); active = false; video.cancelVideoFrameCallback(callbackId);
  const result = { duration: video.duration, width: video.videoWidth, height: video.videoHeight,
    ended: video.ended, wallMs, playError, muted: video.muted, volume: video.volume,
    beforeLoad, beforePlay, afterEnded, marks, events, frames,
    audioTrackCount: video.audioTracks?.length ?? null, error: video.error?.message ?? null };
  document.querySelector('pre').textContent = JSON.stringify({ ...result, frames: `${frames.length} timestamp records`, events: events.map(e => e.type) }, null, 2);
  return result;
}

function analyze(result) {
  const { frames, beforeLoad: before, afterEnded: after } = result;
  const gaps = frames.slice(1).map((frame, i) => ({
    callbackMs: frame.now - frames[i].now,
    mediaSeconds: frame.mediaTime - frames[i].mediaTime,
    submittedDelta: frame.presentedFrames - frames[i].presentedFrames,
    submissionMs: frame.presentationTime - frames[i].presentationTime,
  }));
  const callbackSkippedNotifications = gaps.reduce((n, gap) => n + Math.max(0, gap.submittedDelta - 1), 0);
  const first = frames[0], last = frames.at(-1);
  const duringPlayback = result.events.filter(e => e.afterPlaying && !e.ended);
  const decodedFrames = after.decodedFrames === null ? null : after.decodedFrames - before.decodedFrames;
  const droppedFrames = after.qualityDroppedFrames - before.qualityDroppedFrames;
  const stalled = duringPlayback.filter(e => e.type === 'waiting' || e.type === 'stalled');
  return { decodedFrames, qualityTotalFrames: after.qualityTotalFrames - before.qualityTotalFrames,
    droppedFrames, webkitDroppedFrames: after.webkitDroppedFrames,
    callbackCount: frames.length, callbackSkippedNotifications,
    firstMediaTime: first?.mediaTime, lastMediaTime: last?.mediaTime,
    firstPresentedFrames: first?.presentedFrames, lastPresentedFrames: last?.presentedFrames,
    callbackHz: first && last ? (frames.length - 1) * 1000 / (last.now - first.now) : null,
    submittedFrameRate: first && last ? (last.presentedFrames - first.presentedFrames) / (last.mediaTime - first.mediaTime) : null,
    maxCallbackGapMs: Math.max(0, ...gaps.map(g => g.callbackMs)),
    maxMediaGapSeconds: Math.max(0, ...gaps.map(g => g.mediaSeconds)),
    playbackWaitingEvents: stalled.filter(e => e.type === 'waiting').length,
    playbackStalledEvents: stalled.filter(e => e.type === 'stalled').length,
    startupWaitingEvents: result.events.filter(e => !e.afterPlaying && e.type === 'waiting').length,
    audioDecodedBytes: after.audioDecodedBytes,
    completed: result.ended && result.error === null && !result.playError,
    passed: result.ended && !result.playError && result.error === null && decodedFrames === 150 &&
      droppedFrames === 0 && after.webkitDroppedFrames === 0 && stalled.length === 0,
  };
}

let window;
const report = { timestamp: new Date().toISOString(), versions: process.versions,
  mediaSha256: createHash('sha256').update(readFileSync(media)).digest('hex'), softwareVideo,
  sandbox: true, trials: [], audioEvents: [], memorySamples: [], errors: [] };
const save = () => writeFileSync(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n');
app.on('window-all-closed', () => app.quit());
app.whenReady().then(async () => {
  const { treeRssKiB } = await import('./process.mjs');
  const html = join(output, 'window.html');
  writeFileSync(html, '<!doctype html><meta charset="utf-8"><title>ELMA-002-FIX Electron playback</title><style>body{background:#15171b;color:white;font:16px system-ui;margin:20px}video{max-width:95vw}pre{white-space:pre-wrap}</style>');
  window = new BrowserWindow({ width: 1200, height: 950, show: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('audio-state-changed', (_event, state) => report.audioEvents.push({ now: performance.now(), ...state }));
  window.webContents.on('render-process-gone', (_event, details) => report.errors.push(details));
  window.webContents.on('media-started-playing', () => report.audioEvents.push({ now: performance.now(), type: 'media-started-playing' }));
  const sampler = setInterval(() => {
    report.memorySamples.push({ now: performance.now(), treeRssKiB: treeRssKiB(),
      audible: window.webContents.isCurrentlyAudible(), muted: window.webContents.isAudioMuted(),
      processes: app.getAppMetrics().map(p => ({ pid: p.pid, type: p.type, memory: p.memory })) });
  }, 100);
  const watchdog = setTimeout(() => { report.errors.push({ message: '60-second test watchdog' }); save(); app.exit(1); }, 60000);
  try {
    await window.loadFile(html); window.show(); window.focus();
    for (let index = 0; index < runs; index++) {
      const begin = performance.now();
      const raw = await window.webContents.executeJavaScript(`(${measure.toString()})(${JSON.stringify(pathToFileURL(media).href)})`, true);
      const end = performance.now();
      const analysis = analyze(raw);
      analysis.nativeAudibleSamples = report.memorySamples.filter(s => s.now >= begin && s.now <= end && s.audible).length;
      analysis.passed = analysis.passed && analysis.nativeAudibleSamples > 0 && !raw.muted && raw.volume > 0;
      report.trials.push({ index, analysis, raw }); save();
      console.log(JSON.stringify({ trial: index + 1, ...analysis }));
    }
    report.peakTreeRssKiB = Math.max(...report.memorySamples.map(s => s.treeRssKiB));
    report.passed = report.errors.length === 0 && report.trials.every(t => t.analysis.passed) && report.peakTreeRssKiB <= 4 * 1024 * 1024;
    writeFileSync(join(output, 'window.png'), (await window.webContents.capturePage()).toPNG());
    console.log(JSON.stringify({ passed: report.passed, electron: process.versions.electron, peakTreeRssKiB: report.peakTreeRssKiB }));
  } catch (error) { report.errors.push({ message: error.message }); report.passed = false; console.error(error); }
  finally { clearInterval(sampler); clearTimeout(watchdog); save(); app.exit(report.passed ? 0 : 2); }
}).catch(error => { report.errors.push({ message: error.message }); save(); console.error(error); app.exit(1); });
