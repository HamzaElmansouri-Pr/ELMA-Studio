import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { PreviewService } from './preview.ts';
export async function previewResponse(request: Request, service: PreviewService): Promise<Response> {
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method) || url.host !== 'cache' || !/^\/[a-f0-9-]{36}\.(png|mp4)$/.test(url.pathname)) return new Response(null, { status: 404 });
  const item = service.resolve(url.pathname.slice(1)); if (!item) return new Response(null, { status: 410 });
  try {
    const { size } = await stat(item.file), range = request.headers.get('range'); let start = 0, end = size - 1, status = 200;
    const headers = new Headers({ 'Content-Type': item.kind === 'still' ? 'image/png' : 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      if (!match[1]) start = Math.max(0, size - Number(match[2])); else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      status = 206; headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    headers.set('Content-Length', String(end - start + 1));
    if (request.method === 'HEAD') return new Response(null, { status, headers });
    const stream = createReadStream(item.file, { start, end });
    const aborted = () => stream.destroy(); request.signal.addEventListener('abort', aborted, { once: true });
    stream.once('close', () => request.signal.removeEventListener('abort', aborted));
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
  } catch { return new Response(null, { status: 404 }); }
}
