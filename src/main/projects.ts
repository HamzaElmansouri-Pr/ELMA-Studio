import { randomUUID } from 'node:crypto';
import { ProjectRepository } from './persistence.ts';
import { ProjectInputSchema, RevisionSchema, UpdateSchema, parseProject, ProjectError } from '../shared/project.ts';
import { CommandSchema, planCommand } from '../domain/commands.ts';
import { z } from 'zod';
import type { Timeline } from '../shared/timeline.ts';
import { probeMedia, refreshAsset } from './media.ts';
import type { ImportIssue } from '../shared/media.ts';
import type { ProjectSession } from '../shared/project.ts';

export class ProjectService {
  private state: Omit<ProjectSession, 'history'> | null = null;
  private undo: { before: Record<string, Timeline>; after: Record<string, Timeline>; bytes: number }[] = [];
  private redo: typeof this.undo = [];
  private fingerprint: string | null = null;
  private pending: Promise<unknown> = Promise.resolve();
  private repository: ProjectRepository;
  constructor(repository = new ProjectRepository()) { this.repository = repository; }
  current(): ProjectSession | null { return this.state ? structuredClone({ ...this.state, history: { undo: this.undo.length, redo: this.redo.length } }) : null; }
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
      this.undo = []; this.redo = [];
      this.fingerprint = null;
      this.state = { sessionId: randomUUID(), project, filePath: null, savedRevision: null, dirty: true, warning: null };
      return this.current()!;
    });
  }
  open(file: string) {
    return this.queue(async () => {
      const result = await this.repository.load(file);
      this.undo = []; this.redo = [];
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
        state.dirty = true; state.warning = null; this.redo = [];
      }
      return { session: this.current()!, imported, duplicates, issues };
    });
  }
  edit(value: unknown) {
    return this.queue(() => {
      const input = z.strictObject({ sessionId: z.uuid(), command: CommandSchema }).parse(value);
      const state = this.checked({ sessionId: input.sessionId, expectedRevision: input.command.expectedRevision });
      const planned = planCommand(state.project, input.command);
      const before = structuredClone(state.project.timelines), after = structuredClone(planned.timelines);
      if (JSON.stringify(before) === JSON.stringify(after)) return this.current()!;
      const bytes = Buffer.byteLength(JSON.stringify([before, after]));
      if (bytes > 32 * 1024 * 1024) throw new ProjectError('HISTORY_LIMIT', 'Edit exceeds the history memory budget.');
      this.commitTimelines(after);
      this.undo.push({ before, after, bytes }); this.redo = [];
      while (this.undo.length > 100 || this.undo.reduce((sum, entry) => sum + entry.bytes, 0) > 32 * 1024 * 1024) this.undo.shift();
      return this.current()!;
    });
  }
  history(value: unknown, direction: 'undo' | 'redo') {
    return this.queue(() => {
      this.checked(value);
      const from = direction === 'undo' ? this.undo : this.redo, to = direction === 'undo' ? this.redo : this.undo;
      const entry = from.at(-1);
      if (!entry) throw new ProjectError('EMPTY_HISTORY', `Nothing to ${direction}.`);
      // History deliberately restores track locks as part of the original action.
      this.commitTimelines(direction === 'undo' ? entry.before : entry.after);
      from.pop(); to.push(entry);
      return this.current()!;
    });
  }
  private commitTimelines(timelines: Record<string, Timeline>) {
    const state = this.state!;
    state.project = parseProject({ ...state.project, timelines: structuredClone(timelines), revision: state.project.revision + 1,
      updatedAt: new Date(Math.max(Date.now(), Date.parse(state.project.updatedAt) + 1)).toISOString() });
    state.dirty = true; state.warning = null;
  }
  update(value: unknown) {
    return this.queue(() => {
      const input = UpdateSchema.parse(value);
      const state = this.checked({ sessionId: input.sessionId, expectedRevision: input.expectedRevision });
      const settingsChanged = JSON.stringify(input.changes.settings) !== JSON.stringify(state.project.settings);
      if (settingsChanged && Object.values(state.project.timelines).some(t => Object.keys(t.clips).length))
        throw new ProjectError('SETTINGS_LOCKED', 'Project format is fixed while clips exist. Remove clips before changing settings.');
      if (settingsChanged) { this.undo = []; this.redo = []; }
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
