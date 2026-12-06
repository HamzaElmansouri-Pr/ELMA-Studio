import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { generateFixtures } from './media-fixtures.ts';
import { ProjectService } from '../src/main/projects.ts';
import { defaultSettings, parseProject } from '../src/shared/project.ts';
import type { ProjectSession } from '../src/shared/project.ts';
import { planCommand } from '../src/domain/commands.ts';
import type { Operation } from '../src/domain/commands.ts';
import { frameTime, compare, add, time, zero } from '../src/shared/time.ts';
let directory: string, files: string[];
const fps = { numerator: 30000, denominator: 1001 }, at = (frame: number) => frameTime(frame, fps);
before(async () => { directory = await mkdtemp(join(tmpdir(), 'elma-timeline-')); files = await generateFixtures(directory); });
after(async () => { await rm(directory, { recursive: true, force: true }); });
const request = (s: ProjectSession) => ({ sessionId: s.sessionId, expectedRevision: s.project.revision });
const envelope = (s: ProjectSession, operation: Operation) => ({ sessionId: s.sessionId, command: { id: randomUUID(), projectId: s.project.id, expectedRevision: s.project.revision, origin: 'ui' as const, intent: operation.type, operation } });
const active = (s: ProjectSession) => s.project.timelines[s.project.activeTimelineId];
async function fixture() {
  const service = new ProjectService(); let state = await service.create({ name: 'Timeline', settings: { ...defaultSettings, fps } });
  state = (await service.importMedia(request(state), async () => [files[0], files[4], files[8]])).session;
  const video = Object.values(state.project.mediaAssets).find(a => a.kind === 'video')!, audio = Object.values(state.project.mediaAssets).find(a => a.kind === 'audio')!, image = Object.values(state.project.mediaAssets).find(a => a.kind === 'image')!;
  const edit = async (operation: Operation) => { state = await service.edit(envelope(service.current()!, operation)); return state; };
  return { service, state, video, audio, image, edit };
}
test('legacy empty timelines remain valid and insertion creates stable tracks and synchronized A/V', async () => {
  const { state, video, edit } = await fixture(); assert.equal(active(parseProjectSession(state)).trackIds.length, 0);
  const inserted = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: at(30), duration: at(6) });
  const timeline = active(inserted), clips = Object.values(timeline.clips);
  assert.equal(timeline.trackIds.length, 2); assert.equal(clips.length, 2); assert.equal(clips[0].linkGroupId, clips[1].linkGroupId);
  assert.deepEqual(clips[0].start, at(30)); assert.deepEqual(clips[0].duration, at(6)); assert.equal(inserted.history.undo, 1);
  assert.deepEqual(parseProject(inserted.project), inserted.project);
});
function parseProjectSession(s: ProjectSession) { return { ...s, project: parseProject(s.project) }; }
test('linked move, trim, split and delete are atomic; undo/redo preserve IDs and increment revisions', async () => {
  const { service, video, edit } = await fixture();
  let state = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: at(0), duration: at(8) });
  const id = Object.values(active(state).clips)[0].id;
  state = await edit({ type: 'moveClips', clipId: id, start: at(20) }); assert.ok(Object.values(active(state).clips).every(c => compare(c.start, at(20)) === 0));
  state = await edit({ type: 'trimClip', clipId: id, start: at(21), sourceIn: at(1), duration: at(6) });
  assert.ok(Object.values(active(state).clips).every(c => compare(c.sourceIn, at(1)) === 0 && compare(c.duration, at(6)) === 0));
  state = await edit({ type: 'splitClips', clipId: id, at: at(24) });
  const split = active(state), splitRevision = state.project.revision; assert.equal(Object.keys(split.clips).length, 4);
  const groups = new Set(Object.values(split.clips).map(c => c.linkGroupId)); assert.equal(groups.size, 2);
  state = await service.history(request(state), 'undo'); assert.equal(Object.keys(active(state).clips).length, 2); assert.equal(state.project.revision, splitRevision + 1);
  state = await service.history(request(state), 'redo'); assert.deepEqual(active(state), split); assert.equal(state.project.revision, splitRevision + 2);
  state = await edit({ type: 'deleteClips', clipId: id }); assert.equal(Object.keys(active(state).clips).length, 2);
  state = await service.history(request(state), 'undo'); assert.deepEqual(active(state), split);
});
test('audio and image insertion, explicit unlink and sample-grid audio edits work', async () => {
  const { service, video, audio, image, edit } = await fixture();
  let state = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: at(0), duration: at(6) });
  const id = Object.values(active(state).clips).find(c => active(state).tracks[c.trackId].kind === 'audio')!.id;
  state = await edit({ type: 'unlinkClips', clipId: id }); assert.ok(Object.values(active(state).clips).every(c => !c.linkGroupId));
  state = await edit({ type: 'moveClips', clipId: id, start: time(24001, 48000) });
  assert.deepEqual(active(state).clips[id].start, time(24001, 48000));
  state = await edit({ type: 'addClip', assetId: audio.id, trackKind: 'audio', start: at(60), duration: time(1, 10) });
  state = await edit({ type: 'addClip', assetId: image.id, trackKind: 'video', start: at(60), duration: at(150) });
  assert.equal(Object.keys(active(state).clips).length, 4); assert.equal(service.current()!.history.redo, 0);
});
test('invalid ranges, overlaps, stale revisions, off-grid times and locked linked tracks preserve current state', async () => {
  const { service, video, audio, edit } = await fixture();
  const beforeInsert = service.current()!;
  let state = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: at(0), duration: at(6) });
  const id = Object.values(active(state).clips)[0].id;
  const invalid: Operation[] = [
    { type: 'addClip', assetId: video.id, trackKind: 'video', start: at(3), duration: at(6) },
    { type: 'addClip', assetId: audio.id, trackKind: 'video', start: at(30) },
    { type: 'moveClips', clipId: id, start: at(-1) },
    { type: 'moveClips', clipId: id, start: time(1, 1000) },
    { type: 'trimClip', clipId: id, start: zero, sourceIn: zero, duration: at(1000) },
    { type: 'trimClip', clipId: id, start: at(1), sourceIn: zero, duration: at(3) },
    { type: 'splitClips', clipId: id, at: zero },
  ];
  for (const op of invalid) { await assert.rejects(edit(op)); assert.deepEqual(service.current(), state); }
  await assert.rejects(service.edit(envelope(beforeInsert, { type: 'deleteClips', clipId: id })), { code: 'STALE_REVISION' });
  state = await edit({ type: 'setTrackLocked', trackKind: 'audio', locked: true });
  for (const op of [{ type: 'moveClips', clipId: id, start: at(30) }, { type: 'deleteClips', clipId: id }, { type: 'splitClips', clipId: id, at: at(3) }, { type: 'trimClip', clipId: id, start: zero, sourceIn: zero, duration: at(3) }, { type: 'addClip', assetId: video.id, trackKind: 'video', start: at(30), duration: at(3) }] as Operation[]) {
    await assert.rejects(edit(op), { code: 'TRACK_LOCKED' }); assert.deepEqual(service.current(), state);
  }
  await assert.rejects(service.update({ ...request(state), changes: { name: state.project.name, settings: defaultSettings } }), { code: 'SETTINGS_LOCKED' });
  const malformed = structuredClone(state.project); const malformedSource=Object.values(malformed.timelines[malformed.activeTimelineId].clips)[0].source;assert.equal(malformedSource.kind,'media');if(malformedSource.kind!=='media')throw Error('Expected media');malformedSource.assetId = randomUUID();
  assert.throws(() => parseProject(malformed), { code: 'INVALID_PROJECT' });
});
test('pure plans do not mutate input, rational boundaries do not drift, and half-open adjacent clips are legal', async () => {
  const { state, video, edit } = await fixture(), serialized = JSON.stringify(state.project);
  const cmd = envelope(state, { type: 'addClip', assetId: video.id, trackKind: 'video', start: at(0), duration: at(3) }).command;
  const planned = planCommand(state.project, cmd); assert.equal(JSON.stringify(state.project), serialized); assert.equal(Object.keys(planned.timelines[planned.activeTimelineId].clips).length, 2);
  let current = await edit(cmd.operation); current = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: at(3), duration: at(3) });
  assert.equal(Object.keys(active(current).clips).length, 4);
  let t = zero; for (let i = 0; i < 10000; i++) t = add(t, at(1)); assert.deepEqual(t, at(10000)); assert.deepEqual(at(1), { numerator: '1001', denominator: 30000 });
});
test('save/reopen preserves edits, resets history, retains media and never changes source bytes', async () => {
  const { service, video, edit } = await fixture(), hash = () => readFile(files[0]).then(bytes => createHash('sha256').update(bytes).digest('hex'));
  const before = await hash(); let state = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: at(0), duration: at(6) });
  state = await edit({ type: 'setTrackEnabled', trackKind: 'audio', enabled: false });
  const path = join(directory, 'edited.elma.json'); state = await service.save(request(state), async () => path);
  const reopened = await new ProjectService().open(path); assert.deepEqual(reopened.project, state.project); assert.deepEqual(reopened.history, { undo: 0, redo: 0 }); assert.equal(await hash(), before);
});
test('new edits after undo discard redo and stale undo requests are rejected', async () => {
  const { service, video, edit } = await fixture(); let state = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: zero, duration: at(6) });
  const old = state; state = await service.history(request(state), 'undo');
  await assert.rejects(service.history(request(old), 'redo'), { code: 'STALE_REVISION' });
  state = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: at(30), duration: at(3) });
  assert.equal(state.history.redo, 0); await assert.rejects(service.history(request(state), 'redo'), { code: 'EMPTY_HISTORY' });
});
test('history is bounded to 100 actions and disabled tracks remain editable', async () => {
  const { service, video, edit } = await fixture();
  let state = await edit({ type: 'addClip', assetId: video.id, trackKind: 'video', start: zero, duration: at(6) });
  const id = Object.values(active(state).clips)[0].id;
  state = await edit({ type: 'setTrackEnabled', trackKind: 'audio', enabled: false });
  state = await edit({ type: 'moveClips', clipId: id, start: at(30) });
  assert.ok(Object.values(active(state).clips).every(c => compare(c.start, at(30)) === 0));
  for (let i = 0; i < 105; i++) state = await edit({ type: 'setTrackEnabled', trackKind: 'audio', enabled: i % 2 === 0 });
  assert.equal(state.history.undo, 100);
  state = await service.history(request(state), 'undo'); assert.equal(state.history.undo, 99); assert.equal(state.history.redo, 1);
});
