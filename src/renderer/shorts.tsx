import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { Operation } from '../domain/commands.ts';
import type { ShortBatch } from '../main/shorts-export.ts';
import { aspectRatios, captionPresets, discoverShorts, layoutPresets, shortFormats, suggestShortEdits } from '../shared/shorts.ts';
import type { ShortCandidate, ShortEdit, ShortFormatId, AspectRatioId, LayoutPresetId } from '../shared/shorts.ts';
import { framesFloor, seconds } from '../shared/time.ts';

interface Props {
  session: ProjectSession | null; busy: boolean;
  onEdit: (operation: Operation) => Promise<boolean>;
  onClose: () => void; onMessage: (message: string) => void; onError: (message: string | null) => void;
}

const clock = (value: { numerator: string; denominator: number }) => {
  const total = Math.max(0, seconds(value));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 60))}:${pad(Math.floor(total % 60))}.${String(Math.floor((total % 1) * 10))}`;
};

export function ShortsWorkspace({ session, busy, onEdit, onClose, onMessage, onError }: Props) {
  const [transcriptId, setTranscriptId] = useState('');
  const [format, setFormat] = useState<ShortFormatId>('short-15-30');
  const [aspect, setAspect] = useState<AspectRatioId>('9:16');
  const [candidates, setCandidates] = useState<ShortCandidate[]>([]);
  const [edits, setEdits] = useState<Record<string, ShortEdit>>({});
  const [batch, setBatch] = useState<ShortBatch | null>(null);
  const [directory, setDirectory] = useState('');
  const [prefix, setPrefix] = useState('short');
  const [working, setWorking] = useState(false);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const project = session?.project;
  const transcripts = useMemo(() => Object.values(project?.transcripts ?? {}), [project]);
  const transcript = transcripts.find(t => t.id === transcriptId) ?? transcripts[0] ?? null;
  const fps = project?.settings.fps ?? { numerator: 30, denominator: 1 };
  const saved = useMemo(() => Object.values(project?.shorts ?? {})[0] ?? null, [project]);
  const approved = Object.values(edits).filter(e => e.approved);

  useEffect(() => { if (!transcriptId && transcripts[0]) setTranscriptId(transcripts[0].id); }, [transcripts, transcriptId]);
  useEffect(() => {
    if (!batch || batch.status !== 'running') { if (poll.current) { clearInterval(poll.current); poll.current = null; } return; }
    poll.current = setInterval(() => { void window.elma.shortsExportStatus().then(r => { if (r.ok && r.value) setBatch(r.value); }); }, 700);
    return () => { if (poll.current) { clearInterval(poll.current); poll.current = null; } };
  }, [batch?.id, batch?.status]);
  useEffect(() => () => { if (poll.current) clearInterval(poll.current); }, []);

  function discover() {
    if (!transcript) { onError('Transcribe a source first, then discover Shorts.'); return; }
    const found = discoverShorts(transcript, fps, format);
    setCandidates(found);
    setEdits(Object.fromEntries(found.map(c => [c.id, {
      candidateId: c.id, startFrame: Number(framesFloor(c.start, fps)), frameCount: Number(framesFloor(c.duration, fps)),
      aspect, layout: 'center' as LayoutPresetId, offsetX: 0, offsetY: 0, scale: 1, captionPreset: 'clean-documentary', approved: false,
    }])));
    onMessage(found.length ? `Found ${found.length} candidate Shorts` : 'No candidates in this format for this transcript');
  }
  const patch = (id: string, next: Partial<ShortEdit>) => setEdits(current => ({ ...current, [id]: { ...current[id], ...next } }));
  async function save() {
    if (!session || !project) return;
    const timelineId = project.activeTimelineId;
    const short = { id: saved?.id ?? crypto.randomUUID(), name: prefix || 'Shorts', timelineId, transcriptId: transcript?.id,
      edits, updatedAt: new Date().toISOString() };
    if (await onEdit({ type: 'saveShort', short })) onMessage(`Saved ${Object.keys(edits).length} Shorts`);
  }
  async function chooseDirectory() {
    const result = await window.elma.chooseDirectory();
    if (!result.ok) { onError(result.error.message); return; }
    if (result.value) setDirectory(result.value);
  }
  async function exportBatch() {
    if (!session || !saved) { onError('Save the Shorts project before exporting.'); return; }
    if (!directory) { onError('Choose an output folder first.'); return; }
    setWorking(true); onError(null);
    try {
      const result = await window.elma.startShortsExport({ sessionId: session.sessionId, expectedRevision: session.project.revision, shortId: saved.id, directory, prefix });
      if (!result.ok) throw Error(result.error.message);
      setBatch(result.value); onMessage('Shorts export queued');
    } catch (error) { onError(error instanceof Error ? error.message : String(error)); }
    finally { setWorking(false); }
  }
  async function cancelBatch() { const result = await window.elma.cancelShortsExport({}); if (result.ok && result.value) onMessage('Shorts export cancelled'); }

  return <aside className="panel shorts" aria-label="Shorts factory">
    <div className="panel-heading"><span>Shorts factory</span><button className="panel-close" aria-label="Close shorts" onClick={onClose} disabled={busy}>×</button></div>
    <div className="shorts-body">
      {!project && <p className="transcript-hint">Create or open a project to build Shorts.</p>}
      {project && <>
        <div className="shorts-controls">
          <label>Transcript<select aria-label="Shorts transcript" value={transcript?.id ?? ''} onChange={e => setTranscriptId(e.target.value)}>
            {transcripts.length === 0 && <option value="">No transcript</option>}
            {transcripts.map(t => <option key={t.id} value={t.id}>{t.segments.length} segments · {t.language}</option>)}
          </select></label>
          <label>Format<select aria-label="Shorts format" value={format} onChange={e => setFormat(e.target.value as ShortFormatId)}>
            {shortFormats.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select></label>
          <label>Aspect<select aria-label="Shorts aspect" value={aspect} onChange={e => { const next = e.target.value as AspectRatioId; setAspect(next); setEdits(current => Object.fromEntries(Object.entries(current).map(([k, v]) => [k, { ...v, aspect: next }]))); }}>
            {aspectRatios.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select></label>
          <div className="transcript-actions"><button onClick={discover} disabled={busy || !transcript}>Discover Shorts</button></div>
        </div>
        {candidates.length === 0 && <p className="transcript-hint">Discover candidates from a transcript. Scoring is an editorial heuristic, not a prediction of reach.</p>}
        <ol className="shorts-candidates">
          {candidates.map(candidate => {
            const edit = edits[candidate.id];
            if (!edit) return null;
            const proposals = transcript ? suggestShortEdits(transcript, edit, fps) : [];
            return <li key={candidate.id} className={edit.approved ? 'approved' : undefined}>
              <div className="shorts-head">
                <strong>{candidate.title}</strong>
                <span className="shorts-score" title={`hook ${candidate.criteria.hook} · completeness ${candidate.criteria.completeness} · density ${candidate.criteria.density} · boundary ${candidate.criteria.boundary}`}>{candidate.score}</span>
              </div>
              <div className="shorts-meta">{clock(candidate.start)} · {seconds(candidate.duration).toFixed(1)} s · frames {edit.startFrame}–{edit.startFrame + edit.frameCount}</div>
              <p className="shorts-reason">{candidate.reason}</p>
              <div className="shorts-fields">
                <label>Start<input aria-label={`Start frame ${candidate.id}`} type="number" min={0} value={edit.startFrame} onChange={e => patch(candidate.id, { startFrame: Math.max(0, Number(e.target.value)) })}/></label>
                <label>Frames<input aria-label={`Frame count ${candidate.id}`} type="number" min={1} value={edit.frameCount} onChange={e => patch(candidate.id, { frameCount: Math.max(1, Number(e.target.value)) })}/></label>
                <label>Layout<select aria-label={`Layout ${candidate.id}`} value={edit.layout} onChange={e => patch(candidate.id, { layout: e.target.value as LayoutPresetId })}>
                  {layoutPresets.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
                <label>Captions<select aria-label={`Captions ${candidate.id}`} value={edit.captionPreset} onChange={e => patch(candidate.id, { captionPreset: e.target.value })}>
                  {captionPresets.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
                <label>Scale<input aria-label={`Scale ${candidate.id}`} type="number" step="0.05" min={0.1} max={4} value={edit.scale} onChange={e => patch(candidate.id, { scale: Number(e.target.value) })}/></label>
                <label>Offset X<input aria-label={`Offset X ${candidate.id}`} type="number" value={edit.offsetX} onChange={e => patch(candidate.id, { offsetX: Number(e.target.value) })}/></label>
                <label>Offset Y<input aria-label={`Offset Y ${candidate.id}`} type="number" value={edit.offsetY} onChange={e => patch(candidate.id, { offsetY: Number(e.target.value) })}/></label>
              </div>
              {proposals.length > 0 && <div className="shorts-proposals">
                {proposals.map(p => <button key={p.id} title={p.detail} onClick={() => patch(candidate.id, p.patch)} disabled={busy}>{p.label}</button>)}
              </div>}
              <div className="transcript-actions">
                <button onClick={() => patch(candidate.id, { approved: !edit.approved })} disabled={busy}>{edit.approved ? 'Reject' : 'Approve'}</button>
              </div>
            </li>;
          })}
        </ol>
        {candidates.length > 0 && <div className="shorts-export">
          <div className="transcript-actions">
            <button onClick={() => void save()} disabled={busy}>Save Shorts</button>
            <button onClick={() => void chooseDirectory()} disabled={busy || !saved}>Choose folder</button>
            <button onClick={() => void exportBatch()} disabled={busy || working || !saved || !directory || approved.length === 0}>Export {approved.length} approved</button>
            {batch?.status === 'running' && <button onClick={() => void cancelBatch()}>Cancel batch</button>}
          </div>
          <label>Filename prefix<input aria-label="Shorts filename prefix" value={prefix} onChange={e => setPrefix(e.target.value)}/></label>
          <p className="transcript-hint">{directory ? `Output: ${directory}` : 'No output folder chosen.'} · {saved ? 'Shorts project saved' : 'Not saved yet'}</p>
          {batch && <ul className="shorts-jobs">
            {batch.jobs.map(job => <li key={job.id} className={job.status}>
              <span>{job.label}</span><span>{job.status} · {Math.round(job.progress)}%</span>
              {job.error && <em role="alert">{job.error}</em>}
            </li>)}
          </ul>}
        </div>}
      </>}
    </div>
  </aside>;
}
