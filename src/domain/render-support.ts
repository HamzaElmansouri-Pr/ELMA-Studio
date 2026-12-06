import { add, compare } from '../shared/time.ts';
import type { Time } from '../shared/time.ts';
import type { Project } from '../shared/project.ts';
// Admission bounds actual invocation inputs, not unrelated timeline regions.
// Single-pass export retains a separate measured graph/pixel/input ceiling.
// Editable data is never clamped or migrated to meet rendering limits.
export function renderUnsupportedReason(project: Project, window?: { start: Time; end: Time; still?: boolean }): string | null {
  const timeline = project.timelines[project.activeTimelineId];
  const clips = Object.values(timeline.clips).filter(c => c.enabled && timeline.tracks[c.trackId].enabled && (!window || compare(c.start, window.end) < 0 && compare(add(c.start, c.duration), window.start) > 0 && (!window.still || timeline.tracks[c.trackId].kind === 'video')));
  const inputLimit = window ? 32 : 64, transformBudget = window ? 25165824 : 67108864;
  if(clips.filter(c=>c.source.kind==='text').length>512)return 'Render limit: at most 512 text clips per invocation.';
  if (clips.filter(c=>c.source.kind==='media').length > inputLimit) return `Render limit: at most ${inputLimit} source clip inputs per ${window ? 'requested preview window' : 'single-pass export'}. Simplify dense cuts/layers${window ? ' in this region' : ' or split the project'}; no clips were skipped.`;
  if (project.settings.width > 4096 || project.settings.height > 4096 || project.settings.width * project.settings.height > 8388608)
    return 'Render limit: project canvas must fit 4096 pixels per side and 8 megapixels. Choose a smaller project format.';
  const previewFactor = Math.min(1280 / project.settings.width, 720 / project.settings.height);
  const canvasWidth = Math.max(project.settings.width, Math.round(project.settings.width * previewFactor / 2) * 2);
  const canvasHeight = Math.max(project.settings.height, Math.round(project.settings.height * previewFactor / 2) * 2);
  let decodedPixels = 0, canvasPixels = 0;
  for (const clip of clips.filter(c => timeline.tracks[c.trackId].kind === 'video')) {
    if(clip.source.kind==='text')continue;
    const stream = project.mediaAssets[clip.source.assetId].streams.find(s => s.index === (clip.source.kind==='media'?clip.source.streamIndex:-1))!;
    decodedPixels += (stream.width ?? 0) * (stream.height ?? 0);
    const t = {...(clip.transform??{x:0,y:0,scale:1,rotation:0}),scale:Math.max(clip.transform?.scale??1,...(clip.keyframes?.scale??[]).map(k=>k.value))};const animatedRotation=Boolean(clip.keyframes?.rotation?.length);
    const a=t.rotation*Math.PI/180;
    const w = Math.max(2, Math.round(canvasWidth * t.scale / 2) * 2), h = Math.max(2, Math.round(canvasHeight * t.scale / 2) * 2);
    const rw = Math.ceil((animatedRotation?Math.hypot(w,h):Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2) * 2;
    const rh = Math.ceil((animatedRotation?Math.hypot(w,h):Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2) * 2;
    if (rw > 4096 || rh > 4096 || rw * rh > 8388608)
      return 'Render limit: transformed canvas exceeds 4096 pixels per side or 8 megapixels. Reduce scale/rotation or project resolution; saved properties were not changed.';
    canvasPixels += rw * rh;
  }
  if (decodedPixels > 33554432 || canvasPixels > transformBudget)
    return `Render limit: combined source/transform pixel budget exceeded (32/${window ? 24 : 64} megapixels) for this invocation. Reduce source resolution, scale, or the number of retained visual clips.`;
  return null;
}
