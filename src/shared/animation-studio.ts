import { z } from 'zod';

// Trusted animation templates. A request names a template and validated parameters; it never
// carries Python source, so no user or model text can reach the interpreter as code.
export const animationTemplates = [
  'architecture', 'flowchart', 'math-graph', 'statistics', 'timeline', 'comparison', 'neural-network', 'process',
] as const;
export type AnimationTemplate = typeof animationTemplates[number];

export const animationTemplateLabels: Record<AnimationTemplate, string> = {
  architecture: 'Software architecture diagram',
  flowchart: 'Algorithm flowchart',
  'math-graph': 'Mathematical graph and equation',
  statistics: 'Animated statistics',
  timeline: 'Historical event timeline',
  comparison: 'Comparison / before and after',
  'neural-network': 'Neural network explanation',
  process: 'Scientific process diagram',
};

// Documentary styles. Each maps onto a small palette plus a background, so templates stay
// visually consistent instead of each inventing its own colours.
export const animationPresets = ['minimal-dark', 'educational-light', 'cinematic', 'scientific'] as const;
export type AnimationPreset = typeof animationPresets[number];

export const animationPresetLabels: Record<AnimationPreset, string> = {
  'minimal-dark': 'Minimal technical dark',
  'educational-light': 'Clean educational light',
  cinematic: 'Cinematic documentary',
  scientific: 'Scientific presentation',
};

export const animationAspects = ['16:9', '9:16', '1:1', '4:5'] as const;

const label = z.string().trim().min(1).max(60);
const body = z.string().trim().max(120);

export const AnimationNodeSchema = z.strictObject({
  label,
  detail: body.optional(),
});
export type AnimationNode = z.infer<typeof AnimationNodeSchema>;

export const AnimationEdgeSchema = z.strictObject({
  from: z.number().int().min(0).max(11),
  to: z.number().int().min(0).max(11),
  label: body.optional(),
});

export const AnimationEventSchema = z.strictObject({
  label,
  when: z.string().trim().min(1).max(40),
  detail: body.optional(),
});

export const AnimationSeriesSchema = z.strictObject({
  label,
  value: z.number().finite().min(-1e9).max(1e9),
});

export const AnimationSceneSchema = z.strictObject({
  title: z.string().trim().max(80).default(''),
  subtitle: z.string().trim().max(120).default(''),
  preset: z.enum(animationPresets).default('minimal-dark'),
  aspect: z.enum(animationAspects).default('16:9'),
  duration: z.number().finite().min(2).max(60).default(8),
  fps: z.union([z.literal(15), z.literal(24), z.literal(30), z.literal(60)]).default(30),
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  // Node diagrams (architecture, flowchart, neural-network, process).
  nodes: z.array(AnimationNodeSchema).max(12).default([]),
  edges: z.array(AnimationEdgeSchema).max(24).default([]),
  // Statistics and comparison.
  series: z.array(AnimationSeriesSchema).max(8).default([]),
  // Timeline.
  events: z.array(AnimationEventSchema).max(8).default([]),
  // Math graph. The equation is restricted arithmetic, not LaTeX: the renderer generates the
  // LaTeX itself, so no command, macro or file access can be smuggled through this field.
  expression: z.string().trim().max(60).default(''),
  equation: z.string().trim().max(120).regex(/^[0-9xytn+\-*/().^= ]*$/).default(''),
  domain: z.tuple([z.number().finite().min(-50).max(50), z.number().finite().min(-50).max(50)]).default([-4, 4]),
  // Comparison.
  before: z.string().trim().max(60).default(''),
  after: z.string().trim().max(60).default(''),
});
export type AnimationScene = z.infer<typeof AnimationSceneSchema>;

// Per-template requirements, enforced before a job is queued so a bad scene fails in ELMA
// rather than inside a Python traceback.
export function validateAnimationScene(template: AnimationTemplate, scene: AnimationScene): string | null {
  const nodes = scene.nodes.length;
  if (['architecture', 'flowchart', 'neural-network', 'process'].includes(template)) {
    if (nodes < 2) return 'This template needs at least two nodes.';
    for (const edge of scene.edges) if (edge.from >= nodes || edge.to >= nodes) return 'A connection points at a node that does not exist.';
  }
  if (template === 'statistics' && scene.series.length < 2) return 'Statistics need at least two values.';
  if (template === 'timeline' && scene.events.length < 2) return 'A timeline needs at least two events.';
  if (template === 'comparison' && (!scene.before || !scene.after)) return 'A comparison needs both a before and an after label.';
  if (template === 'math-graph') {
    if (!scene.expression) return 'A graph needs an expression.';
    if (!/^[0-9x+\-*/().^ ]+$/i.test(scene.expression)) return 'The expression may only use numbers, x, + - * / ( ) and ^.';
    if (scene.equation) {
      if (!/^[0-9xytn+\-*/().^= ]+$/.test(scene.equation)) return 'The equation may only use numbers, x, y, t, n, + - * / ( ) ^ and =.';
      if ((scene.equation.match(/=/g) ?? []).length > 1) return 'An equation may contain at most one =.';
    }
    if (scene.domain[0] >= scene.domain[1]) return 'The domain start must be below its end.';
  }
  return null;
}

// The recipe is what a saved project keeps: enough to regenerate the same animation without
// storing any rendered bytes or Python.
export const AnimationRecipeSchema = z.strictObject({
  template: z.enum(animationTemplates),
  scene: AnimationSceneSchema,
});
export type AnimationRecipe = z.infer<typeof AnimationRecipeSchema>;

export const animationPresetScenes: Record<AnimationPreset, Partial<AnimationScene>> = {
  'minimal-dark': { preset: 'minimal-dark', background: '#0e1116' },
  'educational-light': { preset: 'educational-light', background: '#f7f7f4' },
  cinematic: { preset: 'cinematic', background: '#12100e' },
  scientific: { preset: 'scientific', background: '#0b1220' },
};
