import assert from 'node:assert/strict';
import test from 'node:test';
import { MapSceneSchema, mapPresets, mapPresetIds, toMapcastScene } from '../src/shared/geographic.ts';
import { GenerationRequestSchema, GenerationOutputSchema } from '../src/shared/generation.ts';

test('a scene needs a highlight or a data map', () => {
  assert.throws(() => MapSceneSchema.parse({ highlights: [] }), /at least one highlighted country/);
  assert.doesNotThrow(() => MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }] }));
  assert.doesNotThrow(() => MapSceneSchema.parse({ data: { values: { Spain: 1 } } }));
});

test('defaults match the pinned mapcast schema', () => {
  const scene = MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }] });
  assert.equal(scene.aspect, '16:9');
  assert.equal(scene.fps, 30);
  assert.equal(scene.basemap, 'satellite');
  assert.equal(scene.camera, 'push-in');
  assert.equal(scene.data, null);
});

test('unsupported values are rejected before they reach the engine', () => {
  assert.throws(() => MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], camera: 'orbit' }));
  assert.throws(() => MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], basemap: 'terrain' }));
  assert.throws(() => MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], aspect: '21:9' }));
  assert.throws(() => MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], duration: 0 }));
  assert.throws(() => MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], fps: 120 }));
  assert.throws(() => MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], style: 'glow' }));
});

test('serialisation drops unset keys so mapcast defaults apply', () => {
  const scene = MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }] });
  const value = toMapcastScene(scene) as Record<string, unknown>;
  assert.equal(value.aspect, '16:9');
  assert.equal(value.highlights instanceof Array, true);
  assert.equal('effects' in value, false);
  assert.equal('pov' in value, false);
  assert.equal('data' in value, false);
});

test('a null label becomes false and a city name survives', () => {
  const scene = MapSceneSchema.parse({ highlights: [{ country: 'Morocco', label: null, capital: 'Casablanca' }] });
  const value = toMapcastScene(scene) as { highlights: { label?: unknown; capital?: unknown }[] };
  assert.equal(value.highlights[0].label, false);
  assert.equal(value.highlights[0].capital, 'Casablanca');
});

test('effects are only emitted when set', () => {
  const scene = MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], grade: 'mono', vignette: 0.2, borders: true });
  const value = toMapcastScene(scene) as { effects: Record<string, unknown> };
  assert.deepEqual(value.effects, { grade: 'mono', vignette: 0.2, borders: true });
});

test('every preset produces a valid scene', () => {
  for (const id of mapPresetIds) {
    const preset = mapPresets.find(entry => entry.id === id)!;
    const scene = MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }], ...preset.scene });
    assert.equal(scene.aspect, '16:9');
    assert.ok(scene.duration > 0);
  }
});

test('a mapcast request is typed and rejects a voice payload', () => {
  const request = GenerationRequestSchema.parse({
    engineId: 'mapcast', text: 'Morocco',
    parameters: { preset: 'cinematic-globe-reveal', scene: { highlights: [{ country: 'Morocco' }] }, previewAt: null },
  });
  assert.equal(request.engineId, 'mapcast');
  assert.throws(() => GenerationRequestSchema.parse({ engineId: 'mapcast', text: 'x', parameters: { preset: 'documentary-narrator', cfg: 2, timesteps: 10, seed: null, normalize: false, referenceAudio: null } }));
});

test('a video output does not have to invent an audio sample rate', () => {
  const output = GenerationOutputSchema.parse({ path: '/tmp/a.mp4', bytes: 10, kind: 'video', durationSeconds: 5, width: 1920, height: 1080, fps: '30/1', frames: 150 });
  assert.equal(output.kind, 'video');
  assert.equal(output.sampleRate, undefined);
});
