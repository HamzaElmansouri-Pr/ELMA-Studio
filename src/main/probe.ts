import { execFile } from 'node:child_process';
import type { ProbeStatus } from '../shared/ipc.ts';

export function detectFfprobe(binary = 'ffprobe', timeout = 3000): Promise<ProbeStatus> {
  return new Promise(resolve => {
    execFile(binary, ['-version'], { timeout, maxBuffer: 128 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) resolve({ available: false, version: null, detail: error.killed ? 'FFprobe detection timed out.' : 'FFprobe is unavailable on PATH.' });
      else resolve({ available: true, version: stdout.split('\n')[0]?.trim() ?? '', detail: 'Local FFprobe is available.' });
    });
  });
}
