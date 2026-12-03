import type { Project } from '../shared/project.ts';
// Conservative whole-project admission limits, checked in the UI and host. Values
// remain valid project data; expensive recipes are rejected, never clamped/migrated.
export function renderUnsupportedReason(project: Project): string | null {
  const timeline = project.timelines[project.activeTimelineId];
  const clips = Object.values(timeline.clips).filter(c => c.enabled && timeline.tracks[c.trackId].enabled);
  if (clips.length > 32) return 'Render limit: at most 32 enabled source clips per project. Reduce clip count before preview/export.';
  if (project.settings.width > 4096 || project.settings.height > 4096 || project.settings.width * project.settings.height > 8388608)
    return 'Render limit: project canvas must fit 4096 pixels per side and 8 megapixels. Choose a smaller project format.';
  const previewFactor = Math.min(1280 / project.settings.width, 720 / project.settings.height);
  const canvasWidth = Math.max(project.settings.width, Math.round(project.settings.width * previewFactor / 2) * 2);
  const canvasHeight = Math.max(project.settings.height, Math.round(project.settings.height * previewFactor / 2) * 2);
  let decodedPixels = 0, canvasPixels = 0;
  for (const clip of clips.filter(c => timeline.tracks[c.trackId].kind === 'video')) {
    const stream = project.mediaAssets[clip.source.assetId].streams.find(s => s.index === clip.source.streamIndex)!;
    decodedPixels += (stream.width ?? 0) * (stream.height ?? 0);
    const t = clip.transform ?? { x: 0, y: 0, scale: 1, rotation: 0 }, a = t.rotation * Math.PI / 180;
    const w = Math.max(2, Math.round(canvasWidth * t.scale / 2) * 2), h = Math.max(2, Math.round(canvasHeight * t.scale / 2) * 2);
    const rw = Math.ceil((Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2) * 2;
    const rh = Math.ceil((Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2) * 2;
    if (rw > 4096 || rh > 4096 || rw * rh > 8388608)
      return 'Render limit: transformed canvas exceeds 4096 pixels per side or 8 megapixels. Reduce scale/rotation or project resolution; saved properties were not changed.';
    canvasPixels += rw * rh;
  }
  if (decodedPixels > 33554432 || canvasPixels > 25165824)
    return 'Render limit: combined source/transform pixel budget exceeded (32/24 megapixels). Reduce active visual clips or source resolution.';
  return null;
}
