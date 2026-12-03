import { z } from 'zod';
import { parseProject, ProjectError } from '../shared/project.ts';
import type { Project } from '../shared/project.ts';
import { TimeSchema, add, subtract, compare, zero, frameTime, framesFloor } from '../shared/time.ts';
import type { Clip, Timeline } from '../shared/timeline.ts';
const uuid = z.uuid();
export const OperationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('addClip'), assetId: uuid, trackKind: z.enum(['video', 'audio']), start: TimeSchema, sourceIn: TimeSchema.optional(), duration: TimeSchema.optional() }),
  z.strictObject({ type: z.literal('moveClips'), clipId: uuid, start: TimeSchema }),
  z.strictObject({ type: z.literal('trimClip'), clipId: uuid, start: TimeSchema, sourceIn: TimeSchema, duration: TimeSchema }),
  z.strictObject({ type: z.literal('splitClips'), clipId: uuid, at: TimeSchema }),
  z.strictObject({ type: z.literal('deleteClips'), clipId: uuid }),
  z.strictObject({ type: z.literal('unlinkClips'), clipId: uuid }),
  z.strictObject({ type: z.literal('setTrackEnabled'), trackKind: z.enum(['video', 'audio']), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('setTrackLocked'), trackKind: z.enum(['video', 'audio']), locked: z.boolean() }),
]);
export type Operation = z.infer<typeof OperationSchema>;
export const CommandSchema = z.strictObject({ id: uuid, projectId: uuid, expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), origin: z.enum(['ui', 'ai']), intent: z.string().min(1).max(255), operation: OperationSchema });
export type EditingCommand = z.infer<typeof CommandSchema>;
function fail(code: string, message: string): never { throw new ProjectError(code, message); }
function ensureTracks(timeline: Timeline, allocate: () => string) {
  if (timeline.trackIds.length) return;
  for (const kind of ['video', 'audio'] as const) {
    const id = allocate(); timeline.trackIds.push(id);
    timeline.tracks[id] = { id, name: kind === 'video' ? 'Video 1' : 'Audio 1', kind, enabled: true, locked: false, gainDb: 0 };
  }
}
function group(timeline: Timeline, id: string): Clip[] {
  const clip = timeline.clips[id]; if (!clip) fail('MISSING_CLIP', 'Select an existing clip.');
  const clips = clip.linkGroupId ? Object.values(timeline.clips).filter(c => c.linkGroupId === clip.linkGroupId) : [clip];
  if (clips.some(c => timeline.tracks[c.trackId].locked)) fail('TRACK_LOCKED', 'Unlock every affected track before editing linked clips.');
  return clips;
}
// A pure dry-run plan: all mutations stay on a cloned snapshot until final validation succeeds.
export function planCommand(input: Project, value: unknown, allocate = () => crypto.randomUUID()): Project {
  const command = CommandSchema.parse(value), project = parseProject(input);
  if (command.projectId !== project.id || command.expectedRevision !== project.revision) fail('STALE_REVISION', 'Command targets an older project revision.');
  const timeline = project.timelines[project.activeTimelineId], operation = command.operation;
  ensureTracks(timeline, allocate);
  if (operation.type === 'setTrackEnabled' || operation.type === 'setTrackLocked') {
    const track = Object.values(timeline.tracks).find(t => t.kind === operation.trackKind)!;
    if (operation.type === 'setTrackLocked') track.locked = operation.locked;
    else { if (track.locked) fail('TRACK_LOCKED', 'Unlock the track before changing its enabled state.'); track.enabled = operation.enabled; }
  } else if (operation.type === 'addClip') {
    const asset = project.mediaAssets[operation.assetId];
    if (!asset || asset.availability.status !== 'online') fail('UNAVAILABLE_ASSET', 'Import or restore an available asset before inserting it.');
    if ((asset.kind === 'audio') !== (operation.trackKind === 'audio')) fail('INCOMPATIBLE_TRACK', 'Drop video/images on video and audio-only assets on audio.');
    const selected = asset.kind === 'audio' ? asset.streams.filter(s => s.kind === 'audio').slice(0, 1) :
      [asset.streams.find(s => s.kind === 'video' && !s.attachedPicture)!, ...(asset.kind === 'video' ? asset.streams.filter(s => s.kind === 'audio').slice(0, 1) : [])];
    const sourceIn = operation.sourceIn ?? zero;
    const bounds = selected.map(s => s.duration ?? asset.duration).filter(b => b !== null);
    let duration = operation.duration;
    if (!duration) {
      if (asset.kind === 'image') duration = frameTime(BigInt(project.settings.fps.numerator) * 5n / BigInt(project.settings.fps.denominator), project.settings.fps);
      else {
        if (!bounds.length) fail('UNKNOWN_DURATION', 'The source duration must be known before insertion.');
        const bound = bounds.reduce((a, b) => compare(a, b) < 0 ? a : b);
        duration = frameTime(framesFloor(subtract(bound, sourceIn), project.settings.fps), project.settings.fps);
      }
    }
    const linkGroupId = selected.length === 2 ? allocate() : undefined;
    for (const stream of selected) {
      const track = Object.values(timeline.tracks).find(t => t.kind === stream.kind)!;
      if (track.locked) fail('TRACK_LOCKED', 'Unlock the destination tracks before inserting media.');
      const id = allocate(); timeline.clips[id] = { id, trackId: track.id, label: asset.label, enabled: true, ...(linkGroupId ? { linkGroupId } : {}),
        start: operation.start, sourceIn, duration, source: { kind: 'media', assetId: asset.id, streamIndex: stream.index } };
    }
  } else {
    const clips = group(timeline, operation.clipId);
    if (operation.type === 'moveClips') {
      const delta = subtract(operation.start, timeline.clips[operation.clipId].start);
      for (const clip of clips) clip.start = add(clip.start, delta);
    } else if (operation.type === 'trimClip') {
      const original = timeline.clips[operation.clipId];
      // A trim preserves the source-to-timeline mapping; moving is a separate operation.
      if (compare(subtract(operation.start, original.start), subtract(operation.sourceIn, original.sourceIn))) fail('INVALID_TRIM', 'Trim start and source in-point must change by the same amount.');
      for (const clip of clips) { clip.start = operation.start; clip.sourceIn = operation.sourceIn; clip.duration = operation.duration; }
    } else if (operation.type === 'splitClips') {
      const groupId = clips.length === 2 ? allocate() : undefined;
      for (const clip of clips) {
        const left = subtract(operation.at, clip.start);
        if (compare(left, zero) <= 0 || compare(left, clip.duration) >= 0) fail('INVALID_SPLIT', 'Place the playhead strictly inside the clip.');
        const id = allocate(); timeline.clips[id] = { ...clip, id, start: operation.at, sourceIn: add(clip.sourceIn, left), duration: subtract(clip.duration, left), ...(groupId ? { linkGroupId: groupId } : {}) };
        clip.duration = left;
      }
    } else if (operation.type === 'deleteClips') for (const clip of clips) delete timeline.clips[clip.id];
    else if (operation.type === 'unlinkClips') for (const clip of clips) delete clip.linkGroupId;
  }
  return parseProject(project);
}
