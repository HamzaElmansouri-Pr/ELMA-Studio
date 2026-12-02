import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan } from './render-plan.mjs';

test('range validation, missing sources, and cut-spanning plan', () => {
  const fixtures = mkdtempSync(join(tmpdir(), 'elma-plan-'));
  try {
    assert.throws(() => plan({ fixtures, start: -1, output: 'x' }), /Invalid/);
    assert.throws(() => plan({ fixtures, start: 59, duration: 5, output: 'x' }), /Invalid/);
    assert.throws(() => plan({ fixtures, output: 'x' }), /Missing source/);
    for (const file of ['base.mp4', 'base-proxy.mp4', 'overlay.mp4', 'badge.mp4', 'voice.wav', 'music.wav', 'effects.wav', 'sync.wav']) writeFileSync(join(fixtures, file), '');
    const result = plan({ fixtures, start: 9, duration: 5, output: 'x.mp4' });
    assert.equal((result.graph.match(/concat=n=2/g) ?? []).length, 3);
    assert.match(result.graph, /amix=inputs=4:normalize=0/);
    assert.equal(result.args.filter(x => x === '-i').length, 10);
    const still = plan({ fixtures, start: 10, duration: 1 / 30, output: 'x.png', still: true });
    assert.equal(still.args.filter(x => x === '-i').length, 3);
    assert.ok(!still.graph.includes('amix'));
    const optimized = plan({ fixtures, output: 'x', optimized: true });
    assert.match(optimized.graph, /overlay=x=800:y=53/);
  } finally { rmSync(fixtures, { recursive: true }); }
});
