import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../shared/ipc.ts';
import { channels } from '../shared/ipc.ts';

const api: DesktopApi = {
  setDraftDirty: dirty => ipcRenderer.invoke(channels.setDraftDirty, dirty),
  current: () => ipcRenderer.invoke(channels.current),
  newProject: input => ipcRenderer.invoke(channels.newProject, input),
  openProject: () => ipcRenderer.invoke(channels.openProject),
  updateProject: request => ipcRenderer.invoke(channels.updateProject, request),
  saveProject: request => ipcRenderer.invoke(channels.saveProject, request),
  detectFfprobe: () => ipcRenderer.invoke(channels.detectFfprobe),
};
contextBridge.exposeInMainWorld('elma', Object.freeze(api));
