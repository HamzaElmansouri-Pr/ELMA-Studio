import type { Project } from '../shared/project.ts';
import { compare, zero } from '../shared/time.ts';
// Conservative whole-timeline guard shared by preview/export. Empty or disabled
// extra tracks are harmless; active content on multiple tracks requires 005B.
export function renderUnsupportedReason(project: Project): string | null {
  const timeline = project.timelines[project.activeTimelineId];
  const clips = Object.values(timeline.clips).filter(c => c.enabled && timeline.tracks[c.trackId].enabled);
  for (const kind of ['video', 'audio']) if (new Set(clips.filter(c => timeline.tracks[c.trackId].kind === kind).map(c => c.trackId)).size > 1)
    return 'Multi-track preview/export rendering is not yet supported (ELMA-005B). Disable extra populated tracks or return content to one video and one audio track.';
  if (clips.some(c => c.opacity !== undefined && c.opacity !== 1 || c.transform && (c.transform.x !== 0 || c.transform.y !== 0 || c.transform.scale !== 1 || c.transform.rotation !== 0) || c.gainDb !== undefined && c.gainDb !== 0 || compare(c.fadeIn ?? zero, zero) !== 0 || compare(c.fadeOut ?? zero, zero) !== 0))
    return 'Multi-track rendering and video/audio properties are not yet supported (ELMA-005B). Reset active transforms, opacity, gain and fades to defaults to preview/export.';
  return null;
}
