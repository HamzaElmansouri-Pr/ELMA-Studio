import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, rename, unlink, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { sourceIdentity } from './media.ts';
import type { MediaAsset } from '../shared/media.ts';
import { ProjectError } from '../shared/project.ts';
const execute = promisify(execFile);
export class ThumbnailCache {
  private directory: string;
  private pending: Promise<unknown> = Promise.resolve();
  private active = new Map<string, Promise<string | null>>();
  constructor(directory: string) { this.directory = directory; }
  get(sessionId: string, asset: MediaAsset): Promise<string | null> {
    if (asset.kind === 'audio' || asset.availability.status !== 'online') return Promise.resolve(null);
    const key = createHash('sha256').update(JSON.stringify([sessionId, asset.id, asset.locator.path, asset.identity, asset.contentHash])).digest('hex');
    const existing = this.active.get(key); if (existing) return existing;
    const task = this.pending.then(() => this.generate(key, asset));
    this.pending = task.catch(() => undefined); this.active.set(key, task);
    task.finally(() => this.active.delete(key)).catch(() => undefined);
    return task;
  }
  private async generate(key: string, asset: MediaAsset) {
    const identity = await sourceIdentity(asset.locator.path);
    if (JSON.stringify(identity) !== JSON.stringify(asset.identity)) throw new ProjectError('SOURCE_CHANGED', 'Thumbnail source changed since import.');
    await mkdir(this.directory, { recursive: true });
    const target = join(this.directory, key + '.jpg');
    let bytes: Buffer;
    try { bytes = await readFile(target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const temporary = join(this.directory, `${key}.${randomUUID()}.tmp.jpg`);
      try {
        const stream = asset.streams.find(s => s.kind === 'video' && !s.attachedPicture)!;
        await execute('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-i', asset.locator.path,
          '-map', `0:${stream.index}`, '-frames:v', '1', '-vf', 'scale=160:90:force_original_aspect_ratio=decrease',
          '-threads', '1', '-q:v', '5', '-f', 'image2', '-update', '1', temporary], { timeout: 10000, maxBuffer: 128 * 1024 });
        bytes = await readFile(temporary);
        if (bytes.length > 256 * 1024) throw new Error('Thumbnail exceeds size limit.');
        if (JSON.stringify(await sourceIdentity(asset.locator.path)) !== JSON.stringify(identity)) throw new Error('Source changed during thumbnail generation.');
        await rename(temporary, target);
        // Small disposable cache, oldest first, with one worker and a 20 MiB bound.
        const entries = await Promise.all((await readdir(this.directory)).filter(f => f.endsWith('.jpg')).map(async name => ({ name, info: await stat(join(this.directory, name)) })));
        let total = entries.reduce((sum, entry) => sum + entry.info.size, 0);
        for (const entry of entries.sort((a, b) => a.info.mtimeMs - b.info.mtimeMs)) {
          if (total <= 20 * 1024 * 1024) break;
          await unlink(join(this.directory, entry.name)); total -= entry.info.size;
        }
      } finally { await unlink(temporary).catch(() => undefined); }
    }
    if (bytes.length > 256 * 1024) throw new Error('Invalid cached thumbnail size.');
    return 'data:image/jpeg;base64,' + bytes.toString('base64');
  }
}
