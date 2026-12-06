import { ProjectError } from '../shared/project.ts';
import type { compilePreview } from './preview-plan.ts';

export const playbackMime = 'video/mp4; codecs="avc1.42c01f,flac"';
export const playbackBlockSamples = 4608;
export const maxPlaybackBytes = 64 * 1024 * 1024;

// Transport only: the shared graph still composes every picture and mixed sample.
// Complete FLAC blocks avoid Chromium's corrupt short-final-block decode. MSE's
// exact append window discards this silent tail, including at rational boundaries.
export function playbackTransport(plan: ReturnType<typeof compilePreview>): string[] {
  const sampleAt = (frame: number) => (BigInt(frame) * BigInt(plan.fps.denominator) * 48000n * 2n + BigInt(plan.fps.numerator)) / (2n * BigInt(plan.fps.numerator));
  const samples = Number(sampleAt(plan.startFrame + plan.frameCount) - sampleAt(plan.startFrame));
  const padded = Math.ceil(samples / playbackBlockSamples) * playbackBlockSamples;
  const args = [...plan.args], graphIndex = args.indexOf('-filter_complex') + 1;
  if (!graphIndex || !args[graphIndex].endsWith('[a]')) throw Error('Unexpected shared audio output.');
  args[graphIndex] = args[graphIndex].slice(0, -3) + `[transportMix];[transportMix]apad=whole_len=${padded}[a]`;
  if (new TextEncoder().encode(args[graphIndex]).length > 64000) throw new ProjectError('RENDER_LIMIT', 'Playback transport exceeds the 64 kB graph bound.');
  for (const option of ['-b:a', '-t', '-frames:v']) { const index = args.indexOf(option); if (index >= 0) args.splice(index, 2); }
  args[args.indexOf('-c:a') + 1] = 'flac';
  args[args.indexOf('-movflags') + 1] = '+frag_keyframe+empty_moov+default_base_moof';
  args.splice(args.lastIndexOf('-f'), 0, '-strict', 'experimental', '-frame_size', String(playbackBlockSamples));
  return args;
}
