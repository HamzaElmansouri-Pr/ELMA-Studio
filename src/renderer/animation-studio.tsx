import { useEffect, useMemo, useState } from 'react';
import {
  AnimationSceneSchema, animationPresets, animationPresetLabels, animationTemplateLabels,
  animationTemplates, validateAnimationScene, type AnimationPreset, type AnimationScene, type AnimationTemplate,
} from '../shared/animation-studio.ts';
import type { GenerationJob, GenerationQueue } from '../shared/generation.ts';
import type { ProjectSession } from '../shared/project.ts';
import type { Operation } from '../domain/commands.ts';
import { frameTime } from '../shared/time.ts';

interface Props {
  session: ProjectSession | null; busy: boolean; playhead: number;
  onEdit: (operation: Operation) => Promise<boolean>;
  onRefresh: () => Promise<void>;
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

export function AnimationStudio({ session, busy, playhead, onEdit, onRefresh, onClose, onMessage, onError }: Props) {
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

  const problem = useMemo(() => validateAnimationScene(template, scene), [template, scene]);
  const available = engine?.status === 'available';

  function pick(next: AnimationTemplate) {
    setTemplate(next);
    setScene(AnimationSceneSchema.parse({ ...starters[next], preset: scene.preset, aspect: scene.aspect, duration: scene.duration, fps: scene.fps }));
    setJob(null);
  }

  function patch(values: Partial<AnimationScene>) {
    setScene(current => AnimationSceneSchema.parse({ ...current, ...values }));
  }

  async function generate() {
    onError(null);
    if (problem) { onError(problem); return; }
    const result = await window.elma.startGeneration({ engineId: 'manim', text: scene.title || animationTemplateLabels[template], parameters: { template, scene } });
    if (!result.ok) { onError(result.error.message); return; }
    setJob(result.value);
    onMessage('Animation queued');
  }

  async function accept() {
    if (!job?.output) return;
    const result = await window.elma.importGeneration({ sessionId: session!.sessionId, expectedRevision: session!.project.revision, jobId: job.id });
    if (!result.ok) { onError(result.error.message); return; }
    await onRefresh();
    onMessage('Animation imported into the media library');
  }

  async function insert() {
    if (!job?.output || !session) return;
    const asset = Object.values(session.project.mediaAssets).find(entry => entry.locator.path === job.output!.path);
    if (!asset) { onError('Import the animation before inserting it.'); return; }
    const timeline = session.project.timelines[session.project.activeTimelineId];
    const track = timeline.trackIds.map(id => timeline.tracks[id]).find(entry => entry.kind === 'video');
    if (!track) { onError('Add a video track first.'); return; }
    const ok = await onEdit({ type: 'addClip', assetId: asset.id, trackKind: 'video', trackId: track.id, start: frameTime(playhead, session.project.settings.fps) });
    if (ok) onMessage('Animation inserted at the playhead');
  }

  return (
    <section className="animation-studio" aria-label="Animation studio">
      <header>
        <h2>Animation Studio</h2>
        <span className={available ? 'engine-ok' : 'engine-missing'}>
          {available ? `Manim ${engine?.version}` : 'Manim not installed'}
        </span>
        <button onClick={onClose} aria-label="Close animation studio">×</button>
      </header>
      {!available && <p className="hint">{engine?.detail}</p>}

      <label>Template
        <select value={template} onChange={event => pick(event.target.value as AnimationTemplate)}>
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
              <button disabled={scene.nodes.length <= 2} onClick={() => patch({ nodes: scene.nodes.filter((_, at) => at !== index), edges: scene.edges.filter(edge => edge.from !== index && edge.to !== index) })}>Remove</button>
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
        <button className="primary" disabled={busy || !available || Boolean(problem) || (job !== null && job.status === 'running')} onClick={() => void generate()}>Generate MP4</button>
        {job && (job.status === 'queued' || job.status === 'running') && (
          <button onClick={() => void window.elma.cancelGeneration({ jobId: job.id })}>Cancel</button>
        )}
      </div>

      {job && (
        <div className="job">
          <span>{job.phase} · {job.progress}%</span>
          {job.error && <span className="error">{job.error}</span>}
          {job.output && <span>{job.output.width}×{job.output.height} · {job.output.frames} frames</span>}
          {job.status === 'succeeded' && (
            <div className="row">
              <button onClick={() => void accept()}>Import</button>
              <button onClick={() => void insert()}>Insert at playhead</button>
            </div>
          )}
        </div>
      )}
      {status && status.jobs.length > 1 && <p className="hint">{status.jobs.length} recent jobs</p>}
    </section>
  );
}
