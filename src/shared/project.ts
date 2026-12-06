import { z } from 'zod';
import { TimelineSchema, timelineIssues } from './timeline.ts';
import { MediaAssetSchema } from './media.ts';
import { TranscriptSchema } from './transcript.ts';
import { ShortProjectSchema } from './shorts-project.ts';

export class ProjectError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.name = 'ProjectError'; this.code = code; }
}
const uuid = z.uuid();
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const name = z.string().trim().min(1).max(160);
export const SettingsSchema = z.strictObject({
  width: z.number().int().min(16).max(16384),
  height: z.number().int().min(16).max(16384),
  fps: z.strictObject({ numerator: z.number().int().min(1).max(240000), denominator: z.number().int().min(1).max(10000) }),
  sampleRate: z.literal(48000), channelLayout: z.literal('stereo'), colorPolicy: z.literal('SDR_BT709'),
}).refine(s => s.fps.numerator / s.fps.denominator >= 1 && s.fps.numerator / s.fps.denominator <= 120,
  'Frame rate must be between 1 and 120 fps');

const emptyMap = z.record(z.string(), z.never());
export const ProjectSchema = z.strictObject({
  schemaVersion: z.literal(1), id: uuid, name, revision: integer,
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), settings: SettingsSchema,
  mediaAssets: z.record(uuid, MediaAssetSchema), timelines: z.record(uuid, TimelineSchema), activeTimelineId: uuid,
  transcripts: z.record(uuid, TranscriptSchema).optional(),
  shorts: z.record(uuid, ShortProjectSchema).optional(),
  scenes: emptyMap, animations: emptyMap,
}).superRefine((project, ctx) => {
  for (const [key, asset] of Object.entries(project.mediaAssets)) if (key !== asset.id)
    ctx.addIssue({ code: 'custom', message: 'Asset map key must match its ID' });
  for (const [key, transcript] of Object.entries(project.transcripts ?? {})) {
    if (key !== transcript.id) ctx.addIssue({ code: 'custom', message: 'Transcript map key must match its ID' });
    if (!project.mediaAssets[transcript.assetId]) ctx.addIssue({ code: 'custom', message: 'Transcript must reference an existing media asset' });
  }
  for (const [key, short] of Object.entries(project.shorts ?? {})) {
    if (key !== short.id) ctx.addIssue({ code: 'custom', message: 'Short map key must match its ID' });
    if (!project.timelines[short.timelineId]) ctx.addIssue({ code: 'custom', message: 'Short must reference an existing timeline' });
    if (short.transcriptId && !project.transcripts?.[short.transcriptId]) ctx.addIssue({ code: 'custom', message: 'Short must reference an existing transcript' });
  }
  for (const message of timelineIssues(project)) ctx.addIssue({ code: 'custom', message });
  const entries = Object.entries(project.timelines);
  if (entries.length !== 1 || !project.timelines[project.activeTimelineId])
    ctx.addIssue({ code: 'custom', message: 'Exactly one active timeline is required' });
  for (const [key, timeline] of entries) if (key !== timeline.id)
    ctx.addIssue({ code: 'custom', message: 'Timeline map key must match its ID' });
  if (Date.parse(project.updatedAt) < Date.parse(project.createdAt))
    ctx.addIssue({ code: 'custom', message: 'updatedAt precedes createdAt' });
});
export type Project = z.infer<typeof ProjectSchema>;
export type ProjectSettings = z.infer<typeof SettingsSchema>;
export const ProjectInputSchema = z.strictObject({ name, settings: SettingsSchema });
export type ProjectInput = z.infer<typeof ProjectInputSchema>;
export const RevisionSchema = z.strictObject({ sessionId: uuid, expectedRevision: integer });
export type RevisionRequest = z.infer<typeof RevisionSchema>;
export const UpdateSchema = RevisionSchema.extend({ changes: ProjectInputSchema });

export const defaultSettings: ProjectSettings = {
  width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 },
  sampleRate: 48000, channelLayout: 'stereo', colorPolicy: 'SDR_BT709',
};

export function parseProject(value: unknown): Project {
  if (typeof value === 'object' && value !== null && 'schemaVersion' in value &&
      typeof value.schemaVersion === 'number' && value.schemaVersion > 1)
    throw new ProjectError('FUTURE_SCHEMA', `Project schema ${value.schemaVersion} is newer than supported version 1. File was not changed.`);
  const result = ProjectSchema.safeParse(value);
  if (!result.success) throw new ProjectError('INVALID_PROJECT', `Invalid or unsupported project: ${result.error.issues[0]?.message}`);
  return result.data;
}

export interface ProjectSession {
  sessionId: string;
  project: Project;
  filePath: string | null;
  savedRevision: number | null;
  dirty: boolean;
  warning: string | null;
  history: { undo: number; redo: number };
}
