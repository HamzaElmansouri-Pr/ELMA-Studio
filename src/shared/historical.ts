import { z } from 'zod';

// Historical Visual Studio. A request names a mode and validated camera parameters; it never
// carries a filter graph, a path to an executable or any free-form text that reaches a shell.
export const historicalModes = ['motion', 'parallax'] as const;
export type HistoricalMode = typeof historicalModes[number];

export const historicalEasings = ['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export type HistoricalEasing = typeof historicalEasings[number];

// How a source whose aspect differs from the output is fitted. `crop` fills the frame and loses
// edges, `black` and `blur` keep every pixel and pad instead. Nothing is ever stretched.
export const historicalBackgrounds = ['crop', 'black', 'blur'] as const;
export type HistoricalBackground = typeof historicalBackgrounds[number];

export const historicalAspects = ['16:9', '9:16', '1:1', '4:5'] as const;
export type HistoricalAspect = typeof historicalAspects[number];

export const historicalSizes: Record<HistoricalAspect, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
};

const focus = z.strictObject({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
});

export const HistoricalCameraSchema = z.strictObject({
  // 1 shows the whole canvas. Panning needs headroom, so a pan preset sits slightly above 1.
  startZoom: z.number().finite().min(1).max(4).default(1),
  endZoom: z.number().finite().min(1).max(4).default(1.15),
  startFocus: focus.default({ x: 0.5, y: 0.5 }),
  endFocus: focus.default({ x: 0.5, y: 0.5 }),
  easing: z.enum(historicalEasings).default('ease-in-out'),
});
export type HistoricalCamera = z.infer<typeof HistoricalCameraSchema>;

export const HistoricalParallaxSchema = z.strictObject({
  // 0 is a flat image, 1 is the strongest separation this studio allows.
  strength: z.number().finite().min(0).max(1).default(0.35),
  invertDepth: z.boolean().default(false),
});
export type HistoricalParallax = z.infer<typeof HistoricalParallaxSchema>;

export const HistoricalSceneSchema = z.strictObject({
  mode: z.enum(historicalModes).default('motion'),
  aspect: z.enum(historicalAspects).default('16:9'),
  duration: z.number().finite().min(2).max(60).default(8),
  fps: z.union([z.literal(15), z.literal(24), z.literal(30), z.literal(60)]).default(30),
  background: z.enum(historicalBackgrounds).default('crop'),
  camera: HistoricalCameraSchema.default({ startZoom: 1, endZoom: 1.15, startFocus: { x: 0.5, y: 0.5 }, endFocus: { x: 0.5, y: 0.5 }, easing: 'ease-in-out' }),
  parallax: HistoricalParallaxSchema.default({ strength: 0.35, invertDepth: false }),
  // Optional user-supplied grayscale depth map. Absent means a deterministic radial fallback.
  depthMap: z.string().startsWith('/').max(4096).nullable().default(null),
});
export type HistoricalScene = z.infer<typeof HistoricalSceneSchema>;

export const historicalPresetIds = [
  'archival-push-in', 'investigation-pan', 'portrait-focus',
  'landscape-reveal', 'gentle-parallax', 'vertical-shorts',
] as const;
export type HistoricalPresetId = typeof historicalPresetIds[number];

export const historicalPresetLabels: Record<HistoricalPresetId, string> = {
  'archival-push-in': 'Slow archival push-in',
  'investigation-pan': 'Left-to-right investigation pan',
  'portrait-focus': 'Portrait focus',
  'landscape-reveal': 'Historical landscape reveal',
  'gentle-parallax': 'Gentle parallax depth movement',
  'vertical-shorts': 'Vertical documentary / Shorts',
};

// Every preset is a starting point the creator edits, not a locked effect. Movement stays
// modest on purpose: a documentary still should not look like it is being shaken.
export const historicalPresets: Record<HistoricalPresetId, HistoricalScene> = {
  'archival-push-in': HistoricalSceneSchema.parse({
    mode: 'motion', aspect: '16:9', duration: 8, fps: 30, background: 'crop',
    camera: { startZoom: 1, endZoom: 1.22, startFocus: { x: 0.5, y: 0.5 }, endFocus: { x: 0.5, y: 0.5 }, easing: 'ease-in-out' },
  }),
  'investigation-pan': HistoricalSceneSchema.parse({
    mode: 'motion', aspect: '16:9', duration: 10, fps: 30, background: 'crop',
    camera: { startZoom: 1.18, endZoom: 1.18, startFocus: { x: 0.18, y: 0.5 }, endFocus: { x: 0.82, y: 0.5 }, easing: 'linear' },
  }),
  'portrait-focus': HistoricalSceneSchema.parse({
    mode: 'motion', aspect: '16:9', duration: 8, fps: 30, background: 'blur',
    camera: { startZoom: 1.05, endZoom: 1.3, startFocus: { x: 0.5, y: 0.42 }, endFocus: { x: 0.5, y: 0.42 }, easing: 'ease-out' },
  }),
  'landscape-reveal': HistoricalSceneSchema.parse({
    mode: 'motion', aspect: '16:9', duration: 12, fps: 30, background: 'crop',
    camera: { startZoom: 1.35, endZoom: 1, startFocus: { x: 0.5, y: 0.55 }, endFocus: { x: 0.5, y: 0.5 }, easing: 'ease-in-out' },
  }),
  'gentle-parallax': HistoricalSceneSchema.parse({
    mode: 'parallax', aspect: '16:9', duration: 10, fps: 30, background: 'crop',
    camera: { startZoom: 1.1, endZoom: 1.2, startFocus: { x: 0.4, y: 0.5 }, endFocus: { x: 0.6, y: 0.5 }, easing: 'ease-in-out' },
    parallax: { strength: 0.35, invertDepth: false },
  }),
  'vertical-shorts': HistoricalSceneSchema.parse({
    mode: 'motion', aspect: '9:16', duration: 6, fps: 30, background: 'blur',
    camera: { startZoom: 1.05, endZoom: 1.25, startFocus: { x: 0.5, y: 0.45 }, endFocus: { x: 0.5, y: 0.45 }, easing: 'ease-in-out' },
  }),
};

export function ease(easing: HistoricalEasing, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  if (easing === 'linear') return p;
  if (easing === 'ease-in') return p * p;
  if (easing === 'ease-out') return 1 - (1 - p) * (1 - p);
  return p * p * (3 - 2 * p);
}

export interface CameraFrame { zoom: number; focusX: number; focusY: number }

// The single source of truth for camera motion. The renderer and the tests both call this, so a
// frame shown in a preview and the same frame in the export cannot disagree.
export function cameraAt(camera: HistoricalCamera, index: number, frames: number): CameraFrame {
  const span = Math.max(1, frames - 1);
  const progress = ease(camera.easing, index / span);
  return {
    zoom: camera.startZoom + (camera.endZoom - camera.startZoom) * progress,
    focusX: camera.startFocus.x + (camera.endFocus.x - camera.startFocus.x) * progress,
    focusY: camera.startFocus.y + (camera.endFocus.y - camera.startFocus.y) * progress,
  };
}

export function frameCount(scene: HistoricalScene): number {
  return Math.max(1, Math.round(scene.duration * scene.fps));
}

// Rejects combinations that would crop past the source, upscale beyond usefulness or produce an
// unusable animation. Runs before a job is queued so the failure is a sentence, not a traceback.
export function validateHistoricalScene(scene: HistoricalScene, source: { width: number; height: number } | null): string | null {
  const { startZoom, endZoom } = scene.camera;
  if (startZoom < 1 || endZoom < 1) return 'Zoom cannot go below 1: that would show area outside the image.';
  if (startZoom > 4 || endZoom > 4) return 'Zoom above 4 crops too far into the source.';
  if (scene.mode === 'parallax' && scene.parallax.strength > 1) return 'Depth strength must stay between 0 and 1.';
  if (source) {
    const size = historicalSizes[scene.aspect];
    const cover = Math.max(size.width / source.width, size.height / source.height);
    // Upscaling a small archival scan past 2x produces mush, so it is refused rather than hidden.
    if (cover * Math.max(startZoom, endZoom) > 2) return 'This image is too small for the requested zoom and aspect without heavy upscaling.';
  }
  return null;
}
