import { extname } from 'node:path';
import { ProjectError } from '../../shared/project.ts';
import type { MediaAsset } from '../../shared/media.ts';
import type { GenerationProvenance } from '../../shared/generation.ts';

// A generated asset is an ordinary media asset; provenance is additive and optional so
// projects without generated media keep their original shape. The accepted extension follows
// the asset kind, so a rendered map video or still imports exactly like generated narration.
const extensions: Record<string, string[]> = {
  audio: ['.wav'],
  video: ['.mp4'],
  image: ['.png', '.jpg', '.jpeg'],
};

export function generatedAsset(asset: MediaAsset, provenance: GenerationProvenance): MediaAsset {
  const allowed = extensions[asset.kind];
  if (!allowed || !allowed.includes(extname(asset.locator.path).toLowerCase()))
    throw new ProjectError('GENERATED_FORMAT_UNSUPPORTED', `Generated ${asset.kind} media must be ${allowed?.join(' or ') ?? 'audio, video or image'}.`);
  if (!asset.contentHash) throw new ProjectError('MISSING_HASH', 'Generated media needs a recorded content hash.');
  return { ...asset, provenance };
}
