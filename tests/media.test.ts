import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, copyFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { generateFixtures } from './media-fixtures.ts';
import { probeMedia } from '../src/main/media.ts';
import { ThumbnailCache } from '../src/main/thumbnails.ts';
import { ProjectService } from '../src/main/projects.ts';
import { ProjectRepository } from '../src/main/persistence.ts';
import { MediaAssetSchema } from '../src/shared/media.ts';
import { defaultSettings } from '../src/shared/project.ts';
let directory: string, fixtures: string[];
before(async () => { directory = await mkdtemp(join(tmpdir(), 'elma-media-')); fixtures = await generateFixtures(directory); });
after(async () => { await rm(directory, { recursive: true, force: true }); });
const request = (s: NonNullable<ReturnType<ProjectService['current']>>) => ({ sessionId: s.sessionId, expectedRevision: s.project.revision });
const digest = async (path: string) => ({ hash: createHash('sha256').update(await readFile(path)).digest('hex'), mtime: (await stat(path)).mtimeMs });
test('all requested containers and image formats produce validated metadata without altering sources', async () => {
  for (const path of fixtures) {
    const before = await digest(path), asset = await probeMedia(path);
    assert.equal(asset.availability.status, 'online'); assert.equal(asset.locator.path, path);
    assert.equal(asset.identity.size, (await stat(path)).size); assert.deepEqual(await digest(path), before);
    if (path.includes('/video.')) {
      assert.equal(asset.kind, 'video'); assert.ok(asset.duration);
      const stream = asset.streams.find(s => s.kind === 'video')!;
      assert.equal(stream.width, 160); assert.equal(stream.height, 90); assert.ok(stream.fps); assert.ok(stream.timeBase);
      if (path.endsWith('.mp4')) { assert.deepEqual(stream.fps, { numerator: 30000, denominator: 1001 }); assert.equal(stream.colorSpace, 'bt709'); }
      if (path.endsWith('.mov')) assert.equal(Math.abs(stream.rotation!), 90);
    } else if (path.includes('/audio.')) {
      assert.equal(asset.kind, 'audio'); const stream = asset.streams.find(s => s.kind === 'audio')!;
      assert.equal(stream.sampleRate, 48000); assert.equal(stream.channels, 2); assert.ok(Number.isInteger(stream.index));
    } else { assert.equal(asset.kind, 'image'); assert.equal(asset.duration, null); }
  }
});
test('detection uses bytes rather than extensions and rejects unsupported/missing files', async () => {
  const renamed = join(directory, 'image.wrong-extension'); await copyFile(fixtures[8], renamed);
  assert.equal((await probeMedia(renamed)).kind, 'image');
  const fake = join(directory, 'fake.mp4'); await writeFile(fake, 'This is not media');
  await assert.rejects(probeMedia(fake), { code: 'UNSUPPORTED_SOURCE' });
  await assert.rejects(probeMedia(join(directory, 'missing.mp4')), { code: 'MISSING_SOURCE' });
  await assert.rejects(probeMedia(join(directory, 'hdr.mp4')), { code: 'UNSUPPORTED_SOURCE' });
  await assert.rejects(probeMedia(directory), { code: 'UNREADABLE_SOURCE' });
  await assert.rejects(probeMedia(fixtures[0], join(directory, 'no-ffprobe')), { code: 'PROBE_UNAVAILABLE' });
  const slow = join(directory, 'slow-probe'); await writeFile(slow, '#!/bin/sh\nexec sleep 2\n', { mode: 0o700 });
  await assert.rejects(probeMedia(fixtures[0], slow, 50), { code: 'PROBE_TIMEOUT' });
});
test('batch import deduplicates canonical unchanged sources, preserves revision checks, and saves/reopens assets', async () => {
  const service = new ProjectService(); let state = await service.create({ name: 'Real sources', settings: defaultSettings });
  const alias = join(directory, 'video-alias.mp4'); await symlink(fixtures[0], alias);
  const initial = state, result = await service.importMedia(request(state), async () => [fixtures[0], fixtures[4], fixtures[8], alias, join(directory, 'missing')]);
  assert.equal(result.imported, 3); assert.equal(result.duplicates, 1); assert.equal(result.issues.length, 1);
  state = result.session; assert.equal(state.project.revision, 1); assert.equal(state.dirty, true);
  await assert.rejects(service.importMedia(request(initial), async () => fixtures), { code: 'STALE_REVISION' });
  const duplicate = await service.importMedia(request(state), async () => [fixtures[0]]);
  assert.equal(duplicate.duplicates, 1); assert.equal(duplicate.session.project.revision, state.project.revision);
  const path = join(directory, 'project.elma.json'); state = await service.save(request(state), async () => path);
  const reopened = await new ProjectService().open(path); assert.deepEqual(reopened.project, state.project); assert.equal(reopened.dirty, false);
});
test('reopen marks missing and replaced sources while preserving metadata, disk and backup safety', async () => {
  const good = join(directory, 'later-missing.png'), bad = join(directory, 'later-replaced.wav');
  await copyFile(fixtures[8], good); await copyFile(fixtures[4], bad);
  const service = new ProjectService(); const created = await service.create({ name: 'Availability', settings: defaultSettings });
  let state = (await service.importMedia(request(created), async () => [good, bad])).session;
  const path = join(directory, 'availability.json'); state = await service.save(request(state), async () => path);
  const original = await readFile(path, 'utf8'); await rm(good); await writeFile(bad, 'Replaced by non-media');
  const reopenedService = new ProjectService(), reopened = await reopenedService.open(path);
  assert.deepEqual(Object.values(reopened.project.mediaAssets).map(a => a.availability.status), ['missing', 'unsupported']);
  assert.equal(reopened.dirty, true); assert.equal(reopened.project.revision, state.project.revision + 1);
  assert.equal(await readFile(path, 'utf8'), original);
  await reopenedService.save(request(reopened), async () => null); assert.equal(await readFile(path + '.bak', 'utf8'), original);
});
test('on-demand thumbnails are real JPEGs, cached, asynchronous and leave sources unchanged', async () => {
  const cache = new ThumbnailCache(join(directory, 'thumbs'));
  for (const file of [fixtures[0], fixtures[8]]) {
    const before = await digest(file), asset = await probeMedia(file);
    let responsive = false; setTimeout(() => { responsive = true; }, 0);
    const image = await cache.get('test-session', asset); assert.equal(responsive, true);
    assert.ok(image?.startsWith('data:image/jpeg;base64,/9j/')); assert.equal(await cache.get('test-session', asset), image);
    assert.deepEqual(await digest(file), before);
  }
  assert.equal(await cache.get('test-session', await probeMedia(fixtures[4])), null);
});

test('invalid asset metadata and oversized saves cannot replace a valid project', async () => {
  const asset = await probeMedia(fixtures[0]);
  assert.equal(MediaAssetSchema.safeParse({ ...asset, identity: { size: -1, mtimeMs: 0 } }).success, false);
  const service = new ProjectService(), state = await service.create({ name: 'Size boundary', settings: defaultSettings });
  const path = join(directory, 'size-limit.json'); await service.save(request(state), async () => path);
  const before = await readFile(path, 'utf8'), repository = new ProjectRepository(), loaded = await repository.load(path);
  const mediaAssets = Object.fromEntries(Array.from({ length: 3000 }, () => { const id = randomUUID(); return [id, { ...asset, id }]; }));
  const oversized = { ...state.project, revision: 1, mediaAssets };
  assert.ok(Buffer.byteLength(JSON.stringify(oversized, null, 2)) > 4 * 1024 * 1024);
  await assert.rejects(repository.save(path, oversized, loaded.fingerprint), { code: 'PROJECT_TOO_LARGE' });
  assert.equal(await readFile(path, 'utf8'), before);
});

test('reimporting a replaced source creates a distinct identity and marks the prior asset unsupported', async () => {
  const path = join(directory, 'replacement.png'); await copyFile(fixtures[8], path);
  const service = new ProjectService(), state = await service.create({ name: 'Replacement', settings: defaultSettings });
  const first = await service.importMedia(request(state), async () => [path]);
  await copyFile(fixtures[9], path);
  const second = await service.importMedia(request(first.session), async () => [path]);
  assert.equal(second.imported, 1); assert.equal(second.duplicates, 0);
  assert.deepEqual(Object.values(second.session.project.mediaAssets).map(a => a.availability.status), ['unsupported', 'online']);
});
