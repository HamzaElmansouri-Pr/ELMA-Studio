import { open, readFile, lstat, rename, unlink } from 'node:fs/promises';
import { dirname, basename, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parseProject, ProjectError } from '../shared/project.ts';
import type { Project } from '../shared/project.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
async function readSnapshot(file: string) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new ProjectError('INVALID_PATH', 'Choose a regular project file, not a link or directory.');
  if (info.size > 4 * 1024 * 1024) throw new ProjectError('INVALID_PROJECT', 'Project exceeds the 4 MiB shell document limit.');
  const text = await readFile(file, 'utf8');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new ProjectError('INVALID_PROJECT', 'Project is not valid JSON.'); }
  return { project: parseProject(value), text, fingerprint: hash(text) };
}
async function readOptional(file: string) {
  try { return await readSnapshot(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}
async function durableFile(file: string, text: string) {
  const handle = await open(file, 'wx', 0o600);
  try { await handle.writeFile(text, 'utf8'); await handle.sync(); } finally { await handle.close(); }
}
async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
export class ProjectRepository {
  private pending: Promise<unknown> = Promise.resolve();
  private beforeReplace?: () => Promise<void>;
  // A single fault boundary permits deterministic pre-commit failure/crash tests.
  constructor(beforeReplace?: () => Promise<void>) { this.beforeReplace = beforeReplace; }
  async load(file: string) { return readSnapshot(file); }
  save(file: string, input: Project, expectedFingerprint: string | null) {
    const snapshot = parseProject(input);
    const result = this.pending.then(() => this.write(file, snapshot, expectedFingerprint));
    this.pending = result.catch(() => undefined);
    return result;
  }
  private async write(file: string, project: Project, expectedFingerprint: string | null) {
    const previous = await readOptional(file);
    if ((previous?.fingerprint ?? null) !== expectedFingerprint)
      throw new ProjectError('FILE_CONFLICT', 'The destination changed or already exists. Reopen it before saving.');
    if (previous && (previous.project.id !== project.id || project.revision < previous.project.revision ||
      (project.revision === previous.project.revision && JSON.stringify(previous.project) !== JSON.stringify(project))))
      throw new ProjectError('STALE_REVISION', 'An older or conflicting project revision cannot replace this file.');
    const text = JSON.stringify(project, null, 2) + '\n';
    if (Buffer.byteLength(text, 'utf8') > 4 * 1024 * 1024)
      throw new ProjectError('PROJECT_TOO_LARGE', 'Project exceeds the 4 MiB document limit. The previous file was preserved.');
    const temporary = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`);
    const backupTemporary = temporary + '.backup';
    try {
      await durableFile(temporary, text);
      if (previous) {
        await durableFile(backupTemporary, previous.text);
        await rename(backupTemporary, file + '.bak');
        await syncDirectory(dirname(file));
      }
      await this.beforeReplace?.();
      const latest = await readOptional(file);
      if ((latest?.fingerprint ?? null) !== expectedFingerprint)
        throw new ProjectError('FILE_CONFLICT', 'Project changed while saving. The existing file was preserved.');
      await rename(temporary, file); // Commit point: old or new complete JSON, never a partial document.
      let warning: string | null = null;
      try { await syncDirectory(dirname(file)); }
      catch { warning = 'Saved a valid file, but directory durability could not be confirmed. The previous snapshot is in .bak.'; }
      return { fingerprint: hash(text), warning };
    } finally {
      await Promise.all([temporary, backupTemporary].map(path => unlink(path).catch(() => undefined)));
    }
  }
}
