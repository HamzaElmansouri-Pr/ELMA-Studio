import { z } from 'zod';
import { TimeSchema, add, compare, frameTime, framesFloor, seconds, subtract, zero } from './time.ts';
import type { Fps, Time } from './time.ts';
import type { Transcript } from './transcript.ts';
import { parseProject, ProjectError } from './project.ts';
import type { Project } from './project.ts';
import type { Clip, Track } from './timeline.ts';
import type { MediaAsset } from './media.ts';
import { TextStyleSchema } from './text.ts';
import type { TextStyle } from './text.ts';

const uuid = z.uuid();

export const ShortCandidateSchema = z.strictObject({
  id: uuid, start: TimeSchema, duration: TimeSchema, title: z.string().min(1).max(160),
  reason: z.string().min(1).max(600), score: z.number().int().min(0).max(100),
  criteria: z.strictObject({
    hook: z.number().int().min(0).max(25), completeness: z.number().int().min(0).max(25),
    density: z.number().int().min(0).max(25), boundary: z.number().int().min(0).max(25),
  }),
  segmentIds: z.array(uuid).min(1).max(200),
});
export type ShortCandidate = z.infer<typeof ShortCandidateSchema>;

export const shortFormats = [
  { id: 'short-15-30', label: '15–30 s', min: 15, max: 30 },
  { id: 'short-30-60', label: '30–60 s', min: 30, max: 60 },
  { id: 'short-60-90', label: '60–90 s', min: 60, max: 90 },
] as const;
export type ShortFormatId = typeof shortFormats[number]['id'];

export const aspectRatios = [
  { id: '9:16', label: 'Vertical 9:16', width: 1080, height: 1920 },
  { id: '1:1', label: 'Square 1:1', width: 1080, height: 1080 },
  { id: '4:5', label: 'Portrait 4:5', width: 1080, height: 1350 },
] as const;
export type AspectRatioId = typeof aspectRatios[number]['id'];

const hooks = ['why', 'how', 'what', 'the truth', 'nobody', 'most people', 'here is', "here's", 'imagine', 'the problem', 'the reason', 'this is why', 'did you know', 'pourquoi', 'comment', 'la vérité', 'لماذا', 'كيف'];
const closers = ['so ', 'therefore', 'in short', 'that is why', "that's why", 'in conclusion', 'finally', 'to sum up'];

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

// Deterministic editorial heuristic. Scores rank candidates for a human; they are not predictions of reach.
export function discoverShorts(transcript: Transcript, fps: Fps, format: ShortFormatId, limit = 8): ShortCandidate[] {
  const spec = shortFormats.find(f => f.id === format) ?? shortFormats[1];
  if (limit <= 0) return [];
  const segments = transcript.segments.filter(s => s.text.trim());
  if (!segments.length) return [];
  const candidates: ShortCandidate[] = [];
  for (let start = 0; start < segments.length; start++) {
    let end = start, text = '';
    while (end < segments.length) {
      const next = text ? `${text} ${segments[end].text}` : segments[end].text;
      const span = seconds(subtract(add(segments[end].start, segments[end].duration), segments[start].start));
      if (span > spec.max) break;
      text = next; end++;
      if (span < spec.min) continue;
      const first = segments[start], last = segments[end - 1];
      const startTime = frameTime(framesFloor(first.start, fps), fps);
      const endTime = frameTime(framesFloor(add(last.start, last.duration), fps), fps);
      const duration = subtract(endTime, startTime);
      if (compare(duration, zero) <= 0) continue;
      const lower = text.toLowerCase();
      const opening = first.text.trim().toLowerCase();
      const hook = hooks.some(h => opening.startsWith(h)) ? 25 : /[?]/.test(first.text) ? 18 : words(first.text) <= 12 ? 12 : 6;
      const complete = /[.!?…]$/.test(last.text.trim()) ? 25 : closers.some(c => lower.includes(c)) ? 20 : 10;
      const total = words(text), spanSeconds = seconds(duration);
      const rate = total / Math.max(1, spanSeconds);
      const density = rate >= 2 && rate <= 4.5 ? 25 : rate >= 1.2 && rate <= 6 ? 16 : 8;
      const boundary = end === segments.length ? 25 : 20;
      const score = hook + complete + density + boundary;
      candidates.push({ id: crypto.randomUUID(), start: startTime, duration, title: first.text.trim().slice(0, 160),
        reason: `${total} words over ${spanSeconds.toFixed(1)} s at ${rate.toFixed(1)} words/s; opens with “${first.text.trim().slice(0, 60)}” and ${complete === 25 ? 'ends on a complete sentence' : 'ends mid-thought'}.`,
        score, criteria: { hook, completeness: complete, density, boundary }, segmentIds: segments.slice(start, end).map(s => s.id) });
    }
  }
  // Prefer higher scores, then longer spans, then earlier starts; never return overlapping candidates.
  const ranked = candidates.sort((a, b) => b.score - a.score || compare(b.duration, a.duration) || compare(a.start, b.start));
  const chosen: ShortCandidate[] = [];
  for (const candidate of ranked) {
    const end = add(candidate.start, candidate.duration);
    if (chosen.some(c => compare(candidate.start, add(c.start, c.duration)) < 0 && compare(end, c.start) > 0)) continue;
    chosen.push(candidate);
    if (chosen.length === limit) break;
  }
  return chosen.sort((a, b) => compare(a.start, b.start));
}

// A vertical crop that keeps the full source height and centres horizontally, expressed in project pixels.
export function reframeCrop(aspect: AspectRatioId, source: { width: number; height: number }) {
  const target = aspectRatios.find(a => a.id === aspect) ?? aspectRatios[0];
  const ratio = target.width / target.height;
  const width = Math.min(source.width, Math.round(source.height * ratio));
  return { x: Math.round((source.width - width) / 2), y: 0, width, height: source.height, scale: source.height / target.height };
}

export const layoutPresets = [
  { id: 'center', label: 'Centre crop' },
  { id: 'fit', label: 'Fit with padding' },
  { id: 'split', label: 'Split layout' },
] as const;
export type LayoutPresetId = typeof layoutPresets[number]['id'];

// Caption presets only set fields the existing drawtext compiler already supports, so
// preview and export cannot diverge. No preset claims word-level karaoke timing.
export const captionPresets = [
  { id: 'clean-documentary', label: 'Clean documentary', style: { font: 'sans', fontSize: 44, color: '#ffffff', alignment: 'center', anchor: 'bottom', background: false, shadow: true } },
  { id: 'bold-highlight', label: 'Bold highlighted', style: { font: 'sans', fontSize: 56, color: '#ffe066', alignment: 'center', anchor: 'bottom', background: true, shadow: true } },
  { id: 'minimal-educational', label: 'Minimal educational', style: { font: 'serif', fontSize: 40, color: '#f2f2f2', alignment: 'center', anchor: 'bottom', background: false, shadow: false } },
  { id: 'high-contrast', label: 'High contrast', style: { font: 'mono', fontSize: 48, color: '#000000', alignment: 'center', anchor: 'bottom', background: true, shadow: false } },
  { id: 'creator-custom', label: 'Creator custom', style: { font: 'sans', fontSize: 46, color: '#ffffff', alignment: 'center', anchor: 'bottom', background: true, shadow: true } },
] as const;
export type CaptionPresetId = typeof captionPresets[number]['id'];

export function captionStyle(preset: string, content: string): TextStyle {
  const found = captionPresets.find(p => p.id === preset) ?? captionPresets[0];
  return TextStyleSchema.parse({ ...found.style, content: wrapCaption(content) });
}

// Greedy wrap at a bounded character count. The renderer has no text metrics, so this
// is a deterministic approximation rather than measured line breaking.
export function wrapCaption(text: string, limit = 42): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) { line = word; continue; }
    if ((line + ' ' + word).length <= limit) line += ' ' + word;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4).join('\n');
}

export const ShortEditSchema = z.strictObject({
  candidateId: uuid, startFrame: z.number().int().nonnegative(), frameCount: z.number().int().positive().max(9000),
  aspect: z.enum(['9:16', '1:1', '4:5']), layout: z.enum(['center', 'fit', 'split']),
  offsetX: z.number().finite().min(-1000000).max(1000000), offsetY: z.number().finite().min(-1000000).max(1000000),
  scale: z.number().finite().min(0.1).max(4), captionPreset: z.string().min(1).max(60), approved: z.boolean(),
});
export type ShortEdit = z.infer<typeof ShortEditSchema>;

export const ShortProjectSchema = z.strictObject({
  id: uuid, name: z.string().min(1).max(160), timelineId: uuid, transcriptId: uuid.optional(),
  edits: z.record(uuid, ShortEditSchema), updatedAt: z.iso.datetime(),
});
export type ShortProject = z.infer<typeof ShortProjectSchema>;

export interface ShortProposal {
  id: string; kind: 'trim-silence' | 'better-start' | 'incomplete-ending' | 'zoom' | 'highlight';
  label: string; detail: string; patch: Partial<Pick<ShortEdit, 'startFrame' | 'frameCount' | 'scale' | 'offsetX' | 'offsetY'>>;
}

// Deterministic proposals over one Short. Nothing is applied here: each proposal carries a
// patch the user can preview and apply, and applying it is an ordinary undoable edit.
export function suggestShortEdits(transcript: Transcript, edit: ShortEdit, fps: Fps): ShortProposal[] {
  const proposals: ShortProposal[] = [];
  const start = frameTime(edit.startFrame, fps), end = frameTime(edit.startFrame + edit.frameCount, fps);
  const inside = transcript.segments.filter(s => compare(s.start, end) < 0 && compare(add(s.start, s.duration), start) > 0);
  if (!inside.length) return proposals;
  const first = inside[0], last = inside.at(-1)!;
  const firstFrame = Number(framesFloor(first.start, fps)), lastFrame = Number(framesFloor(add(last.start, last.duration), fps));
  // Leading silence: the first spoken frame is later than the range start.
  if (firstFrame > edit.startFrame) {
    proposals.push({ id: 'trim-silence', kind: 'trim-silence', label: 'Trim leading silence',
      detail: `Speech starts ${((firstFrame - edit.startFrame) / (fps.numerator / fps.denominator)).toFixed(2)} s after the current start.`,
      patch: { startFrame: firstFrame, frameCount: Math.max(1, edit.startFrame + edit.frameCount - firstFrame) } });
  }
  // Trailing silence: the last spoken frame is earlier than the range end.
  if (lastFrame < edit.startFrame + edit.frameCount) {
    proposals.push({ id: 'trim-tail', kind: 'trim-silence', label: 'Trim trailing silence',
      detail: `Speech ends ${((edit.startFrame + edit.frameCount - lastFrame) / (fps.numerator / fps.denominator)).toFixed(2)} s before the current end.`,
      patch: { frameCount: Math.max(1, lastFrame - edit.startFrame) } });
  }
  // A stronger opening: move the start to the first sentence that begins with a hook word.
  const hook = inside.find(s => /^(why|how|what|the truth|nobody|most people|here is|here's|imagine|the problem|the reason|this is why|did you know|pourquoi|comment|لماذا|كيف)\b/i.test(s.text.trim()));
  if (hook && Number(framesFloor(hook.start, fps)) > edit.startFrame) {
    const frame = Number(framesFloor(hook.start, fps));
    proposals.push({ id: 'better-start', kind: 'better-start', label: 'Open on the hook',
      detail: `“${hook.text.trim().slice(0, 70)}” reads as a stronger opening than the current first line.`,
      patch: { startFrame: frame, frameCount: Math.max(1, edit.startFrame + edit.frameCount - frame) } });
  }
  // Incomplete ending: the last line does not close a sentence.
  if (!/[.!?…]$/.test(last.text.trim())) {
    proposals.push({ id: 'incomplete-ending', kind: 'incomplete-ending', label: 'Ending looks incomplete',
      detail: `The last line “${last.text.trim().slice(0, 70)}” has no closing punctuation. Extend the range or accept it deliberately.`,
      patch: {} });
  }
  // Framing: a modest push-in keeps a static talking-head shot from feeling flat.
  if (edit.scale < 1.15) proposals.push({ id: 'zoom', kind: 'zoom', label: 'Add a gentle push-in',
    detail: 'Scaling to 1.15 keeps the subject centred while adding movement. Reversible at any time.', patch: { scale: 1.15 } });
  // Highlight: centre the crop on the first hook line's moment.
  if (hook && (edit.offsetX !== 0 || edit.offsetY !== 0)) proposals.push({ id: 'highlight', kind: 'highlight', label: 'Re-centre the crop',
    detail: 'Reset the manual crop offset so the subject sits in the safe area.', patch: { offsetX: 0, offsetY: 0 } });
  return proposals;
}

export interface ShortCaption { start: Time; duration: Time; text: TextStyle }

// Captions for one Short, re-based onto frame 0 and clipped to the range. Word-level
// highlighting is deliberately absent: the transcription path does not produce verified
// word timings, so claiming karaoke synchronisation would be false.
export function shortCaptions(transcript: Transcript, edit: ShortEdit, fps: Fps): ShortCaption[] {
  const start = frameTime(edit.startFrame, fps), end = frameTime(edit.startFrame + edit.frameCount, fps);
  const cues: ShortCaption[] = [];
  let previousEnd = zero;
  for (const segment of transcript.segments) {
    const content = segment.text.trim();
    if (!content) continue;
    const segmentEnd = add(segment.start, segment.duration);
    if (compare(segment.start, end) >= 0 || compare(segmentEnd, start) <= 0) continue;
    const left = compare(segment.start, start) > 0 ? segment.start : start;
    const right = compare(segmentEnd, end) < 0 ? segmentEnd : end;
    const cueStart = frameTime(framesFloor(subtract(left, start), fps), fps);
    const cueEnd = frameTime(framesFloor(subtract(right, start), fps), fps);
    if (compare(cueEnd, cueStart) <= 0 || compare(cueStart, previousEnd) < 0) continue;
    previousEnd = cueEnd;
    cues.push({ start: cueStart, duration: subtract(cueEnd, cueStart), text: captionStyle(edit.captionPreset, content) });
    if (cues.length === 512) break;
  }
  return cues;
}

export interface DerivedShort { project: Project; startFrame: number; frameCount: number; width: number; height: number }

// Builds a reproducible derived composition for one Short. The source project is never
// mutated: clips are re-based onto frame 0, trimmed to the range, and re-linked by track
// order. Audio follows its clip, so no audio is duplicated or dropped.
export function deriveShort(project: Project, timelineId: string, edit: ShortEdit): DerivedShort {
  const timeline = project.timelines[timelineId];
  if (!timeline) throw new ProjectError('MISSING_TIMELINE', 'Select an existing timeline.');
  const fps = project.settings.fps;
  const start = frameTime(edit.startFrame, fps), end = frameTime(edit.startFrame + edit.frameCount, fps);
  const target = aspectRatios.find(a => a.id === edit.aspect) ?? aspectRatios[0];
  const trackIds = timeline.trackIds.filter(id => Object.values(timeline.clips).some(c => c.trackId === id && c.enabled && compare(c.start, end) < 0 && compare(add(c.start, c.duration), start) > 0));
  const tracks: Record<string, Track> = {}, clips: Record<string, Clip> = {};
  for (const id of trackIds) tracks[id] = { ...timeline.tracks[id] };
  const used = new Set<string>();
  for (const clip of Object.values(timeline.clips)) {
    if (!trackIds.includes(clip.trackId) || !clip.enabled) continue;
    const left = compare(clip.start, start) > 0 ? clip.start : start;
    const right = compare(add(clip.start, clip.duration), end) < 0 ? add(clip.start, clip.duration) : end;
    if (compare(right, left) <= 0) continue;
    const shift = subtract(left, clip.start);
    const next: Clip = { ...clip, start: subtract(left, start), duration: subtract(right, left), sourceIn: add(clip.sourceIn, shift) };
    // A dissolve peer outside the range cannot be referenced; drop the transition instead of failing.
    if (next.videoIn?.kind === 'dissolve') {
      const peer = timeline.clips[next.videoIn.fromClipId];
      const peerInside = peer && compare(peer.start, start) >= 0 && compare(add(peer.start, peer.duration), add(start, next.videoIn.duration)) >= 0;
      if (!peerInside) next.videoIn = undefined;
    }
    if (next.videoOut && compare(next.videoOut, next.duration) > 0) next.videoOut = next.duration;
    if (next.fadeIn && compare(next.fadeIn, next.duration) > 0) next.fadeIn = next.duration;
    if (next.fadeOut && compare(next.fadeOut, next.duration) > 0) next.fadeOut = next.duration;
    if (next.keyframes) {
      const frames = Number(framesFloor(next.duration, fps)), kept: typeof next.keyframes = {};
      for (const [key, keys] of Object.entries(next.keyframes)) {
        const shifted = keys.map(k => ({ ...k, frame: k.frame - Number(framesFloor(shift, fps)) })).filter(k => k.frame >= 0 && k.frame <= frames);
        if (shifted.length) (kept as Record<string, unknown>)[key] = shifted;
      }
      next.keyframes = Object.keys(kept).length ? kept : undefined;
    }
    if (next.source.kind === 'media') used.add(next.source.assetId);
    clips[next.id] = next;
  }
  const mediaAssets: Record<string, MediaAsset> = {};
  for (const id of used) mediaAssets[id] = project.mediaAssets[id];
  const derived: Project = { ...project, id: crypto.randomUUID(), name: `${project.name} — Short`, revision: 0,
    settings: { ...project.settings, width: target.width, height: target.height },
    mediaAssets, timelines: { [timeline.id]: { ...timeline, trackIds, tracks, clips, markers: undefined } }, activeTimelineId: timeline.id,
    transcripts: undefined, updatedAt: new Date().toISOString() };
  return { project: parseProject(derived), startFrame: 0, frameCount: edit.frameCount, width: target.width, height: target.height };
}
