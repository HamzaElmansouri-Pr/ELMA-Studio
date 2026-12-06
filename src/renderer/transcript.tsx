import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { Operation } from '../domain/commands.ts';
import type { TranscriptionJob, TranscriptionStatus } from '../shared/transcript.ts';
import { languageNames, languages, suggestCuts, transcriptCues } from '../shared/transcript.ts';
import { seconds } from '../shared/time.ts';

interface Props {
  session: ProjectSession | null; busy: boolean; playhead: number;
  onSeek: (frame: number) => void; onEdit: (operation: Operation) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onClose: () => void; onMessage: (message: string) => void; onError: (message: string | null) => void;
}

const clock = (value: { numerator: string; denominator: number }) => {
  const total = Math.max(0, seconds(value));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 60))}:${pad(Math.floor(total % 60))}.${String(Math.floor((total % 1) * 10))}`;
};

export function TranscriptPanel({ session, busy, playhead, onSeek, onEdit, onRefresh, onClose, onMessage, onError }: Props) {
  const [status, setStatus] = useState<TranscriptionStatus | null>(null);
  const [job, setJob] = useState<TranscriptionJob | null>(null);
  const [assetId, setAssetId] = useState('');
  const [language, setLanguage] = useState('en');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [working, setWorking] = useState(false);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const project = session?.project;
  const transcripts = useMemo(() => Object.values(project?.transcripts ?? {}), [project]);
  const transcript = transcripts[0] ?? null;
  const sources = useMemo(() => Object.values(project?.mediaAssets ?? {}).filter(a => a.kind !== 'image'), [project]);
  const fps = project?.settings.fps ?? { numerator: 30, denominator: 1 };
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!transcript || !needle) return null;
    return new Set(transcript.segments.filter(s => s.text.toLowerCase().includes(needle)).map(s => s.id));
  }, [transcript, query]);
  const suggestions = useMemo(() => transcript ? suggestCuts(transcript, fps) : [], [transcript, fps]);

  useEffect(() => { void window.elma.detectTranscription().then(result => { if (result.ok) setStatus(result.value); }); }, []);
  useEffect(() => {
    if (!job || job.status !== 'running') { if (poll.current) { clearInterval(poll.current); poll.current = null; } return; }
    poll.current = setInterval(() => { void window.elma.transcriptionStatus().then(result => { if (result.ok && result.value) setJob(result.value); }); }, 700);
    return () => { if (poll.current) { clearInterval(poll.current); poll.current = null; } };
  }, [job?.id, job?.status]);
  useEffect(() => () => { if (poll.current) clearInterval(poll.current); }, []);

  async function start() {
    if (!session || !assetId) return;
    setWorking(true); onError(null);
    try {
      const result = await window.elma.startTranscription({ sessionId: session.sessionId, expectedRevision: session.project.revision, assetId, language });
      if (!result.ok) throw Error(result.error.message);
      setJob(result.value); onMessage('Transcription started');
    } catch (error) { onError(error instanceof Error ? error.message : String(error)); }
    finally { setWorking(false); }
  }
  async function cancel() {
    const result = await window.elma.cancelTranscription();
    if (result.ok && result.value) onMessage('Transcription cancelled');
  }
  async function importSrt() {
    if (!session || !assetId) return;
    setWorking(true); onError(null);
    try {
      const result = await window.elma.importTranscript({ sessionId: session.sessionId, expectedRevision: session.project.revision, assetId, language });
      if (!result.ok) throw Error(result.error.message);
      if (result.value) { setJob(result.value); await onRefresh(); onMessage(`Imported ${result.value.transcript?.segments.length ?? 0} segments`); }
    } catch (error) { onError(error instanceof Error ? error.message : String(error)); }
    finally { setWorking(false); }
  }
  async function generateSubtitles() {
    if (!transcript) return;
    const cues = transcriptCues(transcript, fps);
    if (!cues.length) { onError('This transcript has no usable segments.'); return; }
    if (await onEdit({ type: 'addTextClips', cues })) onMessage(`Generated ${cues.length} subtitle clips`);
  }
  async function exportSubtitles(format: 'srt' | 'vtt') {
    if (!session || !transcript) return;
    const result = await window.elma.exportTranscript({ sessionId: session.sessionId, expectedRevision: session.project.revision, transcriptId: transcript.id, format });
    if (!result.ok) { onError(result.error.message); return; }
    if (result.value) onMessage(`Exported ${format.toUpperCase()} to ${result.value.split('/').pop()}`);
  }
  async function saveSegment(segmentId: string) {
    if (!transcript) return;
    if (await onEdit({ type: 'updateTranscriptSegment', transcriptId: transcript.id, segmentId, text: draft })) { setEditing(null); onMessage('Transcript corrected'); }
  }
  async function removeTranscript() {
    if (!transcript) return;
    if (await onEdit({ type: 'deleteTranscript', transcriptId: transcript.id })) { setJob(null); onMessage('Transcript removed'); }
  }

  const running = job?.status === 'running';
  return <aside className="panel transcript" aria-label="Transcript">
    <div className="panel-heading"><span>Transcript</span><button className="panel-close" aria-label="Close transcript" onClick={onClose} disabled={busy}>×</button></div>
    <div className="transcript-body">
      {!project && <p className="transcript-hint">Create or open a project to transcribe narration.</p>}
      {project && <>
        <div className="transcript-source">
          <label>Source<select aria-label="Transcription source" value={assetId} onChange={e => setAssetId(e.target.value)} disabled={running || busy}>
            <option value="">Select narration or video</option>
            {sources.map(asset => <option key={asset.id} value={asset.id}>{asset.label}</option>)}
          </select></label>
          <label>Language<select aria-label="Transcription language" value={language} onChange={e => setLanguage(e.target.value)} disabled={running || busy}>
            {languages.map(code => <option key={code} value={code}>{languageNames[code]}</option>)}
          </select></label>
          <div className="transcript-actions">
            <button onClick={() => void start()} disabled={running || busy || working || !assetId || !status?.available}>Transcribe locally</button>
            <button onClick={() => void importSrt()} disabled={running || busy || working || !assetId}>Import SRT</button>
            {running && <button onClick={() => void cancel()}>Cancel</button>}
          </div>
          <p className={`transcript-status ${status?.available ? 'good' : 'warn'}`}>{status ? status.detail : 'Checking local speech tools...'}</p>
          {running && <div className="transcript-progress" role="status"><span style={{ width: `${job.progress}%` }}/><em>{job.phase} · {job.progress}%</em></div>}
          {job?.status === 'failed' && <p className="transcript-status warn" role="alert">{job.error}</p>}
          {job?.status === 'cancelled' && <p className="transcript-status warn">Transcription cancelled.</p>}
        </div>
        {transcript && <>
          <div className="transcript-meta">
            <span>{transcript.segments.length} segments · {transcript.language} · {transcript.model}</span>
            <button onClick={() => void removeTranscript()} disabled={busy}>Remove</button>
          </div>
          <input className="transcript-search" aria-label="Search transcript" placeholder="Search transcript" value={query} onChange={e => setQuery(e.target.value)}/>
          <div className="transcript-actions">
            <button onClick={() => void generateSubtitles()} disabled={busy}>Generate subtitles</button>
            <button onClick={() => void exportSubtitles('srt')} disabled={busy}>Export SRT</button>
            <button onClick={() => void exportSubtitles('vtt')} disabled={busy}>Export VTT</button>
          </div>
          <ol className="transcript-segments">
            {transcript.segments.map(segment => {
              const hidden = matches && !matches.has(segment.id);
              if (hidden) return null;
              const frame = Math.round(seconds(segment.start) * fps.numerator / fps.denominator);
              const active = Math.abs(frame - playhead) < 2;
              return <li key={segment.id} className={active ? 'active' : undefined}>
                <button className="transcript-time" onClick={() => onSeek(frame)} title="Seek to this segment">{clock(segment.start)}</button>
                {editing === segment.id
                  ? <div className="transcript-edit"><textarea aria-label="Segment text" value={draft} onChange={e => setDraft(e.target.value)} rows={3}/>
                      <div><button onClick={() => void saveSegment(segment.id)} disabled={busy || !draft.trim()}>Apply</button><button onClick={() => setEditing(null)}>Cancel</button></div></div>
                  : <button className="transcript-text" onClick={() => { setEditing(segment.id); setDraft(segment.text); }} title="Edit this segment">{segment.text}</button>}
              </li>;
            })}
          </ol>
          <div className="transcript-suggestions">
            <div className="section-label">SUGGESTED CUTS</div>
            {suggestions.length === 0 && <p className="transcript-hint">No pauses or filler words detected.</p>}
            <ul>{suggestions.slice(0, 40).map((suggestion, index) => <li key={index}>
              <button onClick={() => onSeek(Math.round(seconds(suggestion.start) * fps.numerator / fps.denominator))}>{clock(suggestion.start)}</button>
              <span>{suggestion.reason}</span></li>)}</ul>
            {suggestions.length > 0 && <p className="transcript-hint">Suggestions are advisory. Trim or move clips on the timeline to apply them.</p>}
          </div>
        </>}
        {!transcript && !running && <p className="transcript-hint">No transcript yet. Choose a source and transcribe locally; nothing leaves this machine.</p>}
      </>}
    </div>
  </aside>;
}
