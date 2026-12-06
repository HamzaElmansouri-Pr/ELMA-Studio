import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { Operation } from '../domain/commands.ts';
import { voicePresets } from '../shared/generation.ts';
import type { EngineStatus, GenerationJob, GenerationQueue, VoicePresetId } from '../shared/generation.ts';
import { frameTime } from '../shared/time.ts';

interface Props {
  session: ProjectSession | null; busy: boolean; playhead: number;
  onEdit: (operation: Operation) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onClose: () => void; onMessage: (message: string) => void; onError: (message: string | null) => void;
}

const paragraphs = (text: string) => text.split(/\n\s*\n/).map(value => value.trim()).filter(Boolean);

export function VoiceStudio({ session, busy, playhead, onEdit, onRefresh, onClose, onMessage, onError }: Props) {
  const [engines, setEngines] = useState<EngineStatus[]>([]);
  const [queue, setQueue] = useState<GenerationQueue | null>(null);
  const [script, setScript] = useState('');
  const [index, setIndex] = useState(0);
  const [preset, setPreset] = useState<VoicePresetId>('documentary-narrator');
  const [cfg, setCfg] = useState(2);
  const [timesteps, setTimesteps] = useState(10);
  const [seed, setSeed] = useState('');
  const [working, setWorking] = useState(false);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const project = session?.project;
  const fps = project?.settings.fps ?? { numerator: 30, denominator: 1 };
  const parts = useMemo(() => paragraphs(script), [script]);
  const current = parts[Math.min(index, Math.max(0, parts.length - 1))] ?? '';
  const engine = engines[0] ?? null;
  const job: GenerationJob | null = queue?.jobs[0] ?? null;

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

  async function generate() {
    if (!current) { onError('Write a paragraph before generating.'); return; }
    setWorking(true); onError(null);
    try {
      const result = await window.elma.startGeneration({
        engineId: 'voxcpm2', text: current,
        parameters: { preset, cfg, timesteps, seed: seed.trim() ? Number(seed) : null, normalize: false, referenceAudio: null },
      });
      if (!result.ok) throw Error(result.error.message);
      setQueue(previous => ({ status: 'running', jobs: [result.value, ...(previous?.jobs ?? [])] }));
      onMessage('Narration queued');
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
    onMessage(result.value.imported ? 'Narration added to the media library' : 'Narration already in the media library');
  }
  async function insert() {
    if (!session || !job?.output) return;
    const asset = Object.values(session.project.mediaAssets).find(entry => entry.locator.path === job.output!.path);
    if (!asset) { onError('Add the narration to the media library first.'); return; }
    const timeline = session.project.timelines[session.project.activeTimelineId];
    const trackId = timeline?.trackIds.find(id => timeline.tracks[id].kind === 'audio');
    if (await onEdit({ type: 'addClip', assetId: asset.id, trackKind: 'audio', trackId, start: frameTime(playhead, fps) }))
      onMessage(`Narration inserted at frame ${playhead}`);
  }

  const source = job?.output ? `elma-generated://audio/${job.output.path.split('/').pop()}` : null;
  return <aside className="panel voice" aria-label="Voice studio">
    <header className="panel-head"><h2>Voice Studio</h2><button onClick={onClose} aria-label="Close voice studio">×</button></header>
    <div className="voice-body">
      <p className="transcript-hint" role="status">
        {engine ? `${engine.label} ${engine.version ?? ''} · ${engine.status} · ${engine.detail}` : 'Detecting local engines…'}
      </p>
      <label>Narration script<textarea aria-label="Narration script" rows={8} value={script} onChange={event => { setScript(event.target.value); setIndex(0); }} placeholder="Separate paragraphs with a blank line."/></label>
      <div className="voice-controls">
        <label>Paragraph<select aria-label="Narration paragraph" value={index} onChange={event => setIndex(Number(event.target.value))}>
          {parts.length === 0 && <option value={0}>No paragraphs yet</option>}
          {parts.map((part, position) => <option key={position} value={position}>{position + 1} · {part.slice(0, 40)}</option>)}
        </select></label>
        <label>Voice<select aria-label="Voice preset" value={preset} onChange={event => { const next = event.target.value as VoicePresetId; setPreset(next); const found = voicePresets.find(p => p.id === next); if (found) { setCfg(found.cfg); setTimesteps(found.timesteps); } }}>
          {voicePresets.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select></label>
        <label>CFG<input aria-label="Guidance scale" type="number" step="0.1" min="0.5" max="4" value={cfg} onChange={event => setCfg(Number(event.target.value))}/></label>
        <label>Steps<input aria-label="Inference steps" type="number" step="1" min="4" max="32" value={timesteps} onChange={event => setTimesteps(Number(event.target.value))}/></label>
        <label>Seed<input aria-label="Seed" value={seed} onChange={event => setSeed(event.target.value)} placeholder="random"/></label>
      </div>
      <div className="transcript-actions">
        <button onClick={() => void generate()} disabled={busy || working || !current || engine?.status !== 'available'}>Generate paragraph</button>
        {working && <button onClick={() => void cancel()}>Cancel</button>}
      </div>
      {job && <div className="voice-job" role="status">
        <span>{job.status} · {job.phase} · {Math.round(job.progress)}%</span>
        {job.error && <em role="alert">{job.error}</em>}
        {job.output && <span>{job.output.durationSeconds.toFixed(2)} s · {job.output.sampleRate} Hz · {job.output.channels} ch · {(job.output.bytes / 1024).toFixed(0)} KiB</span>}
      </div>}
      {source && <audio aria-label="Narration preview" controls src={source}/>}
      <div className="transcript-actions">
        <button onClick={() => void accept()} disabled={busy || !job?.output}>Add to media library</button>
        <button onClick={() => void insert()} disabled={busy || !job?.output}>Insert at frame {playhead}</button>
      </div>
    </div>
  </aside>;
}
