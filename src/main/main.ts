import { sourceDescription } from './relink.ts';
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ExportService } from './export.ts';
import { PreviewService } from './preview.ts';
import { previewResponse } from './preview-protocol.ts';
import { generationResponse } from './generation/protocol.ts';
import { z } from 'zod';
import { ThumbnailCache } from './thumbnails.ts';
import { RevisionSchema } from '../shared/project.ts';
import { ProjectService } from './projects.ts';
import { detectFfprobe } from './probe.ts';
import { TranscriptionService, detectTranscription } from './transcribe.ts';
import { ShortsExportService } from './shorts-export.ts';
import { GenerationQueue } from './generation/queue.ts';
import { VoxcpmEngine, detectVoxcpm } from './generation/voxcpm.ts';
import { MapcastEngine, detectMapcast } from './generation/mapcast.ts';
import { ManimEngine, detectManim } from './generation/manim.ts';
import { HistoricalEngine } from './generation/historical.ts';
import { toSrt, toVtt } from '../shared/transcript.ts';
import { writeFile, readFile } from 'node:fs/promises';
import { parseSrt } from '../shared/text.ts';
import { sourceIdentity } from './media.ts';
import { channels } from '../shared/ipc.ts';
import { EngineStatusSchema } from '../shared/generation.ts';
import type { EngineStatus } from '../shared/generation.ts';
import { ProjectError } from '../shared/project.ts';
import type { Result } from '../shared/ipc.ts';

protocol.registerSchemesAsPrivileged([{ scheme: 'elma-preview', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }, { scheme: 'elma-generated', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);
const projects = new ProjectService();
const exports = new ExportService(() => projects.current());
const transcriptions = new TranscriptionService();
const shortsExports = new ShortsExportService(() => projects.current());
const generationOutput = () => join(app.getPath('userData'), 'generated');
// Python needs real files outside the packaged app.asar archive.
const animationRoot = app.isPackaged ? process.resourcesPath : join(__dirname, '../..');
const generations = new GenerationQueue({ voxcpm2: new VoxcpmEngine(generationOutput), mapcast: new MapcastEngine(generationOutput), manim: new ManimEngine(generationOutput, animationRoot), historical: new HistoricalEngine(generationOutput) }, generationOutput);
let previews: PreviewService | undefined;
let window: BrowserWindow;
let closing = false;
let draftDirty = false;
app.setName('ELMA Studio');
// Serialize dialog-backed transitions too, so New/Open cannot race a Save dialog.
let commands: Promise<unknown> = Promise.resolve();
const devUrl = process.env.ELMA_DEV_URL;
// Linux GPU buffer imports can crash Chromium's decoder even for valid H.264.
const softwareVideo = process.argv.includes('--software-video');
if (softwareVideo) app.disableHardwareAcceleration();
if (softwareVideo || process.platform === 'linux') app.commandLine.appendSwitch('disable-accelerated-video-decode');
async function discardChanges() {
  if (!projects.current()?.dirty && !draftDirty) return true;
  const choice = await dialog.showMessageBox(window, { type: 'question', title: 'Unsaved project',
    message: 'Discard unsaved project changes?', buttons: ['Keep editing', 'Discard changes'], defaultId: 0, cancelId: 0 });
  return choice.response === 1;
}
function trusted(event: IpcMainInvokeEvent) {
  const url = event.senderFrame?.url;
  if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
      !(devUrl ? url?.startsWith(devUrl + '/') : url === pathToFileURL(join(__dirname, '../renderer/index.html')).href))
    throw new ProjectError('INVALID_SENDER', 'IPC request rejected.');
}
function register<T>(channel: string, action: (value: unknown) => Promise<T> | T, serial = true) {
  ipcMain.handle(channel, (event, value): Promise<Result<T>> => {
    const run = async (): Promise<Result<T>> => {
      try { trusted(event); const before = projects.current(); const result = await action(value); const after = projects.current();
        if (serial && (before?.sessionId !== after?.sessionId || before?.project.revision !== after?.project.revision)) previews?.invalidate();
        return { ok: true, value: result }; }
      catch (error) { return { ok: false, error: { code: error instanceof ProjectError ? error.code : 'REQUEST_FAILED',
        message: error instanceof Error ? error.message : 'Operation failed.' } }; }
    };
    if (!serial) return run();
    const result = commands.then(run); commands = result.catch(() => undefined); return result;
  });
}
async function createWindow() {
  previews = new PreviewService(join(app.getPath('userData'), 'cache', 'previews'), () => projects.current());
  protocol.handle('elma-preview', request => previewResponse(request, previews!));
  protocol.handle('elma-generated', request => generationResponse(request, generationOutput()));
  window = new BrowserWindow({ width: 1480, height: 980, minWidth: 1000, minHeight: 720,
    title: 'ELMA Studio', backgroundColor: '#101216', show: false,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'ELMA Studio', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'togglefullscreen' }] },
  ]));
  window.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => { if (isMainFrame) previews?.invalidate(true); });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!(devUrl ? url.startsWith(devUrl + '/') : url === window.webContents.getURL())) event.preventDefault();
  });
  window.once('ready-to-show', () => window.show());
  window.on('close', event => {
    if (!closing && (projects.current()?.dirty || draftDirty)) {
      event.preventDefault();
      commands = commands.then(async () => { if (await discardChanges()) { closing = true; window.close(); } });
    }
  });
  register(channels.chooseExport, async value => {
    const request = RevisionSchema.parse(value), state = projects.current();
    if (!state || state.sessionId !== request.sessionId || state.project.revision !== request.expectedRevision)
      throw new ProjectError('STALE_REVISION', 'Project changed. Reopen export settings.');
    const result = await dialog.showSaveDialog(window, { title: 'Export MP4 video', defaultPath: `${state.project.name.replace(/[^a-zA-Z0-9 _-]/g, '_')}.mp4`, filters: [{ name: 'MP4 video', extensions: ['mp4'] }] });
    return result.canceled || !result.filePath ? null : exports.destination(result.filePath, request.sessionId);
  }, false);
  register(channels.startExport, value => exports.start(value), false);
  register(channels.exportStatus, value => exports.status(z.uuid().parse(value)), false);
  register(channels.cancelExport, value => exports.cancel(z.uuid().parse(value)), false);
  register(channels.preview, value => previews!.request(value), false);
  register(channels.cancelPreview, value => previews!.cancel(z.number().int().positive().parse(value)), false);
  register(channels.setDraftDirty, value => { if (typeof value !== 'boolean') throw new ProjectError('INVALID_REQUEST', 'Expected a boolean.'); draftDirty = value; }, false);
  register(channels.current, () => projects.current());
  register(channels.newProject, async value => { if (!await discardChanges()) return null; const result = await projects.create(value); draftDirty = false; return result; });
  register(channels.openProject, async () => {
    if (!await discardChanges()) return null;
    const result = await dialog.showOpenDialog(window, { title: 'Open ELMA project', properties: ['openFile'], filters: [{ name: 'ELMA project', extensions: ['json'] }] });
    if (result.canceled || !result.filePaths[0]) return null;
    const opened = await projects.open(result.filePaths[0]); draftDirty = false; return opened;
  });
  const thumbnails = new ThumbnailCache(join(app.getPath('userData'), 'cache', 'thumbnails'));
  register(channels.relinkMedia, value => projects.relinkMedia(value, async () => {
    const result = await dialog.showOpenDialog(window, { title: 'Relink source', properties: ['openFile'], filters: [{ name: 'Local media', extensions: ['mp4', 'mov', 'webm', 'mkv', 'wav', 'mp3', 'm4a', 'flac', 'png', 'jpg', 'jpeg', 'webp'] }, { name: 'All files', extensions: ['*'] }] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  }, async (original, replacement) => {
    const choice = await dialog.showMessageBox(window, { type: 'warning', title: 'Confirm source replacement', message: 'Replacement content differs or the original content cannot be verified.', detail: `Existing clips keep their stream indices, in-points and timing. Review both sources before replacing.\n\nOLD SOURCE\n${sourceDescription(original)}\n\nNEW SOURCE\n${sourceDescription(replacement)}`, buttons: ['Cancel', 'Replace source'], defaultId: 0, cancelId: 0, noLink: true });
    return choice.response === 1;
  }));
  register(channels.importRemotionRender, value => projects.importRemotionRender(value, async () => {
    const result = await dialog.showOpenDialog(window, { title: 'Import Remotion Render', properties: ['openFile'], filters: [{ name: 'Rendered MP4', extensions: ['mp4'] }] });
    return result.canceled ? [] : result.filePaths.slice(0, 1);
  }));
  register(channels.importSubtitles,value=>projects.importSubtitles(value,async()=>{const result=await dialog.showOpenDialog(window,{title:'Import SRT subtitles',properties:['openFile'],filters:[{name:'SubRip subtitles',extensions:['srt']}]});return result.canceled?null:result.filePaths[0];}));
  register(channels.importMedia, async value => {
    const request = RevisionSchema.parse(value);
    return projects.importMedia(request, async () => {
      const result = await dialog.showOpenDialog(window, { title: 'Import media', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'webm', 'mkv', 'wav', 'mp3', 'm4a', 'flac', 'png', 'jpg', 'jpeg', 'webp'] }, { name: 'All files', extensions: ['*'] }] });
      return result.canceled ? [] : result.filePaths;
    });
  });
  register(channels.thumbnail, async value => {
    const request = z.strictObject({ sessionId: z.uuid(), assetId: z.uuid() }).parse(value);
    const state = projects.current();
    if (state?.sessionId !== request.sessionId || !state.project.mediaAssets[request.assetId])
      throw new ProjectError('STALE_ASSET', 'This asset is no longer in the open project.');
    return thumbnails.get(request.sessionId, state.project.mediaAssets[request.assetId]);
  }, false);
  register(channels.edit, value => projects.edit(value));
  register(channels.undo, value => projects.history(value, 'undo'));
  register(channels.redo, value => projects.history(value, 'redo'));
  register(channels.updateProject, value => projects.update(value));
  register(channels.saveProject, value => projects.save(value, async () => {
    const result = await dialog.showSaveDialog(window, { title: 'Save ELMA project', defaultPath: 'project.elma.json', filters: [{ name: 'ELMA project', extensions: ['json'] }] });
    return result.canceled ? null : result.filePath ?? null;
  }));
  register(channels.detectFfprobe, () => detectFfprobe(), false);
  register(channels.detectTranscription, () => detectTranscription(), false);
  register(channels.transcriptionStatus, () => transcriptions.status(), false);
  register(channels.cancelTranscription, () => transcriptions.cancel(), false);
  register(channels.startTranscription, async value => {
    const request = RevisionSchema.extend({ assetId: z.uuid(), language: z.enum(['en', 'fr', 'ar', 'ary']) }).parse(value);
    const state = projects.current();
    if (state?.sessionId !== request.sessionId || state.project.revision !== request.expectedRevision)
      throw new ProjectError('STALE_REVISION', 'Command targets an older project revision.');
    const asset = state.project.mediaAssets[request.assetId];
    if (!asset) throw new ProjectError('MISSING_ASSET', 'Select an existing media asset.');
    if (asset.kind === 'image') throw new ProjectError('INCOMPATIBLE_ASSET', 'Transcription requires audio or video.');
    if (asset.availability.status !== 'online') throw new ProjectError('MISSING_SOURCE', 'Relink the source before transcribing.');
    return transcriptions.start({ assetId: asset.id, path: asset.locator.path, language: request.language },
      async transcript => { await projects.edit({ sessionId: state.sessionId, command: { id: crypto.randomUUID(), projectId: state.project.id,
        expectedRevision: projects.current()!.project.revision, origin: 'ai', intent: 'Add transcript', operation: { type: 'addTranscript', transcript } } }); });
  }, false);
  register(channels.shortsExportStatus, () => shortsExports.status(), false);
  register(channels.cancelShortsExport, value => shortsExports.cancel((value as { jobId?: string } | undefined)?.jobId), false);
  register(channels.chooseDirectory, async () => {
    const result = await dialog.showOpenDialog(window, { title: 'Choose Shorts output folder', properties: ['openDirectory', 'createDirectory'] });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  }, false);
  register(channels.startShortsExport, value => shortsExports.start(value));
  // One engine's detection failing must not hide the others: each probe falls back to unavailable.
  const attempt = async <T>(run: () => Promise<T>, fallback: T): Promise<T> => { try { return await run(); } catch { return fallback; } };
  register(channels.generationEngines, async () => {
    const found = await attempt(detectVoxcpm, { python: null, model: null, version: null, detail: 'Voice engine detection failed.' });
    const maps = await attempt(detectMapcast, { available: false, binary: null, version: null, detail: 'Mapcast detection failed.' });
    const animations = await attempt(detectManim, { available: false, python: null, version: null, detail: 'Manim detection failed.' });
    const stills = await attempt(() => new HistoricalEngine(generationOutput).status(), { status: 'unavailable' as const, version: null, detail: 'FFmpeg detection failed.' });
    return [{
      id: 'voxcpm2', label: 'VoxCPM2 voice', version: found.version,
      status: found.python && found.model ? 'available' : 'unavailable', detail: found.detail,
      capabilities: ['narration', 'paragraph-generation', 'reference-audio'],
      resources: { device: 'cpu', modelBytes: found.model ? 4957000000 : null, memoryBytes: null },
    }, {
      id: 'mapcast', label: 'Mapcast geographic scenes', version: maps.version,
      status: maps.available ? 'available' : 'unavailable', detail: maps.detail,
      capabilities: ['map-video', 'map-still', 'data-map', 'camera-moves'],
      resources: { device: 'cpu', modelBytes: null, memoryBytes: null },
    }, {
      id: 'manim', label: 'Manim animations', version: animations.version,
      status: animations.available ? 'available' : 'unavailable', detail: animations.detail,
      capabilities: ['diagram-video', 'chart-video', 'timeline-video', 'math-video'],
      resources: { device: 'cpu', modelBytes: null, memoryBytes: null },
    }, {
      id: 'historical', label: 'Historical photo animation', version: stills.version,
      status: stills.status === 'available' ? 'available' : 'unavailable', detail: stills.detail,
      capabilities: ['ken-burns', 'camera-pan', 'parallax', 'depth-map'],
      resources: { device: 'cpu', modelBytes: null, memoryBytes: null },
    }] satisfies EngineStatus[];
  }, false);
  register(channels.startGeneration, value => generations.enqueue(value));
  register(channels.generationStatus, () => generations.status(), false);
  register(channels.cancelGeneration, value => generations.cancel((value as { jobId?: string } | undefined)?.jobId), false);
  register(channels.importGeneration, async value => {
    const request = RevisionSchema.extend({ jobId: z.uuid() }).parse(value);
    const job = generations.status().jobs.find(entry => entry.id === request.jobId);
    if (!job?.output || !job.provenance) throw new ProjectError('MISSING_OUTPUT', 'That generation has no published output.');
    return projects.importMedia({ sessionId: request.sessionId, expectedRevision: request.expectedRevision },
      async () => [job.output!.path], undefined, job.provenance);
  });
  register(channels.importTranscript, async value => {
    const request = RevisionSchema.extend({ assetId: z.uuid(), language: z.enum(['en', 'fr', 'ar', 'ary']) }).parse(value);
    const state = projects.current();
    if (state?.sessionId !== request.sessionId || state.project.revision !== request.expectedRevision)
      throw new ProjectError('STALE_REVISION', 'Command targets an older project revision.');
    const asset = state.project.mediaAssets[request.assetId];
    if (!asset) throw new ProjectError('MISSING_ASSET', 'Select an existing media asset.');
    const picked = await dialog.showOpenDialog(window, { title: 'Import SRT transcript', properties: ['openFile'], filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const cues = parseSrt(await readFile(picked.filePaths[0], 'utf8'), state.project.settings.fps);
    if (!cues.length) throw new ProjectError('EMPTY_TRANSCRIPT', 'That SRT file contains no cues.');
    const transcript = { id: crypto.randomUUID(), assetId: asset.id, language: request.language, model: 'imported-srt',
      createdAt: new Date().toISOString(), source: await sourceIdentity(asset.locator.path).catch(() => ({ size: 0, mtimeMs: 0 })),
      segments: cues.map(cue => ({ id: crypto.randomUUID(), start: cue.start, duration: cue.duration, text: cue.text.content })) };
    const session = await projects.edit({ sessionId: state.sessionId, command: { id: crypto.randomUUID(), projectId: state.project.id,
      expectedRevision: projects.current()!.project.revision, origin: 'ui', intent: 'Import SRT transcript', operation: { type: 'addTranscript', transcript } } });
    return { id: crypto.randomUUID(), assetId: asset.id, status: 'succeeded', phase: 'Imported', progress: 100,
      transcript: session.project.transcripts?.[transcript.id] ?? null, error: null, elapsedMs: 0 };
  });
  register(channels.exportTranscript, async value => {
    const request = RevisionSchema.extend({ transcriptId: z.uuid(), format: z.enum(['srt', 'vtt']) }).parse(value);
    const state = projects.current();
    if (state?.sessionId !== request.sessionId) throw new ProjectError('STALE_REVISION', 'This project is no longer open.');
    const transcript = state.project.transcripts?.[request.transcriptId];
    if (!transcript) throw new ProjectError('MISSING_TRANSCRIPT', 'Select an existing transcript.');
    const result = await dialog.showSaveDialog(window, { title: `Export ${request.format.toUpperCase()} subtitles`,
      defaultPath: `transcript.${request.format}`, filters: [{ name: request.format.toUpperCase(), extensions: [request.format] }] });
    if (result.canceled || !result.filePath) return null;
    await writeFile(result.filePath, request.format === 'srt' ? toSrt(transcript.segments) : toVtt(transcript.segments), { encoding: 'utf8', flag: 'w' });
    return result.filePath;
  });
  if (devUrl) await window.loadURL(devUrl); else await window.loadFile(join(__dirname, '../renderer/index.html'));
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(createWindow).catch(error => { dialog.showErrorBox('ELMA Studio could not start', String(error)); app.quit(); });
  app.on('window-all-closed', () => app.quit());
}

let quitting = false;
app.on('will-quit', event => { if (previews && !quitting) { event.preventDefault(); quitting = true; void Promise.all([previews.dispose(), exports.dispose(), transcriptions.dispose(), shortsExports.dispose(), generations.dispose()]).finally(() => app.quit()); } });
