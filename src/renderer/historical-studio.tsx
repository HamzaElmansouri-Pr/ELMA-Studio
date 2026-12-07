import { useEffect, useMemo, useState } from 'react';
import {
  HistoricalSceneSchema, cameraAt, frameCount, historicalPresetIds, historicalPresetLabels,
  historicalPresets, historicalSizes, validateHistoricalScene,
  type HistoricalAspect, type HistoricalEasing, type HistoricalMode, type HistoricalPresetId, type HistoricalScene,
} from '../shared/historical.ts';
import type { GenerationJob } from '../shared/generation.ts';
import type { ProjectSession } from '../shared/project.ts';
import { frameTime } from '../shared/time.ts';
import type { Operation } from '../domain/commands.ts';

interface Props {
  session: ProjectSession | null; busy: boolean; playhead: number;
  onEdit: (operation: Operation) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onClose: () => void; onMessage: (message: string) => void; onError: (message: string | null) => void;
}

export function HistoricalStudio({ session, busy, playhead, onEdit, onRefresh, onClose, onMessage, onError }: Props) {
  const images = useMemo(() => Object.values(session?.project.mediaAssets ?? {}).filter(asset => asset.kind === 'image'), [session]);
  const [assetId, setAssetId] = useState<string>(() => images[0]?.id ?? '');
  const [preset, setPreset] = useState<HistoricalPresetId>('archival-push-in');
  const [scene, setScene] = useState<HistoricalScene>(() => historicalPresets['archival-push-in']);
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [engine, setEngine] = useState<{ status: string; version: string | null; detail: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [scrub, setScrub] = useState(0);

  const asset = images.find(entry => entry.id === assetId) ?? null;

  useEffect(() => {
    // A single failed probe at mount must not leave the panel permanently unavailable, so the
    // status is retried a few times before it is reported as missing.
    let cancelled = false;
    const probe = async (attempt: number) => {
      try {
        const result = await window.elma.generationEngines();
        if (cancelled) return;
        if (result.ok) { setEngine(result.value.find(entry => entry.id === 'historical') ?? null); return; }
      } catch { /* retried below */ }
      if (!cancelled && attempt < 3) setTimeout(() => void probe(attempt + 1), 500);
    };
    void probe(0);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!asset || !session) { setPreview(null); return; }
    let cancelled = false;
    void window.elma.thumbnail({ sessionId: session.sessionId, assetId: asset.id }).then(result => {
      if (!cancelled) setPreview(result.ok ? result.value : null);
    });
    return () => { cancelled = true; };
  }, [asset?.id, session?.sessionId]);

  useEffect(() => {
    if (!job || job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') return;
    const timer = setInterval(() => {
      void window.elma.generationStatus().then(result => {
        if (!result.ok) return;
        const next = result.value.jobs.find(entry => entry.id === job.id);
        if (next) setJob(next);
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [job]);

  const frames = frameCount(scene);
  const frame = cameraAt(scene.camera, Math.round(scrub * (frames - 1)), frames);
  const dimensions = asset
    ? (Object.values(asset.derived) as { width?: number | null; height?: number | null }[]).find(stream => stream.width && stream.height) ?? null
    : null;
  const problem = validateHistoricalScene(scene, dimensions ? { width: dimensions.width!, height: dimensions.height! } : null);
  const available = engine?.status === 'available';

  function pick(next: HistoricalPresetId) {
    setPreset(next);
    setScene(historicalPresets[next]);
    setJob(null);
    setScrub(0);
  }

  // A rejected value keeps the last valid scene and reports the field, so a typed number can never
  // throw out of a state updater and take the renderer down with it.
  function reject(error: { issues: { path: PropertyKey[]; message: string }[] }) {
    const issue = error.issues[0];
    onError(`${issue.path.join('.') || 'value'}: ${issue.message}`);
  }

  function patch(values: Partial<HistoricalScene>) {
    const next = HistoricalSceneSchema.safeParse({ ...scene, ...values });
    if (!next.success) { reject(next.error); return; }
    setScene(next.data);
  }

  function patchCamera(values: Partial<HistoricalScene['camera']>) {
    const next = HistoricalSceneSchema.safeParse({ ...scene, camera: { ...scene.camera, ...values } });
    if (!next.success) { reject(next.error); return; }
    setScene(next.data);
  }

  async function generate() {
    onError(null);
    if (!asset) { onError('Select an image from the media library first.'); return; }
    if (problem) { onError(problem); return; }
    const result = await window.elma.startGeneration({
      engineId: 'historical', text: asset.label || historicalPresetLabels[preset],
      parameters: { preset, scene, source: asset.locator.path },
    });
    if (!result.ok) { onError(result.error.message); return; }
    setJob(result.value);
    onMessage('Photo animation queued');
  }

  async function accept() {
    if (!job?.output || !session) return;
    const result = await window.elma.importGeneration({ sessionId: session.sessionId, expectedRevision: session.project.revision, jobId: job.id });
    if (!result.ok) { onError(result.error.message); return; }
    await onRefresh();
    onMessage('Animation imported into the media library');
  }

  async function insert() {
    if (!job?.output || !session) return;
    const imported = Object.values(session.project.mediaAssets).find(entry => entry.locator.path === job.output!.path);
    if (!imported) { onError('Import the animation before inserting it.'); return; }
    const timeline = session.project.timelines[session.project.activeTimelineId];
    const track = timeline.trackIds.map(id => timeline.tracks[id]).find(entry => entry.kind === 'video');
    if (!track) { onError('Add a video track first.'); return; }
    const ok = await onEdit({ type: 'addClip', assetId: imported.id, trackKind: 'video', trackId: track.id, start: frameTime(playhead, session.project.settings.fps) });
    if (ok) onMessage('Animation inserted at the playhead');
  }

  return (
    <section className="historical-studio" aria-label="Historical photo studio">
      <header>
        <h2>Historical Photo Studio</h2>
        <span className={available ? 'engine-ok' : 'engine-missing'}>{available ? `FFmpeg ${engine?.version}` : 'FFmpeg unavailable'}</span>
        <button onClick={onClose} aria-label="Close historical studio">×</button>
      </header>

      <label>Source image
        <select value={assetId} onChange={event => { setAssetId(event.target.value); setJob(null); }}>
          {images.length === 0 && <option value="">No images in the media library</option>}
          {images.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select>
      </label>

      <label>Preset
        <select value={preset} onChange={event => pick(event.target.value as HistoricalPresetId)}>
          {historicalPresetIds.map(id => <option key={id} value={id}>{historicalPresetLabels[id]}</option>)}
        </select>
      </label>

      <div className="row">
        <label>Mode
          <select value={scene.mode} onChange={event => patch({ mode: event.target.value as HistoricalMode })}>
            <option value="motion">2D camera move</option>
            <option value="parallax">2.5D parallax</option>
          </select>
        </label>
        <label>Aspect
          <select value={scene.aspect} onChange={event => patch({ aspect: event.target.value as HistoricalAspect })}>
            {Object.keys(historicalSizes).map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
      </div>

      <div className="row">
        <label>Seconds<input type="number" min={2} max={60} value={scene.duration} onChange={event => patch({ duration: Number(event.target.value) })}/></label>
        <label>FPS
          <select value={scene.fps} onChange={event => patch({ fps: Number(event.target.value) as HistoricalScene['fps'] })}>
            {[15, 24, 30, 60].map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <label>Background
          <select value={scene.background} onChange={event => patch({ background: event.target.value as HistoricalScene['background'] })}>
            <option value="crop">Fill frame</option>
            <option value="black">Letterbox</option>
            <option value="blur">Blurred edges</option>
          </select>
        </label>
      </div>

      <fieldset>
        <legend>Camera</legend>
        <label>Start zoom {scene.camera.startZoom.toFixed(2)}
          <input type="range" min={1} max={4} step={0.01} value={scene.camera.startZoom} onChange={event => patchCamera({ startZoom: Number(event.target.value) })}/>
        </label>
        <label>End zoom {scene.camera.endZoom.toFixed(2)}
          <input type="range" min={1} max={4} step={0.01} value={scene.camera.endZoom} onChange={event => patchCamera({ endZoom: Number(event.target.value) })}/>
        </label>
        <label>Start focus X {scene.camera.startFocus.x.toFixed(2)}
          <input type="range" min={0} max={1} step={0.01} value={scene.camera.startFocus.x} onChange={event => patchCamera({ startFocus: { ...scene.camera.startFocus, x: Number(event.target.value) } })}/>
        </label>
        <label>Start focus Y {scene.camera.startFocus.y.toFixed(2)}
          <input type="range" min={0} max={1} step={0.01} value={scene.camera.startFocus.y} onChange={event => patchCamera({ startFocus: { ...scene.camera.startFocus, y: Number(event.target.value) } })}/>
        </label>
        <label>End focus X {scene.camera.endFocus.x.toFixed(2)}
          <input type="range" min={0} max={1} step={0.01} value={scene.camera.endFocus.x} onChange={event => patchCamera({ endFocus: { ...scene.camera.endFocus, x: Number(event.target.value) } })}/>
        </label>
        <label>End focus Y {scene.camera.endFocus.y.toFixed(2)}
          <input type="range" min={0} max={1} step={0.01} value={scene.camera.endFocus.y} onChange={event => patchCamera({ endFocus: { ...scene.camera.endFocus, y: Number(event.target.value) } })}/>
        </label>
        <label>Easing
          <select value={scene.camera.easing} onChange={event => patchCamera({ easing: event.target.value as HistoricalEasing })}>
            <option value="linear">Linear</option>
            <option value="ease-in">Ease in</option>
            <option value="ease-out">Ease out</option>
            <option value="ease-in-out">Ease in and out</option>
          </select>
        </label>
      </fieldset>

      {scene.mode === 'parallax' && (
        <fieldset>
          <legend>Depth</legend>
          <label>Strength {scene.parallax.strength.toFixed(2)}
            <input type="range" min={0} max={1} step={0.01} value={scene.parallax.strength}
              onChange={event => patch({ parallax: { ...scene.parallax, strength: Number(event.target.value) } })}/>
          </label>
          <label className="check">
            <input type="checkbox" checked={scene.parallax.invertDepth}
              onChange={event => patch({ parallax: { ...scene.parallax, invertDepth: event.target.checked } })}/>
            Invert depth
          </label>
          <p className="hint">Without a supplied depth map a radial fallback is used. This is an approximation, not a 3D reconstruction.</p>
        </fieldset>
      )}

      <div className="framing-preview" aria-label="Framing preview">
        {preview
          ? <div className="framing-window" style={{ aspectRatio: `${historicalSizes[scene.aspect].width} / ${historicalSizes[scene.aspect].height}` }}>
              <img src={preview} alt="" style={{ transform: `scale(${frame.zoom}) translate(${(0.5 - frame.focusX) * 100}%, ${(0.5 - frame.focusY) * 100}%)` }}/>
            </div>
          : <p className="hint">Select an image to preview its framing.</p>}
        <label>Scrub {Math.round(scrub * 100)}%
          <input type="range" min={0} max={1} step={0.01} value={scrub} onChange={event => setScrub(Number(event.target.value))}/>
        </label>
        <span className="hint">{frames} frames · zoom {frame.zoom.toFixed(2)} · focus {frame.focusX.toFixed(2)}, {frame.focusY.toFixed(2)}</span>
      </div>

      {problem && <p className="hint">{problem}</p>}

      <div className="row">
        <button className="primary" disabled={busy || !available || !asset || Boolean(problem) || job?.status === 'running'} onClick={() => void generate()}>Render MP4</button>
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
    </section>
  );
}
