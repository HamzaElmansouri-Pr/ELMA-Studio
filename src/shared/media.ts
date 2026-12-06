import { z } from 'zod';
import { TimeSchema } from './time.ts';
import { GenerationProvenanceSchema } from './generation.ts';
const natural = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positive = natural.min(1);
export const RationalSchema = z.strictObject({ numerator: z.string().regex(/^\d+$/), denominator: positive });
const rate = z.strictObject({ numerator: positive, denominator: positive });
export const MediaStreamSchema = z.strictObject({
  index: natural, kind: z.enum(['video', 'audio']), codec: z.string().min(1),
  startTime: TimeSchema.optional(),
  duration: RationalSchema.nullable(), timeBase: RationalSchema.nullable(),
  width: positive.nullable(), height: positive.nullable(), fps: rate.nullable(), nominalFps: rate.nullable(),
  vfr: z.enum(['unknown', 'possible']).nullable(), sampleAspectRatio: z.string().nullable(),
  rotation: z.number().finite().nullable(), colorSpace: z.string().nullable(), colorTransfer: z.string().nullable(),
  colorPrimaries: z.string().nullable(), colorRange: z.string().nullable(),
  sampleRate: positive.nullable(), channels: positive.nullable(), channelLayout: z.string().nullable(),
  attachedPicture: z.boolean(),
});
export const RemotionMetadataSchema = z.strictObject({
  projectId: z.string().trim().min(1).max(255).optional(),
  projectPath: z.string().startsWith('/').max(4096).optional(),
  compositionId: z.string().trim().min(1).max(255).optional(),
  renderedAt: z.iso.datetime().optional(),
  label: z.string().trim().min(1).max(255).optional(),
  notes: z.string().max(1000).optional(),
});
export type RemotionMetadata = z.infer<typeof RemotionMetadataSchema>;
export const RemotionProvenanceSchema = RemotionMetadataSchema.extend({
  provider: z.literal('remotion'), sourceRenderPath: z.string().startsWith('/').max(4096),
});
export const MediaAssetSchema = z.strictObject({
  id: z.uuid(), kind: z.enum(['video', 'audio', 'image']), label: z.string().min(1).max(255),
  locator: z.strictObject({ kind: z.literal('external'), path: z.string().startsWith('/').max(4096) }),
  identity: z.strictObject({ size: natural, mtimeMs: z.number().finite().nonnegative() }),
  startTime: TimeSchema.optional(), contentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  containerBrand: z.string().max(255).optional(), provenance: z.union([RemotionProvenanceSchema, GenerationProvenanceSchema]).optional(),
  format: z.string().min(1), duration: RationalSchema.nullable(), streams: z.array(MediaStreamSchema).min(1).max(64),
  availability: z.strictObject({ status: z.enum(['online', 'missing', 'unsupported']), detail: z.string().max(1000) }),
  derived: z.strictObject({}),
}).superRefine((asset, ctx) => {
  if (asset.provenance && asset.provenance.provider === 'remotion' && (asset.kind !== 'video' || !asset.contentHash))
    ctx.addIssue({ code: 'custom', message: 'Remotion provenance requires a video asset with a recorded content hash' });
  if (asset.provenance && asset.provenance.provider === 'local-generation' && !asset.contentHash)
    ctx.addIssue({ code: 'custom', message: 'Generated provenance requires a recorded content hash' });
  const usable = asset.streams.filter(s => !s.attachedPicture);
  if (!usable.some(s => asset.kind === 'audio' ? s.kind === 'audio' && s.sampleRate && s.channels : s.kind === 'video' && s.width && s.height))
    ctx.addIssue({ code: 'custom', message: 'Asset has no usable stream for its type' });
  if (new Set(asset.streams.map(s => s.index)).size !== asset.streams.length)
    ctx.addIssue({ code: 'custom', message: 'Duplicate stream index' });
});
export type MediaAsset = z.infer<typeof MediaAssetSchema>;
export type RemotionProvenance = z.infer<typeof RemotionProvenanceSchema>;
export const remotionProvenance = (asset: MediaAsset): RemotionProvenance | null => asset.provenance?.provider === 'remotion' ? asset.provenance : null;
export type MediaStream = z.infer<typeof MediaStreamSchema>;
export type Rational = z.infer<typeof RationalSchema>;
export interface ImportIssue { file: string; code: string; message: string }
