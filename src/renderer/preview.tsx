import { frameTime } from '../shared/time.ts';
import { renderUnsupportedReason } from '../domain/render-support.ts';
import { useEffect, useRef, useState } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { PreviewResult } from '../shared/preview.ts';
import { timelineFrames } from '../shared/preview.ts';
let nextSequence = 0;
export function TimelinePreview({ session, frame, onSeek }: { session: ProjectSession | null; frame: number; onSeek: (frame: number) => void }) {
  const [result, setResult] = useState<PreviewResult | null>(null), [loading, setLoading] = useState(false), [playing, setPlaying] = useState(false), [error, setError] = useState<string | null>(null);
  const failed = useRef(false);
  const video = useRef<HTMLVideoElement>(null), active = useRef(0), wantsPlay = useRef(false), cursor = useRef(frame);
  const current = useRef(session); current.current = session;
  const total = session ? timelineFrames(session.project) : 0, fps = session ? session.project.settings.fps.numerator / session.project.settings.fps.denominator : 30;
  const unsupported = session ? renderUnsupportedReason(session.project, { start: frameTime(frame, session.project.settings.fps), end: frameTime(frame + 1, session.project.settings.fps), still: true }) : null;
  const valid = !unsupported && result && result.sessionId === session?.sessionId && result.revision === session.project.revision && (result.kind === 'still' ? result.startFrame === Math.min(frame, total) : playing && frame === cursor.current);
  async function request(kind: 'still' | 'segment', position: number) {
    const state = current.current; if (!state) return;
    const sequence = ++nextSequence; active.current = sequence;
    failed.current = false; setLoading(true); setError(null); setResult(null);
    try {
      const response = await window.elma.preview({ sessionId: state.sessionId, expectedRevision: state.project.revision, sequence, kind, frame: position });
      if (sequence !== active.current || current.current?.sessionId !== state.sessionId || current.current.project.revision !== state.project.revision) return;
      if (!response.ok) {
        if (['CANCELLED', 'STALE_REVISION', 'STALE_PREVIEW'].includes(response.error.code)) return;
        throw Error(response.error.message);
      }
      setResult(response.value);
    } catch (error) {
      if (sequence !== active.current) return;
      failed.current = true; wantsPlay.current = false; setPlaying(false); setError(error instanceof Error ? error.message : String(error));
    } finally { if (sequence === active.current) setLoading(false); }
  }
  function stop(updateCursor = true) {
    if (updateCursor && wantsPlay.current && result?.kind === 'segment' && video.current) {
      const position = Math.min(total, result.startFrame + Math.floor(video.current.currentTime * fps + 1e-6)); cursor.current = position; onSeek(position);
    }
    wantsPlay.current = false; video.current?.pause();
    void window.elma.cancelPreview(active.current); active.current = ++nextSequence;
    setPlaying(false); setResult(null); setLoading(false);
  }
  useEffect(() => {
    failed.current = false; wantsPlay.current = false; video.current?.pause(); setPlaying(false); setResult(null); setError(null);
    const previous = active.current; active.current = ++nextSequence;
    if (previous) void window.elma.cancelPreview(previous);
  }, [session?.sessionId, session?.project.revision]);
  useEffect(() => { failed.current = false; setError(null); }, [frame]);
  useEffect(() => {
    if (!session || unsupported || playing || failed.current) return;
    const timer = setTimeout(() => void request('still', Math.min(frame, total)), 100);
    return () => { clearTimeout(timer); const sequence = active.current; if (sequence) void window.elma.cancelPreview(sequence); active.current = ++nextSequence; };
  }, [session?.sessionId, session?.project.revision, frame, playing, total, unsupported]);
  useEffect(() => () => { wantsPlay.current = false; if (active.current) void window.elma.cancelPreview(active.current); }, []);
  function toggle() {
    if (wantsPlay.current || playing) { stop(); return; }
    if (!session || !total) return;
    const position = frame >= total ? 0 : frame;
    wantsPlay.current = true; cursor.current = position; setPlaying(true); onSeek(position);
    // Wait until the paused-frame effect has cleaned up its own request.
    setTimeout(() => { if (wantsPlay.current) void request('segment', position); }, 0);
  }
  function syncTime() {
    if (!result || result.kind !== 'segment' || !video.current || !wantsPlay.current || result.sequence !== active.current) return;
    const position = Math.min(result.startFrame + result.frameCount, result.startFrame + Math.floor(video.current.currentTime * fps + 1e-6));
    cursor.current = position; onSeek(position);
  }
  function ended() {
    if (!result || !wantsPlay.current || result.sequence !== active.current) return;
    const position = result.startFrame + result.frameCount; cursor.current = position; onSeek(position);
    if (position < total) void request('segment', position);
    else { wantsPlay.current = false; setPlaying(false); }
  }
  // Timeline seeks are external changes; playback time updates set cursor before updating the parent.
  useEffect(() => {
    if (wantsPlay.current && frame !== cursor.current) stop(false);
    cursor.current = frame;
  }, [frame]);
  return <>
    <div className="panel-heading"><span>Preview</span><span className="muted">720p SDR · {session ? `${session.project.settings.fps.numerator}/${session.project.settings.fps.denominator} fps` : 'No project'}</span></div>
    <div className="preview-area"><div className="preview-screen real-preview">
      {valid && result.kind === 'still' && <img className="preview-media" src={result.url} alt={`Timeline frame ${result.startFrame}`} onError={() => setError('The preview frame could not be loaded. Seek again to retry.')}/>}
      {valid && result.kind === 'segment' && <video key={result.url} className="preview-media" data-start-frame={result.startFrame} data-frame-count={result.frameCount} data-render-ms={result.renderMs} data-total-ms={result.totalMs} data-cache-hit={result.cacheHit} ref={video} src={result.url} preload="auto" playsInline
        onLoadedData={() => { if (wantsPlay.current && result.sequence === active.current) void video.current?.play().catch(error => { failed.current = true; setError(`Playback could not start: ${error.message}`); stop(false); }); }}
        onTimeUpdate={syncTime} onEnded={ended} onError={() => { failed.current = true; setError('Chromium could not decode the cached preview.'); stop(false); }}/>}
      {loading && <div className="preview-overlay" role="status">{playing ? 'Rendering playback segment…' : 'Generating exact frame…'}</div>}
      {unsupported && <div className="preview-overlay preview-error" role="alert">{unsupported}</div>}
      {!unsupported && error && <div className="preview-overlay preview-error" role="alert">{error}</div>}
      {!session && <div className="preview-empty"><strong>Create or open a project</strong><p>Your edited timeline will appear here.</p></div>}
    </div></div>
    <div className="preview-controls"><button onClick={toggle} disabled={!session || !total || Boolean(unsupported)} aria-label={playing ? 'Pause preview' : 'Play preview'}>{playing ? 'Pause' : 'Play'}</button>
      <span data-preview-time>{(frame / fps).toFixed(3)} / {(total / fps).toFixed(3)} s</span>
      <span className="preview-generation">{loading ? 'Please wait' : result ? `${result.cacheHit ? 'Cached' : 'Generated'} · ${Math.round(result.totalMs)} ms` : 'Paused'}</span>
    </div>
    <div className="preview-caption"><span>{playing ? 'Cached segment playback' : 'Exact paused-frame preview'}</span><span>Up to 5 seconds per segment · rendering pauses at boundaries</span></div>
  </>;
}
