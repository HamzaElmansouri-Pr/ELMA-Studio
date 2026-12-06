import type { Project } from '../shared/project.ts';
import { ProjectError } from '../shared/project.ts';
import type { MediaAsset } from '../shared/media.ts';
import { add, subtract, compare, zero } from '../shared/time.ts';
// No stream remapping or retiming. Probe metadata is supplied only by the host.
export function validateRelink(project: Project, assetId: string, replacement: MediaAsset) {
  const original = project.mediaAssets[assetId];
  if (!original || replacement.id !== assetId || original.kind !== replacement.kind || replacement.availability.status !== 'online')
    throw new ProjectError('INCOMPATIBLE_SOURCE', 'Replacement must have the same asset type and retain its asset ID.');
  for (const timeline of Object.values(project.timelines)) for (const clip of Object.values(timeline.clips).filter(c => c.source.kind==='media'&&c.source.assetId === assetId)) {
    if(clip.source.kind!=='media')continue;
    if (timeline.tracks[clip.trackId].locked) throw new ProjectError('TRACK_LOCKED', 'Unlock tracks using this source before relinking.');
    const before = original.streams.find(s => s.index === (clip.source.kind==='media'?clip.source.streamIndex:-1))!;
    const after = replacement.streams.find(s => s.index === (clip.source.kind==='media'?clip.source.streamIndex:-1));
    if (!after || after.attachedPicture || after.kind !== before.kind)
      throw new ProjectError('INCOMPATIBLE_STREAM', `Replacement must retain ${before.kind} stream index ${before.index}; automatic remapping is not allowed.`);
    const offset = (s: typeof before, a: MediaAsset) => subtract(s.startTime ?? a.startTime ?? zero, a.startTime ?? zero);
    if (compare(offset(before, original), offset(after, replacement)) || (before.kind === 'video' && JSON.stringify(before.fps) !== JSON.stringify(after.fps)) ||
        (before.kind === 'audio' && (before.sampleRate !== after.sampleRate || before.channels !== after.channels || before.channelLayout !== after.channelLayout)))
      throw new ProjectError('INCOMPATIBLE_STREAM', `Stream ${before.index} timing, frame rate or audio layout differs. Relinking never retimes existing clips.`);
    const bound = after.duration ?? replacement.duration;
    if (replacement.kind !== 'image' && (!bound || compare(add(clip.sourceIn, clip.duration), bound) > 0))
      throw new ProjectError('SOURCE_TOO_SHORT', `Replacement stream ${before.index} is too short for clip “${clip.label}”. Existing source ranges were preserved.`);
  }
}
