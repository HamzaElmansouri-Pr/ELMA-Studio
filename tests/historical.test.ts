import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HistoricalSceneSchema, cameraAt, ease, frameCount, historicalPresetIds, historicalPresets,
  historicalSizes, validateHistoricalScene,
} from '../src/shared/historical.ts';
import { buildFilter, cameraFilters } from '../src/main/generation/historical.ts';

test('camera motion hits its endpoints exactly and stays monotonic', () => {
  const scene = HistoricalSceneSchema.parse({
    duration: 4, fps: 30,
    camera: { startZoom: 1, endZoom: 1.4, startFocus: { x: 0.2, y: 0.5 }, endFocus: { x: 0.8, y: 0.5 }, easing: 'linear' },
  });
  const frames = frameCount(scene);
  assert.equal(frames, 120);
  const first = cameraAt(scene.camera, 0, frames);
  const last = cameraAt(scene.camera, frames - 1, frames);
  assert.equal(first.zoom, 1);
  assert.equal(first.focusX, 0.2);
  assert.equal(last.zoom, 1.4);
  assert.equal(last.focusX, 0.8);
  let previous = 0;
  for (let index = 0; index < frames; index += 1) {
    const frame = cameraAt(scene.camera, index, frames);
    assert.ok(frame.zoom >= previous - 1e-9, 'zoom never reverses');
    previous = frame.zoom;
  }
});

test('easing curves stay inside the unit interval and share their endpoints', () => {
  for (const easing of ['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const) {
    assert.equal(ease(easing, 0), 0, easing);
    assert.equal(ease(easing, 1), 1, easing);
    for (let step = 0; step <= 20; step += 1) {
      const value = ease(easing, step / 20);
      assert.ok(value >= 0 && value <= 1, `${easing} at ${step}`);
    }
  }
  assert.ok(ease('ease-in', 0.5) < 0.5, 'ease-in starts slow');
  assert.ok(ease('ease-out', 0.5) > 0.5, 'ease-out starts fast');
});

test('frame count is exact for every supported rate', () => {
  for (const fps of [15, 24, 30, 60] as const) {
    const scene = HistoricalSceneSchema.parse({ duration: 3, fps });
    assert.equal(frameCount(scene), 3 * fps);
  }
});

test('every preset is valid and renders a distinct camera move', () => {
  assert.equal(historicalPresetIds.length, 6);
  const signatures = new Set<string>();
  for (const id of historicalPresetIds) {
    const scene = historicalPresets[id];
    assert.equal(validateHistoricalScene(scene, { width: 4000, height: 3000 }), null, id);
    signatures.add(`${scene.camera.startZoom}-${scene.camera.endZoom}-${scene.camera.startFocus.x}-${scene.camera.endFocus.x}-${scene.aspect}`);
  }
  assert.equal(signatures.size, 6, 'presets are not duplicates of each other');
});

test('the investigation pan actually moves across the frame', () => {
  const scene = historicalPresets['investigation-pan'];
  const frames = frameCount(scene);
  const first = cameraAt(scene.camera, 0, frames);
  const last = cameraAt(scene.camera, frames - 1, frames);
  assert.ok(last.focusX - first.focusX > 0.5, 'the pan crosses most of the image');
  assert.ok(first.zoom > 1, 'a pan needs headroom above zoom 1');
});

test('unsafe zoom and undersized sources are refused before rendering', () => {
  const base = { duration: 4, fps: 30 };
  assert.throws(() => HistoricalSceneSchema.parse({ ...base, camera: { startZoom: 0.5 } }));
  assert.throws(() => HistoricalSceneSchema.parse({ ...base, camera: { endZoom: 5 } }));
  const scene = HistoricalSceneSchema.parse({ ...base, aspect: '16:9', camera: { endZoom: 2 } });
  assert.match(validateHistoricalScene(scene, { width: 640, height: 480 }) ?? '', /too small/);
  assert.equal(validateHistoricalScene(scene, { width: 4000, height: 3000 }), null);
});

test('the schema rejects out-of-range camera values', () => {
  assert.throws(() => HistoricalSceneSchema.parse({ camera: { startZoom: 0.2 } }));
  assert.throws(() => HistoricalSceneSchema.parse({ camera: { startFocus: { x: 1.5, y: 0.5 } } }));
  assert.throws(() => HistoricalSceneSchema.parse({ duration: 1 }));
  assert.throws(() => HistoricalSceneSchema.parse({ fps: 25 }));
  assert.throws(() => HistoricalSceneSchema.parse({ depthMap: 'relative/depth.png' }));
});

test('the filter graph is frame-exact and never stretches the picture', () => {
  const scene = historicalPresets['archival-push-in'];
  const filter = buildFilter(scene);
  const size = historicalSizes[scene.aspect];
  assert.match(filter, new RegExp(`zoompan=.*s=${size.width}x${size.height}:fps=${scene.fps}`));
  assert.match(filter, /d=1/, 'one output frame per input frame');
  assert.match(filter, /setsar=1/);
  assert.match(filter, /force_original_aspect_ratio=increase/, 'the canvas is fitted, not stretched');
  assert.match(filter, /crop=1920:1080/);
  assert.match(filter, /\[v\]$/);
});

test('parallax gives the foreground more movement than the background', () => {
  const scene = historicalPresets['gentle-parallax'];
  const filter = buildFilter(scene);
  assert.match(filter, /alphamerge/);
  assert.match(filter, /overlay/);
  const background = cameraFilters(scene, 1 - scene.parallax.strength).z;
  const foreground = cameraFilters(scene, 1 + scene.parallax.strength).z;
  assert.notEqual(background, foreground, 'the two layers move by different amounts');
  assert.match(filter, /geq=lum=/, 'a radial fallback is used when no depth map is supplied');
});

test('a supplied depth map replaces the radial fallback', () => {
  const scene = HistoricalSceneSchema.parse({
    mode: 'parallax', duration: 4, fps: 30, depthMap: '/tmp/depth.png',
    parallax: { strength: 0.4, invertDepth: true },
  });
  const filter = buildFilter(scene);
  // Input 0 is the still and input 1 is the depth map, so the map must be read from [1:v].
  assert.match(filter, /\[1:v\]/);
  assert.doesNotMatch(filter, /\[2:v\]/);
  assert.match(filter, /negate/);
  assert.doesNotMatch(filter, /geq=lum=/);
});

test('every aspect maps to a distinct output size', () => {
  const sizes = Object.values(historicalSizes).map(size => `${size.width}x${size.height}`);
  assert.deepEqual(sizes, ['1920x1080', '1080x1920', '1080x1080', '1080x1350']);
});
