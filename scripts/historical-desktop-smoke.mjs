import { promisify } from 'node:util';
import { spawn, execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const require = createRequire(import.meta.url), electron = require('electron');
const output = '.desktop-test', media = join(output, 'historical-media'), photo = join(media, 'photo.png');
await mkdir(media, { recursive: true });
await rm(join(output, 'historical.elma.json'), { force: true });
await rm(join(output, 'profile', 'generated'), { recursive: true, force: true });
// A synthetic archival-style still: a sepia gradient with a test pattern so framing is visible.
await promisify(execFile)('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=2400x3000:duration=1:rate=1',
  '-vf', 'format=gray,colorchannelmixer=rr=0.62:gg=0.48:bb=0.30', '-frames:v', '1', photo]);

for (const phase of ['create', 'reopen']) {
  if (phase === 'reopen') await rm(photo, { force: true });
  await new Promise((resolve, reject) => {
    const env = { ...process.env, ELMA_TEST_PHASE: phase };
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELMA_DEV_URL;
    const child = spawn(electron, ['scripts/historical-desktop.cjs', '--software-video'], { env, stdio: 'inherit' });
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(Error('Historical GUI timed out: ' + phase)); }, 300000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', code => { clearTimeout(timeout); code === 0 ? resolve() : reject(Error(`Historical GUI ${phase} failed: ${code}`)); });
  });
}

const created = JSON.parse(await readFile(join(output, 'historical-create.json'), 'utf8'));
const reopened = JSON.parse(await readFile(join(output, 'historical-reopen.json'), 'utf8'));
// Decode the first and last frame of the accepted render so the output can be inspected visually.
for (const [name, index] of [['first', 0], ['last', created.output.frames - 1]]) {
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-y', '-i', created.output.path, '-vf', `select=eq(n\\,${index})`, '-frames:v', '1', join(output, `historical-frame-${name}.png`)]);
}
await writeFile(join(output, 'historical-gui.json'), JSON.stringify({ pass: true, electron: process.versions.electron, create: created, reopen: reopened }, null, 2));
console.log('HISTORICAL GUI PASS: create and reopen');
