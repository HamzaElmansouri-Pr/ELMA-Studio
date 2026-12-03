import type { ProjectInput, ProjectSession, RevisionRequest } from './project.ts';

export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
export interface ProbeStatus { available: boolean; version: string | null; detail: string }
export interface DesktopApi {
  current(): Promise<Result<ProjectSession | null>>;
  newProject(input: ProjectInput): Promise<Result<ProjectSession | null>>;
  openProject(): Promise<Result<ProjectSession | null>>;
  updateProject(request: RevisionRequest & { changes: ProjectInput }): Promise<Result<ProjectSession>>;
  saveProject(request: RevisionRequest): Promise<Result<ProjectSession>>;
  setDraftDirty(dirty: boolean): Promise<Result<void>>;
  detectFfprobe(): Promise<Result<ProbeStatus>>;
}
export const channels = {
  setDraftDirty: 'project:draft', current: 'project:current', newProject: 'project:new', openProject: 'project:open',
  updateProject: 'project:update', saveProject: 'project:save', detectFfprobe: 'environment:ffprobe',
} as const;
