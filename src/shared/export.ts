import { z } from 'zod';
import { RevisionSchema } from './project.ts';
export const ExportStartSchema = RevisionSchema.extend({ destinationId: z.uuid(), quality: z.enum(['draft', 'balanced', 'high']) });
export type ExportStart = z.infer<typeof ExportStartSchema>;
export interface ExportDestination { id: string; path: string }
export interface ExportJob {
  id: string; projectId: string; revision: number; status: 'running' | 'cancelling' | 'cancelled' | 'failed' | 'succeeded';
  phase: string; path: string; progress: number; elapsedMs: number; renderMs: number; error: string | null;
  metadata: null | { width: number; height: number; fps: string; frames: number; duration: number; videoCodec: string; audioCodec: string; sampleRate: number; channels: number; bytes: number };
  ffmpegVersion: string | null; snapshotHash: string; sourceHashes: string[]; ffmpegArgs: string[];
}
