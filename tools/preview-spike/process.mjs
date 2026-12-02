import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

// Sum resident pages for the harness and its descendants. Shared pages can be
// counted more than once; sampling can miss sub-50ms peaks. GNU time also records
// each child's kernel high-water RSS, CPU and exit status independently.
export function treeRssKiB(root = process.pid) {
  const table = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const status = readFileSync(`/proc/${name}/status`, 'utf8');
      table.push({ pid: +name, parent: +(status.match(/^PPid:\s+(\d+)/m)?.[1] ?? 0),
        rss: +(status.match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0) });
    } catch { /* process exited between enumeration and read */ }
  }
  const included = new Set([root]);
  for (let size = -1; size !== included.size;) {
    size = included.size;
    for (const item of table) if (included.has(item.parent)) included.add(item.pid);
  }
  return table.filter(item => included.has(item.pid)).reduce((sum, item) => sum + item.rss, 0);
}

export async function run(binary, args, { logs, name, timeoutMs = 180000, cancelMs } = {}) {
  mkdirSync(logs, { recursive: true });
  const start = performance.now();
  const metricsPath = join(logs, `${name}.time.json`);
  const child = spawn('/usr/bin/time', ['-f', '{"maxRssKiB":%M,"userSeconds":%U,"systemSeconds":%S}',
    '-o', metricsPath, binary, ...args], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = Buffer.alloc(0), stderr = '', peakRssKiB = treeRssKiB(), cancelled = false;
  child.stdout.on('data', chunk => {
    stdout = Buffer.concat([stdout, chunk]);
    if (stdout.length > 32 * 1024 * 1024) terminate();
  });
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-256 * 1024); });
  const terminate = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch {} };
  const sample = setInterval(() => { peakRssKiB = Math.max(peakRssKiB, treeRssKiB()); }, 50);
  const timeout = setTimeout(terminate, timeoutMs);
  const cancel = cancelMs === undefined ? null : setTimeout(() => { cancelled = true; terminate(); }, cancelMs);
  const force = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, timeoutMs + 2000);
  let exit;
  try { exit = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal })); }); }
  finally { clearInterval(sample); clearTimeout(timeout); clearTimeout(force); if (cancel) clearTimeout(cancel); }
  const ms = performance.now() - start;
  writeFileSync(join(logs, `${name}.stderr.log`), stderr);
  writeFileSync(join(logs, `${name}.command.json`), JSON.stringify({ binary, args }, null, 2));
  let resource = {};
  try { resource = JSON.parse(readFileSync(metricsPath, 'utf8').trim().split('\n').at(-1)); } catch {}
  const result = { name, ms, peakRssKiB, ...resource, ...exit, cancelled, stdout, stderr };
  if (exit.code !== 0 && !cancelled) throw Object.assign(new Error(`${name} failed: ${stderr.slice(-3000)}`), { result });
  return result;
}

export const summary = results => {
  const sorted = results.map(r => r.ms).sort((a, b) => a - b);
  return { samples: sorted.length, p50Ms: sorted[Math.ceil(sorted.length * .5) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], maxMs: sorted.at(-1),
    peakTreeRssKiB: Math.max(...results.map(r => r.peakRssKiB)),
    peakChildRssKiB: Math.max(...results.map(r => r.maxRssKiB ?? 0)),
    cpuSeconds: results.reduce((sum, r) => sum + (r.userSeconds ?? 0) + (r.systemSeconds ?? 0), 0) };
};
export const measurement = ({ stdout, stderr, ...result }) => result;
