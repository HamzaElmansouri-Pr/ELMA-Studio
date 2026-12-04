import type { MediaAsset } from '../shared/media.ts';
import { sourceIdentity } from './media.ts';
import { runMediaProcess } from './media-process.ts';
import { ProjectError } from '../shared/project.ts';
export async function hashAsset(asset: MediaAsset): Promise<MediaAsset> {
  const same = async () => JSON.stringify(await sourceIdentity(asset.locator.path)) === JSON.stringify(asset.identity);
  if (!await same()) throw new ProjectError('SOURCE_CHANGED', 'Source changed during inspection. Retry relinking/import.');
  const raw = await runMediaProcess('sha256sum', ['--zero', '--', asset.locator.path], new AbortController().signal, 120000);
  const contentHash = raw.match(/^[a-f0-9]{64}/)?.[0];
  if (!contentHash || !await same()) throw new ProjectError('SOURCE_CHANGED', 'Source changed during fingerprinting. Retry relinking/import.');
  return { ...asset, contentHash };
}
export function sourceDescription(asset: MediaAsset) {
  return `${asset.label}\n${asset.locator.path}\n${asset.identity.size} bytes · ${new Date(asset.identity.mtimeMs).toISOString()}\n${asset.kind} · ${asset.format} · duration ${asset.duration ? `${asset.duration.numerator}/${asset.duration.denominator} s` : 'still/unknown'}\n` +
    asset.streams.map(s => `Stream ${s.index}: ${s.kind} ${s.codec} · ${s.kind === 'video' ? `${s.width}×${s.height} · ${s.fps ? `${s.fps.numerator}/${s.fps.denominator} fps` : 'unknown fps'}` : `${s.sampleRate} Hz · ${s.channels} ch ${s.channelLayout ?? ''}`} · start ${s.startTime?.numerator ?? '0'}/${s.startTime?.denominator ?? 1} · timebase ${s.timeBase ? `${s.timeBase.numerator}/${s.timeBase.denominator}` : 'unknown'}`).join('\n') + `\nSHA-256: ${asset.contentHash ?? 'not recorded; original content cannot be verified'}`;
}
