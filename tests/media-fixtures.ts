import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const execute = promisify(execFile);
export async function generateFixtures(directory: string) {
  await mkdir(directory, { recursive: true });
  const run = (args: string[]) => execute('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout: 20000, maxBuffer: 1024 * 1024 });
  const file = (name: string) => join(directory, name);
  await run(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30000/1001', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '0.3', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-c:a', 'aac', file('video.mp4')]);
  await run(['-display_rotation:v:0', '90', '-i', file('video.mp4'), '-c', 'copy', file('video.mov')]);
  await run(['-i', file('video.mp4'), '-c', 'copy', file('video.mkv')]);
  await run(['-i', file('video.mp4'), '-c:v', 'libvpx-vp9', '-threads', '1', '-c:a', 'libopus', file('video.webm')]);
  for (const ext of ['wav', 'mp3', 'm4a', 'flac']) await run(['-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=48000', '-t', '0.2', '-ac', '2', '-threads', '1', file('audio.' + ext)]);
  for (const ext of ['png', 'jpg', 'webp']) await run(['-f', 'lavfi', '-i', 'color=c=teal:size=160x90', '-frames:v', '1', '-threads', '1', file('image.' + ext)]);
  await run(['-i', file('video.mp4'), '-an', '-c:v', 'libx264', '-threads', '1', '-color_trc', 'smpte2084', '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc', file('hdr.mp4')]);
  return ['video.mp4', 'video.mov', 'video.mkv', 'video.webm', 'audio.wav', 'audio.mp3', 'audio.m4a', 'audio.flac', 'image.png', 'image.jpg', 'image.webp'].map(file);
}
