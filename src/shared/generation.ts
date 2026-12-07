import { z } from 'zod';
import { MapSceneSchema, mapPresetIds } from './geographic.ts';
import { AnimationSceneSchema, animationTemplates } from './animation-studio.ts';
import { HistoricalSceneSchema, historicalPresetIds } from './historical.ts';

const natural = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const engineIds = ['voxcpm2', 'mapcast', 'manim', 'historical'] as const;
export type EngineId = typeof engineIds[number];

// A local engine is described by what it can do and what it needs, never by how it is invoked.
// Invocation stays inside the main process so no renderer or project file can name an executable.
export const EngineStatusSchema = z.strictObject({
  id: z.enum(engineIds),
  label: z.string().min(1).max(80),
  version: z.string().max(80).nullable(),
  status: z.enum(['available', 'unavailable']),
  detail: z.string().max(1000),
  capabilities: z.array(z.string().min(1).max(60)).max(16),
  resources: z.strictObject({
    device: z.enum(['cpu', 'cuda', 'mps']),
    modelBytes: natural.nullable(),
    memoryBytes: natural.nullable(),
  }),
});
export type EngineStatus = z.infer<typeof EngineStatusSchema>;

export const voicePresets = [
  { id: 'documentary-narrator', label: 'Documentary narrator', cfg: 2.0, timesteps: 10 },
  { id: 'measured-archive', label: 'Measured archive', cfg: 2.4, timesteps: 12 },
  { id: 'close-reading', label: 'Close reading', cfg: 1.8, timesteps: 10 },
] as const;
export type VoicePresetId = typeof voicePresets[number]['id'];

// Parameters are a closed, typed set. Nothing here is forwarded to a shell.
export const VoiceParametersSchema = z.strictObject({
  preset: z.enum(voicePresets.map(p => p.id) as [VoicePresetId, ...VoicePresetId[]]),
  cfg: z.number().finite().min(0.5).max(4),
  timesteps: z.number().int().min(4).max(32),
  seed: z.number().int().min(0).max(2147483647).nullable(),
  normalize: z.boolean(),
  referenceAudio: z.string().startsWith('/').max(4096).nullable(),
});
export type VoiceParameters = z.infer<typeof VoiceParametersSchema>;

export const MapParametersSchema = z.strictObject({
  preset: z.enum(mapPresetIds),
  scene: MapSceneSchema,
  previewAt: z.number().finite().min(0).max(120).nullable(),
});
export type MapParameters = z.infer<typeof MapParametersSchema>;

export const AnimationParametersSchema = z.strictObject({
  template: z.enum(animationTemplates),
  scene: AnimationSceneSchema,
});
export type AnimationParameters = z.infer<typeof AnimationParametersSchema>;

export const HistoricalParametersSchema = z.strictObject({
  preset: z.enum(historicalPresetIds),
  scene: HistoricalSceneSchema,
  // Absolute path of the still being animated. It is read, never written.
  source: z.string().startsWith('/').max(4096),
});
export type HistoricalParameters = z.infer<typeof HistoricalParametersSchema>;

export const GenerationRequestSchema = z.discriminatedUnion('engineId', [
  z.strictObject({
    engineId: z.literal('voxcpm2'),
    text: z.string().trim().min(1).max(4000),
    parameters: VoiceParametersSchema,
  }),
  z.strictObject({
    engineId: z.literal('mapcast'),
    text: z.string().trim().min(1).max(200),
    parameters: MapParametersSchema,
  }),
  z.strictObject({
    engineId: z.literal('manim'),
    text: z.string().trim().min(1).max(200),
    parameters: AnimationParametersSchema,
  }),
  z.strictObject({
    engineId: z.literal('historical'),
    text: z.string().trim().min(1).max(200),
    parameters: HistoricalParametersSchema,
  }),
]);
export type GenerationRequest = z.infer<typeof GenerationRequestSchema>;

export const GenerationProvenanceSchema = z.strictObject({
  provider: z.literal('local-generation'),
  engineId: z.enum(engineIds),
  engineVersion: z.string().max(80),
  model: z.string().min(1).max(255),
  parameters: z.record(z.string().max(60), z.union([z.string().max(4000), z.number().finite(), z.boolean()])),
  generatedAt: z.iso.datetime(),
  inputs: z.array(z.strictObject({ path: z.string().startsWith('/').max(4096), size: natural, mtimeMs: z.number().finite().nonnegative() })).max(4),
  outputSha256: z.string().regex(/^[a-f0-9]{64}$/),
  recipe: z.string().max(4000),
  attribution: z.string().max(600).optional(),
  requiresNetwork: z.boolean().optional(),
});
export type GenerationProvenance = z.infer<typeof GenerationProvenanceSchema>;

// Audio, video and still outputs share one record. Audio fields stay optional so a map render
// does not have to invent a sample rate, and the voice path is unchanged.
export const GenerationOutputSchema = z.strictObject({
  path: z.string().startsWith('/').max(4096),
  bytes: natural,
  kind: z.enum(['audio', 'video', 'image']).optional(),
  durationSeconds: z.number().finite().nonnegative(),
  sampleRate: natural.nullable().optional(),
  channels: natural.nullable().optional(),
  width: natural.optional(),
  height: natural.optional(),
  fps: z.string().max(20).optional(),
  frames: natural.optional(),
});
export type GenerationOutput = z.infer<typeof GenerationOutputSchema>;

export const GenerationJobSchema = z.strictObject({
  id: z.uuid(),
  engineId: z.enum(engineIds),
  label: z.string().min(1).max(160),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  phase: z.string().max(120),
  progress: z.number().finite().min(0).max(100),
  error: z.string().max(1000).nullable(),
  startedAt: z.number().finite().nonnegative(),
  elapsedMs: z.number().finite().nonnegative(),
  output: GenerationOutputSchema.nullable(),
  provenance: GenerationProvenanceSchema.nullable(),
});
export type GenerationJob = z.infer<typeof GenerationJobSchema>;

export const GenerationQueueSchema = z.strictObject({
  status: z.enum(['idle', 'running']),
  jobs: z.array(GenerationJobSchema).max(32),
});
export type GenerationQueue = z.infer<typeof GenerationQueueSchema>;
