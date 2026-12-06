import type { ExportStart, ExportJob, ExportDestination } from './export.ts';
import type { PreviewRequest, PreviewResult } from './preview.ts';
import type { EditingCommand } from '../domain/commands.ts';
import type { ImportIssue, RemotionMetadata } from './media.ts';
import type { ProjectInput, ProjectSession, RevisionRequest } from './project.ts';
import type { TranscriptionJob, TranscriptionStatus } from './transcript.ts';
import type { ShortBatch } from '../main/shorts-export.ts';
import type { EngineStatus, GenerationJob, GenerationQueue, GenerationRequest } from './generation.ts';

export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
export interface ProbeStatus { available: boolean; version: string | null; detail: string }
export interface ImportResult { session: ProjectSession; imported: number; duplicates: number; issues: ImportIssue[] }
export interface DesktopApi {
  importSubtitles(request:RevisionRequest):Promise<Result<ProjectSession>>;
  chooseExport(request: RevisionRequest): Promise<Result<ExportDestination | null>>;
  startExport(request: ExportStart): Promise<Result<ExportJob>>;
  exportStatus(id: string): Promise<Result<ExportJob>>;
  cancelExport(id: string): Promise<Result<void>>;
  preview(request: PreviewRequest): Promise<Result<PreviewResult>>;
  cancelPreview(sequence: number): Promise<Result<void>>;
  edit(request: { sessionId: string; command: EditingCommand }): Promise<Result<ProjectSession>>;
  undo(request: RevisionRequest): Promise<Result<ProjectSession>>;
  redo(request: RevisionRequest): Promise<Result<ProjectSession>>;
  relinkMedia(request: RevisionRequest & { assetId: string }): Promise<Result<ProjectSession>>;
  importRemotionRender(request: RevisionRequest & { metadata: RemotionMetadata }): Promise<Result<ImportResult>>;
  importMedia(request: RevisionRequest): Promise<Result<ImportResult>>;
  thumbnail(request: { sessionId: string; assetId: string }): Promise<Result<string | null>>;
  current(): Promise<Result<ProjectSession | null>>;
  newProject(input: ProjectInput): Promise<Result<ProjectSession | null>>;
  openProject(): Promise<Result<ProjectSession | null>>;
  updateProject(request: RevisionRequest & { changes: ProjectInput }): Promise<Result<ProjectSession>>;
  saveProject(request: RevisionRequest): Promise<Result<ProjectSession>>;
  setDraftDirty(dirty: boolean): Promise<Result<void>>;
  detectFfprobe(): Promise<Result<ProbeStatus>>;
  detectTranscription(): Promise<Result<TranscriptionStatus>>;
  startTranscription(request: RevisionRequest & { assetId: string; language: string }): Promise<Result<TranscriptionJob>>;
  transcriptionStatus(): Promise<Result<TranscriptionJob | null>>;
  cancelTranscription(): Promise<Result<boolean>>;
  exportTranscript(request: RevisionRequest & { transcriptId: string; format: 'srt' | 'vtt' }): Promise<Result<string | null>>;
  importTranscript(request: RevisionRequest & { assetId: string; language: string }): Promise<Result<TranscriptionJob | null>>;
  startShortsExport(request: RevisionRequest & { shortId: string; directory: string; prefix?: string }): Promise<Result<ShortBatch>>;
  shortsExportStatus(): Promise<Result<ShortBatch | null>>;
  cancelShortsExport(request: { jobId?: string }): Promise<Result<boolean>>;
  chooseDirectory(): Promise<Result<string | null>>;
  generationEngines(): Promise<Result<EngineStatus[]>>;
  startGeneration(request: GenerationRequest): Promise<Result<GenerationJob>>;
  generationStatus(): Promise<Result<GenerationQueue>>;
  cancelGeneration(request: { jobId?: string }): Promise<Result<boolean>>;
  importGeneration(request: RevisionRequest & { jobId: string }): Promise<Result<ImportResult>>;
}
export const channels = {
  importSubtitles:'timeline:import-srt',
  chooseExport: 'export:choose', startExport: 'export:start', exportStatus: 'export:status', cancelExport: 'export:cancel',
  preview: 'preview:request', cancelPreview: 'preview:cancel',
  edit: 'timeline:edit', undo: 'timeline:undo', redo: 'timeline:redo',
  importRemotionRender: 'media:import-remotion', relinkMedia: 'media:relink', importMedia: 'media:import', thumbnail: 'media:thumbnail', setDraftDirty: 'project:draft', current: 'project:current', newProject: 'project:new', openProject: 'project:open',
  updateProject: 'project:update', saveProject: 'project:save', detectFfprobe: 'environment:ffprobe',
  detectTranscription: 'transcribe:detect', startTranscription: 'transcribe:start', transcriptionStatus: 'transcribe:status',
  cancelTranscription: 'transcribe:cancel', exportTranscript: 'transcribe:export', importTranscript: 'transcribe:import',
  startShortsExport: 'shorts:start', shortsExportStatus: 'shorts:status', cancelShortsExport: 'shorts:cancel', chooseDirectory: 'shorts:directory',
  generationEngines: 'generation:engines', startGeneration: 'generation:start', generationStatus: 'generation:status',
  cancelGeneration: 'generation:cancel', importGeneration: 'generation:import',
} as const;
