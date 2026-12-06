import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../shared/ipc.ts';
import { channels } from '../shared/ipc.ts';

const api: DesktopApi = {
  importSubtitles:request=>ipcRenderer.invoke(channels.importSubtitles,request),
  chooseExport: request => ipcRenderer.invoke(channels.chooseExport, request),
  startExport: request => ipcRenderer.invoke(channels.startExport, request),
  exportStatus: id => ipcRenderer.invoke(channels.exportStatus, id),
  cancelExport: id => ipcRenderer.invoke(channels.cancelExport, id),
  preview: request => ipcRenderer.invoke(channels.preview, request),
  cancelPreview: sequence => ipcRenderer.invoke(channels.cancelPreview, sequence),
  edit: request => ipcRenderer.invoke(channels.edit, request),
  undo: request => ipcRenderer.invoke(channels.undo, request),
  redo: request => ipcRenderer.invoke(channels.redo, request),
  relinkMedia: request => ipcRenderer.invoke(channels.relinkMedia, request),
  importRemotionRender: request => ipcRenderer.invoke(channels.importRemotionRender, request),
  importMedia: request => ipcRenderer.invoke(channels.importMedia, request),
  thumbnail: request => ipcRenderer.invoke(channels.thumbnail, request),
  setDraftDirty: dirty => ipcRenderer.invoke(channels.setDraftDirty, dirty),
  current: () => ipcRenderer.invoke(channels.current),
  newProject: input => ipcRenderer.invoke(channels.newProject, input),
  openProject: () => ipcRenderer.invoke(channels.openProject),
  updateProject: request => ipcRenderer.invoke(channels.updateProject, request),
  saveProject: request => ipcRenderer.invoke(channels.saveProject, request),
  detectFfprobe: () => ipcRenderer.invoke(channels.detectFfprobe),
  detectTranscription: () => ipcRenderer.invoke(channels.detectTranscription),
  startTranscription: request => ipcRenderer.invoke(channels.startTranscription, request),
  transcriptionStatus: () => ipcRenderer.invoke(channels.transcriptionStatus),
  cancelTranscription: () => ipcRenderer.invoke(channels.cancelTranscription),
  exportTranscript: request => ipcRenderer.invoke(channels.exportTranscript, request),
  importTranscript: request => ipcRenderer.invoke(channels.importTranscript, request),
  startShortsExport: request => ipcRenderer.invoke(channels.startShortsExport, request),
  shortsExportStatus: () => ipcRenderer.invoke(channels.shortsExportStatus),
  cancelShortsExport: request => ipcRenderer.invoke(channels.cancelShortsExport, request),
  chooseDirectory: () => ipcRenderer.invoke(channels.chooseDirectory),
};
contextBridge.exposeInMainWorld('elma', Object.freeze(api));
