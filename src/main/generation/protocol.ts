import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { Readable } from 'node:stream';

// Serves generated narration, map video and map stills for in-app preview. Only files directly
// inside the generation directory are reachable, so a crafted URL cannot read anything else on disk.
const kinds = { audio: { extension: 'wav', type: 'audio/wav' }, video: { extension: 'mp4', type: 'video/mp4' }, image: { extension: 'png', type: 'image/png' } } as const;

export async function generationResponse(request: Request, directory: string): Promise<Response> {
  const url = new URL(request.url);
  const kind = kinds[url.host as keyof typeof kinds];
  if (!['GET', 'HEAD'].includes(request.method) || !kind || !new RegExp(`^/[\\w.-]+\\.${kind.extension}$`).test(url.pathname)) return new Response(null, { status: 404 });
  const file = resolve(directory, basename(url.pathname));
  if (!file.startsWith(`${resolve(directory)}/`)) return new Response(null, { status: 404 });
  try {
    const { size } = await stat(file), range = request.headers.get('range');
    let start = 0, end = size - 1, status = 200;
    const headers = new Headers({ 'Content-Type': kind.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      if (!match[1]) start = Math.max(0, size - Number(match[2])); else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      status = 206; headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    headers.set('Content-Length', String(end - start + 1));
    if (request.method === 'HEAD') return new Response(null, { status, headers });
    const stream = createReadStream(file, { start, end });
    const aborted = () => stream.destroy(); request.signal.addEventListener('abort', aborted, { once: true });
    stream.once('close', () => request.signal.removeEventListener('abort', aborted));
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
  } catch { return new Response(null, { status: 404 }); }
}
