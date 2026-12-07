import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { sweepWork } from '../src/main/generation/manim.ts';

const run = promisify(execFile);
const python = process.env.ELMA_MANIM_PYTHON ?? join(homedir(), '.local/share/elma/engines/manim/.venv/bin/python');
const root = join(import.meta.dirname, '..');

async function available() {
  try { await access(python); return true; } catch { return false; }
}

test('the parent sweep removes only the directories it named for this run', async () => {
  const work = await mkdtemp(join(tmpdir(), 'elma-sweep-'));
  try {
    await mkdir(join(work, 'elma-manim-abc123-media'));
    await mkdir(join(work, 'elma-manim-abc123-partial'));
    await mkdir(join(work, 'elma-manim-other-run-media'));
    await mkdir(join(work, 'unrelated-directory'));
    await writeFile(join(work, 'unrelated-file.txt'), 'keep me');
    await sweepWork(work, 'abc123');
    const left = (await readdir(work)).sort();
    assert.deepEqual(left, ['elma-manim-other-run-media', 'unrelated-directory', 'unrelated-file.txt']);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('the sweep is a no-op when the work root does not exist', async () => {
  await sweepWork(join(tmpdir(), 'elma-sweep-missing-root'), 'abc123');
});

test('a failing render leaves no scratch directory behind', { skip: !(await available()) }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'elma-manim-work-'));
  const output = join(work, 'out.mp4');
  try {
    const payload = JSON.stringify({
      template: 'math-graph', runId: 'failcase',
      scene: { expression: 'x^', equation: '', domain: [-4, 4], duration: 2, fps: 15, aspect: '16:9', preset: 'minimal-dark' },
      outputPath: output,
    });
    const child = execFile(python, [join(root, 'scripts/animation/render.py')], {
      env: { ...process.env, ELMA_MANIM_TMPDIR: work }, timeout: 180000,
    });
    child.stdin?.end(payload);
    await new Promise<void>(resolve => child.on('close', () => resolve()));
    const left = await readdir(work);
    assert.deepEqual(left.filter(name => name.startsWith('elma-manim-')), [], 'no scratch directory survives a failure');
    assert.equal(left.includes('out.mp4'), false, 'a failed render publishes nothing');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
