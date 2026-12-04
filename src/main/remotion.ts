import { extname } from 'node:path';
import { ProjectError } from '../shared/project.ts';
import type { MediaAsset, RemotionMetadata } from '../shared/media.ts';
// Attribution is user supplied. Only file facts come from probe/hash inspection.
// Nothing here reads or executes a source project or a sidecar file.
export function remotionAsset(asset: MediaAsset, metadata: RemotionMetadata): MediaAsset {
  if (asset.kind !== 'video' || extname(asset.locator.path).toLowerCase() !== '.mp4' || !asset.format.split(',').includes('mp4') || asset.containerBrand?.trim() === 'qt')
    throw new ProjectError('REMOTION_MP4_REQUIRED', 'Choose a rendered MP4 with a usable video stream. Source projects, audio-only files and other containers cannot be imported as Remotion renders.');
  return { ...asset, label: metadata.label ?? asset.label, provenance: { provider: 'remotion', ...metadata, sourceRenderPath: asset.locator.path } };
}
