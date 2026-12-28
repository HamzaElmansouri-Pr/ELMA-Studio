import { useEffect, useMemo, useState } from 'react';
import {
  AnimationSceneSchema, animationPresets, animationPresetLabels, animationTemplateLabels,
  animationTemplates, validateAnimationScene, type AnimationPreset, type AnimationScene, type AnimationTemplate,
} from '../shared/animation-studio.ts';
import type { GenerationJob, GenerationQueue } from '../shared/generation.ts';
import { GenerationStatus } from './generation-status.tsx';

interface Props {
  busy: boolean;
  onUse: (jobId: string, path: string, insert: boolean) => Promise<void>;
  onClose: () => void; onMessage: (message: string) => void; onError: (message: string | null) => void;
}

// Starter scenes keep every template usable without writing JSON: the panel opens with a
// valid example the creator edits rather than an empty form that fails validation.
const starters: Record<AnimationTemplate, Partial<AnimationScene>> = {
  architecture: { title: 'Ingest pipeline', nodes: [{ label: 'Capture' }, { label: 'Queue' }, { label: 'Render' }, { label: 'Publish' }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }] },
  flowchart: { title: 'Decision flow', nodes: [{ label: 'Start' }, { label: 'Check' }, { label: 'Retry' }, { label: 'Done' }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 1, to: 3 }] },
  'math-graph': { title: 'Growth curve', expression: 'x^2/4', equation: 'y = x^2/4', domain: [-4, 4] },
  statistics: { title: 'Archive counts', series: [{ label: '1901', value: 12 }, { label: '1950', value: 34 }, { label: '1998', value: 61 }] },
  timeline: { title: 'Archive sequence', events: [{ label: 'Survey', when: '1901' }, { label: 'Flood', when: '1903' }, { label: 'Restoration', when: '1998' }] },
  comparison: { title: 'Before and after', before: 'Damaged reel', after: 'Restored scan' },
  'neural-network': { title: 'Encoder stack', nodes: [{ label: 'Input' }, { label: 'Hidden' }, { label: 'Hidden' }, { label: 'Output' }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }] },
  process: { title: 'Sample process', nodes: [{ label: 'Collect' }, { label: 'Prepare' }, { label: 'Measure' }, { label: 'Report' }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }] },
};

export function AnimationStudio({ busy, onUse, onClose, onMessage, onError }: Props) {
  const [template, setTemplate] = useState<AnimationTemplate>('architecture');
  const [scene, setScene] = useState<AnimationScene>(() => AnimationSceneSchema.parse({ ...starters.architecture }));
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [status, setStatus] = useState<GenerationQueue | null>(null);
  const [engine, setEngine] = useState<{ status: string; version: string | null; detail: string } | null>(null);

  useEffect(() => {
    void window.elma.generationEngines().then(result => {
      if (result.ok) setEngine(result.value.find(entry => entry.id === 'manim') ?? null);
    });
  }, []);

  useEffect(() => {
    if (!job || job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') return;
    const timer = setInterval(() => {
      void window.elma.generationStatus().then(result => {
        if (!result.ok) return;
        setStatus(result.value);
        const next = result.value.jobs.find(entry => entry.id === job.id);
        if (next) setJob(next);
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [job]);

  const parsed = useMemo(() => AnimationSceneSchema.safeParse(scene), [scene]);
  const problem = parsed.success ? validateAnimationScene(template, parsed.data)
    : `${parsed.error.issues[0].path.join('.')}: ${parsed.error.issues[0].message}`;
  const rendering = job?.status === 'queued' || job?.status === 'running';
  const available = engine?.status === 'available';

  function pick(next: AnimationTemplate) {
    setTemplate(next);
    setScene({ ...AnimationSceneSchema.parse(starters[next]), preset: scene.preset, aspect: scene.aspect, duration: scene.duration, fps: scene.fps });
    setJob(null);
  }

  function patch(values: Partial<AnimationScene>) {
    setScene(current => ({ ...current, ...values }));
  }

  async function generate() {
    onError(null);
    if (!parsed.success || problem) { onError(problem); return; }
    const result = await window.elma.startGeneration({ engineId: 'manim', text: parsed.data.title || animationTemplateLabels[template], parameters: { template, scene: parsed.data } });
    if (!result.ok) { onError(result.error.message); return; }
    setJob(result.value);
    onMessage('Animation queued');
  }

  return (
    <section className="panel animation-studio" aria-label="Animation studio">
      <header>
        <h2>Animation Studio</h2>
        <span className={available ? 'engine-ok' : 'engine-missing'}>
          {available ? `Manim ${engine?.version}` : engine ? 'Manim unavailable' : 'Checking Manim…'}
        </span>
        <button onClick={onClose} aria-label="Close animation studio">×</button>
      </header>
      {!available && <p className="hint">{engine?.detail}</p>}

      <label>Template
        <select disabled={rendering} value={template} onChange={event => pick(event.target.value as AnimationTemplate)}>
          {animationTemplates.map(id => <option key={id} value={id}>{animationTemplateLabels[id]}</option>)}
        </select>
      </label>

      <label>Style
        <select value={scene.preset} onChange={event => patch({ preset: event.target.value as AnimationPreset })}>
          {animationPresets.map(id => <option key={id} value={id}>{animationPresetLabels[id]}</option>)}
        </select>
      </label>

      <label>Title<input value={scene.title} maxLength={80} onChange={event => patch({ title: event.target.value })}/></label>
      <label>Subtitle<input value={scene.subtitle} maxLength={120} onChange={event => patch({ subtitle: event.target.value })}/></label>

      <div className="row">
        <label>Aspect
          <select value={scene.aspect} onChange={event => patch({ aspect: event.target.value as AnimationScene['aspect'] })}>
            {['16:9', '9:16', '1:1', '4:5'].map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <label>Seconds<input type="number" min={2} max={60} value={scene.duration} onChange={event => patch({ duration: Number(event.target.value) })}/></label>
        <label>FPS
          <select value={scene.fps} onChange={event => patch({ fps: Number(event.target.value) as AnimationScene['fps'] })}>
            {[15, 24, 30, 60].map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
      </div>

      {['architecture', 'flowchart', 'neural-network', 'process'].includes(template) && (
        <fieldset>
          <legend>Nodes</legend>
          {scene.nodes.map((node, index) => (
            <div className="row" key={index}>
              <input value={node.label} maxLength={60} aria-label={`Node ${index + 1} label`}
                onChange={event => patch({ nodes: scene.nodes.map((entry, at) => at === index ? { ...entry, label: event.target.value } : entry) })}/>
              <button disabled={scene.nodes.length <= 2} onClick={() => patch({ nodes: scene.nodes.filter((_, at) => at !== index), edges: scene.edges.filter(edge => edge.from !== index && edge.to !== index)
                  .map(edge => ({ ...edge, from: edge.from > index ? edge.from - 1 : edge.from, to: edge.to > index ? edge.to - 1 : edge.to })) })}>Remove</button>
            </div>
          ))}
          <button disabled={scene.nodes.length >= 12} onClick={() => patch({ nodes: [...scene.nodes, { label: `Node ${scene.nodes.length + 1}` }] })}>Add node</button>
        </fieldset>
      )}

      {template === 'math-graph' && (
        <fieldset>
          <legend>Graph</legend>
          <label>Expression<input value={scene.expression} maxLength={60} onChange={event => patch({ expression: event.target.value })}/></label>
          <label>Equation<input value={scene.equation} maxLength={120} onChange={event => patch({ equation: event.target.value })}/></label>
          <div className="row">
            <label>From<input type="number" value={scene.domain[0]} onChange={event => patch({ domain: [Number(event.target.value), scene.domain[1]] })}/></label>
            <label>To<input type="number" value={scene.domain[1]} onChange={event => patch({ domain: [scene.domain[0], Number(event.target.value)] })}/></label>
          </div>
        </fieldset>
      )}

      {template === 'statistics' && (
        <fieldset>
          <legend>Values</legend>
          {scene.series.map((entry, index) => (
            <div className="row" key={index}>
              <input value={entry.label} maxLength={60} aria-label={`Series ${index + 1} label`}
                onChange={event => patch({ series: scene.series.map((item, at) => at === index ? { ...item, label: event.target.value } : item) })}/>
              <input type="number" value={entry.value} aria-label={`Series ${index + 1} value`}
                onChange={event => patch({ series: scene.series.map((item, at) => at === index ? { ...item, value: Number(event.target.value) } : item) })}/>
            </div>
          ))}
          <button disabled={scene.series.length >= 8} onClick={() => patch({ series: [...scene.series, { label: `Item ${scene.series.length + 1}`, value: 0 }] })}>Add value</button>
        </fieldset>
      )}

      {template === 'timeline' && (
        <fieldset>
          <legend>Events</legend>
          {scene.events.map((entry, index) => (
            <div className="row" key={index}>
              <input value={entry.when} maxLength={40} aria-label={`Event ${index + 1} date`}
                onChange={event => patch({ events: scene.events.map((item, at) => at === index ? { ...item, when: event.target.value } : item) })}/>
              <input value={entry.label} maxLength={60} aria-label={`Event ${index + 1} label`}
                onChange={event => patch({ events: scene.events.map((item, at) => at === index ? { ...item, label: event.target.value } : item) })}/>
            </div>
          ))}
          <button disabled={scene.events.length >= 8} onClick={() => patch({ events: [...scene.events, { label: `Event ${scene.events.length + 1}`, when: 'Year' }] })}>Add event</button>
        </fieldset>
      )}

      {template === 'comparison' && (
        <fieldset>
          <legend>Comparison</legend>
          <label>Before<input value={scene.before} maxLength={60} onChange={event => patch({ before: event.target.value })}/></label>
          <label>After<input value={scene.after} maxLength={60} onChange={event => patch({ after: event.target.value })}/></label>
        </fieldset>
      )}

      {problem && <p className="hint">{problem}</p>}

      <div className="row">
        <button className="primary" disabled={busy || !available || Boolean(problem) || rendering} onClick={() => void generate()}>Generate MP4</button>
        {job && rendering && (
          <button onClick={() => void window.elma.cancelGeneration({ jobId: job.id })}>Cancel</button>
        )}
      </div>

      {job && (
        <div className="job">
          <GenerationStatus job={job} />
          {job.output && <span>{job.output.width}×{job.output.height} · {job.output.frames} frames</span>}
          {job.status === 'succeeded' && job.output && (
            <div className="row">
              <button disabled={busy} onClick={() => void onUse(job.id, job.output!.path, false)}>Import</button>
              <button className="primary" disabled={busy} onClick={() => void onUse(job.id, job.output!.path, true)}>Insert at playhead</button>
            </div>
          )}
        </div>
      )}
      {status && status.jobs.length > 1 && <p className="hint">{status.jobs.length} recent jobs</p>}
    </section>
  );
}
