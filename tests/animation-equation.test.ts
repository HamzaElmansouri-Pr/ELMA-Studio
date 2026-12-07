import test from 'node:test';
import assert from 'node:assert/strict';
import { AnimationSceneSchema, validateAnimationScene } from '../src/shared/animation-studio.ts';

// The equation field is restricted arithmetic, never LaTeX. These cases are the ones that
// previously reached MathTex verbatim.
const unsafe = [
  '\\input{/etc/passwd}',
  '\\write18{rm -rf /}',
  '\\openout1=evil.tex',
  '\\catcode`\\@=11',
  '\\usepackage{shellesc}',
  '\\def\\x{\\x}\\x',
  'x^2 \\hspace{100cm}',
  '\\directlua{os.execute("id")}',
];

test('an equation containing LaTeX commands is rejected by the schema', () => {
  for (const equation of unsafe) {
    assert.throws(() => AnimationSceneSchema.parse({ equation }), /Invalid string/, equation);
  }
});

test('a valid equation still parses and passes template validation', () => {
  const scene = AnimationSceneSchema.parse({ expression: 'x^2/4', equation: 'y = x^2/4', domain: [-4, 4] });
  assert.equal(scene.equation, 'y = x^2/4');
  assert.equal(validateAnimationScene('math-graph', scene), null);
});

test('an equation with more than one equals sign is rejected before rendering', () => {
  const scene = AnimationSceneSchema.parse({ expression: 'x', equation: 'y = x = 2' });
  assert.match(validateAnimationScene('math-graph', scene) ?? '', /at most one =/);
});

test('an equation using unsupported names is rejected by the schema', () => {
  assert.throws(() => AnimationSceneSchema.parse({ equation: 'z = x' }), /Invalid string/);
});

test('the expression field keeps its own restriction', () => {
  const scene = AnimationSceneSchema.parse({ expression: 'x^2 \\relax', domain: [-4, 4] });
  assert.match(validateAnimationScene('math-graph', scene) ?? '', /may only use/);
  const valid = AnimationSceneSchema.parse({ expression: 'x^2', domain: [-4, 4] });
  assert.equal(validateAnimationScene('math-graph', valid), null);
});
