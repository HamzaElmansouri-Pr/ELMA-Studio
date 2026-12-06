import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { Operation } from '../domain/commands.ts';
import { mapPresets, mapPresetIds, MapSceneSchema } from '../shared/geographic.ts';
import type { MapHighlight, MapPresetId, MapScene } from '../shared/geographic.ts';
import type { EngineStatus, GenerationJob, GenerationQueue } from '../shared/generation.ts';
import { frameTime } from '../shared/time.ts';

interface Props {
  session: ProjectSession | null; busy: boolean; playhead: number;
  onEdit: (operation: Operation) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onClose: () => void; onMessage: (message: string) => void; onError: (message: string | null) => void;
}

const emptyScene: MapScene = MapSceneSchema.parse({ highlights: [{ country: 'Morocco' }] });
const parseValues = (text: string) => Object.fromEntries(text.split('\n').map(line => line.split(':')).filter(parts => parts.length === 2 && parts[0].trim() && Number.isFinite(Number(parts[1]))).map(parts => [parts[0].trim(), Number(parts[1])]));

export function GeographicStudio({ session, busy, playhead, onEdit, onRefresh, onClose, onMessage, onError }: Props) {
  const [engines, setEngines] = useState<EngineStatus[]>([]);
  const [queue, setQueue] = useState<GenerationQueue | null>(null);
  const [preset, setPreset] = useState<MapPresetId>('cinematic-globe-reveal');
  const [scene, setScene] = useState<MapScene>(emptyScene);
  const [values, setValues] = useState('Morocco: 45\nSpain: 60\nFrance: 72');
  const [working, setWorking] = useState(false);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const project = session?.project;
  const fps = project?.settings.fps ?? { numerator: 30, denominator: 1 };
  const engine = engines.find(entry => entry.id === 'mapcast') ?? null;
  const job: GenerationJob | null = queue?.jobs[0] ?? null;
  const still = job?.output?.kind === 'image' ? job.output : null;
  const video = job?.output?.kind === 'video' ? job.output : null;

  useEffect(() => {
    void window.elma.generationEngines().then(result => { if (result.ok) setEngines(result.value); else onError(result.error.message); });
    void window.elma.generationStatus().then(result => { if (result.ok) setQueue(result.value); });
  }, []);
  useEffect(() => {
    if (!working) { if (poll.current) { clearInterval(poll.current); poll.current = null; } return; }
    poll.current = setInterval(() => { void window.elma.generationStatus().then(result => { if (result.ok) setQueue(result.value); }); }, 800);
    return () => { if (poll.current) { clearInterval(poll.current); poll.current = null; } };
  }, [working]);
  useEffect(() => () => { if (poll.current) clearInterval(poll.current); }, []);

  const patch = (next: Partial<MapScene>) => setScene(previous => ({ ...previous, ...next }));
  const patchHighlight = (index: number, next: Partial<MapHighlight>) => setScene(previous => ({ ...previous, highlights: previous.highlights.map((entry, position) => position === index ? { ...entry, ...next } : entry) }));

  function applyPreset(id: MapPresetId) {
    setPreset(id);
    const found = mapPresets.find(entry => entry.id === id);
    if (found) setScene(previous => MapSceneSchema.parse({ ...previous, ...found.scene }));
  }

  const data = useMemo(() => {
    const parsed = parseValues(values);
    return Object.keys(parsed).length ? { values: parsed, title: scene.data?.title ?? 'Share of total', scheme: scene.data?.scheme ?? 'reds' as const, labels: scene.data?.labels ?? 'value' as const } : null;
  }, [values, scene.data?.title, scene.data?.scheme, scene.data?.labels]);

  async function start(preview: boolean) {
    setWorking(true); onError(null);
    try {
      const candidate = MapSceneSchema.parse({ ...scene, data: scene.data ? data : null });
      const result = await window.elma.startGeneration({
        engineId: 'mapcast', text: `Map ${candidate.highlights.map(entry => entry.country).join('-') || 'data'}`.slice(0, 60),
        parameters: { preset, scene: candidate, previewAt: preview ? 0 : null },
      });
      if (!result.ok) throw Error(result.error.message);
      setQueue(previous => ({ status: 'running', jobs: [result.value, ...(previous?.jobs ?? [])] }));
      onMessage(preview ? 'Still preview queued' : 'Map render queued');
    } catch (error) { onError(error instanceof Error ? error.message : String(error)); }
    finally { setWorking(false); }
  }
  async function cancel() {
    const result = await window.elma.cancelGeneration({ jobId: job?.id });
    if (!result.ok) onError(result.error.message);
  }
  async function accept() {
    if (!session || !job?.output) return;
    const result = await window.elma.importGeneration({ sessionId: session.sessionId, expectedRevision: session.project.revision, jobId: job.id });
    if (!result.ok) { onError(result.error.message); return; }
    await onRefresh();
    onMessage(result.value.imported ? 'Map added to the media library' : 'Map already in the media library');
  }
  async function insert() {
    if (!session || !job?.output) return;
    const asset = Object.values(session.project.mediaAssets).find(entry => entry.locator.path === job.output!.path);
    if (!asset) { onError('Add the map to the media library first.'); return; }
    const timeline = session.project.timelines[session.project.activeTimelineId];
    const trackId = timeline?.trackIds.find(id => timeline.tracks[id].kind === 'video');
    if (await onEdit({ type: 'addClip', assetId: asset.id, trackKind: 'video', trackId, start: frameTime(playhead, fps) }))
      onMessage(`Map inserted at frame ${playhead}`);
  }
  // Provenance travels with the saved asset, so a reopened project can restore the exact scene.
  function loadFromAsset() {
    const saved = Object.values(session?.project.mediaAssets ?? {}).find(asset => asset.provenance?.provider === 'local-generation' && asset.provenance.engineId === 'mapcast');
    const raw = saved?.provenance?.provider === 'local-generation' ? saved.provenance.parameters.scene : undefined;
    if (typeof raw !== 'string') { onError('No saved map scene in this project yet.'); return; }
    try {
      const restored = MapSceneSchema.parse(JSON.parse(raw));
      setScene(restored);
      if (restored.data) setValues(Object.entries(restored.data.values).map(([key, value]) => `${key}: ${value}`).join('\n'));
      onMessage('Scene settings restored from the saved asset');
    } catch { onError('The saved scene could not be read.'); }
  }

  const source = (kind: 'image' | 'video') => {
    const output = kind === 'image' ? still : video;
    return output ? `elma-generated://${kind}/${output.path.split('/').pop()}` : null;
  };

  return <aside className="panel geographic" aria-label="Geographic studio">
    <header className="panel-head"><h2>Geographic Studio</h2><button onClick={onClose} aria-label="Close geographic studio">×</button></header>
    <div className="voice-body">
      <p className="transcript-hint" role="status">
        {engine ? `${engine.label} ${engine.version ?? ''} · ${engine.status} · ${engine.detail}` : 'Detecting local engines...'}
      </p>
      <div className="voice-controls">
        <label>Preset<select aria-label="Map preset" value={preset} onChange={event => applyPreset(event.target.value as MapPresetId)}>
          {mapPresetIds.map(id => <option key={id} value={id}>{mapPresets.find(entry => entry.id === id)!.label}</option>)}
        </select></label>
        <label>Camera<select aria-label="Camera move" value={scene.camera} onChange={event => patch({ camera: event.target.value as MapScene['camera'] })}>
          {['push-in', 'zoom-in', 'static', 'fly', 'globe'].map(move => <option key={move} value={move}>{move}</option>)}
        </select></label>
        <label>Basemap<select aria-label="Basemap" value={scene.basemap} onChange={event => patch({ basemap: event.target.value as MapScene['basemap'] })}>
          {['satellite', 'paper', 'bluemarble', 'sentinel'].map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>Aspect<select aria-label="Aspect ratio" value={scene.aspect} onChange={event => patch({ aspect: event.target.value as MapScene['aspect'] })}>
          {['16:9', '9:16', '1:1', '4:5'].map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>Seconds<input aria-label="Duration" type="number" min="1" max="120" step="1" value={scene.duration} onChange={event => patch({ duration: Number(event.target.value) })}/></label>
        <label>FPS<input aria-label="Frame rate" type="number" min="1" max="60" step="1" value={scene.fps} onChange={event => patch({ fps: Number(event.target.value) })}/></label>
      </div>

      <div className="section-label">HIGHLIGHTED COUNTRIES</div>
      {scene.highlights.map((entry, index) => <div className="voice-controls" key={index}>
        <label>Country<input aria-label={`Country ${index + 1}`} value={entry.country} onChange={event => patchHighlight(index, { country: event.target.value })}/></label>
        <label>Style<select aria-label={`Style ${index + 1}`} value={entry.style ?? scene.style ?? 'highlight'} onChange={event => patchHighlight(index, { style: event.target.value as MapHighlight['style'] })}>
          {['solid', 'highlight', 'outline', 'flag'].map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>Colour<input aria-label={`Colour ${index + 1}`} type="color" value={entry.color ?? '#c8102e'} onChange={event => patchHighlight(index, { color: event.target.value })}/></label>
        <label>Label<input aria-label={`Label ${index + 1}`} value={entry.label ?? ''} placeholder="default name" onChange={event => patchHighlight(index, { label: event.target.value || undefined })}/></label>
        <label>City<input aria-label={`City ${index + 1}`} value={typeof entry.capital === 'string' ? entry.capital : ''} placeholder="capital" onChange={event => patchHighlight(index, { capital: event.target.value || true })}/></label>
        <button onClick={() => setScene(previous => ({ ...previous, highlights: previous.highlights.filter((_, position) => position !== index) }))} disabled={scene.highlights.length <= 1}>Remove</button>
      </div>)}
      <div className="transcript-actions">
        <button onClick={() => setScene(previous => ({ ...previous, highlights: [...previous.highlights, { country: 'Spain' }] }))} disabled={scene.highlights.length >= 12}>+ Country</button>
      </div>

      <div className="section-label">DATA MAP</div>
      <label>Values, one per line as Country: number<textarea aria-label="Data values" rows={4} value={values} onChange={event => setValues(event.target.value)}/></label>
      <div className="voice-controls">
        <label>Title<input aria-label="Legend title" value={scene.data?.title ?? ''} onChange={event => patch({ data: { values: {}, title: event.target.value || undefined, scheme: scene.data?.scheme, labels: scene.data?.labels } })}/></label>
        <label>Scheme<select aria-label="Colour scheme" value={scene.data?.scheme ?? 'reds'} onChange={event => patch({ data: { values: {}, scheme: event.target.value as 'reds', title: scene.data?.title, labels: scene.data?.labels } })}>
          {['reds', 'blues', 'greens', 'heat'].map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>Labels<select aria-label="Data labels" value={scene.data?.labels ?? 'value'} onChange={event => patch({ data: { values: {}, labels: event.target.value as 'value', title: scene.data?.title, scheme: scene.data?.scheme } })}>
          {['name', 'value', 'both'].map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label><input aria-label="Use data map" type="checkbox" checked={scene.data !== null} onChange={event => patch({ data: event.target.checked ? { values: {}, title: 'Share of total', scheme: 'reds', labels: 'value' } : null })}/> Data map</label>
      </div>

      <div className="voice-controls">
        <label>Grade<select aria-label="Colour grade" value={scene.grade ?? 'natural'} onChange={event => patch({ grade: event.target.value as MapScene['grade'] })}>
          {['natural', 'muted', 'mono'].map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>Vignette<input aria-label="Vignette" type="number" min="0" max="1" step="0.05" value={scene.vignette ?? 0.45} onChange={event => patch({ vignette: Number(event.target.value) })}/></label>
        <label>Blur<input aria-label="Blur" type="number" min="0" max="1" step="0.05" value={scene.blur ?? 0} onChange={event => patch({ blur: Number(event.target.value) })}/></label>
        <label><input aria-label="Neighbour borders" type="checkbox" checked={scene.borders ?? false} onChange={event => patch({ borders: event.target.checked })}/> Borders</label>
      </div>

      <div className="transcript-actions">
        <button onClick={() => void start(true)} disabled={busy || working || engine?.status !== 'available'}>Preview still</button>
        <button onClick={() => void start(false)} disabled={busy || working || engine?.status !== 'available'}>Render MP4</button>
        {working && <button onClick={() => void cancel()}>Cancel</button>}
        <button onClick={loadFromAsset} disabled={busy}>Restore saved scene</button>
      </div>
      {job && <div className="voice-job" role="status">
        <span>{job.status} · {job.phase} · {Math.round(job.progress)}%</span>
        {job.error && <em role="alert">{job.error}</em>}
        {job.output && <span>{job.output.kind} · {job.output.width}×{job.output.height}{job.output.frames ? ` · ${job.output.frames} frames` : ''} · {(job.output.bytes / 1024).toFixed(0)} KiB</span>}
        {job.provenance?.attribution && <span className="transcript-hint">Credit: {job.provenance.attribution}</span>}
      </div>}
      {source('image') && <img aria-label="Map still preview" src={source('image')!} alt="Rendered map still"/>}
      {source('video') && <video aria-label="Map render preview" controls src={source('video')!}/>}
      <div className="transcript-actions">
        <button onClick={() => void accept()} disabled={busy || !job?.output}>Add to media library</button>
        <button onClick={() => void insert()} disabled={busy || !video}>Insert at frame {playhead}</button>
      </div>
    </div>
  </aside>;
}
