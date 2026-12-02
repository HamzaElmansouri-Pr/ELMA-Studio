import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const sampleTimes = [0, 1.7, 9.9, 10, 18.5, 25, 29.9, 40, 49.9, 55];
export const timeline = {
  duration: 60, fps: '30/1',
  layers: [
    { file: 'base.mp4', width: 1920, height: 1080, x: 0, y: 0 },
    { file: 'overlay.mp4', width: 640, height: 360, x: 1200, y: 80 },
    { file: 'badge.mp4', width: 320, height: 180, x: 80, y: 800 },
  ],
  audio: ['voice.wav', 'music.wav', 'effects.wav', 'sync.wav'],
  // Each ten-second cut alternates the source in-point. Assets are reused, not copied.
  sourceIns: [0, 2, 0, 2, 0, 2],
};

export function plan({ fixtures, start = 0, duration = 5, optimized = false,
  height = 720, still = false, output, model = timeline }) {
  if (!Number.isFinite(start) || !Number.isFinite(duration) || start < 0 || duration <= 0 ||
      start + duration > model.duration + 1e-8) throw new Error('Invalid timeline range');
  if (!output) throw new Error('Output is required');
  const ratio = optimized ? height / 1080 : 1;
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  const width = even(height * 16 / 9);
  const args = ['-hide_banner', '-nostdin', '-y', '-filter_complex_threads', '1'];
  const filters = [];
  let index = 0;
  for (const [layerIndex, layer] of model.layers.entries()) {
    const pieces = [];
    for (let cut = 0; cut < 6; cut++) {
      const left = Math.max(start, cut * 10), right = Math.min(start + duration, (cut + 1) * 10);
      if (right <= left + 1e-9) continue;
      const source = join(fixtures, optimized && layerIndex === 0 ? 'base-proxy.mp4' : layer.file);
      if (!existsSync(source)) throw new Error(`Missing source: ${source}`);
      const seek = model.sourceIns[cut] + left - cut * 10;
      args.push('-threads', '1', '-ss', seek.toFixed(9), '-t', (right - left).toFixed(9), '-i', source);
      const label = `piece${index}`;
      const local = left - cut * 10;
      // Fade coordinates stay clip-local even when a preview begins inside a fade.
      const fades = `setpts=PTS+${local}/TB,fade=t=in:st=0:d=0.15,fade=t=out:st=9.85:d=0.15,setpts=PTS-STARTPTS`;
      filters.push(`[${index}:v]setpts=PTS-STARTPTS,fps=${model.fps},scale=${even(layer.width * ratio)}:${even(layer.height * ratio)},setsar=1,${fades}[${label}]`);
      pieces.push(`[${label}]`); index++;
    }
    filters.push(`${pieces.join('')}concat=n=${pieces.length}:v=1:a=0[layer${layerIndex}]`);
  }
  filters.push(`[layer0][layer1]overlay=x=${Math.round(model.layers[1].x * ratio)}:y=${Math.round(model.layers[1].y * ratio)}:shortest=1[composite1]`);
  filters.push(`[composite1][layer2]overlay=x=${Math.round(model.layers[2].x * ratio)}:y=${Math.round(model.layers[2].y * ratio)}:shortest=1,scale=${width}:${height},setsar=1,format=yuv420p[v]`);
  if (!still) {
    const tracks = [];
    for (const [i, file] of model.audio.entries()) {
      const source = join(fixtures, file);
      if (!existsSync(source)) throw new Error(`Missing source: ${source}`);
      args.push('-stream_loop', '-1', '-ss', String(start), '-t', String(duration), '-i', source);
      // Three quiet beds plus a loud sync impulse track; no automatic normalization.
      filters.push(`[${index}:a]asetpts=PTS-STARTPTS+${start}/TB,volume=${i === 3 ? 0.7 : 0.04},afade=t=in:st=0:d=0.25,afade=t=out:st=59.75:d=0.25,asetpts=PTS-STARTPTS[a${i}]`);
      tracks.push(`[a${i}]`); index++;
    }
    filters.push(`${tracks.join('')}amix=inputs=4:normalize=0,aresample=48000[a]`);
  }
  args.push('-filter_complex', filters.join(';'), '-map', '[v]');
  if (still) args.push('-frames:v', '1', '-threads', '1', '-c:v', 'png');
  else args.push('-map', '[a]', '-t', String(duration), '-c:v', 'libx264', '-threads', '2',
    '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', model.fps,
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart');
  args.push(output);
  return { args, graph: filters.join(';'), start, duration, height, optimized, still };
}
