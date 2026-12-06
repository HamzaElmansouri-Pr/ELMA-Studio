import {TextStyleSchema} from '../shared/text.ts';
import {TranscriptSchema} from '../shared/transcript.ts';
import {ShortProjectSchema} from '../shared/shorts.ts';
import {AnimatedPropertySchema,sliceAnimation} from '../shared/animation.ts';
import { MediaAssetSchema } from '../shared/media.ts';
import { validateRelink } from './relink.ts';
import { z } from 'zod';
import { parseProject, ProjectError } from '../shared/project.ts';
import type { Project } from '../shared/project.ts';
import { TimeSchema, add, subtract, compare, zero, frameTime, framesFloor } from '../shared/time.ts';
import { TransformSchema, GainSchema, VideoInSchema } from '../shared/timeline.ts';
import type { Clip, Timeline } from '../shared/timeline.ts';
const uuid = z.uuid();
export const OperationSchema = z.discriminatedUnion('type', [
  z.strictObject({type:z.literal('addTextClips'),trackId:uuid.optional(),cues:z.array(z.strictObject({start:TimeSchema,duration:TimeSchema,text:TextStyleSchema})).min(1).max(512)}),
  z.strictObject({type:z.literal('addTranscript'),transcript:TranscriptSchema}),
  z.strictObject({type:z.literal('updateTranscriptSegment'),transcriptId:uuid,segmentId:uuid,text:z.string().max(4000).optional(),start:TimeSchema.optional(),duration:TimeSchema.optional()}),
  z.strictObject({type:z.literal('deleteTranscript'),transcriptId:uuid}),
  z.strictObject({type:z.literal('saveShort'),short:ShortProjectSchema}),
  z.strictObject({type:z.literal('deleteShort'),shortId:uuid}),
  z.strictObject({type:z.literal('setClipEnabled'),clipId:uuid,enabled:z.boolean()}),
  z.strictObject({type:z.literal('updateText'),clipId:uuid,text:TextStyleSchema}),
  z.strictObject({ type: z.literal('relinkAsset'), assetId: uuid, replacement: MediaAssetSchema }),
  z.strictObject({ type: z.literal('addMarker'), name: z.string().trim().min(1).max(160), position: TimeSchema, notes: z.string().max(1000).optional() }),
  z.strictObject({ type: z.literal('updateMarker'), markerId: uuid, name: z.string().trim().min(1).max(160), notes: z.string().max(1000) }),
  z.strictObject({ type: z.literal('moveMarker'), markerId: uuid, position: TimeSchema }),
  z.strictObject({ type: z.literal('deleteMarker'), markerId: uuid }),
  z.strictObject({ type: z.literal('addTrack'), kind: z.enum(['video', 'audio']), name: z.string().trim().min(1).max(160) }),
  z.strictObject({ type: z.literal('renameTrack'), trackId: uuid, name: z.string().trim().min(1).max(160) }),
  z.strictObject({ type: z.literal('removeTrack'), trackId: uuid }),
  z.strictObject({ type: z.literal('reorderTracks'), trackIds: z.array(uuid).max(32) }),
  z.strictObject({type:z.literal('setKeyframe'),clipId:uuid,property:AnimatedPropertySchema,frame:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),value:z.number().finite(),interpolation:z.enum(['linear','constant'])}),
  z.strictObject({type:z.literal('deleteKeyframe'),clipId:uuid,property:AnimatedPropertySchema,frame:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}),
  z.strictObject({type:z.literal('clearKeyframes'),clipId:uuid}),
  z.strictObject({type:z.literal('setVideoTransitions'),clipId:uuid,videoIn:VideoInSchema.optional(),videoOut:TimeSchema.optional()}),
  z.strictObject({ type: z.literal('setTransform'), clipId: uuid, transform: TransformSchema, opacity: z.number().finite().min(0).max(1) }),
  z.strictObject({ type: z.literal('setGain'), clipId: uuid, gainDb: GainSchema }),
  z.strictObject({ type: z.literal('setFades'), clipId: uuid, fadeIn: TimeSchema, fadeOut: TimeSchema }),
  z.strictObject({ type: z.literal('addClip'), assetId: uuid, trackKind: z.enum(['video', 'audio']), trackId: uuid.optional(), audioTrackId: uuid.optional(), start: TimeSchema, sourceIn: TimeSchema.optional(), duration: TimeSchema.optional() }),
  z.strictObject({ type: z.literal('moveClips'), clipId: uuid, start: TimeSchema, destinations: z.record(uuid, uuid).optional() }),
  z.strictObject({ type: z.literal('trimClip'), clipId: uuid, start: TimeSchema, sourceIn: TimeSchema, duration: TimeSchema }),
  z.strictObject({ type: z.literal('splitClips'), clipId: uuid, at: TimeSchema }),
  z.strictObject({ type: z.literal('deleteClips'), clipId: uuid }),
  z.strictObject({ type: z.literal('unlinkClips'), clipId: uuid }),
  z.strictObject({ type: z.literal('setTrackEnabled'), trackKind: z.enum(['video', 'audio']), trackId: uuid.optional(), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('setTrackLocked'), trackKind: z.enum(['video', 'audio']), trackId: uuid.optional(), locked: z.boolean() }),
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
  if (operation.type === 'addClip' || operation.type === 'setTrackEnabled' || operation.type === 'setTrackLocked') ensureTracks(timeline, allocate);
  const destination = (kind: 'video' | 'audio', id?: string) => {
    const candidates = timeline.trackIds.map(id => timeline.tracks[id]).filter(t => t.kind === kind);
    if (!id && candidates.length !== 1) fail('AMBIGUOUS_TRACK', 'Choose an explicit destination track.');
    const track = id ? timeline.tracks[id] : candidates[0];
    if (!track || track.kind !== kind) fail('INCOMPATIBLE_TRACK', 'Choose an existing compatible track.');
    return track;
  };
  const unlocked = (id: string) => {
    const track = timeline.tracks[id]; if (!track) fail('MISSING_TRACK', 'Track does not exist.');
    if (track.locked) fail('TRACK_LOCKED', 'Unlock the track before editing it.'); return track;
  };
  if(operation.type==='addTextClips'){
    let trackId=operation.trackId;
    if(!trackId){trackId=allocate();timeline.trackIds.push(trackId);timeline.tracks[trackId]={id:trackId,name:'Titles / subtitles',kind:'video',enabled:true,locked:false,gainDb:0};}
    const track=unlocked(trackId);if(track.kind!=='video')fail('INCOMPATIBLE_TRACK','Text requires a video track.');
    for(const cue of operation.cues){const id=allocate();timeline.clips[id]={id,trackId,label:cue.text.content.slice(0,80),enabled:true,start:cue.start,sourceIn:zero,duration:cue.duration,source:{kind:'text',text:cue.text}};}
  } else if (operation.type === 'addTranscript') {
    if (!project.mediaAssets[operation.transcript.assetId]) fail('MISSING_ASSET', 'Transcript must reference an existing media asset.');
    (project.transcripts ??= {})[operation.transcript.id] = operation.transcript;
  } else if (operation.type === 'updateTranscriptSegment') {
    const transcript = project.transcripts?.[operation.transcriptId]; if (!transcript) fail('MISSING_TRANSCRIPT', 'Select an existing transcript.');
    const segment = transcript.segments.find(s => s.id === operation.segmentId); if (!segment) fail('MISSING_SEGMENT', 'Select an existing transcript segment.');
    if (operation.text !== undefined) segment.text = operation.text;
    if (operation.start !== undefined) segment.start = operation.start;
    if (operation.duration !== undefined) segment.duration = operation.duration;
    if (compare(segment.duration, zero) <= 0) fail('INVALID_SEGMENT', 'Segment duration must be positive.');
  } else if (operation.type === 'deleteTranscript') {
    if (!project.transcripts?.[operation.transcriptId]) fail('MISSING_TRANSCRIPT', 'Select an existing transcript.');
    delete project.transcripts[operation.transcriptId];
  } else if (operation.type === 'saveShort') {
    if (!project.timelines[operation.short.timelineId]) fail('MISSING_TIMELINE', 'Short must reference an existing timeline.');
    if (operation.short.transcriptId && !project.transcripts?.[operation.short.transcriptId]) fail('MISSING_TRANSCRIPT', 'Short must reference an existing transcript.');
    (project.shorts ??= {})[operation.short.id] = operation.short;
  } else if (operation.type === 'deleteShort') {
    if (!project.shorts?.[operation.shortId]) fail('MISSING_SHORT', 'Select an existing Short.');
    delete project.shorts[operation.shortId];
  } else if (operation.type === 'relinkAsset') {
    validateRelink(project, operation.assetId, operation.replacement);
    project.mediaAssets[operation.assetId] = operation.replacement;
  } else if (operation.type === 'addMarker') {
    const id = allocate(); (timeline.markers ??= {})[id] = { id, name: operation.name, position: operation.position, ...(operation.notes !== undefined ? { notes: operation.notes } : {}) };
  } else if (operation.type === 'updateMarker' || operation.type === 'moveMarker' || operation.type === 'deleteMarker') {
    const marker = timeline.markers?.[operation.markerId]; if (!marker) fail('MISSING_MARKER', 'Select an existing marker.');
    if (operation.type === 'deleteMarker') delete timeline.markers![marker.id];
    else if (operation.type === 'moveMarker') marker.position = operation.position;
    else { marker.name = operation.name; marker.notes = operation.notes; }
  } else if (operation.type === 'addTrack') {
    const id = allocate(); timeline.trackIds.push(id); timeline.tracks[id] = { id, kind: operation.kind, name: operation.name, enabled: true, locked: false, gainDb: 0 };
  } else if (operation.type === 'renameTrack') unlocked(operation.trackId).name = operation.name;
  else if (operation.type === 'removeTrack') {
    unlocked(operation.trackId);
    if (Object.values(timeline.clips).some(c => c.trackId === operation.trackId)) fail('TRACK_NOT_EMPTY', 'Remove clips before deleting a track.');
    delete timeline.tracks[operation.trackId]; timeline.trackIds = timeline.trackIds.filter(id => id !== operation.trackId);
  } else if (operation.type === 'reorderTracks') {
    if (operation.trackIds.length !== timeline.trackIds.length || new Set(operation.trackIds).size !== timeline.trackIds.length || operation.trackIds.some(id => !timeline.tracks[id])) fail('INVALID_ORDER', 'Track order must contain every track once.');
    if (timeline.trackIds.some((id, i) => timeline.tracks[id].locked && operation.trackIds[i] !== id)) fail('TRACK_LOCKED', 'Unlock displaced tracks before reordering.');
    timeline.trackIds = operation.trackIds;
  } else if (operation.type === 'setTrackEnabled' || operation.type === 'setTrackLocked') {
    const track = destination(operation.trackKind, operation.trackId);
    if (operation.type === 'setTrackLocked') track.locked = operation.locked;
    else { if (track.locked) fail('TRACK_LOCKED', 'Unlock the track before changing its enabled state.'); track.enabled = operation.enabled; }
  } else if (operation.type === 'addClip') {
    const asset = project.mediaAssets[operation.assetId];
    if (!asset || asset.availability.status !== 'online') fail('UNAVAILABLE_ASSET', 'Import or restore an available asset before inserting it.');
    if ((asset.kind === 'audio') !== (operation.trackKind === 'audio')) fail('INCOMPATIBLE_TRACK', 'Drop video/images on video and audio-only assets on audio.');
    destination(operation.trackKind, operation.trackId);
    if (operation.audioTrackId && asset.kind !== 'video') fail('INCOMPATIBLE_TRACK', 'Only linked video insertion accepts an audio destination.');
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
      const track = destination(stream.kind, stream.kind === operation.trackKind ? operation.trackId : operation.audioTrackId);
      if (track.locked) fail('TRACK_LOCKED', 'Unlock the destination tracks before inserting media.');
      const id = allocate(); timeline.clips[id] = { id, trackId: track.id, label: asset.label, enabled: true, ...(linkGroupId ? { linkGroupId } : {}),
        start: operation.start, sourceIn, duration, source: { kind: 'media', assetId: asset.id, streamIndex: stream.index } };
    }
  } else {
    const clips = group(timeline, operation.clipId);
    if(operation.type==='setClipEnabled')timeline.clips[operation.clipId].enabled=operation.enabled;
    else if(operation.type==='updateText'){const clip=timeline.clips[operation.clipId];if(clip.source.kind!=='text')fail('INCOMPATIBLE_PROPERTIES','Select a text clip.');clip.source.text=operation.text;clip.label=operation.text.content.slice(0,80);}
    else if (operation.type === 'moveClips') {
      const delta = subtract(operation.start, timeline.clips[operation.clipId].start);
      for (const [id, trackId] of Object.entries(operation.destinations ?? {})) {
        const clip = clips.find(c => c.id === id); if (!clip) fail('INVALID_DESTINATION', 'Track mapping must reference the edited linked group.');
        const track = unlocked(trackId);
        if (track.kind !== timeline.tracks[clip.trackId].kind) fail('INCOMPATIBLE_TRACK', 'Clips can move only to tracks of the same kind.');
        clip.trackId = track.id;
      }
      for (const clip of clips) clip.start = add(clip.start, delta);
    } else if (operation.type === 'trimClip') {
      const original = timeline.clips[operation.clipId];
      // A trim preserves the source-to-timeline mapping; moving is a separate operation.
      if (original.source.kind==='media'&&compare(subtract(operation.start, original.start), subtract(operation.sourceIn, original.sourceIn))) fail('INVALID_TRIM', 'Trim start and source in-point must change by the same amount.');
      for (const clip of clips) { if(clip.keyframes)clip.keyframes=sliceAnimation(clip.keyframes,Number(framesFloor(subtract(operation.start,clip.start),project.settings.fps)),Number(framesFloor(add(subtract(operation.start,clip.start),operation.duration),project.settings.fps))); clip.start = operation.start; clip.sourceIn = clip.source.kind==='text'?zero:operation.sourceIn; clip.duration = operation.duration; }
    } else if(operation.type==='setKeyframe'||operation.type==='deleteKeyframe'||operation.type==='clearKeyframes'){
      const clip=timeline.clips[operation.clipId];if(timeline.tracks[clip.trackId].kind!=='video')fail('INCOMPATIBLE_PROPERTIES','Keyframes require a video clip.');
      if(operation.type==='clearKeyframes')delete clip.keyframes;else{const keys=(clip.keyframes??={})[operation.property]??[];const next=keys.filter(k=>k.frame!==operation.frame);if(operation.type==='setKeyframe')next.push({frame:operation.frame,value:operation.value,interpolation:operation.interpolation});clip.keyframes[operation.property]=next.sort((a,b)=>a.frame-b.frame);}
    } else if(operation.type==='setVideoTransitions'){
      const clip=timeline.clips[operation.clipId];if(timeline.tracks[clip.trackId].kind!=='video')fail('INCOMPATIBLE_PROPERTIES','Video transitions require a video clip.');
      if(operation.videoIn)clip.videoIn=operation.videoIn;else delete clip.videoIn;
      if(operation.videoOut)clip.videoOut=operation.videoOut;else delete clip.videoOut;
    } else if (operation.type === 'setTransform') {
      const clip = timeline.clips[operation.clipId]; if (timeline.tracks[clip.trackId].kind !== 'video') fail('INCOMPATIBLE_PROPERTIES', 'Transform and opacity require a video clip.');
      clip.transform = operation.transform; clip.opacity = operation.opacity;
    } else if (operation.type === 'setGain' || operation.type === 'setFades') {
      const clip = timeline.clips[operation.clipId]; if (timeline.tracks[clip.trackId].kind !== 'audio') fail('INCOMPATIBLE_PROPERTIES', 'Gain and fades require an audio clip.');
      if (operation.type === 'setGain') clip.gainDb = operation.gainDb;
      else { clip.fadeIn = operation.fadeIn; clip.fadeOut = operation.fadeOut; }
    } else if (operation.type === 'splitClips') {
      if(Object.values(timeline.clips).some(c=>c.videoIn?.kind==='dissolve'&&clips.some(p=>p.id===(c.videoIn as {fromClipId:string}).fromClipId)))fail('TRANSITION_SPLIT','Remove a referring dissolve before splitting its outgoing clip.');
      const groupId = clips.length === 2 ? allocate() : undefined;
      for (const clip of clips) {
        const left = subtract(operation.at, clip.start);
        if (compare(left, zero) <= 0 || compare(left, clip.duration) >= 0) fail('INVALID_SPLIT', 'Place the playhead strictly inside the clip.');
        const right = subtract(clip.duration, left);
        if(compare(clip.videoIn?.duration??zero,left)>0||compare(clip.videoOut??zero,right)>0)fail('TRANSITION_SPLIT','Split outside existing video transitions, or reset them first.');
        if (compare(clip.fadeIn ?? zero, left) > 0 || compare(clip.fadeOut ?? zero, right) > 0) fail('FADE_SPLIT', 'Split outside existing fades, or reset fades first.');
        const id = allocate(); timeline.clips[id] = { ...clip, id, start: operation.at, sourceIn: clip.source.kind==='text'?zero:add(clip.sourceIn, left), duration: subtract(clip.duration, left), ...(groupId ? { linkGroupId: groupId } : {}), ...(clip.fadeIn !== undefined ? { fadeIn: zero } : {}) };
        if(clip.keyframes){timeline.clips[id].keyframes=sliceAnimation(clip.keyframes,Number(framesFloor(left,project.settings.fps)),Number(framesFloor(clip.duration,project.settings.fps)));clip.keyframes=sliceAnimation(clip.keyframes,0,Number(framesFloor(left,project.settings.fps)));}
        delete timeline.clips[id].videoIn;delete clip.videoOut;
        if (clip.fadeOut !== undefined) clip.fadeOut = zero;
        clip.duration = left;
      }
    } else if (operation.type === 'deleteClips') for (const clip of clips) delete timeline.clips[clip.id];
    else if (operation.type === 'unlinkClips') for (const clip of clips) delete clip.linkGroupId;
  }
  return parseProject(project);
}
