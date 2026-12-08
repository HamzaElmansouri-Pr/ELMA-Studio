import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
for (const phase of ['create', 'reopen', 'shorts']) {
  await new Promise((resolve, reject) => {
    const env = { ...process.env, ELMA_DOC_PHASE: phase };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELMA_DEV_URL;
    const child = spawn(require('electron'), ['scripts/documentary-acceptance/driver.cjs', '--software-video'], { env, stdio: 'inherit' });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error('Documentary GUI timed out')); }, 2400000);
    child.once('error', reject);
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(Error(`Documentary ${phase} failed: ${code}`)); });
  });
}
