import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
// Read a pre-existing render. Never install packages or run its source project.
const source=process.env.ELMA_REMOTION_FIXTURE;
if(!source)throw Error('Set ELMA_REMOTION_FIXTURE to an existing locally rendered Remotion MP4. No synthetic substitute or source execution is performed.');
const dir=resolve('.desktop-test/remotion');await mkdir(dir,{recursive:true});
const exec=promisify(execFile),bytes=await readFile(source),hash=createHash('sha256').update(bytes).digest('hex');
await copyFile(source,join(dir,'scene.mp4'));
// Test-only derivatives preserve actual Remotion picture content. Audio and
// compatible/incompatible refresh variants are deterministic FFmpeg fixtures.
await exec('ffmpeg',['-v','error','-y','-i',join(dir,'scene.mp4'),'-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=5','-map','0:v:0','-map','1:a:0','-t','5','-c:v','copy','-c:a','aac','-ac','2',join(dir,'scene-audio.mp4')]);
for(const[name,filters,duration]of [['updated','hue=h=90',5],['short','null',.5],['rate','fps=25',5]])await exec('ffmpeg',['-v','error','-y','-i',join(dir,'scene.mp4'),'-vf',filters,'-t',String(duration),'-c:v','libx264','-threads','1','-pix_fmt','yuv420p',join(dir,name+'.mp4')]);
await exec('ffmpeg',['-v','error','-y','-i',join(dir,'updated.mp4'),'-i',join(dir,'scene-audio.mp4'),'-map','0:v:0','-map','1:a:0','-c','copy',join(dir,'updated-audio.mp4')]);
await exec('ffmpeg',['-v','error','-y','-i',join(dir,'scene.mp4'),'-map','0:v:0','-c','copy','-f','matroska',join(dir,'not-mp4.mp4')]);
await exec('ffmpeg',['-v','error','-y','-i',join(dir,'scene-audio.mp4'),'-map','0:a:0','-c','copy',join(dir,'audio-only.mp4')]);
await exec('ffmpeg',['-v','error','-y','-i',join(dir,'scene.mp4'),'-map','0:v:0','-c','copy','-f','mov',join(dir,'quicktime.mp4')]);
await writeFile(join(dir,'fixture.json'),JSON.stringify({sha256:hash,origin:'Existing local Remotion render; user-selected, not inferred from MP4 metadata',audioVariant:'FFmpeg-added 440 Hz test tone'},null,2));
if(createHash('sha256').update(await readFile(source)).digest('hex')!==hash)throw Error('Original changed');
console.log('Prepared existing render and test derivatives, original unchanged:',hash);
