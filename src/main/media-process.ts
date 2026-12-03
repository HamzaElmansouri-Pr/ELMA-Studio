import { spawn } from 'node:child_process';
import { ProjectError } from '../shared/project.ts';
export function runMediaProcess(binary: string, args: string[], signal: AbortSignal, timeout = 60000, onOutput?: (chunk: string) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new ProjectError('CANCELLED', 'Media operation was cancelled.')); return; }
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '', errors = '', failure: Error | null = null, killer: ReturnType<typeof setTimeout> | undefined;
    const stop = (error: Error) => { if (failure) return; failure = error; child.kill('SIGTERM'); killer = setTimeout(() => child.kill('SIGKILL'), 750); };
    const aborted = () => stop(new ProjectError('CANCELLED', 'Media operation was cancelled.'));
    signal.addEventListener('abort', aborted, { once: true });
    const timer = setTimeout(() => stop(new ProjectError('PREVIEW_TIMEOUT', 'Media operation timed out.')), timeout);
    const clean = () => { clearTimeout(timer); clearTimeout(killer); signal.removeEventListener('abort', aborted); };
    child.stdout.on('data', chunk => { if (onOutput) { try { onOutput(String(chunk)); } catch (error) { stop(error instanceof Error ? error : new Error(String(error))); } return; } output += String(chunk); if (output.length > 1024 * 1024) stop(new Error('Media process output exceeded its limit.')); });
    child.stderr.on('data', chunk => { errors = (errors + String(chunk)).slice(-16384); });
    child.once('error', error => { clean(); reject(new ProjectError('MEDIA_TOOL_UNAVAILABLE', `${binary}: ${error.message}`)); });
    child.once('close', code => { clean(); if (failure) reject(failure); else if (code !== 0) reject(new ProjectError('PREVIEW_FAILED', `${binary} failed: ${errors.trim() || code}`)); else resolve(output); });
  });
}
