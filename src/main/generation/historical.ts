import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { ProjectError } from '../../shared/project.ts';
import { publishOutput } from './queue.ts';
import { runMediaProcess } from '../media-process.ts';
import { frameCount, historicalSizes, validateHistoricalScene } from '../../shared/historical.ts';
import type { HistoricalScene } from '../../shared/historical.ts';
import type { GenerationOutput, GenerationProvenance, GenerationRequest } from '../../shared/generation.ts';
import type { GenerationEngine } from './queue.ts';

export const HISTORICAL_MAX_BYTES = 512 * 1024 * 1024;
export const HISTORICAL_TIMEOUT_MS = 10 * 60 * 1000;
// A still larger than this is downscaled before compositing so a 100 MP scan cannot exhaust RAM.
export const HISTORICAL_MAX_SOURCE_PIXELS = 40_000_000;

async function hashFile(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

function easeExpression(easing: HistoricalScene['camera']['easing'], p: string) {
  if (easing === 'linear') return p;
  if (easing === 'ease-in') return `(${p})*(${p})`;
  if (easing === 'ease-out') return `1-(1-(${p}))*(1-(${p}))`;
  return `(${p})*(${p})*(3-2*(${p}))`;
}

// zoompan evaluates z, x and y per output frame, so motion is frame-exact and identical on every
// run. The canvas is normalised to the output aspect first, which is what keeps the picture from
// being stretched when the source aspect differs.
export function cameraFilters(scene: HistoricalScene, zoomBias = 1): { z: string; x: string; y: string } {
  const frames = frameCount(scene);
  const span = Math.max(1, frames - 1);
  const p = `(on/${span})`;
  const e = easeExpression(scene.camera.easing, p);
  const { startZoom, endZoom, startFocus, endFocus } = scene.camera;
  const z = `(1+((${startZoom}+(${endZoom}-${startZoom})*${e})-1)*${zoomBias})`;
  const fx = `(${startFocus.x}+(${endFocus.x}-${startFocus.x})*${e})`;
  const fy = `(${startFocus.y}+(${endFocus.y}-${startFocus.y})*${e})`;
  return {
    z,
    x: `max(0,min(iw-iw/zoom,${fx}*iw-(iw/zoom)/2))`,
    y: `max(0,min(ih-ih/zoom,${fy}*ih-(ih/zoom)/2))`,
  };
}

function canvasChain(scene: HistoricalScene, size: { width: number; height: number }) {
  const { width: w, height: h } = size;
  const fit = `scale=${w}:${h}:force_original_aspect_ratio=`;
  if (scene.background === 'black') return `${fit}decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`;
  if (scene.background === 'blur')
    return `split=2[bg][fg];[bg]${fit}increase:flags=lanczos,crop=${w}:${h},boxblur=24:2[blurred];[fg]${fit}decrease:flags=lanczos[sharp];[blurred][sharp]overlay=(W-w)/2:(H-h)/2`;
  return `${fit}increase:flags=lanczos,crop=${w}:${h}`;
}

export function buildFilter(scene: HistoricalScene): string {
  const size = historicalSizes[scene.aspect];
  const canvas = canvasChain(scene, size);
  const frames = frameCount(scene);
  const out = `s=${size.width}x${size.height}:fps=${scene.fps}`;
  const zoompan = (bias: number) => {
    const { z, x, y } = cameraFilters(scene, bias);
    return `zoompan=z='${z}':x='${x}':y='${y}':d=1:${out}`;
  };
  if (scene.mode === 'motion') {
    return `[0:v]${canvas},${zoompan(1)},setsar=1[v]`;
  }
  // Parallax: the background moves less than the foreground, and the depth map decides how much
  // of each pixel belongs to the foreground. Without a supplied map a radial fallback is used,
  // which is a documented approximation rather than a claim of real 3D reconstruction.
  const strength = scene.parallax.strength;
  // Input 0 is the source still and input 1 is the optional depth map, so the map is [1:v].
  const depth = scene.depthMap
    ? `[1:v]scale=${size.width}:${size.height},format=gray${scene.parallax.invertDepth ? ',negate' : ''}[d]`
    : `color=c=black:s=${size.width}x${size.height}:d=1,format=gray,geq=lum='255*(1-min(1,hypot((X-W/2)/(W/2),(Y-H/2)/(H/2))))'[d]`;
  return [
    `[0:v]${canvas},split=2[bgs][fgs]`,
    `[bgs]${zoompan(1 - strength)},boxblur=2:1[bg]`,
    `[fgs]${zoompan(1 + strength)}[fg]`,
    depth,
    `[fg][d]alphamerge[fgm]`,
    `[bg][fgm]overlay=shortest=1,setsar=1[v]`,
  ].join(';');
}

export class HistoricalEngine implements GenerationEngine {
  private directory: () => string;
  constructor(directory: () => string) { this.directory = directory; }

  async status() {
    try {
      const version = await runMediaProcess('ffmpeg', ['-version'], new AbortController().signal, 10000);
      const match = /ffmpeg version (\S+)/.exec(version);
      return { status: 'available' as const, version: match ? match[1] : 'unknown', detail: 'FFmpeg renders the camera move on the CPU; no model is required.' };
    } catch {
      return { status: 'unavailable' as const, version: null, detail: 'FFmpeg is not available on PATH.' };
    }
  }

  async generate(request: GenerationRequest, signal: AbortSignal, onProgress: (phase: string, progress: number) => void) {
    if (request.engineId !== 'historical') throw new ProjectError('ENGINE_MISMATCH', 'This engine only animates still images.');
    const { scene, source, preset } = request.parameters;
    const size = historicalSizes[scene.aspect];

    const info = await stat(source).catch(() => null);
    if (!info?.isFile()) throw new ProjectError('SOURCE_MISSING', 'The source image is no longer available.');
    const probe = await this.probeSource(source, signal);
    const problem = validateHistoricalScene(scene, probe);
    if (problem) throw new ProjectError('INVALID_SCENE', problem);
    let depthInfo: { size: number; mtimeMs: number } | null = null;
    if (scene.depthMap) {
      const depth = await this.probeSource(scene.depthMap, signal).catch(() => null);
      if (!depth) throw new ProjectError('DEPTH_MISSING', 'The supplied depth map could not be read.');
      if (depth.width !== probe.width || depth.height !== probe.height)
        throw new ProjectError('DEPTH_MISMATCH', 'The depth map must have the same dimensions as the source image.');
      const depthStat = await stat(scene.depthMap).catch(() => null);
      if (!depthStat?.isFile()) throw new ProjectError('DEPTH_MISSING', 'The supplied depth map could not be read.');
      depthInfo = { size: depthStat.size, mtimeMs: depthStat.mtimeMs };
    }

    const frames = frameCount(scene);
    const filter = buildFilter(scene);
    const inputs = ['-loop', '1', '-framerate', String(scene.fps), '-i', source];
    if (scene.mode === 'parallax' && scene.depthMap) inputs.push('-loop', '1', '-framerate', String(scene.fps), '-i', scene.depthMap);
    const args = [
      '-v', 'error', '-nostdin', '-y', ...inputs, '-t', String(scene.duration),
      '-filter_complex', filter, '-map', '[v]', '-an',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-r', String(scene.fps), '-frames:v', String(frames), '-progress', 'pipe:1', '-nostats',
    ];

    onProgress('Rendering camera move', 5);
    let bytes = 0, sha256 = '', output: GenerationOutput | null = null;
    const path = await publishOutput(this.directory(), request.text, async temporary => {
      await runMediaProcess('ffmpeg', [...args, temporary], signal, HISTORICAL_TIMEOUT_MS, chunk => {
        const match = /frame=(\d+)/.exec(chunk);
        if (match) onProgress('Rendering camera move', Math.min(95, 5 + (Number(match[1]) / frames) * 90));
      });
      const written = await stat(temporary);
      if (written.size > HISTORICAL_MAX_BYTES) throw new ProjectError('OUTPUT_TOO_LARGE', 'The rendered animation exceeds the output size limit.');
      const probed = await this.probeOutput(temporary, signal);
      if (probed.frames !== frames) throw new ProjectError('FRAME_MISMATCH', `Expected ${frames} frames but the encoder produced ${probed.frames}.`);
      sha256 = await hashFile(temporary);
      bytes = written.size;
      output = { path: temporary, bytes, kind: 'video', durationSeconds: probed.duration, width: probed.width, height: probed.height, fps: probed.fps, frames: probed.frames };
    }, 'mp4');

    const provenance: GenerationProvenance = {
      provider: 'local-generation', engineId: 'historical', engineVersion: 'ffmpeg',
      model: 'ffmpeg-zoompan', generatedAt: new Date().toISOString(),
      parameters: {
        preset, mode: scene.mode, aspect: scene.aspect, duration: scene.duration, fps: scene.fps,
        background: scene.background, startZoom: scene.camera.startZoom, endZoom: scene.camera.endZoom,
        easing: scene.camera.easing, parallaxStrength: scene.parallax.strength,
        depthMap: scene.depthMap ?? 'radial-fallback',
        recipe: JSON.stringify({ preset, scene }),
      },
      inputs: [
        { path: source, size: info.size, mtimeMs: info.mtimeMs },
        ...(depthInfo && scene.depthMap ? [{ path: scene.depthMap, size: depthInfo.size, mtimeMs: depthInfo.mtimeMs }] : []),
      ],
      outputSha256: sha256,
      recipe: `historical ${scene.mode} ${scene.aspect} ${scene.duration}s@${scene.fps}fps preset=${preset} zoom=${scene.camera.startZoom}->${scene.camera.endZoom} ${scene.camera.easing}`,
      attribution: 'Camera animation of the supplied still. The source image is unmodified.',
      requiresNetwork: false,
    };
    return { output: { ...output!, path, width: size.width, height: size.height }, provenance };
  }

  private async probeSource(path: string, signal: AbortSignal) {
    const raw = await runMediaProcess('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', path], signal, 30000);
    const parsed = JSON.parse(raw) as { streams?: { width?: number; height?: number }[] };
    const stream = parsed.streams?.[0];
    if (!stream?.width || !stream.height) throw new ProjectError('INVALID_SOURCE', 'The source image has no readable dimensions.');
    if (stream.width * stream.height > HISTORICAL_MAX_SOURCE_PIXELS) throw new ProjectError('SOURCE_TOO_LARGE', 'The source image exceeds the pixel budget.');
    return { width: stream.width, height: stream.height };
  }

  private async probeOutput(path: string, signal: AbortSignal) {
    const raw = await runMediaProcess('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,width,height,nb_read_frames,avg_frame_rate:format=duration', '-of', 'json', path], signal, 60000);
    const parsed = JSON.parse(raw) as { streams?: { codec_type?: string; width?: number; height?: number; nb_read_frames?: string; avg_frame_rate?: string }[]; format?: { duration?: string } };
    const video = parsed.streams?.find(stream => stream.codec_type === 'video');
    if (!video?.width || !video.height) throw new ProjectError('INVALID_OUTPUT', 'The rendered animation has no video stream.');
    return { width: video.width, height: video.height, duration: Number(parsed.format?.duration ?? 0), fps: video.avg_frame_rate ?? '0/1', frames: Number(video.nb_read_frames ?? 0) };
  }
}
