import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { buildElectron } from './build.mjs';

await buildElectron();
const server = await createServer();
await server.listen();
const require = createRequire(import.meta.url);
const env = { ...process.env, ELMA_DEV_URL: new URL(server.resolvedUrls.local[0]).origin };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(require('electron'), ['.', ...process.argv.slice(2)], { stdio: 'inherit', env });
async function stop(code = 0) { await server.close(); process.exitCode = code; }
child.on('error', async error => { console.error(error); await stop(1); });
child.on('exit', code => stop(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal); server.close(); });
console.log(`ELMA Studio development window · ${env.ELMA_DEV_URL}`);
