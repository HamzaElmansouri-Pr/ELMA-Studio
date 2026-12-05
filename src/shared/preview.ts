import { z } from 'zod';
import { add, compare, frameTime, framesFloor, zero } from './time.ts';
import type { Project } from './project.ts';
export const PreviewRequestSchema = z.strictObject({ sessionId: z.uuid(), expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), kind: z.enum(['still', 'segment']), transport: z.enum(['file', 'mse']).optional(), frame: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) });
export type PreviewRequest = z.infer<typeof PreviewRequestSchema>;
export interface PreviewResult { sequence: number; sessionId: string; revision: number; kind: 'still' | 'segment'; url: string;
  transport?: 'file' | 'mse'; startFrame: number; frameCount: number; totalFrames: number; width: number; height: number; cacheHit: boolean; totalMs: number; renderMs: number }
export function timelineFrames(project: Project): number {
  let end = zero;
  for (const clip of Object.values(project.timelines[project.activeTimelineId].clips)) if (clip.enabled && compare(add(clip.start, clip.duration), end) > 0) end = add(clip.start, clip.duration);
  const floor = framesFloor(end, project.settings.fps), ceil = floor + (compare(frameTime(floor, project.settings.fps), end) < 0 ? 1n : 0n);
  if (ceil > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Timeline duration exceeds the supported frame count.');
  return Number(ceil);
}
