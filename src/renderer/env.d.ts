import type { DesktopApi } from '../shared/ipc.ts';
declare global { interface Window { elma: DesktopApi } }
