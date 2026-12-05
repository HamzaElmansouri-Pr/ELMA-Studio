import { frameTime } from '../shared/time.ts';
import { renderUnsupportedReason } from '../domain/render-support.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { PreviewResult } from '../shared/preview.ts';
import { timelineFrames } from '../shared/preview.ts';
import { TimelinePlayback, type PlaybackState } from './playback.ts';
let nextSequence = 0;
export function TimelinePreview({ session, frame, onSeek }: { session: ProjectSession | null; frame: number; onSeek: (frame: number) => void }) {
  const [result, setResult] = useState<PreviewResult | null>(null), [loading, setLoading] = useState(false), [playing, setPlaying] = useState(false), [error, setError] = useState<string | null>(null);
  const [playbackState, setPlaybackState] = useState<PlaybackState>('cancelled');
  const failed = useRef(false), video = useRef<HTMLVideoElement>(null), active = useRef(0), wantsPlay = useRef(false), cursor = useRef(frame), start = useRef(frame), player = useRef<TimelinePlayback | null>(null);
  const current = useRef(session); current.current = session;
  const total = session ? timelineFrames(session.project) : 0, fps = session ? session.project.settings.fps.numerator / session.project.settings.fps.denominator : 30;
  const unsupported = session ? renderUnsupportedReason(session.project, { start: frameTime(frame, session.project.settings.fps), end: frameTime(frame + 1, session.project.settings.fps), still: true }) : null;
  const valid = result && result.sessionId === session?.sessionId && result.revision === session.project.revision && result.kind === 'still' && result.startFrame === Math.min(frame, total);
  function cancel() { const sequence = active.current; active.current = ++nextSequence; if (sequence) void window.elma.cancelPreview(sequence); }
  async function request(kind: 'still' | 'segment', position: number): Promise<PreviewResult> {
    const state = current.current; if (!state) throw Error('No project is open.');
    const sequence = ++nextSequence; active.current = sequence;
    const response = await window.elma.preview({ sessionId: state.sessionId, expectedRevision: state.project.revision, sequence, kind, frame: position, ...(kind === 'segment' ? { transport: 'mse' as const } : {}) });
    if (sequence !== active.current || current.current?.sessionId !== state.sessionId || current.current.project.revision !== state.project.revision) throw Error('Preview was cancelled.');
    if (!response.ok) throw Error(response.error.message);
    return response.value;
  }
  function stop(updateCursor = true) {
    wantsPlay.current = false;
    if (updateCursor && player.current && video.current) { const position = Math.min(total, start.current + Math.floor(video.current.currentTime * fps + 1e-6)); cursor.current = position; onSeek(position); }
    player.current?.dispose(); player.current = null; cancel(); setPlaying(false); setResult(null); setLoading(false); setPlaybackState('cancelled');
  }
  useLayoutEffect(() => {
    stop(false); failed.current = false; setError(null);
  }, [session?.sessionId, session?.project.revision]);
  useEffect(() => {
    if (!session || unsupported || playing || failed.current) return;
    let disposed = false;
    const timer = setTimeout(() => {
      setLoading(true);
      void request('still', Math.min(frame, total)).then(value => { if (!disposed) setResult(value); }).catch(e => { if (!disposed) { failed.current = true; setError(e.message); } }).finally(() => { if (!disposed) setLoading(false); });
    }, 100);
    return () => { disposed = true; clearTimeout(timer); cancel(); };
  }, [session?.sessionId, session?.project.revision, frame, playing, total, unsupported]);
  useEffect(() => {
    if (!playing || !wantsPlay.current || !video.current) return;
    try {
      player.current = new TimelinePlayback(video.current, start.current, total, fps, {
        request: position => request('segment', position), cancel,
        state: state => { setPlaybackState(state); if (state === 'ended') { wantsPlay.current = false; setPlaying(false); } },
        position: position => { cursor.current = position; onSeek(position); },
        segment: value => { setLoading(false); setResult(value); },
        error: e => { failed.current = true; wantsPlay.current = false; setError(e.message); setPlaying(false); },
      });
    } catch (e) { failed.current = true; wantsPlay.current = false; setError(e instanceof Error ? e.message : String(e)); setPlaying(false); }
    return () => { player.current?.dispose(); player.current = null; };
  }, [playing]);
  useEffect(() => () => { wantsPlay.current = false; player.current?.dispose(); cancel(); }, []);
  function toggle() {
    if (wantsPlay.current || playing) { stop(); return; }
    if (!session || !total) return;
    const position = frame >= total ? 0 : frame;
    failed.current = false; setError(null); setResult(null); setLoading(false); wantsPlay.current = true; cursor.current = position; start.current = position; setPlaying(true); onSeek(position);
  }
  useLayoutEffect(() => { if (frame !== cursor.current) { if (wantsPlay.current) stop(false); failed.current = false; setError(null); } cursor.current = frame; }, [frame]);
  const preparing = playing && (playbackState === 'preparing' || playbackState === 'buffering');
  return <>
    <div className="panel-heading"><span>Preview</span><span className="muted">720p SDR · {session ? `${session.project.settings.fps.numerator}/${session.project.settings.fps.denominator} fps` : 'No project'}</span></div>
    <div className="preview-area"><div className="preview-screen real-preview" data-playback-state={playing ? playbackState : 'paused'}>
      {!playing && valid && <img className="preview-media" src={result.url} alt={`Timeline frame ${result.startFrame}`} onError={() => setError('The preview frame could not be loaded. Seek again to retry.')}/>}
      {playing && frame === cursor.current && <video key={`${session?.sessionId}:${session?.project.revision}`} className="preview-media" ref={video} preload="auto" playsInline data-start-frame={start.current} data-frame-count={total - start.current} data-render-ms={result?.renderMs} data-total-ms={result?.totalMs} data-cache-hit={result?.cacheHit} />}
      {(loading || preparing) && <div className="preview-overlay" role="status">{preparing ? playbackState === 'buffering' ? 'Playback buffer underrun — waiting for the next segment…' : 'Preparing bounded playback buffer…' : 'Generating exact frame…'}</div>}
      {unsupported && <div className="preview-overlay preview-error" role="alert">{unsupported}</div>}
      {!unsupported && error && <div className="preview-overlay preview-error" role="alert">{error}</div>}
      {!session && <div className="preview-empty"><strong>Create or open a project</strong><p>Your edited timeline will appear here.</p></div>}
    </div></div>
    <div className="preview-controls"><button onClick={toggle} disabled={!session || !total || Boolean(unsupported)} aria-label={playing ? 'Pause preview' : 'Play preview'}>{playing ? 'Pause' : 'Play'}</button>
      <span data-preview-time>{(frame / fps).toFixed(3)} / {(total / fps).toFixed(3)} s</span>
      <span className="preview-generation">{playing ? playbackState === 'preparing-next' ? 'Playing · preparing next segment' : playbackState : loading ? 'Please wait' : result ? `${result.cacheHit ? 'Cached' : 'Generated'} · ${Math.round(result.totalMs)} ms` : 'Paused'}</span>
    </div>
    <div className="preview-caption"><span>{playing ? 'Continuous buffered playback' : 'Exact paused-frame preview'}</span><span>Bounded lookahead · underruns are reported</span></div>
  </>;
}
