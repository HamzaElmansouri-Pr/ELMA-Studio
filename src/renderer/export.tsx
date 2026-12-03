import { renderUnsupportedReason } from '../domain/render-support.ts';
import { useEffect, useRef, useState } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { ExportDestination, ExportJob } from '../shared/export.ts';
import { timelineFrames } from '../shared/preview.ts';

export function ExportVideo({ session, draftChanged }: { session: ProjectSession | null; draftChanged: boolean }) {
  const [visible, setVisible] = useState(false), [destination, setDestination] = useState<ExportDestination | null>(null);
  const [quality, setQuality] = useState<'draft' | 'balanced' | 'high'>('balanced');
  const [job, setJob] = useState<ExportJob | null>(null), [error, setError] = useState<string | null>(null), [pending, setPending] = useState(false);
  const current = useRef(session); current.current = session;
  const active = job?.status === 'running' || job?.status === 'cancelling';
  useEffect(() => { setDestination(null); }, [session?.sessionId]);
  useEffect(() => {
    if (!active || !job) return;
    let live = true, timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { const result = await window.elma.exportStatus(job.id); if (live) { if (result.ok) setJob(current => current?.id === job.id ? result.value : current); else setError(result.error.message); } }
      catch (error) { if (live) setError(String(error)); }
      if (live) timer = setTimeout(() => void poll(), 250);
    };
    void poll(); return () => { live = false; clearTimeout(timer); };
  }, [active, job?.id]);
  async function choose() {
    if (!session) return; setPending(true); setError(null);
    try { const result = await window.elma.chooseExport({ sessionId: session.sessionId, expectedRevision: session.project.revision }); if (!result.ok) throw Error(result.error.message); if (result.value) setDestination(result.value); }
    catch (error) { setError(String(error)); } finally { setPending(false); }
  }
  async function start() {
    const state = current.current; if (!state || !destination) return; setPending(true); setError(null);
    try { const result = await window.elma.startExport({ sessionId: state.sessionId, expectedRevision: state.project.revision, destinationId: destination.id, quality }); if (!result.ok) throw Error(result.error.message); setJob(result.value); setDestination(null); }
    catch (error) { setError(String(error)); } finally { setPending(false); }
  }
  const unsupported = session ? renderUnsupportedReason(session.project) : null;
  const settings = session?.project.settings;
  return <>
    <button onClick={() => setVisible(true)} disabled={!session}>{active ? 'Export progress' : 'Export Video'}</button>
    {visible && <div className="modal-backdrop export-backdrop"><section className="new-project export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
      <div className="section-label">LOCAL MP4 EXPORT</div><h1 id="export-title">Export your timeline.</h1>
      <p>{settings?.width} × {settings?.height} · {settings?.fps.numerator}/{settings?.fps.denominator} fps · SDR BT.709<br/>H.264 · AAC stereo · 48 kHz</p>
      <p>Start freezes the current timeline revision. You can close this panel and continue editing. Audio sums without normalization; mixes above −1 dBFS are rejected.</p>
      {unsupported && <p role="alert" className="export-unsupported">{unsupported}</p>}
      {draftChanged && <p role="alert">Apply or reset pending project settings before starting export.</p>}
      <label>Quality<select aria-label="Export quality" disabled={active || pending} value={quality} onChange={e => setQuality(e.target.value as typeof quality)}><option value="draft">Draft — faster, CRF 23</option><option value="balanced">Balanced — CRF 20</option><option value="high">High — CRF 18</option></select></label>
      <div className="export-location"><button disabled={active || pending} onClick={() => void choose()}>Choose output location</button><p className="mono">{destination?.path ?? 'Choose a new MP4 filename. Existing files are preserved.'}</p></div>
      {job && <div className="export-progress" data-export-status={job.status} data-export-id={job.id}><strong>{job.phase}</strong><progress max={100} value={job.progress}/><p>{job.progress.toFixed(1)}% · {(job.elapsedMs / 1000).toFixed(1)} s · frozen revision {job.revision}</p>{job.status === 'succeeded' && <p className="mono">{job.path}</p>}{job.error && <p role="alert">{job.error}</p>}</div>}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions"><button onClick={() => setVisible(false)}>Close</button>{active ? <button disabled={job.status === 'cancelling'} onClick={() => { void window.elma.cancelExport(job.id).then(result => { if (result.ok) setJob(current => current?.id === job.id ? { ...current, status: 'cancelling', phase: 'Cancelling' } : current); else setError(result.error.message); }); }}>Cancel export</button> : <button className="primary" disabled={pending || !destination || !session || draftChanged || Boolean(unsupported) || timelineFrames(session.project) === 0} onClick={() => void start()}>Start export</button>}</div>
    </section></div>}
  </>;
}
