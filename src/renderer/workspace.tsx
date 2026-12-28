import { frameTime } from '../shared/time.ts';
import { MarkerDetails } from './markers.tsx';
import { ExportVideo } from './export.tsx';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { TimelinePreview } from './preview.tsx';
import { TimelineWorkspace, ClipDetails } from './timeline.tsx';
import { TranscriptPanel } from './transcript.tsx';
import { ShortsWorkspace } from './shorts.tsx';
import { AnimationStudio } from './animation-studio.tsx';
import { HistoricalStudio } from './historical-studio.tsx';
import { VoiceStudio } from './voice.tsx';
import { GeographicStudio } from './geographic.tsx';
import type { Operation } from '../domain/commands.ts';
import { MediaLibrary, AssetDetails } from './media-library.tsx';
import type { ImportIssue } from '../shared/media.ts';
import { defaultSettings, ProjectInputSchema } from '../shared/project.ts';
import type { ProjectInput, ProjectSession } from '../shared/project.ts';
import type { ProbeStatus, Result } from '../shared/ipc.ts';

function Icon({ kind, size = 18 }: { kind: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    folder: <><path d="M3 7h6l2 2h10v11H3z"/><path d="M3 7V4h6l2 3h9v2"/></>,
    save: <><path d="M4 3h13l4 4v14H3V3z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></>,
    plus: <path d="M12 4v16M4 12h16"/>,
    video: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/></>,
    sliders: <><path d="M6 3v18M18 3v18M12 3v18"/><path d="M3 8h6M9 16h6M15 10h6"/></>,
    timeline: <><path d="M3 5h18M3 19h18M6 3v18"/><rect x="9" y="8" width="11" height="3"/><rect x="9" y="13" width="7" height="3"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind] ?? paths.video}</svg>;
}

function Separator({ label, direction, value, min, max, onChange }: {
  label: string; direction: 'horizontal' | 'vertical'; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  const drag = useRef<{ start: number; value: number } | null>(null);
  function down(event: ReactPointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { start: direction === 'vertical' ? event.clientX : event.clientY, value };
  }
  return <div className={`separator ${direction}`} role="separator" aria-label={label} aria-orientation={direction}
    aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
    onPointerDown={down} onPointerMove={event => {
      if (!drag.current) return;
      const position = direction === 'vertical' ? event.clientX : event.clientY;
      onChange(Math.max(min, Math.min(max, drag.current.value + position - drag.current.start)));
    }} onPointerUp={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={event => {
      const minus = direction === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
      const plus = direction === 'vertical' ? 'ArrowRight' : 'ArrowDown';
      if (event.key === minus || event.key === plus) {
        event.preventDefault(); onChange(Math.max(min, Math.min(max, value + (event.key === plus ? 12 : -12))));
      }
    }}><span /></div>;
}

function ProjectFields({ value, onChange, formatLocked = false }: { value: ProjectInput; onChange: (value: ProjectInput) => void; formatLocked?: boolean }) {
  const settings = value.settings;
  return <div className="project-fields">
    <label>Project name<input name="projectName" value={value.name} maxLength={160} required onChange={e => onChange({ ...value, name: e.target.value })}/></label>
    <div className="field-row">
      <label>Width<input name="width" disabled={formatLocked} type="number" min="16" max="16384" required value={settings.width} onChange={e => onChange({ ...value, settings: { ...settings, width: Number(e.target.value) } })}/></label>
      <label>Height<input name="height" disabled={formatLocked} type="number" min="16" max="16384" required value={settings.height} onChange={e => onChange({ ...value, settings: { ...settings, height: Number(e.target.value) } })}/></label>
    </div>
    <label>Frame rate<select name="fps" disabled={formatLocked} value={`${settings.fps.numerator}/${settings.fps.denominator}`} onChange={e => {
      const [numerator, denominator] = e.target.value.split('/').map(Number);
      onChange({ ...value, settings: { ...settings, fps: { numerator, denominator } } });
    }}>
      {['24/1', '25/1', '30/1', '30000/1001', '60/1'].concat(
        ['24/1', '25/1', '30/1', '30000/1001', '60/1'].includes(`${settings.fps.numerator}/${settings.fps.denominator}`) ? [] : [`${settings.fps.numerator}/${settings.fps.denominator}`]
      ).map(rate => <option key={rate} value={rate}>{rate === '30000/1001' ? '29.97 (30000/1001)' : rate.replace('/1', '')} fps</option>)}
    </select></label>
    <div className="setting-note">48 kHz stereo <span>·</span> SDR / BT.709</div>
  </div>;
}

export function Workspace() {
  const [session, setSession] = useState<ProjectSession | null>(null);
  const [draft, setDraft] = useState<ProjectInput>({ name: 'Untitled documentary', settings: structuredClone(defaultSettings) });
  const [selectedMarker, setSelectedMarker] = useState<string | null>(null);
  const [selectedClip, setSelectedClip] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [selectedAsset, setSelectedAsset] = useState<string | null>(null);
  const [importIssues, setImportIssues] = useState<ImportIssue[]>([]);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Ready to create a project');
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeStatus | null>(null);
  const [probing, setProbing] = useState(false);
  const [left, setLeft] = useState(252), [rightStart, setRightStart] = useState(0), [upper, setUpper] = useState(470);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [shortsOpen, setShortsOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [geographicOpen, setGeographicOpen] = useState(false);
  const [animationOpen, setAnimationOpen] = useState(false);
  const [historicalOpen, setHistoricalOpen] = useState(false);
  // Every studio shares the right-hand column, so opening one closes the rest instead of
  // stacking panels that squeeze each other out of view.
  const panels = {
    transcript: [transcriptOpen, setTranscriptOpen],
    shorts: [shortsOpen, setShortsOpen],
    voice: [voiceOpen, setVoiceOpen],
    geographic: [geographicOpen, setGeographicOpen],
    animation: [animationOpen, setAnimationOpen],
    historical: [historicalOpen, setHistoricalOpen],
  } as const;
  const togglePanel = (name: keyof typeof panels) => {
    const opening = !panels[name][0];
    for (const [open, set] of Object.values(panels)) if (open) set(false);
    if (opening) panels[name][1](true);
  };
  const grid = useRef<HTMLDivElement>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(1400);
  const [workspaceHeight, setWorkspaceHeight] = useState(800);
  useEffect(() => {
    const observer = new ResizeObserver(entries => { setWorkspaceWidth(entries[0].contentRect.width); setWorkspaceHeight(entries[0].contentRect.height); });
    if (grid.current) observer.observe(grid.current);
    return () => observer.disconnect();
  }, []);
  const rightWidth = Math.max(240, Math.min(360, 280 - rightStart));
  const effectiveLeft = Math.min(left, Math.max(200, workspaceWidth - rightWidth - 430));
  const maxUpper = Math.max(300, Math.min(620, workspaceHeight - 162));
  const effectiveUpper = Math.min(upper, maxUpper);
  function receive(value: ProjectSession | null) {
    setSession(value);
    if (value?.sessionId !== session?.sessionId) { setSelectedAsset(null); setSelectedClip(null); setSelectedMarker(null); setPlayhead(0); setImportIssues([]); }
    if (value) setDraft({ name: value.project.name, settings: structuredClone(value.project.settings) });
  }
  async function action(operation: () => Promise<Result<ProjectSession | null>>, success: string) {
    setBusy(true); setError(null);
    try {
      const result = await operation();
      if (!result.ok) throw Error(result.error.message);
      if (result.value === null) { setMessage('Operation cancelled'); return false; }
      receive(result.value); setMessage(result.value.warning ?? (success === 'Project saved' && result.value.dirty ? 'Project has unsaved changes' : success));
      return true;
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); return false; }
    finally { setBusy(false); }
  }
  async function importMedia(metadata?: import('../shared/media.ts').RemotionMetadata) {
    if (!session || busy) return;
    setBusy(true); setError(null); setImportIssues([]);
    try {
      const request = { sessionId: session.sessionId, expectedRevision: session.project.revision };
      const result = metadata ? await window.elma.importRemotionRender({ ...request, metadata }) : await window.elma.importMedia(request);
      if (!result.ok) throw Error(result.error.message);
      setSession(result.value.session); setImportIssues(result.value.issues);
      setMessage(`Imported ${result.value.imported} · ${result.value.duplicates} unchanged duplicates · ${result.value.issues.length} failed`);
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  async function relinkMedia() {
    if (!session || !selectedAsset || busy) return;
    setBusy(true); setError(null);
    try {
      const result = await window.elma.relinkMedia({ sessionId: session.sessionId, expectedRevision: session.project.revision, assetId: selectedAsset });
      if (!result.ok) throw Error(result.error.message);
      setSession(result.value); setMessage(result.value.project.revision === session.project.revision ? 'Source unchanged' : 'Source relinked; existing clips preserved');
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  async function refresh() {
    const result = await window.elma.current();
    if (result.ok) receive(result.value);
  }
  async function edit(operation: Operation, base = session) {
    if (!base || busy) return false;
    setBusy(true); setError(null);
    try {
      const result = await window.elma.edit({ sessionId: base.sessionId, command: { id: crypto.randomUUID(), projectId: base.project.id,
        expectedRevision: base.project.revision, origin: 'ui', intent: operation.type, operation } });
      if (!result.ok) throw Error(result.error.message);
      setSession(result.value); setMessage('Timeline updated'); return true;
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); return false; }
    finally { setBusy(false); }
  }
  async function useAnimation(jobId: string, path: string, insert: boolean) {
    if (!session || busy) return;
    setBusy(true); setError(null);
    try {
      let base = session;
      const findAsset = () => Object.values(base.project.mediaAssets).find(asset => asset.locator.path === path);
      if (!findAsset()) {
        const result = await window.elma.importGeneration({ sessionId: session.sessionId, expectedRevision: session.project.revision, jobId });
        if (!result.ok) throw Error(result.error.message);
        base = result.value.session;
        setSession(base);
        if (result.value.issues.length) throw Error(result.value.issues[0].message);
      }
      const asset = findAsset();
      if (!asset) throw Error('The animation could not be imported.');
      setMessage('Animation imported into the media library');
      if (!insert) return;
      const timeline = base.project.timelines[base.project.activeTimelineId];
      const track = timeline.trackIds.map(id => timeline.tracks[id]).find(entry => entry.kind === 'video' && !entry.locked);
      // addClip creates the default tracks on an empty timeline.
      if (!track && timeline.trackIds.length) throw Error('Add or unlock a video track first.');
      const ok = await edit({ type: 'addClip', assetId: asset.id, trackKind: 'video', trackId: track?.id,
        start: frameTime(playhead, base.project.settings.fps) }, base);
      if (ok) setMessage('Animation inserted at the playhead');
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  async function history(direction: 'undo' | 'redo') {
    if (!session || busy) return;
    setBusy(true); setError(null);
    try {
      const result = await window.elma[direction]({ sessionId: session.sessionId, expectedRevision: session.project.revision });
      if (!result.ok) throw Error(result.error.message);
      setSession(result.value); setMessage(direction === 'undo' ? 'Edit undone' : 'Edit redone');
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  async function detect() {
    setProbing(true);
    try { const result = await window.elma.detectFfprobe(); if (result.ok) setProbe(result.value); else setError(result.error.message); }
    catch (error) { setError(String(error)); }
    finally { setProbing(false); }
  }
  useEffect(() => { window.elma.current().then(result => { if (result.ok) receive(result.value); }); void detect(); }, []);
  const request = session ? { sessionId: session.sessionId, expectedRevision: session.project.revision } : null;
  const changed = session && JSON.stringify(draft) !== JSON.stringify({ name: session.project.name, settings: session.project.settings });
  const dirty = session?.dirty || Boolean(changed);
  useEffect(() => { void window.elma.setDraftDirty(Boolean(changed)); }, [changed]);
  async function save() {
    if (!request) return;
    let current = session!;
    if (changed) {
      const updated = await window.elma.updateProject({ ...request, changes: draft });
      if (!updated.ok) throw Error(updated.error.message);
      current = updated.value;
    }
    const result = await window.elma.saveProject({ sessionId: current.sessionId, expectedRevision: current.project.revision });
    // Keep the authoritative revision even when the disk operation fails.
    if (!result.ok) { receive(current); throw Error(result.error.message); }
    return result;
  }
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || busy || (event.target instanceof HTMLElement&&event.target.closest('[role="dialog"]'))) return;
      if (event.key.toLowerCase() === 's' && session) { event.preventDefault(); void action(async () => (await save())!, 'Project saved'); }
      if (event.key.toLowerCase() === 'o') { event.preventDefault(); void action(() => window.elma.openProject(), 'Project opened'); }
      if (event.key.toLowerCase() === 'n') { event.preventDefault(); setCreating(true); }
    };
    window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler);
  });
  const project = session?.project;
  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">E</span><span>ELMA<span className="brand-studio">STUDIO</span></span></div>
      <div className="document-title">{project?.name ?? 'No project open'}{dirty && <span className="unsaved-dot" title="Unsaved changes"/>}<span className="local-label">LOCAL</span></div>
      <div className="project-actions">
        <button onClick={() => setCreating(true)} disabled={busy}><Icon kind="plus"/>New project</button>
        <button onClick={() => void action(() => window.elma.openProject(), 'Project opened')} disabled={busy}><Icon kind="folder"/>Open</button>
        <button onClick={() => togglePanel('transcript')} disabled={!project} aria-pressed={transcriptOpen}>Transcript</button>
        <button onClick={() => togglePanel('shorts')} disabled={!project} aria-pressed={shortsOpen}>Shorts</button>
        <button onClick={() => togglePanel('voice')} disabled={!project} aria-pressed={voiceOpen}>Voice</button>
        <button onClick={() => togglePanel('geographic')} disabled={!project} aria-pressed={geographicOpen}>Maps</button>
        <button onClick={() => togglePanel('animation')} disabled={!project} aria-pressed={animationOpen}>Animate</button>
        <button onClick={() => togglePanel('historical')} disabled={!project} aria-pressed={historicalOpen}>Photos</button>
        <button className="primary" onClick={() => void action(async () => (await save())!, 'Project saved')} disabled={busy || !project || !dirty} title={project && !dirty ? 'No unsaved changes' : undefined}><Icon kind="save"/>{busy ? 'Working…' : 'Save project'}</button>
        <ExportVideo session={session} draftChanged={Boolean(changed)}/>
      </div>
    </header>
    {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error">×</button></div>}
    {importIssues.length > 0 && <div className="import-issues" role="alert"><button aria-label="Dismiss import errors" onClick={() => setImportIssues([])}>×</button><strong>Some files could not be imported</strong><ul>{importIssues.map((issue, index) => <li key={index}>{issue.file.split('/').pop()}: {issue.message}</li>)}</ul></div>}
    <div className={`workspace${transcriptOpen ? ' transcript-open' : ''}${shortsOpen ? ' shorts-open' : ''}${historicalOpen ? ' historical-open' : ''}${animationOpen ? ' animation-open' : ''}`} ref={grid} style={{ '--left': `${effectiveLeft}px`, '--right': `${rightWidth}px`, '--upper': `${effectiveUpper}px` } as CSSProperties}>
      <aside className="panel library" aria-label="Media library">
        <MediaLibrary session={session} selected={selectedAsset} onSelect={id => { setSelectedAsset(id); setSelectedClip(null); setSelectedMarker(null); }} onRelink={() => void relinkMedia()} onImport={() => void importMedia()} onImportRemotion={metadata => importMedia(metadata)} busy={busy}/>
      </aside>
      <Separator label="Resize media library" direction="vertical" value={left} min={200} max={360} onChange={setLeft}/>
      <section className="panel preview" aria-label="Video preview">
        <TimelinePreview session={session} frame={playhead} onSeek={setPlayhead}/>
      </section>
      <Separator label="Resize inspector" direction="vertical" value={rightStart} min={-80} max={40} onChange={setRightStart}/>
      <aside className="panel inspector" aria-label="Project inspector">
        <div className="panel-heading"><span><Icon kind="sliders"/>Inspector</span><span className="muted">PROJECT</span></div>
        <div className="inspector-content">{selectedMarker && project?.timelines[project.activeTimelineId].markers?.[selectedMarker] && <MarkerDetails key={JSON.stringify(project.timelines[project.activeTimelineId].markers![selectedMarker])} marker={project.timelines[project.activeTimelineId].markers![selectedMarker]} fps={project.settings.fps} busy={busy} onEdit={edit}/>}{selectedClip && project?.timelines[project.activeTimelineId].clips[selectedClip] && <ClipDetails playhead={playhead} onSeek={setPlayhead} timeline={project.timelines[project.activeTimelineId]} fps={project.settings.fps} clip={project.timelines[project.activeTimelineId].clips[selectedClip]} kind={project.timelines[project.activeTimelineId].tracks[project.timelines[project.activeTimelineId].clips[selectedClip].trackId].kind} busy={busy} onEdit={edit}/>}{selectedAsset && project?.mediaAssets[selectedAsset] && <AssetDetails asset={project.mediaAssets[selectedAsset]}/>} {project ? <form onSubmit={event => { event.preventDefault(); if (request) void action(() => window.elma.updateProject({ ...request, changes: draft }), 'Project settings updated'); }}>
          <div className="section-label">PROJECT SETTINGS</div><fieldset disabled={busy}><ProjectFields value={draft} onChange={setDraft} formatLocked={Boolean(project && (Object.keys(project.timelines[project.activeTimelineId].clips).length || Object.keys(project.timelines[project.activeTimelineId].markers ?? {}).length))}/>{project && (Object.keys(project.timelines[project.activeTimelineId].clips).length > 0 || Object.keys(project.timelines[project.activeTimelineId].markers ?? {}).length > 0) && <p className="setting-note">Project format is fixed while clips or markers exist.</p>}</fieldset>
          <button className="apply-button" type="submit" disabled={busy || !changed}>Apply settings</button>{changed && <button type="button" className="reset-settings" onClick={() => setDraft({ name: project.name, settings: structuredClone(project.settings) })} disabled={busy}>Reset unapplied settings</button>}
          <dl className="metadata"><dt>Project ID</dt><dd className="mono">{project.id}</dd><dt>Revision</dt><dd>{project.revision}</dd><dt>File</dt><dd>{session?.filePath ?? 'Not saved yet'}</dd></dl>
        </form> : <div className="inspector-placeholder"><Icon kind="sliders" size={26}/><p>Create a project to set its format and frame rate.</p></div>}
        <div className="environment"><div className="section-label">LOCAL ENVIRONMENT</div><div className="probe-status"><span className={`tiny-dot ${probe?.available ? 'good' : ''}`}/><strong>{probing ? 'Checking FFprobe…' : probe?.available ? 'FFprobe available' : 'FFprobe unavailable'}</strong></div><p>{probe?.version ?? probe?.detail ?? 'Detecting your local media tools.'}</p><button onClick={() => void detect()} disabled={probing}>Check again</button></div>
        </div>
      </aside>
      {transcriptOpen && <><Separator label="Resize transcript" direction="vertical" value={0} min={-80} max={40} onChange={() => undefined}/><TranscriptPanel session={session} busy={busy} playhead={playhead} onSeek={setPlayhead} onEdit={edit} onRefresh={refresh} onClose={() => setTranscriptOpen(false)} onMessage={setMessage} onError={setError}/></>}
      {shortsOpen && <><Separator label="Resize shorts" direction="vertical" value={0} min={-80} max={40} onChange={() => undefined}/><ShortsWorkspace session={session} busy={busy} onEdit={edit} onClose={() => setShortsOpen(false)} onMessage={setMessage} onError={setError}/></>}
      {voiceOpen && <><Separator label="Resize voice" direction="vertical" value={0} min={-80} max={40} onChange={() => undefined}/><VoiceStudio session={session} busy={busy} playhead={playhead} onEdit={edit} onRefresh={refresh} onClose={() => setVoiceOpen(false)} onMessage={setMessage} onError={setError}/></>}
      {geographicOpen && <><Separator label="Resize maps" direction="vertical" value={0} min={-80} max={40} onChange={() => undefined}/><GeographicStudio session={session} busy={busy} playhead={playhead} onEdit={edit} onRefresh={refresh} onClose={() => setGeographicOpen(false)} onMessage={setMessage} onError={setError}/></>}
      {animationOpen && <><Separator label="Resize animation" direction="vertical" value={0} min={-80} max={40} onChange={() => undefined}/><AnimationStudio key={session?.sessionId} busy={busy || !session} onUse={useAnimation} onClose={() => setAnimationOpen(false)} onMessage={setMessage} onError={setError}/></>}
      {historicalOpen && <><Separator label="Resize historical" direction="vertical" value={0} min={-80} max={40} onChange={() => undefined}/><HistoricalStudio session={session} busy={busy} playhead={playhead} onEdit={edit} onRefresh={refresh} onClose={() => setHistoricalOpen(false)} onMessage={setMessage} onError={setError}/></>}
      <div className="timeline-divider"><Separator label="Resize timeline" direction="horizontal" value={effectiveUpper} min={300} max={maxUpper} onChange={setUpper}/></div>
      <section className="panel timeline" aria-label="Timeline workspace">
        <TimelineWorkspace onImportSubtitles={()=>{if(request)void action(()=>window.elma.importSubtitles(request),'Subtitles imported');}} key={session?.sessionId ?? 'none'} session={session} busy={busy} selected={selectedClip} onSelect={id => { setSelectedClip(id); setSelectedAsset(null); setSelectedMarker(null); }} selectedMarker={selectedMarker} onSelectMarker={id => { setSelectedMarker(id); setSelectedClip(null); setSelectedAsset(null); }} playhead={playhead} onSeek={setPlayhead} onEdit={edit} onHistory={direction => void history(direction)}/>
      </section>
    </div>
    <footer className="statusbar"><span><span className="tiny-dot good"/>{busy ? 'Working…' : message}</span><span>{project ? `Schema 1 · revision ${project.revision} · ${dirty ? 'Unsaved changes' : 'Saved'}` : 'Electron · local workspace'}<span className="status-separator">|</span>ELMA 0.3</span></footer>
    {creating && <div className="modal-backdrop"><form className="new-project" role="dialog" aria-modal="true" aria-labelledby="new-title" onSubmit={event => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      const [numerator, denominator] = String(form.get('fps')).split('/').map(Number);
      const input = ProjectInputSchema.safeParse({ name: form.get('projectName'), settings: { ...defaultSettings, width: Number(form.get('width')), height: Number(form.get('height')), fps: { numerator, denominator } } });
      if (!input.success) { setError(input.error.issues[0]?.message ?? 'Invalid settings'); return; }
      void action(() => window.elma.newProject(input.data), 'New project created').then(ok => { if (ok) setCreating(false); });
    }}><div className="section-label">NEW PROJECT</div><h1 id="new-title">Start your next story.</h1><p>A local project, built around your documentary.</p>
      {error && <p role="alert">{error}</p>}<NewFields/>
      <div className="modal-actions"><button type="button" onClick={() => setCreating(false)} disabled={busy}>Cancel</button><button className="primary" type="submit" disabled={busy}>Create project</button></div>
    </form></div>}
  </div>;
}

function NewFields() {
  const [input, setInput] = useState<ProjectInput>({ name: 'Untitled documentary', settings: structuredClone(defaultSettings) });
  return <ProjectFields value={input} onChange={setInput}/>;
}
