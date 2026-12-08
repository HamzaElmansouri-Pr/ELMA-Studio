import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GenerationQueue } from '../../src/main/generation/queue.ts';
import { ManimEngine } from '../../src/main/generation/manim.ts';
import { MapcastEngine } from '../../src/main/generation/mapcast.ts';
import { HistoricalEngine } from '../../src/main/generation/historical.ts';
import { AnimationSceneSchema } from '../../src/shared/animation-studio.ts';
import { MapSceneSchema } from '../../src/shared/geographic.ts';
import { HistoricalSceneSchema } from '../../src/shared/historical.ts';

const run = promisify(execFile);
const root = resolve('.desktop-test/documentary-acceptance');
const media = join(root, 'media');
await rm(media, { recursive: true, force: true });
await mkdir(media, { recursive: true });

const queue = new GenerationQueue({
  manim: new ManimEngine(() => media),
  mapcast: new MapcastEngine(() => media),
  historical: new HistoricalEngine(() => media),
}, () => media);

async function render(request: unknown, label: string) {
  const job = queue.enqueue(request);
  const done = await new Promise<ReturnType<GenerationQueue['status']>['jobs'][number]>((resolve, reject) => {
    const timer = setInterval(() => {
      const entry = queue.status().jobs[0];
      if (entry.status === 'succeeded') { clearInterval(timer); resolve(entry); }
      else if (entry.status === 'failed' || entry.status === 'cancelled') { clearInterval(timer); reject(new Error(`${label}: ${entry.error ?? entry.status}`)); }
    }, 500);
  });
  console.log(label, JSON.stringify({ path: done.output!.path, frames: done.output!.frames, seconds: done.output!.durationSeconds, bytes: done.output!.bytes }));
  return done;
}

// A deterministic sepia archival still. Generated locally; no third-party photograph is used.
const portrait = join(media, 'archival-portrait.png');
await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=1920x1080:c0=0x2b2118:c1=0x8a7355:x0=0:y0=0:x1=1920:y1=1080:d=1',
  '-vf', 'format=gray,noise=alls=18:allf=t+u,format=rgb24,colorchannelmixer=rr=1.12:gg=1.0:bb=0.78,vignette=PI/5', '-frames:v', '1', portrait]);
console.log('still', JSON.stringify(await stat(portrait).then(s => ({ bytes: s.size }))));

// Original narration and score synthesized locally with the installed FFmpeg filters.
const narration = join(media, 'narration.wav');
await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
  "flite=text='In nineteen thirty two a survey party left the coast and climbed toward the ridge above the valley. They carried glass plates, a theodolite, and a written order to record everything they saw. The photographs they brought back describe a landscape that no existing map had shown. For three weeks the party worked the northern slope, measuring elevations and noting the line of the old caravan route. Their field books record dust, thin water, and a cold that arrived before sunset. The plates themselves are fragile. Each one holds a single exposure, and each exposure fixes a moment that cannot be repeated. When the archive received the collection, the negatives were cleaned, catalogued, and stored away from light. What survives is incomplete. Several plates are cracked, and a few are missing entirely. The sequence of events they document can still be reconstructed, but only in part. This programme follows that reconstruction. It begins with the survey itself, then turns to the geography the party crossed, and finally to the measurements that turned a landscape into a diagram. Where the record is silent, the narration says so. Where the record speaks, the plates are shown without alteration. The camera moves across them slowly, because the evidence deserves to be read rather than hurried. What follows is an account of a survey, and of the archive that kept it.':voice=slt",
  '-ar', '48000', '-ac', '1', narration]);
const music = join(media, 'score.wav');
await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=95',
  '-f', 'lavfi', '-i', 'sine=frequency=277.18:sample_rate=48000:duration=95',
  '-f', 'lavfi', '-i', 'sine=frequency=329.63:sample_rate=48000:duration=95',
  '-filter_complex', '[0:a][1:a][2:a]amix=inputs=3:normalize=1,tremolo=f=0.15:d=0.4,volume=0.5[a]', '-map', '[a]', '-ac', '2', music]);
console.log('audio', JSON.stringify({ narration: (await stat(narration)).size, music: (await stat(music)).size }));

const geographic = await render({
  engineId: 'mapcast', text: 'Survey region',
  parameters: { preset: 'historical-paper-map', scene: MapSceneSchema.parse({ highlights: [{ country: 'MAR', label: 'Survey region' }], duration: 24, fps: 30, camera: 'push-in' }), previewAt: null },
}, 'geographic');

const manim = await render({
  engineId: 'manim', text: 'Elevation profile',
  parameters: { template: 'math-graph', scene: AnimationSceneSchema.parse({ title: 'Elevation profile', duration: 18, fps: 30, expression: '0.4*x^2', domain: [-3, 3] }) },
}, 'manim');

const historical = await render({
  engineId: 'historical', text: 'Archival plate',
  parameters: {
    preset: 'archival-push-in',
    source: portrait,
    scene: HistoricalSceneSchema.parse({ mode: 'motion', aspect: '16:9', duration: 20, fps: 30, background: 'crop',
      camera: { startZoom: 1.05, endZoom: 1.35, startFocus: { x: 0.45, y: 0.5 }, endFocus: { x: 0.55, y: 0.48 }, easing: 'ease-in-out' } }),
  },
}, 'historical');

await queue.dispose();
await writeFile(join(root, 'fixtures.json'), JSON.stringify({
  portrait, narration, music,
  geographic: geographic.output, manim: manim.output, historical: historical.output,
  provenance: { geographic: geographic.provenance, manim: manim.provenance, historical: historical.provenance },
}, null, 2));
console.log('FIXTURES READY', root);
