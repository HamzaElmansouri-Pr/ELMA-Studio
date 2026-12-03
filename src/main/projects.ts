import { randomUUID } from 'node:crypto';
import { ProjectRepository } from './persistence.ts';
import { ProjectInputSchema, RevisionSchema, UpdateSchema, parseProject, ProjectError } from '../shared/project.ts';
import { probeMedia, refreshAsset } from './media.ts';
import type { ImportIssue } from '../shared/media.ts';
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
      const refreshed = [];
      for (const asset of Object.values(result.project.mediaAssets)) refreshed.push(await refreshAsset(asset));
      const mediaAssets = Object.fromEntries(refreshed.map(asset => [asset.id, asset]));
      if (JSON.stringify(mediaAssets) !== JSON.stringify(result.project.mediaAssets)) {
        this.state.project = parseProject({ ...result.project, mediaAssets, revision: result.project.revision + 1,
          updatedAt: new Date(Math.max(Date.now(), Date.parse(result.project.updatedAt) + 1)).toISOString() });
        this.state.dirty = true;
      }
      return this.current()!;
    });
  }
  importMedia(value: unknown, chooseFiles: () => Promise<string[]>) {
    return this.queue(async () => {
      const state = this.checked(value), files = await chooseFiles();
      if (files.length > 100) throw new ProjectError('IMPORT_LIMIT', 'Import at most 100 files at a time.');
      const mediaAssets = { ...state.project.mediaAssets }, issues: ImportIssue[] = [];
      let imported = 0, duplicates = 0;
      for (const file of files) {
        try {
          const asset = await probeMedia(file);
          const duplicate = Object.values(mediaAssets).find(existing => existing.locator.path === asset.locator.path &&
            existing.identity.size === asset.identity.size && existing.identity.mtimeMs === asset.identity.mtimeMs);
          if (duplicate) {
            duplicates++;
            mediaAssets[duplicate.id] = { ...duplicate, availability: asset.availability };
          } else {
            for (const existing of Object.values(mediaAssets)) if (existing.locator.path === asset.locator.path)
              mediaAssets[existing.id] = { ...existing, availability: { status: 'unsupported', detail: 'Source changed since import. A new asset records the inspected replacement.' } };
            mediaAssets[asset.id] = asset; imported++;
          }
        } catch (error) {
          issues.push({ file, code: error instanceof ProjectError ? error.code : 'IMPORT_FAILED', message: error instanceof Error ? error.message : 'Import failed.' });
        }
      }
      if (JSON.stringify(mediaAssets) !== JSON.stringify(state.project.mediaAssets)) {
        const updatedAt = new Date(Math.max(Date.now(), Date.parse(state.project.updatedAt) + 1)).toISOString();
        state.project = parseProject({ ...state.project, mediaAssets, revision: state.project.revision + 1, updatedAt });
        state.dirty = true; state.warning = null;
      }
      return { session: this.current()!, imported, duplicates, issues };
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
