import { randomUUID } from 'node:crypto';
import { ProjectRepository } from './persistence.ts';
import { ProjectInputSchema, RevisionSchema, UpdateSchema, parseProject, ProjectError } from '../shared/project.ts';
import type { ProjectSession } from '../shared/project.ts';

export class ProjectService {
  private state: ProjectSession | null = null;
  private fingerprint: string | null = null;
  private pending: Promise<unknown> = Promise.resolve();
  private repository: ProjectRepository;
  constructor(repository = new ProjectRepository()) { this.repository = repository; }
  current() { return structuredClone(this.state); }
  private queue<T>(action: () => Promise<T> | T): Promise<T> {
    const task = this.pending.then(action); this.pending = task.catch(() => undefined); return task;
  }
  private checked(value: unknown) {
    const request = RevisionSchema.parse(value);
    if (!this.state || this.state.sessionId !== request.sessionId || this.state.project.revision !== request.expectedRevision)
      throw new ProjectError('STALE_REVISION', 'This action belongs to an older project or revision. Refresh and try again.');
    return this.state;
  }
  create(value: unknown) {
    return this.queue(() => {
      const input = ProjectInputSchema.parse(value), now = new Date().toISOString(), timelineId = randomUUID();
      const project = parseProject({ schemaVersion: 1, id: randomUUID(), name: input.name, revision: 0,
        createdAt: now, updatedAt: now, settings: input.settings, mediaAssets: {},
        timelines: { [timelineId]: { id: timelineId, name: 'Main timeline', trackIds: [], tracks: {}, clips: {} } },
        activeTimelineId: timelineId, scenes: {}, animations: {} });
      this.fingerprint = null;
      this.state = { sessionId: randomUUID(), project, filePath: null, savedRevision: null, dirty: true, warning: null };
      return this.current()!;
    });
  }
  open(file: string) {
    return this.queue(async () => {
      const result = await this.repository.load(file);
      this.fingerprint = result.fingerprint;
      this.state = { sessionId: randomUUID(), project: result.project, filePath: file,
        savedRevision: result.project.revision, dirty: false, warning: null };
      return this.current()!;
    });
  }
  update(value: unknown) {
    return this.queue(() => {
      const input = UpdateSchema.parse(value);
      const state = this.checked({ sessionId: input.sessionId, expectedRevision: input.expectedRevision });
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(state.project.updatedAt) + 1)).toISOString();
      state.project = parseProject({ ...state.project, ...input.changes,
        revision: state.project.revision + 1, updatedAt });
      state.dirty = true; state.warning = null;
      return this.current()!;
    });
  }
  save(value: unknown, choosePath: () => Promise<string | null>) {
    return this.queue(async () => {
      const state = this.checked(value);
      const file = state.filePath ?? await choosePath();
      if (!file) return this.current()!;
      const result = await this.repository.save(file, state.project, this.fingerprint);
      this.fingerprint = result.fingerprint;
      state.filePath = file; state.savedRevision = state.project.revision; state.dirty = false; state.warning = result.warning;
      return this.current()!;
    });
  }
}
