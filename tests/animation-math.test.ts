import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { homedir } from 'node:os';

// These cases exercise the real templates.py, so they need the Manim environment. They skip
// when it is absent rather than mocking the evaluator and claiming a pass.
const run = promisify(execFile);
const python = process.env.ELMA_MANIM_PYTHON ?? join(homedir(), '.local/share/elma/engines/manim/.venv/bin/python');
const root = join(import.meta.dirname, '..');

async function available() {
  try { await access(python); return true; } catch { return false; }
}

async function probe(body: string) {
  const script = `import json,sys\nsys.path.insert(0, ${JSON.stringify(join(root, 'scripts/animation'))})\nfrom templates import latex_from_expression, compile_expression\nout={}\n${body}\nprint(json.dumps(out))\n`;
  const { stdout } = await run(python, ['-c', script], { timeout: 120000 });
  return JSON.parse(stdout) as Record<string, unknown>;
}

test('the renderer generates LaTeX itself instead of accepting it', { skip: !(await available()) }, async () => {
  const out = await probe(`
try: out['latex']=latex_from_expression('y = x^2/4')
except Exception as e: out['latex_error']=str(e)
try: out['product']=latex_from_expression('2*x')
except Exception as e: out['product_error']=str(e)
for name,value in [('input','\\\\input{/etc/passwd}'),('write','\\\\write18{id}'),('macro','\\\\def\\\\x{1}')]:
    try: out[name]=latex_from_expression(value)
    except Exception as e: out[name]='rejected'
`);
  assert.equal(out.latex, 'y = \\frac{{x}^{2}}{4}');
  assert.equal(out.product, '2 \\cdot x');
  for (const key of ['input', 'write', 'macro']) assert.equal(out[key], 'rejected', key);
});

test('exponentiation and division are bounded instead of hanging or raising', { skip: !(await available()) }, async () => {
  const out = await probe(`
import math
for name,expr in [('tower','9^9^9'),('divide','1/0'),('big','999999*999999'),('ok','x^2')]:
    try:
        value=compile_expression(expr)(3.0)
        out[name]='nan' if math.isnan(value) else value
    except Exception as e: out[name]='error:'+type(e).__name__
`);
  assert.equal(out.tower, 'nan', 'an unbounded exponent tower yields a gap, not a hang');
  assert.equal(out.divide, 'nan', 'division by zero yields a gap');
  assert.equal(out.ok, 9);
  assert.equal(out.big, 'nan', 'a product beyond the magnitude bound yields a gap');
});

test('expression complexity and nesting are rejected', { skip: !(await available()) }, async () => {
  const wide = Array.from({ length: 100 }, () => 'x').join('+');
  const deep = '-'.repeat(20) + 'x';
  const out = await probe(`
for name,expr in [('wide',${JSON.stringify(wide)}),('deep',${JSON.stringify(deep)})]:
    try:
        compile_expression(expr)
        out[name]='accepted'
    except Exception as e: out[name]='rejected'
`);
  assert.equal(out.wide, 'rejected');
  assert.equal(out.deep, 'rejected');
});
