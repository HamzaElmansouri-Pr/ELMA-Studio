import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import type { Clip } from '../shared/timeline.ts';
import type { Operation } from '../domain/commands.ts';
import { add, subtract, seconds, frameTime, zero } from '../shared/time.ts';
export const assetDragType = 'application/x-elma-asset';
export function TimelineWorkspace({ session, busy, selected, onSelect, playhead, onSeek, onEdit, onHistory }: {
  session: ProjectSession | null; busy: boolean; selected: string | null; onSelect: (id: string | null) => void;
  playhead: number; onSeek: (frame: number) => void; onEdit: (operation: Operation) => Promise<boolean>; onHistory: (direction: 'undo' | 'redo') => void;
}) {
  const [scrollX, setScrollX] = useState(0);
  const [zoom, setZoom] = useState(100), [ghost, setGhost] = useState<Record<string, Clip> | null>(null);
  const drag = useRef<{ clip: Clip; x: number; mode: 'move' | 'start' | 'end'; delta: number; revision: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const project = session?.project, timeline = project?.timelines[project.activeTimelineId], fps = project?.settings.fps ?? { numerator: 30, denominator: 1 };
  const clips = Object.values(timeline?.clips ?? {}), selection = selected ? timeline?.clips[selected] : undefined;
  const count = clips.length;
  useEffect(() => { drag.current = null; setGhost(null); }, [session?.sessionId]);
  function seek(clientX: number) {
    if (!scroll.current) return;
    const x = clientX - scroll.current.getBoundingClientRect().left + scroll.current.scrollLeft - 140;
    onSeek(Math.max(0, Math.round(x / zoom * fps.numerator / fps.denominator)));
  }
  function down(event: ReactPointerEvent<HTMLElement>, clip: Clip, mode: 'move' | 'start' | 'end') {
    event.stopPropagation(); onSelect(clip.id);
    if (busy || timeline?.tracks[clip.trackId].locked || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { clip, x: event.clientX, mode, delta: 0, revision: project!.revision };
  }
  function moved(event: ReactPointerEvent<HTMLElement>) {
    const state = drag.current; if (!state || !timeline) return;
    const delta = Math.round((event.clientX - state.x) / zoom * fps.numerator / fps.denominator);
    state.delta = delta;
    const offset = frameTime(delta, fps), original = state.clip;
    const group = clips.filter(c => c.id === original.id || (original.linkGroupId && c.linkGroupId === original.linkGroupId));
    const changes: Record<string, Clip> = {};
    for (const clip of group) changes[clip.id] = { ...clip,
      start: state.mode === 'end' ? clip.start : add(clip.start, offset),
      sourceIn: state.mode === 'start' ? add(clip.sourceIn, offset) : clip.sourceIn,
      duration: state.mode === 'move' ? clip.duration : state.mode === 'start' ? subtract(clip.duration, offset) : add(clip.duration, offset) };
    setGhost(changes);
  }
  function keyboardTrim(event: React.KeyboardEvent<HTMLElement>, clip: Clip, edge: 'start' | 'end') {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || busy) return;
    event.preventDefault(); event.stopPropagation();
    const offset = frameTime(event.key === 'ArrowLeft' ? -1 : 1, fps);
    void onEdit({ type: 'trimClip', clipId: clip.id, start: edge === 'start' ? add(clip.start, offset) : clip.start,
      sourceIn: edge === 'start' ? add(clip.sourceIn, offset) : clip.sourceIn,
      duration: edge === 'start' ? subtract(clip.duration, offset) : add(clip.duration, offset) });
  }
  function released() {
    const state = drag.current; drag.current = null; setGhost(null);
    if (!state || !state.delta || state.revision !== project?.revision) return;
    const offset = frameTime(state.delta, fps), clip = state.clip;
    if (state.mode === 'move') void onEdit({ type: 'moveClips', clipId: clip.id, start: add(clip.start, offset) });
    else void onEdit({ type: 'trimClip', clipId: clip.id, start: state.mode === 'start' ? add(clip.start, offset) : clip.start,
      sourceIn: state.mode === 'start' ? add(clip.sourceIn, offset) : clip.sourceIn,
      duration: state.mode === 'start' ? subtract(clip.duration, offset) : add(clip.duration, offset) });
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (busy || !session || (event.target instanceof HTMLElement && (event.target.closest('input,select,textarea,[contenteditable="true"]') || event.target.closest('[role="dialog"]')))) return;
      if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
        event.preventDefault(); onHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo');
      } else if (selection && ['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); void onEdit({ type: 'deleteClips', clipId: selection.id }); }
      else if (selection && event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); void onEdit({ type: 'splitClips', clipId: selection.id, at: frameTime(playhead, fps) }); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  const end = Math.max(10, ...clips.map(c => seconds(add(c.start, c.duration))) , seconds(frameTime(playhead, fps)) + 2);
  const width = Math.max(1000, Math.min(1000000, (end + 5) * zoom));
  const step = Math.max(1, Math.ceil(50 / zoom));
  const firstTick = Math.max(0, Math.floor((scrollX - 140) / zoom / step) * step);
  const ticks = Array.from({ length: 40 }, (_, i) => firstTick + i * step).filter(second => second * zoom < width);
  return <>
    <div className="panel-heading timeline-toolbar"><span>Timeline</span><span className="timeline-tab">{timeline?.name ?? 'No project'}</span>
      <button aria-label="Undo" title="Undo · Ctrl+Z" disabled={busy || !session?.history.undo} onClick={() => onHistory('undo')}>↶</button>
      <button aria-label="Redo" title="Redo · Ctrl+Shift+Z" disabled={busy || !session?.history.redo} onClick={() => onHistory('redo')}>↷</button>
      <button disabled={busy || !selection} onClick={() => selection && void onEdit({ type: 'splitClips', clipId: selection.id, at: frameTime(playhead, fps) })}>Split</button>
      <button disabled={busy || !selection} onClick={() => selection && void onEdit({ type: 'deleteClips', clipId: selection.id })}>Delete</button>
      <button disabled={busy || !selection?.linkGroupId} onClick={() => selection && void onEdit({ type: 'unlinkClips', clipId: selection.id })}>Unlink</button>
      <span className="time-readout">Frame {playhead} · {seconds(frameTime(playhead, fps)).toFixed(3)} s</span>
      <button aria-label="Zoom out" disabled={zoom <= 25} onClick={() => setZoom(z => Math.max(25, z / 2))}>−</button>
      <span>{zoom}%</span><button aria-label="Zoom in" disabled={zoom >= 800} onClick={() => setZoom(z => Math.min(800, z * 2))}>＋</button>
    </div>
    <div className="timeline-scroll" ref={scroll} onScroll={event => setScrollX(event.currentTarget.scrollLeft)}>
      <div className="timeline-content" style={{ width: width + 140 }}>
        <div className="time-ruler" onPointerDown={e => { if (project) seek(e.clientX); }}><span className="ruler-label">{count} CLIPS</span>{ticks.map(second => <span className="ruler-tick" key={second} style={{ left: 140 + second * zoom }}>{second}s</span>)}</div>
        {(['video', 'audio'] as const).map(kind => {
          const track = Object.values(timeline?.tracks ?? {}).find(t => t.kind === kind);
          return <div className={`track-lane ${kind} ${track && !track.enabled ? 'track-disabled' : ''}`} key={kind} data-track-kind={kind}
            onDragOver={event => { if (!busy && project && event.dataTransfer.types.includes(assetDragType)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
            onDrop={event => {
              event.preventDefault(); if (!session || busy) return;
              try {
                const payload = JSON.parse(event.dataTransfer.getData(assetDragType));
                if (payload.sessionId !== session.sessionId || !project?.mediaAssets[payload.assetId]) return;
                const x = event.clientX - event.currentTarget.getBoundingClientRect().left - 140;
                const frame = Math.max(0, Math.round(x / zoom * fps.numerator / fps.denominator));
                void onEdit({ type: 'addClip', assetId: payload.assetId, trackKind: kind, start: frameTime(frame, fps) });
              } catch { /* Ignore drag data that is not an ELMA asset. */ }
            }} onPointerDown={event => { if (event.target === event.currentTarget && project) { seek(event.clientX); onSelect(null); } }}>
            <div className="track-header"><strong>{track?.name ?? (kind === 'video' ? 'Video 1' : 'Audio 1')}</strong><div>
              <button aria-label={`${kind} track enabled`} aria-pressed={track?.enabled ?? true} disabled={busy || !project} onClick={() => void onEdit({ type: 'setTrackEnabled', trackKind: kind, enabled: !(track?.enabled ?? true) })}>{track?.enabled === false ? 'Off' : 'On'}</button>
              <button aria-label={`${kind} track locked`} aria-pressed={track?.locked ?? false} disabled={busy || !project} onClick={() => void onEdit({ type: 'setTrackLocked', trackKind: kind, locked: !track?.locked })}>{track?.locked ? 'Locked' : 'Lock'}</button>
            </div></div>
            {clips.filter(c => track && c.trackId === track.id).map(original => {
              const clip = ghost?.[original.id] ?? original, linkedSelection = selection?.linkGroupId && selection.linkGroupId === clip.linkGroupId;
              return <div role="button" tabIndex={0} aria-label={`${kind} clip ${clip.label}`} key={clip.id} data-clip-id={clip.id}
                className={`timeline-clip ${selected === clip.id || linkedSelection ? 'selected' : ''} ${ghost?.[clip.id] ? 'drag-preview' : ''}`}
                style={{ left: 140 + seconds(clip.start) * zoom, width: Math.max(2, seconds(clip.duration) * zoom) }}
                onPointerDown={event => down(event, original, 'move')} onPointerMove={moved} onPointerUp={released} onPointerCancel={() => { drag.current = null; setGhost(null); }} onLostPointerCapture={() => { drag.current = null; setGhost(null); }}
                onKeyDown={event => { if (event.key === 'Enter') onSelect(clip.id); }} title={`${clip.label}${clip.linkGroupId ? ' · Linked A/V' : ''}`}>
                <span role="button" tabIndex={0} aria-label={`Trim start ${kind}`} className="trim-handle start" onKeyDown={event => keyboardTrim(event, original, 'start')} onPointerDown={event => down(event, original, 'start')}/>
                <span className="clip-label">{clip.linkGroupId ? '↔ ' : ''}{clip.label}</span>
                <span role="button" tabIndex={0} aria-label={`Trim end ${kind}`} className="trim-handle end" onKeyDown={event => keyboardTrim(event, original, 'end')} onPointerDown={event => down(event, original, 'end')}/>
              </div>;
            })}
            {!clips.some(c => track && c.trackId === track.id) && <span className="lane-hint">{kind === 'video' ? 'Drag video or still images here' : 'Drag audio here · Video sound is linked automatically'}</span>}
          </div>;
        })}
        {project && <div className="playhead" aria-label="Playhead" style={{ left: 140 + seconds(frameTime(playhead, fps)) * zoom }}><span/></div>}
      </div>
    </div>
  </>;
}
export function ClipDetails({ clip }: { clip: Clip }) {
  return <section className="asset-details" aria-label="Selected clip properties"><div className="section-label">SELECTED CLIP</div><h3>{clip.label}</h3><dl className="metadata">
    <dt>Start / source in / duration</dt><dd>{[clip.start, clip.sourceIn, clip.duration].map(t => `${t.numerator}/${t.denominator} s`).join(' · ')}</dd>
    <dt>Link</dt><dd>{clip.linkGroupId ? 'Linked video/audio' : 'Independent'}</dd><dt>Clip ID</dt><dd>{clip.id}</dd>
  </dl></section>;
}
