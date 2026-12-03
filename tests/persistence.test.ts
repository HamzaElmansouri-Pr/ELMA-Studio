import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ProjectService } from '../src/main/projects.ts';
import { ProjectRepository } from '../src/main/persistence.ts';
import { defaultSettings, parseProject } from '../src/shared/project.ts';
import { detectFfprobe } from '../src/main/probe.ts';
const input = { name: 'Documentary', settings: { ...defaultSettings, fps: { numerator: 30000, denominator: 1001 } } };
const request = (s: Awaited<ReturnType<ProjectService['create']>>) => ({ sessionId: s.sessionId, expectedRevision: s.project.revision });
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), 'elma-project-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'project.elma.json'), service = new ProjectService();
  let state = await service.create(input); state = await service.save(request(state), async () => file);
  return { dir, file, service, state };
}
test('round-trip preserves UUID, name and rational settings across service restart', async t => {
  const { file, state } = await fixture(t), loaded = await new ProjectService().open(file);
  assert.deepEqual(loaded.project, state.project); assert.equal(loaded.dirty, false);
  assert.notEqual(loaded.sessionId, state.sessionId);
});
test('future schemas and unsupported content are rejected without changing disk or current project', async t => {
  const { dir, file, service, state } = await fixture(t);
  const future = join(dir, 'future.json'), text = JSON.stringify({ ...state.project, schemaVersion: 2 });
  await writeFile(future, text); await assert.rejects(service.open(future), { code: 'FUTURE_SCHEMA' });
  assert.equal(await readFile(future, 'utf8'), text); assert.deepEqual(service.current(), state);
  assert.throws(() => parseProject({ ...state.project, mediaAssets: { unsupported: {} } }), { code: 'INVALID_PROJECT' });
  assert.throws(() => parseProject({ ...state.project, activeTimelineId: 'invalid' }), { code: 'INVALID_PROJECT' });
  assert.equal(parseProject(JSON.parse(await readFile(file, 'utf8'))).id, state.project.id);
});
test('failed save preserves previous valid bytes and backup and leaves dirty revision retryable', async t => {
  const { dir, file, state } = await fixture(t), old = await readFile(file, 'utf8');
  const service = new ProjectService(new ProjectRepository(async () => { throw new Error('Injected write failure'); }));
  let updated = await service.open(file); updated = await service.update({ ...request(updated), changes: { ...input, name: 'Changed' } });
  await assert.rejects(service.save(request(updated), async () => null), /Injected write failure/);
  assert.equal(await readFile(file, 'utf8'), old); assert.equal(await readFile(file + '.bak', 'utf8'), old);
  assert.equal(service.current()?.dirty, true); assert.equal(service.current()?.project.revision, state.project.revision + 1);
  assert.equal((await readdir(dir)).filter(name => name.endsWith('.tmp')).length, 0);
});
test('stale requests and previous sessions cannot overwrite newer revisions', async t => {
  const { file, service, state } = await fixture(t);
  const updated = await service.update({ ...request(state), changes: { ...input, name: 'Newer' } });
  await assert.rejects(service.save(request(state), async () => file), { code: 'STALE_REVISION' });
  await service.save(request(updated), async () => file);
  const next = await service.open(file);
  await assert.rejects(service.update({ ...request(updated), changes: input }), { code: 'STALE_REVISION' });
  assert.equal(next.project.name, 'Newer'); assert.equal(JSON.parse(await readFile(file, 'utf8')).revision, updated.project.revision);
});
test('queued conflicting mutations accept only the first revision', async () => {
  const service = new ProjectService(), state = await service.create(input);
  const results = await Promise.allSettled([1, 2].map(i => service.update({ ...request(state), changes: { ...input, name: `Change ${i}` } })));
  assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].status, 'rejected');
  assert.equal(service.current()?.project.revision, 1);
});
test('external edits are preserved when an open session attempts to save', async t => {
  const { file, service, state } = await fixture(t);
  const external = JSON.stringify({ ...state.project, name: 'External writer', revision: 3 });
  await writeFile(file, external);
  await assert.rejects(service.save(request(state), async () => null), { code: 'FILE_CONFLICT' });
  assert.equal(await readFile(file, 'utf8'), external);
});
test('SIGKILL before atomic replacement leaves previous project and recovery snapshot valid', async t => {
  const { dir, file, state } = await fixture(t), old = await readFile(file, 'utf8');
  const source = `import { ProjectRepository } from ${JSON.stringify(new URL('../src/main/persistence.ts', import.meta.url).href)};
    const repository = new ProjectRepository(async () => { setInterval(() => {}, 1000); process.stdout.write('PRECOMMIT\\n'); await new Promise(() => {}); });
    const loaded = await repository.load(${JSON.stringify(file)});
    await repository.save(${JSON.stringify(file)}, {...loaded.project, revision: 1, name: 'Interrupted'}, loaded.fingerprint);`;
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', source], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { child.kill('SIGKILL'); });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error('Precommit boundary timeout')); }, 10000);
    child.stdout.on('data', chunk => { if (String(chunk).includes('PRECOMMIT')) { clearTimeout(timer); child.kill('SIGKILL'); resolve(); } });
    child.once('error', reject);
    child.stderr.on('data', chunk => process.stderr.write(chunk));
    child.once('exit', (code, signal) => { if (signal !== 'SIGKILL') { clearTimeout(timer); reject(Error(`Child exited before commit boundary: ${code}`)); } });
  });
  await new Promise(resolve => child.once('exit', resolve));
  assert.equal(await readFile(file, 'utf8'), old); assert.equal(await readFile(file + '.bak', 'utf8'), old);
  assert.equal(parseProject(JSON.parse(old)).id, state.project.id);
  assert.ok((await readdir(dir)).some(name => name.endsWith('.tmp'))); // Ignored orphan, never treated as authority.
});
test('FFprobe detects real availability, missing commands and asynchronous timeout', async t => {
  const { dir } = await fixture(t), slow = join(dir, 'slow-probe');
  await writeFile(slow, '#!/bin/sh\nexec sleep 2\n', { mode: 0o700 });
  assert.equal((await detectFfprobe()).available, true);
  assert.equal((await detectFfprobe(join(dir, 'missing'))).available, false);
  let ticked = false; const pending = detectFfprobe(slow, 100); setTimeout(() => { ticked = true; }, 10);
  const result = await pending; assert.equal(result.available, false); assert.match(result.detail, /timed out/); assert.equal(ticked, true);
});
