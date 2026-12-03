import { promisify } from 'node:util';
import { spawn, execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, rm } from 'node:fs/promises';
const require = createRequire(import.meta.url), electron = require('electron');
await mkdir('.desktop-test', { recursive: true });
await rm('.desktop-test/roundtrip.elma.json', { force: true });
await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', `import { generateFixtures } from './tests/media-fixtures.ts'; await generateFixtures('.desktop-test/media');`]);
for (const phase of ['create', 'reopen']) {
  if (phase === 'reopen') await rm('.desktop-test/media/image.png');
  await new Promise((resolve, reject) => {
    const env = { ...process.env, ELMA_TEST_PHASE: phase }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELMA_DEV_URL;
    const child = spawn(electron, ['scripts/desktop-driver.cjs', '--software-video'], { env, stdio: 'inherit' });
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(Error('Desktop smoke timed out')); }, 30000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', code => { clearTimeout(timeout); code === 0 ? resolve() : reject(Error(`Desktop ${phase} failed: ${code}`)); });
  });
}
