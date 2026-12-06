import {defaultText} from '../shared/text.ts';
import type {TextStyle} from '../shared/text.ts';
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { ProjectSession } from '../shared/project.ts';
import {animatedProperties} from '../shared/animation.ts';
import type { AnimatedProperty } from '../shared/animation.ts';
import type { Fps } from '../shared/time.ts';
import type { Clip, Timeline } from '../shared/timeline.ts';
import type { Operation } from '../domain/commands.ts';
import { add, subtract, compare, seconds, frameTime, framesFloor, time, zero } from '../shared/time.ts';
export const assetDragType = 'application/x-elma-asset';
export function TimelineWorkspace({ onImportSubtitles, session, busy, selected, onSelect, playhead, onSeek, onEdit, onHistory, selectedMarker, onSelectMarker }: {
  onImportSubtitles:()=>void;session: ProjectSession | null; busy: boolean; selected: string | null; onSelect: (id: string | null) => void;
  selectedMarker: string | null; onSelectMarker: (id: string | null) => void;
  playhead: number; onSeek: (frame: number) => void; onEdit: (operation: Operation) => Promise<boolean>; onHistory: (direction: 'undo' | 'redo') => void;
}) {
  const [markerName, setMarkerName] = useState('Introduction');
  const [audioTarget, setAudioTarget] = useState('');
  const [scrollX, setScrollX] = useState(0);
  const [zoom, setZoom] = useState(100), [ghost, setGhost] = useState<Record<string, Clip> | null>(null);
  const drag = useRef<{ clip: Clip; x: number; mode: 'move' | 'start' | 'end'; delta: number; destination: string | null; revision: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const project = session?.project, timeline = project?.timelines[project.activeTimelineId], fps = project?.settings.fps ?? { numerator: 30, denominator: 1 };
  const clips = Object.values(timeline?.clips ?? {}), selection = selected ? timeline?.clips[selected] : undefined;
  const markers = Object.values(timeline?.markers ?? {}).sort((a, b) => compare(a.position, b.position) || a.id.localeCompare(b.id));
  const markerFrame = (id: string) => Number(framesFloor(timeline!.markers![id].position, fps));
  const navigateMarker = (id: string) => {
    onSelectMarker(id); onSeek(markerFrame(id));
    if (scroll.current) scroll.current.scrollLeft = Math.max(0, seconds(timeline!.markers![id].position) * zoom - scroll.current.clientWidth / 2 + 140);
  };
  const index = markers.findIndex(m => m.id === selectedMarker);
  const previous = index >= 0 ? markers[index - 1] : markers.filter(m => Number(framesFloor(m.position, fps)) < playhead).at(-1);
  const next = index >= 0 ? markers[index + 1] : markers.find(m => Number(framesFloor(m.position, fps)) > playhead);
  const count = clips.length;
  const ordered = timeline?.trackIds.map(id => timeline.tracks[id]) ?? [];
  const audioTracks = ordered.filter(t => t.kind === 'audio');
  const targetAudio = audioTracks.some(t => t.id === audioTarget) ? audioTarget : audioTracks[0]?.id;
  const lanes = ordered.length ? [...ordered.filter(t => t.kind === 'video').reverse(), ...audioTracks] : [undefined, undefined];
  function reorder(id: string, direction: number) {
    if (!timeline) return; const same = lanes.filter(t => t?.kind === timeline.tracks[id].kind), index = same.findIndex(t => t?.id === id), other = same[index + direction];
    if (!other) return; const ids = [...timeline.trackIds], a = ids.indexOf(id), b = ids.indexOf(other.id); [ids[a], ids[b]] = [ids[b], ids[a]];
    void onEdit({ type: 'reorderTracks', trackIds: ids });
  }
  useEffect(() => { drag.current = null; setGhost(null); }, [session?.sessionId,session?.project.revision]);
  function seek(clientX: number) {
    if (!scroll.current) return;
    const x = clientX - scroll.current.getBoundingClientRect().left + scroll.current.scrollLeft - 140;
    onSeek(Math.max(0, Math.round(x / zoom * fps.numerator / fps.denominator)));
  }
  function down(event: ReactPointerEvent<HTMLElement>, clip: Clip, mode: 'move' | 'start' | 'end') {
    event.stopPropagation(); onSelect(clip.id);
    if (busy || timeline?.tracks[clip.trackId].locked || event.button !== 0) return;
    scroll.current?.setPointerCapture(event.pointerId);
    drag.current = { clip, x: event.clientX, mode, delta: 0, destination: clip.trackId, revision: project!.revision };
  }
  function moved(event: ReactPointerEvent<HTMLElement>) {
    const state = drag.current; if (!state || !timeline) return;
    const delta = Math.round((event.clientX - state.x) / zoom * fps.numerator / fps.denominator);
    state.delta = delta;
    if (state.mode === 'move') {
      const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-track-id]'), target = lane?.dataset.trackId;
      state.destination = target ? (timeline.tracks[target]?.kind === timeline.tracks[state.clip.trackId].kind ? target : null) : state.clip.trackId;
      if (!state.destination) { setGhost(null); return; }
    }
    const offset = frameTime(delta, fps), original = state.clip;
    const group = clips.filter(c => c.id === original.id || (original.linkGroupId && c.linkGroupId === original.linkGroupId));
    const changes: Record<string, Clip> = {};
    for (const clip of group) changes[clip.id] = { ...clip, trackId: clip.id === original.id && state.mode === 'move' ? state.destination! : clip.trackId,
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
    if (!state || !state.destination || (!state.delta && state.destination === state.clip.trackId) || state.revision !== project?.revision) return;
    const offset = frameTime(state.delta, fps), clip = state.clip;
    if (state.mode === 'move') void onEdit({ type: 'moveClips', clipId: clip.id, start: add(clip.start, offset), destinations: { [clip.id]: state.destination } });
    else void onEdit({ type: 'trimClip', clipId: clip.id, start: state.mode === 'start' ? add(clip.start, offset) : clip.start,
      sourceIn: state.mode === 'start' ? add(clip.sourceIn, offset) : clip.sourceIn,
      duration: state.mode === 'start' ? subtract(clip.duration, offset) : add(clip.duration, offset) });
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (busy || !session || (event.target instanceof HTMLElement && (event.target.closest('input,select,textarea,[contenteditable="true"]') || event.target.closest('[role="dialog"]')))) return;
      if(event.key==='Escape'){drag.current=null;setGhost(null);onSelect(null);onSelectMarker(null);return;}
      if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
        event.preventDefault(); onHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo');
      } else if (selectedMarker && timeline?.markers?.[selectedMarker] && ['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); void onEdit({ type: 'deleteMarker', markerId: selectedMarker }); }
      else if (selection && ['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); void onEdit({ type: 'deleteClips', clipId: selection.id }); }
      else if (selection && event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); void onEdit({ type: 'splitClips', clipId: selection.id, at: frameTime(playhead, fps) }); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  const end = Math.max(10, ...clips.map(c => seconds(add(c.start, c.duration))), ...markers.map(m => seconds(m.position)), seconds(frameTime(playhead, fps)) + 2);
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
      <button disabled={busy||!project} onClick={()=>void onEdit({type:'addTextClips',cues:[{start:frameTime(playhead,fps),duration:frameTime(Math.round(5*fps.numerator/fps.denominator),fps),text:defaultText}]})}>Add title</button><button disabled={busy||!project} onClick={onImportSubtitles}>Import SRT</button>
      <span className="time-readout">Frame {playhead} · {seconds(frameTime(playhead, fps)).toFixed(3)} s</span>
      <button aria-label="Zoom out" disabled={zoom <= 25} onClick={() => setZoom(z => Math.max(25, z / 2))}>−</button>
      <span>{zoom}%</span><button aria-label="Zoom in" disabled={zoom >= 800} onClick={() => setZoom(z => Math.min(800, z * 2))}>＋</button>
    </div>
    <div className="marker-actions" aria-label="Documentary markers">
      <select aria-label="New marker section" value={markerName} onChange={e => setMarkerName(e.target.value)}>{['Introduction', 'Evidence', 'Demonstration', 'Analysis', 'Conclusion'].map(name => <option key={name}>{name}</option>)}</select>
      <button disabled={busy || !project} onClick={() => void onEdit({ type: 'addMarker', name: markerName, position: frameTime(playhead, fps) })}>Add marker</button>
      <select aria-label="Marker list" value={markers.some(m => m.id === selectedMarker) ? selectedMarker! : ''} onChange={e => { if (e.target.value) navigateMarker(e.target.value); }}><option value="">{markers.length} markers · navigate</option>{markers.map(m => <option key={m.id} value={m.id}>{m.name} · frame {markerFrame(m.id)}</option>)}</select>
      <button aria-label="Previous marker" disabled={!previous} onClick={() => previous && navigateMarker(previous.id)}>←</button>
      <button aria-label="Next marker" disabled={!next} onClick={() => next && navigateMarker(next.id)}>→</button>
      <button disabled={busy || !selectedMarker || !timeline?.markers?.[selectedMarker]} onClick={() => selectedMarker && void onEdit({ type: 'deleteMarker', markerId: selectedMarker })}>Delete marker</button>
    </div>
    <div className="track-actions">
      <button disabled={busy || !project} onClick={() => void onEdit({ type: 'addTrack', kind: 'video', name: `Video ${ordered.filter(t => t.kind === 'video').length + 1}` })}>+ Video track</button>
      <button disabled={busy || !project} onClick={() => void onEdit({ type: 'addTrack', kind: 'audio', name: `Audio ${audioTracks.length + 1}` })}>+ Audio track</button>
      <label>Linked audio destination <select aria-label="Linked audio destination" value={targetAudio ?? ''} onChange={e => setAudioTarget(e.target.value)}><option value="" disabled>Add an audio track for linked video</option>{audioTracks.map(t => <option key={t.id} value={t.id}>{t.name}{t.locked ? ' (locked)' : ''}</option>)}</select></label>
      <span>Video: top layer first · Gain preserved · mix ceiling −1 dBFS</span>
    </div>
    <div className="timeline-scroll" ref={scroll} onPointerMove={moved} onPointerUp={released} onPointerCancel={() => { drag.current = null; setGhost(null); }} onLostPointerCapture={() => { drag.current = null; setGhost(null); }} onScroll={event => setScrollX(event.currentTarget.scrollLeft)}>
      <div className="timeline-content" style={{ width: width + 140 }}>
        <div className="time-ruler" onPointerDown={e => { if (project) seek(e.clientX); }}><span className="ruler-label">{count} CLIPS</span>{markers.map(marker => <button key={marker.id} className={`ruler-marker ${selectedMarker === marker.id ? 'selected' : ''}`} data-marker-id={marker.id} aria-label={`Marker ${marker.name}`} title={`${marker.name}${marker.notes ? ' · ' + marker.notes : ''}`} style={{ left: 140 + seconds(marker.position) * zoom }} onPointerDown={e => e.stopPropagation()} onClick={() => navigateMarker(marker.id)}>◆</button>)}{ticks.map(second => <span className="ruler-tick" key={second} style={{ left: 140 + second * zoom }}>{second}s</span>)}</div>
        {lanes.map((track, laneIndex) => {
          const kind = track?.kind ?? (laneIndex === 0 ? 'video' : 'audio');
          const same = lanes.filter(t => t?.kind === kind), position = same.findIndex(t => t?.id === track?.id);
          return <div className={`track-lane ${kind} ${track && !track.enabled ? 'track-disabled' : ''}`} key={track?.id ?? kind} data-track-kind={kind} data-track-id={track?.id}
            onDragOver={event => { if (!busy && project && event.dataTransfer.types.includes(assetDragType)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
            onDrop={event => {
              event.preventDefault(); if (!session || busy) return;
              try {
                const payload = JSON.parse(event.dataTransfer.getData(assetDragType));
                if (payload.sessionId !== session.sessionId || !project?.mediaAssets[payload.assetId]) return;
                const x = event.clientX - event.currentTarget.getBoundingClientRect().left - 140;
                const frame = Math.max(0, Math.round(x / zoom * fps.numerator / fps.denominator));
                void onEdit({ type: 'addClip', assetId: payload.assetId, trackKind: kind, trackId: track?.id, ...(project.mediaAssets[payload.assetId].kind === 'video' && targetAudio ? { audioTrackId: targetAudio } : {}), start: frameTime(frame, fps) });
              } catch { /* Ignore drag data that is not an ELMA asset. */ }
            }} onPointerDown={event => { if (event.target === event.currentTarget && project) { seek(event.clientX); onSelect(null); } }}>
            <div className="track-header" onPointerDown={e => e.stopPropagation()}>
              {track ? <input key={`${track.id}:${track.name}`} aria-label={`Rename ${track.name}`} title="Rename track: Enter or leave the field" defaultValue={track.name} maxLength={160} disabled={busy || track.locked} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={e => { if (e.currentTarget.value.trim() !== track.name) void onEdit({ type: 'renameTrack', trackId: track.id, name: e.currentTarget.value }); }}/> : <strong>{kind === 'video' ? 'Video 1' : 'Audio 1'}</strong>}
              <div>
                <button aria-label={`${kind} track enabled`} aria-pressed={track?.enabled ?? true} disabled={busy || !project || track?.locked} onClick={() => void onEdit({ type: 'setTrackEnabled', trackKind: kind, trackId: track?.id, enabled: !(track?.enabled ?? true) })}>{track?.enabled === false ? 'Off' : 'On'}</button>
                <button aria-label={`${kind} track locked`} aria-pressed={track?.locked ?? false} disabled={busy || !project} onClick={() => void onEdit({ type: 'setTrackLocked', trackKind: kind, trackId: track?.id, locked: !track?.locked })}>{track?.locked ? 'Locked' : 'Lock'}</button>
              </div>
              {track && <div>
                <button aria-label={`Move ${track.name} up`} disabled={busy || track.locked || position === 0} onClick={() => reorder(track.id, -1)}>↑</button>
                <button aria-label={`Move ${track.name} down`} disabled={busy || track.locked || position === same.length - 1} onClick={() => reorder(track.id, 1)}>↓</button>
                <button aria-label={`Remove ${track.name}`} title="Only empty, unlocked tracks can be removed" disabled={busy || track.locked || clips.some(c => c.trackId === track.id)} onClick={() => void onEdit({ type: 'removeTrack', trackId: track.id })}>×</button>
              </div>}
            </div>
            {clips.filter(c => track && (ghost?.[c.id] ?? c).trackId === track.id).map(original => {
              const clip = ghost?.[original.id] ?? original, linkedSelection = selection?.linkGroupId && selection.linkGroupId === clip.linkGroupId;
              return <div role="button" tabIndex={0} aria-label={`${kind} clip ${clip.label}`} key={clip.id} data-clip-id={clip.id}
                className={`timeline-clip ${selected === clip.id || linkedSelection ? 'selected' : ''} ${ghost?.[clip.id] ? 'drag-preview' : ''} ${!clip.enabled?'clip-disabled':''}`}
                style={{ left: 140 + seconds(clip.start) * zoom, width: Math.max(2, seconds(clip.duration) * zoom) }}
                onPointerDown={event => down(event, original, 'move')}
                onKeyDown={event => { if (event.key === 'Enter') onSelect(clip.id); }} title={`${clip.label}${clip.linkGroupId ? ' · Linked A/V' : ''}`}>
                <span role="button" tabIndex={0} aria-label={`Trim start ${kind}`} className="trim-handle start" onKeyDown={event => keyboardTrim(event, original, 'start')} onPointerDown={event => down(event, original, 'start')}/>
                {[...new Set(Object.values(clip.keyframes??{}).flatMap(keys=>keys.map(k=>k.frame)))].map(f=><button key={f} className="keyframe-point" title={`Keyframe at clip frame ${f}`} style={{left:`${Math.max(2,Math.min(98,f/Number(framesFloor(clip.duration,fps))*100))}%`}} onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();onSelect(clip.id);onSeek(Number(framesFloor(clip.start,fps))+f);}}>◆</button>)}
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
export function ClipDetails({ clip, kind, busy, onEdit, timeline, fps, playhead, onSeek }: { playhead:number;onSeek:(frame:number)=>void;timeline:Timeline; fps:Fps; clip: Clip; kind: 'video' | 'audio'; busy: boolean; onEdit: (operation: Operation) => Promise<boolean> }) {
  return <section className="asset-details" aria-label="Selected clip properties"><div className="section-label">SELECTED CLIP</div><h3>{clip.label}</h3><dl className="metadata">
    <dt>Start / source in / duration</dt><dd>{[clip.start, clip.sourceIn, clip.duration].map(t => `${t.numerator}/${t.denominator} s`).join(' · ')}</dd>
    <dt>Link</dt><dd>{clip.linkGroupId ? 'Linked video/audio' : 'Independent'}</dd><dt>Clip ID</dt><dd>{clip.id}</dd>
  </dl><button disabled={busy} aria-pressed={!clip.enabled} onClick={()=>void onEdit({type:'setClipEnabled',clipId:clip.id,enabled:!clip.enabled})}>{kind==='audio'?(clip.enabled?'Mute clip':'Unmute clip'):(clip.enabled?'Disable clip':'Enable clip')}</button><ClipPosition kind={kind} key={`${clip.id}:${clip.start.numerator}:${clip.start.denominator}`} clip={clip} fps={fps} busy={busy} onEdit={onEdit}/>{clip.source.kind==='text'&&<TextEditor key={JSON.stringify(clip.source.text)} clip={clip} style={clip.source.text} fps={fps} busy={busy} onEdit={onEdit}/>}<ClipProperties key={`${clip.id}:${JSON.stringify([clip.transform, clip.opacity, clip.gainDb, clip.fadeIn, clip.fadeOut])}`} clip={clip} kind={kind} busy={busy} onEdit={onEdit}/>{kind==='video'&&<><KeyframeEditor key={JSON.stringify([clip.id,clip.keyframes])} clip={clip} fps={fps} playhead={playhead} onSeek={onSeek} busy={busy} onEdit={onEdit}/>{clip.source.kind==='media'&&<TransitionEditor key={JSON.stringify([clip.id,clip.videoIn,clip.videoOut])} clip={clip} timeline={timeline} fps={fps} busy={busy} onEdit={onEdit}/>}</>}</section>;
}

function ClipProperties({ clip, kind, busy, onEdit }: { clip: Clip; kind: 'video' | 'audio'; busy: boolean; onEdit: (operation: Operation) => Promise<boolean> }) {
  const [video, setVideo] = useState({ ...(clip.transform ?? { x: 0, y: 0, scale: 1, rotation: 0 }), opacity: clip.opacity ?? 1 });
  const [gain, setGain] = useState(clip.gainDb ?? 0);
  const [fades, setFades] = useState({ fadeIn: seconds(clip.fadeIn ?? zero).toFixed(6), fadeOut: seconds(clip.fadeOut ?? zero).toFixed(6) });
  // UI seconds are rounded once to the 48 kHz sample grid; domain times stay exact.
  const fadeTime = (value: string) => time(BigInt(Math.round(Number(value) * 48000)), 48000);
  return <div className="clip-properties"><p className="setting-note">Rendered in preview and export. Position offsets from center; audio sums without normalization (−1 dBFS ceiling).</p>
    {kind === 'video' ? <form onSubmit={e => { e.preventDefault(); const { opacity, ...transform } = video; void onEdit({ type: 'setTransform', clipId: clip.id, transform, opacity }); }}><fieldset disabled={busy}>
      {(['x', 'y', 'scale', 'rotation', 'opacity'] as const).filter(p=>clip.source.kind!=='text'||!['scale','rotation'].includes(p)).map(key => <label key={key}>{({ x: 'Position X (px)', y: 'Position Y (px)', scale: 'Scale', rotation: 'Rotation (°)', opacity: 'Opacity' })[key]}<input aria-label={key} type="number" required step="any" min={key === 'scale' ? .01 : key === 'opacity' ? 0 : key === 'rotation' ? -360 : -1000000} max={key === 'scale' ? 100 : key === 'opacity' ? 1 : key === 'rotation' ? 360 : 1000000} value={video[key]} onChange={e => setVideo({ ...video, [key]: Number(e.target.value) })}/></label>)}
      <button type="submit">Apply video properties</button></fieldset></form> : <>
      <form onSubmit={e => { e.preventDefault(); void onEdit({ type: 'setGain', clipId: clip.id, gainDb: gain }); }}><label>Gain (dB)<input aria-label="Audio gain" type="number" required min={-60} max={24} step="any" value={gain} onChange={e => setGain(Number(e.target.value))}/></label><button disabled={busy}>Apply gain</button></form>
      <form onSubmit={e => { e.preventDefault(); void onEdit({ type: 'setFades', clipId: clip.id, fadeIn: fadeTime(fades.fadeIn), fadeOut: fadeTime(fades.fadeOut) }); }}>{(['fadeIn', 'fadeOut'] as const).map(key => <label key={key}>{key === 'fadeIn' ? 'Fade in (s)' : 'Fade out (s)'}<input aria-label={key} type="number" required min={0} max={seconds(clip.duration)} step="any" value={fades[key]} onChange={e => setFades({ ...fades, [key]: e.target.value })}/></label>)}<button disabled={busy}>Apply fades</button></form>
    </>}
  </div>;
}

function TransitionEditor({clip,timeline,fps,busy,onEdit}:{clip:Clip;timeline:Timeline;fps:Fps;busy:boolean;onEdit:(op:Operation)=>Promise<boolean>}){
 const [kind,setKind]=useState<'cut'|'black'|'dissolve'>(clip.videoIn?.kind??'cut'),[incoming,setIncoming]=useState(Number(framesFloor(clip.videoIn?.duration??zero,fps))),[outgoing,setOutgoing]=useState(Number(framesFloor(clip.videoOut??zero,fps))),[peer,setPeer]=useState(clip.videoIn?.kind==='dissolve'?clip.videoIn.fromClipId:'');
 const max=Math.min(Number(framesFloor(clip.duration,fps)),Math.floor(5*fps.numerator/fps.denominator));
 return <form className="clip-properties" onSubmit={e=>{e.preventDefault();void onEdit({type:'setVideoTransitions',clipId:clip.id,...(kind!=='cut'&&incoming>0?{videoIn:kind==='dissolve'?{kind,duration:frameTime(incoming,fps),fromClipId:peer}:{kind,duration:frameTime(incoming,fps)}}:{}),...(outgoing>0?{videoOut:frameTime(outgoing,fps)}:{})});}}><fieldset disabled={busy}><legend>Video transitions</legend><label>Incoming<select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="cut">Cut</option><option value="black">Fade from black</option><option value="dissolve">Dissolve from lower clip</option></select></label>{kind!=='cut'&&<label>Incoming frames<input aria-label="Incoming transition frames" type="number" required min={1} max={max} value={incoming} onChange={e=>setIncoming(Number(e.target.value))}/></label>}{kind==='dissolve'&&<label>Outgoing lower clip<select required value={peer} onChange={e=>setPeer(e.target.value)}><option value="">Choose overlapping lower clip</option>{Object.values(timeline.clips).filter(c=>timeline.tracks[c.trackId].kind==='video'&&timeline.trackIds.indexOf(c.trackId)<timeline.trackIds.indexOf(clip.trackId)).map(c=><option key={c.id} value={c.id}>{timeline.tracks[c.trackId].name} · {c.label}</option>)}</select></label>}<label>Fade to black (frames)<input aria-label="Outgoing transition frames" type="number" min={0} max={max} required value={outgoing} onChange={e=>setOutgoing(Number(e.target.value))}/></label><p className="setting-note">Dissolve overlaps clips on different video layers; the lower clip must cover the incoming duration. Audio remains explicit.</p><button>Apply transitions</button></fieldset></form>;
}

function KeyframeEditor({clip,fps,playhead,onSeek,busy,onEdit}:{clip:Clip;fps:Fps;playhead:number;onSeek:(frame:number)=>void;busy:boolean;onEdit:(op:Operation)=>Promise<boolean>}){
 const [property,setProperty]=useState<AnimatedProperty>('opacity'),[frame,setFrame]=useState(Math.max(0,playhead-Number(framesFloor(clip.start,fps)))),[value,setValue]=useState(1),[interpolation,setInterpolation]=useState<'linear'|'constant'>('linear');
 const max=Number(framesFloor(clip.duration,fps));
 return <div className="clip-properties"><form onSubmit={e=>{e.preventDefault();void onEdit({type:'setKeyframe',clipId:clip.id,property,frame,value,interpolation});}}><fieldset disabled={busy}><legend>Keyframe animation</legend><label>Property<select value={property} onChange={e=>setProperty(e.target.value as AnimatedProperty)}>{animatedProperties.filter(p=>clip.source.kind!=='text'||!['scale','rotation'].includes(p)).map(p=><option key={p}>{p}</option>)}</select></label><label>Frame within clip<input aria-label="Keyframe frame" required type="number" min={0} max={max} value={frame} onChange={e=>setFrame(Number(e.target.value))}/></label><button type="button" onClick={()=>setFrame(Math.max(0,Math.min(max,playhead-Number(framesFloor(clip.start,fps)))))}>Use playhead</button><label>Value<input aria-label="Keyframe value" type="number" required step="any" value={value} onChange={e=>setValue(Number(e.target.value))}/></label><label>Interpolation<select value={interpolation} onChange={e=>setInterpolation(e.target.value as typeof interpolation)}><option>linear</option><option>constant</option></select></label><button>Add / update keyframe</button><button type="button" onClick={()=>void onEdit({type:'deleteKeyframe',clipId:clip.id,property,frame})}>Remove at frame</button><button type="button" onClick={()=>void onEdit({type:'clearKeyframes',clipId:clip.id})}>Clear animation</button></fieldset></form><ul aria-label="Keyframe list">{(clip.keyframes?.[property]??[]).map(k=><li key={k.frame}><button disabled={busy} onClick={()=>{setFrame(k.frame);setValue(k.value);setInterpolation(k.interpolation);onSeek(Number(framesFloor(clip.start,fps))+k.frame);}}>◆ {k.frame} · {k.value} · {k.interpolation}</button></li>)}</ul></div>;
}

function TextEditor({clip,style,fps,busy,onEdit}:{clip:Clip;style:TextStyle;fps:Fps;busy:boolean;onEdit:(op:Operation)=>Promise<boolean>}){
 const [text,setText]=useState(style),[duration,setDuration]=useState(Number(framesFloor(clip.duration,fps)));
 return <div className="clip-properties"><form onSubmit={e=>{e.preventDefault();void onEdit({type:'updateText',clipId:clip.id,text});}}><fieldset disabled={busy}><legend>Title / subtitle</legend><label>Text<textarea required maxLength={4000} value={text.content} onChange={e=>setText({...text,content:e.target.value})}/></label><label>Font<select value={text.font} onChange={e=>setText({...text,font:e.target.value as TextStyle['font']})}>{['sans','serif','mono'].map(p=><option key={p}>{p}</option>)}</select></label><label>Font size (project px)<input required type="number" min={8} max={256} value={text.fontSize} onChange={e=>setText({...text,fontSize:Number(e.target.value)})}/></label><label>Color<input type="color" value={text.color} onChange={e=>setText({...text,color:e.target.value})}/></label><label>Alignment<select value={text.alignment} onChange={e=>setText({...text,alignment:e.target.value as TextStyle['alignment']})}>{['left','center','right'].map(p=><option key={p}>{p}</option>)}</select></label><label>Anchor<select value={text.anchor} onChange={e=>setText({...text,anchor:e.target.value as TextStyle['anchor']})}><option>center</option><option>bottom</option></select></label>{(['background','shadow'] as const).map(p=><label key={p}><input type="checkbox" checked={text[p]} onChange={e=>setText({...text,[p]:e.target.checked})}/>{p}</label>)}<button>Apply text</button></fieldset></form><form onSubmit={e=>{e.preventDefault();void onEdit({type:'trimClip',clipId:clip.id,start:clip.start,sourceIn:zero,duration:frameTime(duration,fps)});}}><label>Duration (frames)<input required type="number" min={1} value={duration} onChange={e=>setDuration(Number(e.target.value))}/></label><button disabled={busy}>Apply duration</button></form></div>;
}

function ClipPosition({clip,fps,busy,onEdit,kind}:{kind:'video'|'audio';clip:Clip;fps:Fps;busy:boolean;onEdit:(op:Operation)=>Promise<boolean>}){
 const [position,setPosition]=useState(seconds(clip.start));const audio=kind==='audio'&&!clip.linkGroupId;
 return <form className="clip-properties" onSubmit={e=>{e.preventDefault();const start=audio?time(Math.round(position*48000),48000):frameTime(Math.round(position*fps.numerator/fps.denominator),fps);void onEdit({type:'moveClips',clipId:clip.id,start});}}><label>Timeline start (seconds)<input required type="number" min={0} max={8640000} step="any" value={position} onChange={e=>setPosition(Number(e.target.value))}/></label><button disabled={busy}>Move to time</button><p className="setting-note">Rounded once to the frame grid; independent audio uses the sample grid. Linked clips move together.</p></form>;
}
