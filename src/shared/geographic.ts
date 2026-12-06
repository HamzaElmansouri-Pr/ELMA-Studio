import { z } from 'zod';

// Mirrors the pinned mapcast 0.1.1 scene schema (src/schema.js). Only the subset the studio
// exposes is modelled here; anything absent keeps mapcast's own default. Values are validated
// before they reach the engine so a bad scene fails in ELMA rather than inside Chromium.
export const mapStyles = ['solid', 'highlight', 'outline', 'flag'] as const;
export const mapMoves = ['push-in', 'zoom-in', 'static', 'fly', 'globe'] as const;
export const mapBasemaps = ['satellite', 'paper', 'bluemarble', 'sentinel'] as const;
export const mapAspects = ['16:9', '9:16', '1:1', '4:5'] as const;
export const mapGrades = ['natural', 'muted', 'mono'] as const;
export const mapSchemes = ['reds', 'blues', 'greens', 'heat'] as const;
export const mapLabelAnims = ['rise', 'type', 'spread', 'slide', 'pop'] as const;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const MapHighlightSchema = z.strictObject({
  country: z.string().trim().min(1).max(80),
  style: z.enum(mapStyles).optional(),
  color: hex.optional(),
  label: z.string().max(80).nullable().optional(),
  capital: z.union([z.boolean(), z.string().trim().max(80)]).optional(),
});
export type MapHighlight = z.infer<typeof MapHighlightSchema>;

export const MapDataSchema = z.strictObject({
  values: z.record(z.string().trim().min(1).max(80), z.number().finite()),
  title: z.string().max(120).optional(),
  scheme: z.enum(mapSchemes).optional(),
  prefix: z.string().max(8).optional(),
  unit: z.string().max(8).optional(),
  labels: z.enum(['name', 'value', 'both']).optional(),
});
export type MapData = z.infer<typeof MapDataSchema>;

export const MapSceneSchema = z.strictObject({
  highlights: z.array(MapHighlightSchema).max(12).default([]),
  data: MapDataSchema.nullable().default(null),
  aspect: z.enum(mapAspects).default('16:9'),
  duration: z.number().finite().positive().max(120).default(5),
  fps: z.number().int().min(1).max(60).default(30),
  basemap: z.enum(mapBasemaps).default('satellite'),
  camera: z.enum(mapMoves).default('push-in'),
  pov: z.string().trim().max(8).optional(),
  style: z.enum(mapStyles).optional(),
  grade: z.enum(mapGrades).optional(),
  vignette: z.number().finite().min(0).max(1).optional(),
  blur: z.number().finite().min(0).max(1).optional(),
  borders: z.boolean().optional(),
}).refine(scene => scene.highlights.length > 0 || scene.data !== null, {
  message: 'A scene needs at least one highlighted country or a data map.',
});
export type MapScene = z.infer<typeof MapSceneSchema>;

// mapcast requires "highlights" or "data"; undefined keys are dropped so its own defaults apply.
export function toMapcastScene(scene: MapScene): Record<string, unknown> {
  const value: Record<string, unknown> = {
    aspect: scene.aspect, duration: scene.duration, fps: scene.fps,
    basemap: scene.basemap, camera: scene.camera,
  };
  if (scene.highlights.length) value.highlights = scene.highlights.map(h => ({
    country: h.country,
    ...(h.style ? { style: h.style } : {}),
    ...(h.color ? { color: h.color } : {}),
    ...(h.label === null ? { label: false } : h.label ? { label: h.label } : {}),
    ...(h.capital === true ? { capital: true } : typeof h.capital === 'string' ? { capital: h.capital } : {}),
  }));
  if (scene.data) value.data = {
    values: scene.data.values,
    ...(scene.data.title ? { title: scene.data.title } : {}),
    ...(scene.data.scheme ? { scheme: scene.data.scheme } : {}),
    ...(scene.data.prefix ? { prefix: scene.data.prefix } : {}),
    ...(scene.data.unit ? { unit: scene.data.unit } : {}),
    ...(scene.data.labels ? { labels: scene.data.labels } : {}),
  };
  if (scene.pov) value.pov = scene.pov;
  if (scene.style) value.style = scene.style;
  const effects: Record<string, unknown> = {};
  if (scene.grade) effects.grade = scene.grade;
  if (scene.vignette !== undefined) effects.vignette = scene.vignette;
  if (scene.blur !== undefined) effects.blur = scene.blur;
  if (scene.borders !== undefined) effects.borders = scene.borders;
  if (Object.keys(effects).length) value.effects = effects;
  return value;
}

export const mapPresets = [
  { id: 'cinematic-globe-reveal', label: 'Cinematic globe reveal', scene: { camera: 'globe', basemap: 'satellite', aspect: '16:9', duration: 7, fps: 30, grade: 'natural', vignette: 0.45 } },
  { id: 'historical-paper-map', label: 'Historical paper map', scene: { camera: 'push-in', basemap: 'paper', aspect: '16:9', duration: 6, fps: 30, grade: 'muted', borders: true, vignette: 0.3 } },
  { id: 'country-comparison', label: 'Country comparison', scene: { camera: 'fly', basemap: 'satellite', aspect: '16:9', duration: 8, fps: 30, grade: 'natural', vignette: 0.4 } },
  { id: 'data-map', label: 'Geographic statistics', scene: { camera: 'static', basemap: 'paper', aspect: '16:9', duration: 6, fps: 30, grade: 'natural', borders: true, vignette: 0.25 } },
] as const;
export type MapPresetId = typeof mapPresets[number]['id'];

export const mapPresetIds = mapPresets.map(p => p.id) as [MapPresetId, ...MapPresetId[]];

// A scene is only as trustworthy as the data behind it. The studio records whether the render
// needed network map data and keeps mapcast's own credit line with the asset.
export const MapProvenanceSchema = z.strictObject({
  requiresNetwork: z.boolean(),
  attribution: z.string().max(600),
  pov: z.string().max(8).nullable(),
  illustrative: z.boolean(),
});
export type MapProvenance = z.infer<typeof MapProvenanceSchema>;
