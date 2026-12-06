import { z } from 'zod';

const uuid = z.uuid();

export const ShortEditSchema = z.strictObject({
  candidateId: uuid, startFrame: z.number().int().nonnegative(), frameCount: z.number().int().positive().max(9000),
  aspect: z.enum(['9:16', '1:1', '4:5']), layout: z.enum(['center', 'fit', 'split']),
  offsetX: z.number().finite().min(-1000000).max(1000000), offsetY: z.number().finite().min(-1000000).max(1000000),
  scale: z.number().finite().min(0.1).max(4), captionPreset: z.string().min(1).max(60), approved: z.boolean(),
});
export type ShortEdit = z.infer<typeof ShortEditSchema>;

export const ShortProjectSchema = z.strictObject({
  id: uuid, name: z.string().min(1).max(160), timelineId: uuid, transcriptId: uuid.optional(),
  edits: z.record(uuid, ShortEditSchema), updatedAt: z.iso.datetime(),
});
export type ShortProject = z.infer<typeof ShortProjectSchema>;
