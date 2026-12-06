import { extname } from 'node:path';
import { ProjectError } from '../../shared/project.ts';
import type { MediaAsset } from '../../shared/media.ts';
import type { GenerationProvenance } from '../../shared/generation.ts';

// A generated narration is an ordinary media asset; provenance is additive and optional so
// projects without generated media keep their original shape.
export function generatedAsset(asset: MediaAsset, provenance: GenerationProvenance): MediaAsset {
  if (asset.kind !== 'audio' || extname(asset.locator.path).toLowerCase() !== '.wav')
    throw new ProjectError('GENERATED_WAV_REQUIRED', 'Generated narration must be a WAV file with a usable audio stream.');
  if (!asset.contentHash) throw new ProjectError('MISSING_HASH', 'Generated audio needs a recorded content hash.');
  return { ...asset, provenance };
}
