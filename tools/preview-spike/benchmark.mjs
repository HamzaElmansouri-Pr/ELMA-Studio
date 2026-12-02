import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, statSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import assert from 'node:assert/strict';
import { plan, sampleTimes, timeline } from './render-plan.mjs';
import { measurement, run, summary } from './process.mjs';
import { playback } from './playback.mjs';

if (+process.versions.node.split('.')[0] < 22) throw new Error('Use Node >=22.23.5; see tools/preview-spike/README.md');
const options = process.argv.slice(2);
const value = (name, fallback) => options.includes(name) ? options[options.indexOf(name) + 1] : fallback;
const output = resolve(value('--output', '.preview-spike'));
const chromium = value('--chromium', process.env.CHROMIUM_PATH);
const fixtures = join(output, 'fixtures'), logs = join(output, 'logs');
mkdirSync(fixtures, { recursive: true }); mkdirSync(logs, { recursive: true });
const reportPath = join(output, 'results.json');
const report = { timestamp: new Date().toISOString(), sourceRevision: 'ELMA-001 0648ef3165d4d85584bca7e38a7c04a3827b63cf',
  environment: { node: process.version, platform: process.platform, release: os.release(),
    cpu: os.cpus()[0].model, logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem(),
    freeMemoryBytes: os.freemem(), os: readFileSync('/etc/os-release', 'utf8'),
    gpuDeviceAvailable: existsSync('/dev/dri'), chromium },
  commands: [], tests: [], baseline: {}, optimization: null, playback: null, limitations: [] };
const save = () => writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
const log = text => { console.log(text); save(); };
const cleanResult = result => { const item = measurement(result); report.commands.push(item); save(); return result; };
const command = async (binary, args, name, extra = {}) => cleanResult(await run(binary, args, { logs, name, ...extra }));
const ffmpeg = (args, name, extra) => command('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-filter_complex_threads', '1', ...args], name, extra);
const probe = async (file, name) => JSON.parse((await command('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], name)).stdout.toString());
const test = async (name, action) => {
  try { const details = await action(); report.tests.push({ name, status: 'PASS', details }); log(`PASS ${name}`); }
  catch (error) { report.tests.push({ name, status: 'FAIL', error: error.message }); log(`FAIL ${name}: ${error.message}`); }
};
async function render(config, name, extra = {}) {
  const result = plan({ fixtures, ...config });
  writeFileSync(join(logs, `${name}.plan.json`), JSON.stringify(result, null, 2));
  return command('ffmpeg', result.args, name, extra);
}
async function fixture(file, args) {
  // Always regenerate: a prior interrupted run must not masquerade as a valid fixture.
  log(`Generating ${file}`);
  await ffmpeg([...args, join(fixtures, file)], `fixture-${file}`);
}
async function main() {
  if (options.includes('--playback-only') || options.includes('--assess-only')) {
    Object.assign(report, JSON.parse(readFileSync(reportPath, 'utf8')));
    if (!report.selected || !report.sync || !report.frameComparisons) throw new Error('A completed render/check run is required before --playback-only');
    return finish({ reusePlayback: options.includes('--assess-only') });
  }
  for (const binary of ['ffmpeg', 'ffprobe']) report.environment[binary] = (await command(binary, ['-version'], `version-${binary}`)).stdout.toString();
  report.environment.filters = (await command('ffmpeg', ['-hide_banner', '-filters'], 'capability-filters')).stdout.toString();
  report.environment.encoders = (await command('ffmpeg', ['-hide_banner', '-encoders'], 'capability-encoders')).stdout.toString();
  report.environment.accelerators = (await command('ffmpeg', ['-hide_banner', '-hwaccels'], 'capability-accelerators')).stdout.toString();
  for (const name of ['scale', 'overlay', 'fps', 'concat', 'fade', 'afade', 'amix', 'drawtext', 'ssim']) {
    assert.ok(new RegExp(` ${name}\\s`).test(report.environment.filters), `Missing filter ${name}`);
  }
  assert.match(report.environment.encoders, /libx264/); assert.match(report.environment.encoders, /\baac\b/);
  const videoCodec = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-threads', '2', '-pix_fmt', 'yuv420p', '-g', '30', '-an'];
  await fixture('base.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=12', '-vf',
    "drawbox=x=40:y=40:w=160:h=100:color=black:t=fill,drawbox=x=40:y=40:w=160:h=100:color=white:t=fill:enable='lt(mod(t+1.5,2),0.0333333)',drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='ELMA synthetic %{n}':x=500:y=930:fontsize=42:fontcolor=white:box=1:boxcolor=black", ...videoCodec]);
  await fixture('overlay.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=12', ...videoCodec]);
  await fixture('badge.mp4', ['-f', 'lavfi', '-i', 'smptebars=size=320x180:rate=30:duration=12', ...videoCodec]);
  for (const [file, frequency] of [['voice.wav', 220], ['music.wav', 440], ['effects.wav', 880]]) {
    await fixture(file, ['-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000:duration=12`, '-c:a', 'pcm_s16le']);
  }
  await fixture('sync.wav', ['-f', 'lavfi', '-i', "aevalsrc=if(lt(mod(t+1.5\\,2)\\,0.02)\\,0.9*sin(2*PI*1000*t)\\,0):s=48000:d=12", '-c:a', 'pcm_s16le']);
  report.fixtures = Object.fromEntries(readdirSync(fixtures).filter(f => !f.includes('proxy')).map(f => [f, {
    bytes: statSync(join(fixtures, f)).size, sha256: createHash('sha256').update(readFileSync(join(fixtures, f))).digest('hex') }]));
  report.timeline = timeline;
  await test('synthetic source metadata', async () => {
    const p = await probe(join(fixtures, 'base.mp4'), 'probe-base');
    assert.equal(p.streams[0].width, 1920); assert.equal(p.streams[0].r_frame_rate, '30/1');
    return { duration: p.format.duration, video: p.streams[0].codec_name };
  });
  const cold = await render({ start: 0, duration: 1 / 30, still: true, output: join(output, 'cold.png') }, 'cold-still');
  report.coldStill = measurement(cold); log(`Cold still: ${cold.ms.toFixed(1)}ms (new process; OS caches uncontrolled)`);
  async function series(optimized) {
    const prefix = optimized ? 'optimized' : 'baseline'; const stills = [], segments = [];
    await render({ start: 2, duration: 1 / 30, still: true, optimized, output: join(output, 'warm.png') }, `${prefix}-warmup`);
    for (const [index, start] of sampleTimes.entries()) {
      const result = await render({ start, duration: 1 / 30, still: true, optimized,
        output: join(output, `${prefix}-still-${index}.png`) }, `${prefix}-still-${index}`);
      stills.push(measurement(result)); log(`${prefix} still ${index + 1}/10: ${result.ms.toFixed(1)}ms`);
    }
    for (const [index, start] of sampleTimes.entries()) {
      const result = await render({ start, duration: 5, optimized,
        output: join(output, `${prefix}-segment-${index}.mp4`) }, `${prefix}-segment-${index}`);
      segments.push(measurement(result)); log(`${prefix} segment ${index + 1}/10: ${result.ms.toFixed(1)}ms`);
    }
    return { stills, segments, stillSummary: summary(stills), segmentSummary: summary(segments) };
  }
  report.baseline = await series(false); save();
  let selected = 'baseline';
  if (report.baseline.stillSummary.p95Ms > 1000 || report.baseline.segmentSummary.maxMs > 5000 ||
      report.baseline.segmentSummary.peakTreeRssKiB > 4 * 1024 * 1024) {
    log('One focused optimization pass: 720p base proxy + scale layers before composition. Same codec/preset/CRF and sample ranges.');
    const proxy = await ffmpeg(['-threads', '1', '-i', join(fixtures, 'base.mp4'), '-vf', 'scale=1280:720', ...videoCodec, join(fixtures, 'base-proxy.mp4')], 'generate-proxy');
    report.proxyGeneration = measurement(proxy);
    report.optimization = await series(true); selected = 'optimized'; save();
  }
  report.selected = selected;
  const chosen = selected === 'optimized' ? report.optimization : report.baseline;
  report.performance = { stillPass: chosen.stillSummary.p95Ms <= 1000,
    segmentPass: chosen.segmentSummary.maxMs <= 5000,
    renderMemoryPass: Math.max(chosen.stillSummary.peakTreeRssKiB, chosen.segmentSummary.peakTreeRssKiB) <= 4 * 1024 * 1024 };
  // Cached hits are filesystem validation/lookups, deliberately not called fresh renders.
  const hits = [];
  for (let i = 0; i < 10; i++) { const start = performance.now(); assert.ok(statSync(join(output, `${selected}-segment-${i}.mp4`)).size > 0); hits.push(performance.now() - start); }
  report.cache = { coldMisses: 10, warmHits: hits.length, warmHitRate: 1, lookupMs: hits,
    note: 'Explicit generated-file lookup, not a production invalidation cache; fresh generation measurements are all misses.' };
  await test('720p five-second composite metadata', async () => {
    const p = await probe(join(output, `${selected}-segment-5.mp4`), 'probe-segment');
    const v = p.streams.find(s => s.codec_type === 'video'), a = p.streams.find(s => s.codec_type === 'audio');
    assert.equal(v.height, 720); assert.equal(v.r_frame_rate, '30/1'); assert.equal(+v.nb_frames, 150);
    assert.equal(a.sample_rate, '48000'); assert.ok(Math.abs(+p.format.duration - 5) < 1 / 30);
    return { duration: p.format.duration, frames: v.nb_frames, audio: a.codec_name };
  });
  await test('missing source fails before render', () => {
    assert.throws(() => plan({ fixtures: join(output, 'does-not-exist'), output: 'unused.mp4' }), /Missing source/);
  });
  await test('audio-only media probe and mix', async () => {
    const p = await probe(join(fixtures, 'voice.wav'), 'probe-audio-only'); assert.ok(p.streams.every(s => s.codec_type === 'audio'));
    const target = join(output, 'audio-only.wav');
    await ffmpeg(['-i', join(fixtures, 'voice.wav'), '-i', join(fixtures, 'music.wav'), '-filter_complex', '[0:a][1:a]amix=inputs=2:normalize=0[a]', '-map', '[a]', '-t', '1', target], 'audio-only-mix');
    const mixed = await probe(target, 'probe-audio-mix'); assert.equal(+mixed.format.duration, 1);
    return { sourceHasVideo: false, mixedSeconds: mixed.format.duration };
  });
  await test('render cancellation and partial cleanup', async () => {
    const partial = join(output, 'cancelled.partial.mp4');
    const result = await render({ start: 0, duration: 60, output: partial, height: 1080 }, 'cancel-render', { cancelMs: 300 });
    assert.ok(result.cancelled && (result.code !== 0 || result.signal));
    if (existsSync(partial)) unlinkSync(partial); assert.ok(!existsSync(partial));
    return measurement(result);
  });
  await test('VFR timestamps normalize to CFR', async () => {
    const src = join(output, 'vfr.mp4'), dst = join(output, 'vfr-cfr.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-vf', "select='not(eq(mod(n,3),0))'", '-fps_mode', 'vfr', ...videoCodec, src], 'vfr-generate');
    const frames = JSON.parse((await command('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', src], 'vfr-timestamps')).stdout.toString()).frames;
    const times = frames.map(f => +f.best_effort_timestamp_time), deltas = new Set(times.slice(1).map((t, i) => (t - times[i]).toFixed(3)));
    assert.ok(deltas.size > 1);
    await ffmpeg(['-i', src, '-vf', 'fps=30', ...videoCodec, dst], 'vfr-normalize');
    const p = await probe(dst, 'vfr-probe'); assert.equal(p.streams[0].avg_frame_rate, '30/1');
    return { inputDeltaSeconds: [...deltas], outputFps: p.streams[0].avg_frame_rate, outputFrames: p.streams[0].nb_frames,
      limitation: 'Normalization smoke test, not complete VFR source/proxy interval-map verification.' };
  });
  await test('30000/1001 rational frame count and trim', async () => {
    const src = join(output, 'ntsc.mp4'), dst = join(output, 'ntsc-trim.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30000/1001', '-frames:v', '90', ...videoCodec, src], 'ntsc-generate');
    await ffmpeg(['-i', src, '-vf', 'trim=start_frame=30:end_frame=60,setpts=PTS-STARTPTS', '-r', '30000/1001', ...videoCodec, dst], 'ntsc-trim');
    const p = await probe(dst, 'ntsc-probe'); assert.equal(p.streams[0].avg_frame_rate, '30000/1001'); assert.equal(+p.streams[0].nb_frames, 30);
    assert.ok(Math.abs(+p.streams[0].duration - 1.001) < .001);
    return { fps: p.streams[0].avg_frame_rate, frames: p.streams[0].nb_frames, duration: p.streams[0].duration };
  });
  log('Rendering 60-second 1080p reference output from original media.');
  report.finalRender = measurement(await render({ start: 0, duration: 60, height: 1080, output: join(output, 'final.mp4') }, 'final-1080', { timeoutMs: 300000 })); save();
  await test('selected preview frames agree with final output', async () => {
    const comparisons = [];
    for (const index of [1, 4, 7]) {
      const target = join(output, `final-frame-${index}.png`);
      await ffmpeg(['-ss', String(sampleTimes[index]), '-i', join(output, 'final.mp4'), '-vf', 'scale=1280:720', '-frames:v', '1', '-threads', '1', target], `final-frame-${index}`);
      const check = await ffmpeg(['-i', target, '-i', join(output, `${selected}-still-${index}.png`), '-filter_complex', '[0:v][1:v]ssim', '-f', 'null', '-'], `compare-${index}`);
      const ssim = +(check.stderr.match(/All:([\d.]+)/)?.[1] ?? 0); comparisons.push({ time: sampleTimes[index], ssim });
    }
    report.frameComparisons = comparisons; assert.ok(comparisons.every(c => c.ssim >= .95)); return comparisons;
  });
  await test('visual flash/audio pulse sync in reference and preview', async () => {
    const results = [];
    for (const [name, file] of [['final', join(output, 'final.mp4')], ['preview', join(output, `${selected}-segment-0.mp4`)]]) {
      const video = await ffmpeg(['-i', file, '-t', '5', '-vf', `scale=1920:1080,crop=100:60:60:60,scale=1:1:flags=area,format=gray`, '-an', '-f', 'rawvideo', '-'], `sync-video-${name}`);
      const audio = await ffmpeg(['-i', file, '-t', '5', '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], `sync-audio-${name}`);
      const flashes = [...video.stdout].map((v, i) => ({ v, t: i / 30 })).filter(x => x.v > 220).map(x => x.t);
      const samples = new Float32Array(audio.stdout.buffer, audio.stdout.byteOffset, audio.stdout.length / 4);
      const pulses = []; let previous = -48000;
      for (let i = 0; i < samples.length; i++) if (Math.abs(samples[i]) > .25 && i - previous > 4800) { pulses.push(i / 48000); previous = i; }
      assert.ok(flashes.length >= 2 && pulses.length >= 2, `No reliable sync signal: ${JSON.stringify({ flashes, pulses })}`);
      const offsets = flashes.map(t => Math.min(...pulses.map(p => Math.abs(p - t))));
      const maxOffsetSeconds = Math.max(...offsets); results.push({ name, flashes, pulses, maxOffsetSeconds });
      assert.ok(maxOffsetSeconds <= 1 / 30, `${name} A/V offset ${maxOffsetSeconds}s`);
    }
    report.sync = results; return results;
  });
  await finish();
}
async function finish({ reusePlayback = false } = {}) {
  delete report.fatal; delete report.failedCommand;
  const selected = report.selected;
  if (!reusePlayback) {
    report.playbackAttempts ??= [];
    for (const prior of report.tests.filter(t => t.name.startsWith('Chromium'))) report.playbackAttempts.push(prior);
    report.tests = report.tests.filter(t => !t.name.startsWith('Chromium'));
  }
  if (chromium && !reusePlayback) {
    await test('Chromium cached preview playback and seeking', async () => {
      report.playback = await playback({ binary: chromium, media: join(output, `${selected}-segment-5.mp4`), output,
        headed: options.includes('--headed'), noSandbox: options.includes('--no-sandbox'), softwareVideo: options.includes('--software-video') });
      const p = report.playback;
      assert.equal(p.width, 1280); assert.equal(p.height, 720); assert.ok(p.decodedFrames >= 145);
      assert.ok(p.droppedFrames <= 1 && p.meanCallbackFps >= 29 && p.meanCallbackFps <= 31 && p.maxCallbackGapMs < 100);
      assert.ok(p.peakTreeRssKiB <= 4 * 1024 * 1024);
      return { ...p, seeks: summary(p.seeks.map(s => ({ ms: s.ms, peakRssKiB: p.peakTreeRssKiB }))) };
    });
  } else if (!reusePlayback) { report.tests.push({ name: 'Chromium playback', status: 'BLOCKED', error: 'Pass --chromium /path/to/chrome or set CHROMIUM_PATH' }); }
  report.limitations.push('Synthetic sources and warm filesystem caches do not model camera-codec complexity or cold disk reads.',
    'RSS samples sum resident/shared pages across this harness and descendants every 50ms; child high-water RSS also recorded. Browser and rendering run sequentially, not simultaneously.',
    'Chromium measurement is not Electron integration certification. Audio samples verify encoded sync; physical display/audio-device latency and audible glitches require separate manual testing.',
    'VFR and fractional-rate tests are standalone smoke tests, not a complete mixed-rate timeline engine. Cache is explicit file reuse, not a product cache implementation.');
  const renderPeak = Math.max(...report.commands.map(r => r.peakRssKiB));
  report.peakTreeRssKiB = Math.max(renderPeak, report.playback?.peakTreeRssKiB ?? 0);
  report.conservativeCombinedPeakKiB = renderPeak + (report.playback?.peakTreeRssKiB ?? 0);
  // Functional playback can succeed without demonstrating the strict sustained
  // 30fps target. Do not turn an approximate 29fps telemetry check into PASS.
  report.performance.cachedPlaybackPass = Boolean(report.playback && report.playback.meanCallbackFps >= 30 && report.playback.droppedFrames === 0 && report.playback.waiting === 0);
  report.performance.combinedMemoryPass = Boolean(report.playback && report.conservativeCombinedPeakKiB <= 4 * 1024 * 1024);
  const bytes = dir => readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isSymbolicLink() ? 0 : entry.isDirectory() ? bytes(join(dir, entry.name)) : statSync(join(dir, entry.name)).size), 0);
  report.diskBytes = bytes(output);
  report.assessment = report.tests.every(t => t.status === 'PASS') && Object.values(report.performance).every(Boolean) ? 'PASS' : 'FAIL';
  save(); log(`ASSESSMENT ${report.assessment}; results: ${reportPath}`);
  process.exitCode = report.assessment === 'PASS' ? 0 : 2;
}
main().catch(error => { report.assessment = 'BLOCKED'; report.fatal = error.message; if (error.result) report.failedCommand = measurement(error.result); save(); console.error(error.stack); process.exitCode = 1; });
