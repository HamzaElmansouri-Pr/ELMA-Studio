import {TextStyleSchema} from './text.ts';
import { AnimationSchema } from './animation.ts';
import { z } from 'zod';
import { TimeSchema, add, aligned, canonical, compare, framesFloor, zero } from './time.ts';
import type { Fps } from './time.ts';
import type { MediaAsset } from './media.ts';
const uuid = z.uuid();
export const VideoInSchema = z.discriminatedUnion('kind', [z.strictObject({kind:z.literal('black'),duration:TimeSchema}), z.strictObject({kind:z.literal('dissolve'),duration:TimeSchema,fromClipId:uuid})]);
export const TrackSchema = z.strictObject({ id: uuid, name: z.string().min(1).max(160), kind: z.enum(['video', 'audio']), locked: z.boolean(), enabled: z.boolean(), gainDb: z.literal(0) });
export const TransformSchema = z.strictObject({ x: z.number().finite().min(-1000000).max(1000000), y: z.number().finite().min(-1000000).max(1000000), scale: z.number().finite().min(0.01).max(100), rotation: z.number().finite().min(-360).max(360) });
export const GainSchema = z.number().finite().min(-60).max(24);
export const ClipSchema = z.strictObject({ id: uuid, trackId: uuid, label: z.string().min(1).max(255), enabled: z.boolean(), linkGroupId: uuid.optional(),
  start: TimeSchema, sourceIn: TimeSchema, duration: TimeSchema,
  keyframes:AnimationSchema.optional(),
  videoIn: VideoInSchema.optional(), videoOut: TimeSchema.optional(),
  transform: TransformSchema.optional(), opacity: z.number().finite().min(0).max(1).optional(),
  gainDb: GainSchema.optional(), fadeIn: TimeSchema.optional(), fadeOut: TimeSchema.optional(),
  source: z.discriminatedUnion('kind',[z.strictObject({ kind: z.literal('media'), assetId: uuid, streamIndex: z.number().int().nonnegative() }),z.strictObject({kind:z.literal('text'),text:TextStyleSchema})]) });
export const MarkerSchema = z.strictObject({ id: uuid, name: z.string().trim().min(1).max(160), notes: z.string().max(1000).optional(), position: TimeSchema });
export type Marker = z.infer<typeof MarkerSchema>;
export const TimelineSchema = z.strictObject({ id: uuid, name: z.string().min(1).max(160), trackIds: z.array(uuid).max(32), tracks: z.record(uuid, TrackSchema), clips: z.record(uuid, ClipSchema), markers: z.record(uuid, MarkerSchema).refine(m => Object.keys(m).length <= 1000, 'At most 1000 markers are supported').optional() });
export type Clip = z.infer<typeof ClipSchema>;
export type Timeline = z.infer<typeof TimelineSchema>;
export type Track = z.infer<typeof TrackSchema>;
export function timelineIssues(project: { settings: { fps: Fps; sampleRate: number }; mediaAssets: Record<string, MediaAsset>; timelines: Record<string, Timeline> }): string[] {
  const issues: string[] = [];
  for (const timeline of Object.values(project.timelines)) {
    const tracks = Object.values(timeline.tracks), clips = Object.values(timeline.clips);
    if (tracks.length !== timeline.trackIds.length || new Set(timeline.trackIds).size !== tracks.length || timeline.trackIds.some(id => !timeline.tracks[id])) issues.push('Track order must reference every track exactly once');
    if (tracks.some(t => tracks.filter(other => other.kind === t.kind).length > 16)) issues.push('At most 16 tracks of each kind are supported');
    for (const [id, track] of Object.entries(timeline.tracks)) if (id !== track.id) issues.push('Track key differs from ID');
    for (const [id, marker] of Object.entries(timeline.markers ?? {})) if (id !== marker.id || !canonical(marker.position) || compare(marker.position, zero) < 0 || !aligned(marker.position, project.settings.fps) || framesFloor(marker.position, project.settings.fps) > BigInt(Number.MAX_SAFE_INTEGER)) issues.push('Markers require matching IDs and canonical nonnegative frame-aligned positions');
    const groups = new Map<string, Clip[]>();
    for (const [id, clip] of Object.entries(timeline.clips)) {
      if (id !== clip.id) issues.push('Clip key differs from ID');
      const track = timeline.tracks[clip.trackId];
      if(clip.source.kind==='text'){
        if(!track||track.kind!=='video'||clip.linkGroupId||compare(clip.sourceIn,zero)||clip.gainDb!==undefined||clip.fadeIn||clip.fadeOut||clip.videoIn||clip.videoOut||clip.transform&&((clip.transform.scale!==1)||clip.transform.rotation!==0)||clip.keyframes?.scale?.length||clip.keyframes?.rotation?.length)issues.push('Text requires an unlinked video clip with zero source in-point; scale/rotation/transitions are unavailable for text');
        if([clip.start,clip.duration].some(t=>!canonical(t)||!aligned(t,project.settings.fps))||compare(clip.start,zero)<0||compare(clip.duration,zero)<=0)issues.push('Text times must be positive, canonical and frame aligned');
        for(const keys of Object.values(clip.keyframes??{}))if(keys.some((k,i)=>k.frame>Number(framesFloor(clip.duration,project.settings.fps))||(i>0&&k.frame<=keys[i-1].frame)))issues.push('Invalid text keyframe positions');
        continue;
      }
      const asset = project.mediaAssets[clip.source.assetId];
      const stream = asset?.streams.find(s => s.index === (clip.source.kind==='media'?clip.source.streamIndex:-1));
      if (!track || !asset || !stream || stream.attachedPicture || track.kind !== stream.kind) { issues.push('Clip references an absent or incompatible track, asset or stream'); continue; }
      if (track.kind === 'video' && (clip.gainDb !== undefined || clip.fadeIn !== undefined || clip.fadeOut !== undefined)) issues.push('Audio properties require an audio clip');
      if (track.kind === 'audio' && (clip.keyframes !== undefined || clip.videoIn !== undefined || clip.videoOut !== undefined || clip.transform !== undefined || clip.opacity !== undefined)) issues.push('Video properties require a video clip');
      if(clip.videoIn&&compare(clip.videoIn.duration,zero)<=0||clip.videoOut&&compare(clip.videoOut,zero)<=0)issues.push('Present video transitions require a positive duration');
      for(const keys of Object.values(clip.keyframes??{}))if(keys.some((k,i)=>k.frame>Number(framesFloor(clip.duration,project.settings.fps))||(i>0&&k.frame<=keys[i-1].frame)))issues.push('Keyframes must be unique, sorted and within clip duration');
      const visualFades=[clip.videoIn?.duration??zero,clip.videoOut??zero];
      if(visualFades.some(t=>!canonical(t)||compare(t,zero)<0||!aligned(t,project.settings.fps)||compare(t,{numerator:'5',denominator:1})>0)||compare(add(...visualFades as [typeof zero,typeof zero]),clip.duration)>0)issues.push('Video transitions must be frame-aligned, at most five seconds and fit without overlap');
      if(clip.videoIn?.kind==='dissolve'){
        const peer=timeline.clips[clip.videoIn.fromClipId];
        if(compare(clip.videoIn.duration,zero)<=0||!peer||!peer.enabled||!timeline.tracks[peer.trackId]?.enabled||timeline.tracks[peer.trackId].kind!=='video'||timeline.trackIds.indexOf(peer.trackId)>=timeline.trackIds.indexOf(clip.trackId)||compare(peer.start,clip.start)>0||compare(add(peer.start,peer.duration),add(clip.start,clip.videoIn.duration))<0)issues.push('Dissolve requires an enabled lower video clip covering the complete incoming transition');
      }
      const fades = [clip.fadeIn ?? zero, clip.fadeOut ?? zero];
      if (fades.some(t => !canonical(t) || compare(t, zero) < 0 || !aligned(t, { numerator: project.settings.sampleRate, denominator: 1 }) && !aligned(t, project.settings.fps)) || compare(add(fades[0], fades[1]), clip.duration) > 0) issues.push('Fades must be nonnegative canonical frame/sample times and fit within clip duration');
      if (clip.linkGroupId) groups.set(clip.linkGroupId, [...(groups.get(clip.linkGroupId) ?? []), clip]);
      const onGrid = (t: typeof clip.start) => aligned(t, project.settings.fps) || (track.kind === 'audio' && !clip.linkGroupId && aligned(t, { numerator: project.settings.sampleRate, denominator: 1 }));
      if ([clip.start, clip.sourceIn, clip.duration].some(t => !canonical(t) || !onGrid(t)) || compare(clip.start, zero) < 0 || compare(clip.sourceIn, zero) < 0 || compare(clip.duration, zero) <= 0)
        issues.push('Clip times must be normalized, nonnegative, positive in duration and aligned to the frame/sample grid');
      const bound = stream.duration ?? asset.duration;
      if (asset.kind !== 'image' && (!bound || compare(add(clip.sourceIn, clip.duration), bound) > 0)) issues.push('Clip exceeds its source stream duration');
    }
    for (const group of groups.values()) if (group.length !== 2 || new Set(group.map(c => c.trackId)).size !== 2 ||
      new Set(group.map(c => timeline.tracks[c.trackId].kind)).size !== 2 || new Set(group.map(c => c.source.kind==='media'?c.source.assetId:'text')).size !== 1 || group.some(c => compare(c.start, group[0].start) || compare(c.sourceIn, group[0].sourceIn) || compare(c.duration, group[0].duration))) issues.push('Linked A/V clips must have matching times and source identity');
    for (const track of tracks) {
      const ordered = clips.filter(c => c.trackId === track.id && c.enabled).sort((a, b) => compare(a.start, b.start));
      for (let i = 1; i < ordered.length; i++) if (compare(add(ordered[i - 1].start, ordered[i - 1].duration), ordered[i].start) > 0) issues.push('Enabled clips cannot overlap on the same track');
    }
  }
  return issues;
}
