import {open} from 'node:fs/promises';
import {parseSrt} from '../shared/text.ts';
import { remotionAsset } from './remotion.ts';
import { generatedAsset } from './generation/asset.ts';
import type { GenerationProvenance } from '../shared/generation.ts';
import { RemotionMetadataSchema } from '../shared/media.ts';
import type { RemotionMetadata } from '../shared/media.ts';
import { hashAsset } from './relink.ts';
import { validateRelink } from '../domain/relink.ts';
import { randomUUID } from 'node:crypto';
import { ProjectRepository } from './persistence.ts';
import { ProjectInputSchema, RevisionSchema, UpdateSchema, parseProject, ProjectError } from '../shared/project.ts';
import { CommandSchema, planCommand } from '../domain/commands.ts';
import type { Transcript } from '../shared/transcript.ts';
import type { ShortProject } from '../shared/shorts.ts';
import { z } from 'zod';
import type { Timeline } from '../shared/timeline.ts';
import { probeMedia, refreshAsset } from './media.ts';
import type { MediaAsset } from '../shared/media.ts';
import type { EditingCommand } from '../domain/commands.ts';
import type { ImportIssue } from '../shared/media.ts';
import type { ProjectSession } from '../shared/project.ts';

export class ProjectService {
  private state: Omit<ProjectSession, 'history'> | null = null;
  private undo: { before: Record<string, Timeline>; after: Record<string, Timeline>; beforeAssets?: Record<string, MediaAsset>; afterAssets?: Record<string, MediaAsset>; beforeTranscripts?: Record<string, Transcript>; afterTranscripts?: Record<string, Transcript>; beforeShorts?: Record<string, ShortProject>; afterShorts?: Record<string, ShortProject>; bytes: number }[] = [];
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
  importSubtitles(value:unknown,chooseFile:()=>Promise<string|null>){
    return this.queue(async()=>{const state=this.checked(value),file=await chooseFile();this.checked(value);if(!file)return this.current()!;
      const handle=await open(file,'r');let content:string;try{if(!(await handle.stat()).isFile())throw Error('Choose a regular SRT file.');const buffer=Buffer.alloc(1048577);let bytesRead=0;while(bytesRead<buffer.length){const part=await handle.read(buffer,bytesRead,buffer.length-bytesRead,bytesRead);if(!part.bytesRead)break;bytesRead+=part.bytesRead;}if(bytesRead>1048576)throw Error('SRT exceeds 1 MiB.');content=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,bytesRead));}finally{await handle.close();}
      this.checked(value);return this.applyCommand({id:randomUUID(),projectId:state.project.id,expectedRevision:state.project.revision,origin:'ui',intent:'Import SRT subtitles',operation:{type:'addTextClips',cues:parseSrt(content,state.project.settings.fps)}});
    });
  }
  importRemotionRender(value: unknown, chooseFiles: () => Promise<string[]>) {
    const request = RevisionSchema.extend({ metadata: RemotionMetadataSchema }).parse(value);
    return this.importMedia({ sessionId: request.sessionId, expectedRevision: request.expectedRevision }, chooseFiles, request.metadata);
  }
  importMedia(value: unknown, chooseFiles: () => Promise<string[]>, remotion?: RemotionMetadata, generation?: GenerationProvenance) {
    return this.queue(async () => {
      const state = this.checked(value), files = await chooseFiles();
      if (files.length > 100) throw new ProjectError('IMPORT_LIMIT', 'Import at most 100 files at a time.');
      const mediaAssets = { ...state.project.mediaAssets }, issues: ImportIssue[] = [];
      let imported = 0, duplicates = 0;
      for (const file of files) {
        try {
          const inspected = await hashAsset(await probeMedia(file));
          const asset = remotion ? remotionAsset(inspected, remotion) : generation ? generatedAsset(inspected, generation) : inspected;
          const duplicate = Object.values(mediaAssets).find(existing => existing.locator.path === asset.locator.path &&
            existing.identity.size === asset.identity.size && existing.identity.mtimeMs === asset.identity.mtimeMs &&
            (!existing.contentHash || existing.contentHash === asset.contentHash));
          if (duplicate) {
            if (remotion && !duplicate.contentHash) throw new ProjectError('RELINK_REQUIRED', 'This existing asset has no recorded content hash. Use Relink source to confirm its content before adding Remotion attribution.');
            duplicates++;
            mediaAssets[duplicate.id] = remotion ? remotionAsset({ ...duplicate, contentHash: asset.contentHash, availability: asset.availability }, { ...RemotionMetadataSchema.strip().parse(duplicate.provenance ?? {}), ...remotion }) : { ...duplicate, availability: asset.availability };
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
  relinkMedia(value: unknown, chooseFile: () => Promise<string | null>, confirm: (oldAsset: MediaAsset, replacement: MediaAsset) => Promise<boolean>) {
    return this.queue(async () => {
      const request = RevisionSchema.extend({ assetId: z.uuid() }).parse(value), state = this.checked({ sessionId: request.sessionId, expectedRevision: request.expectedRevision });
      const original = state.project.mediaAssets[request.assetId];
      if (!original) throw new ProjectError('MISSING_ASSET', 'Select an existing asset.');
      const file = await chooseFile(); if (!file) return this.current()!;
      let replacement = { ...await hashAsset(await probeMedia(file)), id: original.id };
      if (original.provenance?.provider === 'remotion') {
        const { provider: _provider, sourceRenderPath: _path, renderedAt, ...metadata } = original.provenance;
        replacement = remotionAsset(replacement, { ...metadata, ...(original.contentHash === replacement.contentHash && renderedAt ? { renderedAt } : {}) });
      }
      validateRelink(state.project, original.id, replacement);
      // A hash computed now cannot prove the historical content of an old
      // unhashed asset, even if its size/mtime still match. Ask explicitly.
      const originalHash = original.contentHash;
      if (originalHash !== replacement.contentHash && !await confirm({ ...original, ...(originalHash ? { contentHash: originalHash } : {}) }, replacement)) return this.current()!;
      // Dialogs may remain open for minutes: never apply the inspected snapshot to
      // a changed source, even when size/mtime were deliberately preserved.
      const checked = await hashAsset(replacement);
      if (checked.contentHash !== replacement.contentHash) throw new ProjectError('SOURCE_CHANGED', 'Replacement content changed after inspection. Choose it again.');
      this.checked({ sessionId: request.sessionId, expectedRevision: request.expectedRevision });
      return this.applyCommand({ id: randomUUID(), projectId: state.project.id, expectedRevision: request.expectedRevision, origin: 'ui', intent: 'Relink source', operation: { type: 'relinkAsset', assetId: original.id, replacement } });
    });
  }
  edit(value: unknown) {
    return this.queue(() => {
      const input = z.strictObject({ sessionId: z.uuid(), command: CommandSchema }).parse(value);
      this.checked({ sessionId: input.sessionId, expectedRevision: input.command.expectedRevision });
      // The renderer cannot supply fabricated probe metadata or bypass native
      // content confirmation through the generic edit IPC.
      if (input.command.operation.type === 'relinkAsset') throw new ProjectError('RELINK_REQUIRED', 'Use Relink source to inspect and confirm replacement media.');
      return this.applyCommand(input.command);
    });
  }
  private applyCommand(command: EditingCommand) {
    const state = this.state!, planned = planCommand(state.project, command);
    const before = structuredClone(state.project.timelines), after = structuredClone(planned.timelines);
    const operation = command.operation;
    const beforeAssets = operation.type === 'relinkAsset' ? { [operation.assetId]: state.project.mediaAssets[operation.assetId] } : undefined;
    const afterAssets = operation.type === 'relinkAsset' ? { [operation.assetId]: planned.mediaAssets[operation.assetId] } : undefined;
    const transcriptOperation = operation.type === 'addTranscript' || operation.type === 'updateTranscriptSegment' || operation.type === 'deleteTranscript';
    const beforeTranscripts = transcriptOperation ? structuredClone(state.project.transcripts ?? {}) : undefined;
    const afterTranscripts = transcriptOperation ? structuredClone(planned.transcripts ?? {}) : undefined;
    const shortOperation = operation.type === 'saveShort' || operation.type === 'deleteShort';
    const beforeShorts = shortOperation ? structuredClone(state.project.shorts ?? {}) : undefined;
    const afterShorts = shortOperation ? structuredClone(planned.shorts ?? {}) : undefined;
    if (JSON.stringify([before, beforeAssets, beforeTranscripts, beforeShorts]) === JSON.stringify([after, afterAssets, afterTranscripts, afterShorts])) return this.current()!;
    const bytes = Buffer.byteLength(JSON.stringify([before, after, beforeAssets, afterAssets, beforeTranscripts, afterTranscripts, beforeShorts, afterShorts]));
    if (bytes > 32 * 1024 * 1024) throw new ProjectError('HISTORY_LIMIT', 'Edit exceeds the history memory budget.');
    this.commitTimelines(after, afterAssets, afterTranscripts, afterShorts);
    this.undo.push({ before, after, beforeAssets, afterAssets, beforeTranscripts, afterTranscripts, beforeShorts, afterShorts, bytes }); this.redo = [];
    while (this.undo.length > 100 || this.undo.reduce((sum, entry) => sum + entry.bytes, 0) > 32 * 1024 * 1024) this.undo.shift();
    return this.current()!;
  }
  history(value: unknown, direction: 'undo' | 'redo') {
    return this.queue(() => {
      this.checked(value);
      const from = direction === 'undo' ? this.undo : this.redo, to = direction === 'undo' ? this.redo : this.undo;
      const entry = from.at(-1);
      if (!entry) throw new ProjectError('EMPTY_HISTORY', `Nothing to ${direction}.`);
      // History deliberately restores track locks as part of the original action.
      this.commitTimelines(direction === 'undo' ? entry.before : entry.after, direction === 'undo' ? entry.beforeAssets : entry.afterAssets,
        direction === 'undo' ? entry.beforeTranscripts : entry.afterTranscripts, direction === 'undo' ? entry.beforeShorts : entry.afterShorts);
      from.pop(); to.push(entry);
      return this.current()!;
    });
  }
  private commitTimelines(timelines: Record<string, Timeline>, assets?: Record<string, MediaAsset>, transcripts?: Record<string, Transcript>, shorts?: Record<string, ShortProject>) {
    const state = this.state!;
    const next = { ...state.project, timelines: structuredClone(timelines), mediaAssets: { ...state.project.mediaAssets, ...structuredClone(assets ?? {}) }, revision: state.project.revision + 1,
      updatedAt: new Date(Math.max(Date.now(), Date.parse(state.project.updatedAt) + 1)).toISOString() } as Record<string, unknown>;
    // An empty transcript map is omitted so legacy projects keep their original shape.
    if (transcripts !== undefined) { if (Object.keys(transcripts).length) next.transcripts = structuredClone(transcripts); else delete next.transcripts; }
    if (shorts !== undefined) { if (Object.keys(shorts).length) next.shorts = structuredClone(shorts); else delete next.shorts; }
    state.project = parseProject(next);
    state.dirty = true; state.warning = null;
  }
  update(value: unknown) {
    return this.queue(() => {
      const input = UpdateSchema.parse(value);
      const state = this.checked({ sessionId: input.sessionId, expectedRevision: input.expectedRevision });
      const settingsChanged = JSON.stringify(input.changes.settings) !== JSON.stringify(state.project.settings);
      if (settingsChanged && Object.values(state.project.timelines).some(t => (Object.keys(t.clips).length || Object.keys(t.markers ?? {}).length)))
        throw new ProjectError('SETTINGS_LOCKED', 'Project format is fixed while clips or markers exist. Remove clips before changing settings.');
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
