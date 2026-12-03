import type { PreviewRequest, PreviewResult } from './preview.ts';
import type { EditingCommand } from '../domain/commands.ts';
import type { ImportIssue } from './media.ts';
import type { ProjectInput, ProjectSession, RevisionRequest } from './project.ts';

export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
export interface ProbeStatus { available: boolean; version: string | null; detail: string }
export interface ImportResult { session: ProjectSession; imported: number; duplicates: number; issues: ImportIssue[] }
export interface DesktopApi {
  preview(request: PreviewRequest): Promise<Result<PreviewResult>>;
  cancelPreview(sequence: number): Promise<Result<void>>;
  edit(request: { sessionId: string; command: EditingCommand }): Promise<Result<ProjectSession>>;
  undo(request: RevisionRequest): Promise<Result<ProjectSession>>;
  redo(request: RevisionRequest): Promise<Result<ProjectSession>>;
  importMedia(request: RevisionRequest): Promise<Result<ImportResult>>;
  thumbnail(request: { sessionId: string; assetId: string }): Promise<Result<string | null>>;
  current(): Promise<Result<ProjectSession | null>>;
  newProject(input: ProjectInput): Promise<Result<ProjectSession | null>>;
  openProject(): Promise<Result<ProjectSession | null>>;
  updateProject(request: RevisionRequest & { changes: ProjectInput }): Promise<Result<ProjectSession>>;
  saveProject(request: RevisionRequest): Promise<Result<ProjectSession>>;
  setDraftDirty(dirty: boolean): Promise<Result<void>>;
  detectFfprobe(): Promise<Result<ProbeStatus>>;
}
export const channels = {
  preview: 'preview:request', cancelPreview: 'preview:cancel',
  edit: 'timeline:edit', undo: 'timeline:undo', redo: 'timeline:redo',
  importMedia: 'media:import', thumbnail: 'media:thumbnail', setDraftDirty: 'project:draft', current: 'project:current', newProject: 'project:new', openProject: 'project:open',
  updateProject: 'project:update', saveProject: 'project:save', detectFfprobe: 'environment:ffprobe',
} as const;
