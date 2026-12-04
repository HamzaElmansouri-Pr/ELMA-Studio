import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat, realpath, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { MediaAssetSchema } from '../shared/media.ts';
import type { MediaAsset, MediaStream, Rational } from '../shared/media.ts';
import { time } from '../shared/time.ts';
import { ProjectError } from '../shared/project.ts';
const execute = promisify(execFile);
const rawStream = z.object({ index: z.number().int().nonnegative(), codec_type: z.string(), codec_name: z.string().optional(),
  width: z.number().optional(), height: z.number().optional(), sample_rate: z.string().optional(), channels: z.number().optional(),
  channel_layout: z.string().optional(), start_time: z.string().optional(), duration: z.string().optional(), time_base: z.string().optional(),
  avg_frame_rate: z.string().optional(), r_frame_rate: z.string().optional(), sample_aspect_ratio: z.string().optional(),
  color_space: z.string().optional(), color_transfer: z.string().optional(), color_primaries: z.string().optional(), color_range: z.string().optional(),
  tags: z.object({ rotate: z.string().optional() }).optional(), side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
  disposition: z.object({ attached_pic: z.number().optional() }).optional(),
});
const probeSchema = z.object({ streams: z.array(rawStream).max(64), format: z.object({ format_name: z.string(), tags: z.object({ major_brand: z.string().optional() }).optional(), start_time: z.string().optional(), duration: z.string().optional() }) });
function gcd(a: bigint, b: bigint): bigint { return b ? gcd(b, a % b) : a; }
function rational(value?: string): Rational | null {
  if (!value) return null;
  let n: bigint, d: bigint;
  if (/^\d+\/\d+$/.test(value)) { const parts = value.split('/'); n = BigInt(parts[0]); d = BigInt(parts[1]); }
  else if (/^\d+(\.\d+)?$/.test(value)) { const [whole, fraction = ''] = value.split('.'); n = BigInt(whole + fraction); d = 10n ** BigInt(fraction.length); }
  else return null;
  if (!d || d > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const factor = gcd(n, d); return { numerator: String(n / factor), denominator: Number(d / factor) };
}
function timestamp(value?: string) {
  if (!value || !/^-?\d+(\.\d+)?$/.test(value)) return null;
  const r = rational(value.replace('-', '')); if (!r) return null;
  return time(BigInt(r.numerator) * (value.startsWith('-') ? -1n : 1n), r.denominator);
}
function frameRate(value?: string) {
  const r = rational(value); if (!r || BigInt(r.numerator) <= 0n || BigInt(r.numerator) > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { numerator: Number(r.numerator), denominator: r.denominator };
}
const text = (value?: string) => value && value !== 'unknown' && value !== 'N/A' ? value : null;
export async function sourceIdentity(file: string) {
  const info = await stat(file);
  if (!info.isFile()) throw new ProjectError('UNREADABLE_SOURCE', 'Choose a regular local media file.');
  await access(file, constants.R_OK);
  return { size: info.size, mtimeMs: info.mtimeMs };
}
export async function probeMedia(file: string, binary = 'ffprobe', timeout = 10000, signal?: AbortSignal): Promise<MediaAsset> {
  let path: string, identity: MediaAsset['identity'];
  try { path = await realpath(file); identity = await sourceIdentity(path); }
  catch (error) { throw new ProjectError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'MISSING_SOURCE' : 'UNREADABLE_SOURCE', 'Source is missing, unreadable, or not a regular file.'); }
  let raw: z.infer<typeof probeSchema>;
  try {
    const { stdout } = await execute(binary, ['-v', 'error', '-protocol_whitelist', 'file', '-show_format', '-show_streams', '-of', 'json', '-i', path],
      { timeout, signal, maxBuffer: 1024 * 1024, windowsHide: true });
    raw = probeSchema.parse(JSON.parse(stdout));
  } catch (error) {
    if (signal?.aborted) throw new ProjectError('CANCELLED', 'Media inspection was cancelled.');
    const failure = error as NodeJS.ErrnoException & { killed?: boolean };
    throw new ProjectError(failure.code === 'ENOENT' ? 'PROBE_UNAVAILABLE' : failure.killed ? 'PROBE_TIMEOUT' : 'UNSUPPORTED_SOURCE',
      failure.code === 'ENOENT' ? 'FFprobe is not installed or not on PATH.' : failure.killed ? 'Media inspection timed out.' : 'FFprobe could not recognize usable media in this file.');
  }
  const formats = raw.format.format_name.split(',');
  const image = formats.some(f => ['image2', 'png_pipe', 'jpeg_pipe', 'webp_pipe'].includes(f));
  const container = formats.some(f => ['mov', 'mp4', 'matroska', 'webm', 'wav', 'mp3', 'flac'].includes(f));
  if (!image && !container) throw new ProjectError('UNSUPPORTED_SOURCE', `Unsupported detected container: ${raw.format.format_name}.`);
  const streams: MediaStream[] = raw.streams.filter(s => ['video', 'audio'].includes(s.codec_type) && s.codec_name).map(s => {
    const fps = frameRate(s.avg_frame_rate), nominalFps = frameRate(s.r_frame_rate);
    const rotation = s.side_data_list?.find(d => Number.isFinite(d.rotation))?.rotation ?? (s.tags?.rotate ? Number(s.tags.rotate) : null);
    return { ...(timestamp(s.start_time) ? { startTime: timestamp(s.start_time)! } : {}), index: s.index, kind: s.codec_type as 'video' | 'audio', codec: s.codec_name!, duration: rational(s.duration), timeBase: rational(s.time_base),
      width: s.width || null, height: s.height || null, fps, nominalFps,
      vfr: s.codec_type === 'video' ? (fps && nominalFps && fps.numerator / fps.denominator !== nominalFps.numerator / nominalFps.denominator ? 'possible' : 'unknown') : null,
      sampleAspectRatio: text(s.sample_aspect_ratio), rotation: rotation !== null && Number.isFinite(rotation) ? rotation : null,
      colorSpace: text(s.color_space), colorTransfer: text(s.color_transfer), colorPrimaries: text(s.color_primaries), colorRange: text(s.color_range),
      sampleRate: Number(s.sample_rate) || null, channels: s.channels || null, channelLayout: text(s.channel_layout), attachedPicture: Boolean(s.disposition?.attached_pic) };
  });
  const video = streams.find(s => s.kind === 'video' && !s.attachedPicture && s.width && s.height);
  const audio = streams.find(s => s.kind === 'audio' && s.sampleRate && s.channels);
  if (!video && !audio) throw new ProjectError('UNSUPPORTED_SOURCE', 'No usable video, image or audio stream was found.');
  if (video && ['smpte2084', 'arib-std-b67'].includes(video.colorTransfer ?? ''))
    throw new ProjectError('UNSUPPORTED_SOURCE', 'HDR media is not supported by the current SDR project contract.');
  if (image && (!video || !['png', 'mjpeg', 'webp'].includes(video.codec))) throw new ProjectError('UNSUPPORTED_SOURCE', 'Only PNG, JPEG and WebP still images are supported.');
  const after = await sourceIdentity(path);
  if (JSON.stringify(identity) !== JSON.stringify(after)) throw new ProjectError('SOURCE_CHANGED', 'Source changed during inspection. Try importing again.');
  return MediaAssetSchema.parse({ id: randomUUID(), kind: image ? 'image' : video ? 'video' : 'audio', label: basename(path),
    locator: { kind: 'external', path }, identity, ...(raw.format.tags?.major_brand ? { containerBrand: raw.format.tags.major_brand } : {}), format: raw.format.format_name,
    ...(timestamp(raw.format.start_time) ? { startTime: timestamp(raw.format.start_time)! } : {}),
    duration: image ? null : rational(raw.format.duration) ?? streams.find(s => s.duration)?.duration ?? null, streams,
    availability: { status: 'online', detail: 'Inspected by local FFprobe.' }, derived: {} });
}
export async function refreshAsset(asset: MediaAsset): Promise<MediaAsset> {
  try {
    const inspected = await probeMedia(asset.locator.path);
    if (JSON.stringify(inspected.identity) !== JSON.stringify(asset.identity))
      return { ...asset, availability: { status: 'unsupported', detail: 'Source changed since import. Use Relink source to inspect and confirm a replacement.' } };
    return { ...asset, availability: inspected.availability };
  } catch (error) {
    return { ...asset, availability: { status: error instanceof ProjectError && error.code === 'MISSING_SOURCE' ? 'missing' : 'unsupported', detail: error instanceof Error ? error.message.slice(0, 1000) : 'Source could not be inspected.' } };
  }
}
