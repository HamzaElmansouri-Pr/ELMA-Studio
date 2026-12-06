import { assetDragType } from './timeline.tsx';
import { useEffect, useRef, useState } from 'react';
import type { MediaAsset, Rational, RemotionMetadata } from '../shared/media.ts';
import type { ProjectSession } from '../shared/project.ts';
export function durationLabel(value: Rational | null) {
  return value ? `${(Number(value.numerator) / value.denominator).toFixed(2)} s` : 'Duration unknown';
}
function AssetThumbnail({ asset, sessionId }: { asset: MediaAsset; sessionId: string }) {
  const element = useRef<HTMLSpanElement>(null);
  const [source, setSource] = useState<string | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    setSource(null); setFailed(false);
    if (asset.kind === 'audio' || asset.availability.status !== 'online') return;
    let cancelled = false;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void window.elma.thumbnail({ sessionId, assetId: asset.id }).then(result => {
        if (cancelled) return;
        if (result.ok) setSource(result.value); else setFailed(true);
      }).catch(() => { if (!cancelled) setFailed(true); });
    });
    if (element.current) observer.observe(element.current);
    return () => { cancelled = true; observer.disconnect(); };
  }, [asset.id, asset.availability.status, sessionId, asset.locator.path, asset.identity.size, asset.identity.mtimeMs, asset.contentHash]);
  return <span className="asset-thumbnail" ref={element} title={failed ? 'Thumbnail unavailable; source metadata remains available.' : asset.kind}>
    {source ? <img src={source} alt=""/> : <span>{asset.kind === 'audio' ? '♫' : asset.kind === 'image' ? '▧' : '▷'}</span>}
  </span>;
}
export function MediaLibrary({ session, selected, onSelect, onImport, onImportRemotion, onRelink, busy }: {
  session: ProjectSession | null; selected: string | null; onSelect: (id: string) => void; onImport: () => void; onImportRemotion: (metadata: RemotionMetadata) => Promise<void>; onRelink: () => void; busy: boolean;
}) {
  const [importingScene, setImportingScene] = useState(false);
  const assets = Object.values(session?.project.mediaAssets ?? {});
  return <>
    <div className="panel-heading"><span>Media library</span><span className="count">{assets.length}</span></div>
    <div className="library-tools"><button className="import-button" onClick={onImport} disabled={!session || busy}>＋ Import Media</button><button className="remotion-import-button" onClick={() => setImportingScene(true)} disabled={!session || busy}>Import Remotion Render</button><button className="relink-button" disabled={!selected || !session || busy} onClick={onRelink}>{selected && session?.project.mediaAssets[selected]?.provenance?.provider === 'remotion' ? 'Refresh Remotion Render…' : selected && session?.project.mediaAssets[selected]?.availability.status !== 'online' ? 'Relink Missing Media' : 'Relink source…'}</button><div className="section-label">PROJECT ASSETS</div></div>
    <div className="asset-list" aria-label="Imported assets">
      {assets.map(asset => {
        const video = asset.streams.find(s => s.kind === 'video' && !s.attachedPicture), audio = asset.streams.find(s => s.kind === 'audio');
        return <button key={asset.id} className={`asset-row ${selected === asset.id ? 'selected' : ''}`} onClick={() => onSelect(asset.id)} aria-pressed={selected === asset.id} title={asset.label} draggable={!busy && asset.availability.status === 'online'} onDragStart={event => { event.dataTransfer.setData(assetDragType, JSON.stringify({ sessionId: session!.sessionId, assetId: asset.id })); event.dataTransfer.effectAllowed = 'copy'; }}>
          <AssetThumbnail asset={asset} sessionId={session!.sessionId}/>
          <span className="asset-summary"><strong>{asset.label}</strong><span className="asset-kind">{asset.provenance?.provider === 'remotion' ? 'REMOTION · VIDEO' : asset.kind.toUpperCase()}</span>
            <span>{asset.kind === 'audio' ? `${audio?.sampleRate ?? '?'} Hz · ${audio?.channels ?? '?'} ch` : `${video?.width ?? '?'} × ${video?.height ?? '?'}`}</span>
            {asset.kind !== 'image' && <span>{durationLabel(asset.duration)}</span>}
            {asset.availability.status !== 'online' && <span className="asset-warning">{asset.availability.status}</span>}
          </span>
        </button>;
      })}
      {!assets.length && <div className="empty-library"><strong>{session ? 'Bring your sources together' : 'Your story starts here'}</strong><p>{session ? 'Import local video, audio or still images.' : 'Create or open a project to import media.'}</p></div>}
    </div>
    {importingScene && <div className="modal-backdrop"><form className="new-project remotion-import" role="dialog" aria-modal="true" aria-labelledby="remotion-import-title" onSubmit={event => {
      event.preventDefault();
      const metadata = Object.fromEntries([...new FormData(event.currentTarget)].filter(([, value]) => String(value).trim()).map(([key, value]) => [key, String(value).trim()])) as RemotionMetadata;
      setImportingScene(false); void onImportRemotion(metadata);
    }}><h2 id="remotion-import-title">Import Remotion Render</h2><p>Select an existing rendered MP4. Provenance below is optional and supplied by you; ELMA does not execute the source project.</p>
      <label>Label<input name="label" maxLength={255}/></label>
      <label>Remotion project identifier<input name="projectId" maxLength={255}/></label>
      <label>Local project path<input name="projectPath" placeholder="/absolute/path (optional)" pattern="/.*" maxLength={4096}/></label>
      <label>Composition ID<input name="compositionId" maxLength={255}/></label>
      <label>Render timestamp (known UTC ISO value)<input name="renderedAt" placeholder="2026-12-04T12:00:00Z" pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}T.*Z"/></label>
      <label>Notes<textarea name="notes" maxLength={1000}/></label>
      <div className="modal-actions"><button type="button" onClick={() => setImportingScene(false)}>Cancel</button><button className="primary" type="submit">Choose rendered MP4</button></div>
    </form></div>}
    <div className="library-footer"><span className="tiny-dot"/>Original media stays local</div>
  </>;
}
export function AssetDetails({ asset }: { asset: MediaAsset }) {
  return <section className="asset-details" aria-label="Selected asset details"><div className="section-label">SELECTED ASSET</div><h3>{asset.label}</h3>
    <p className={asset.availability.status === 'online' ? '' : 'asset-warning'}>{asset.availability.status} · {asset.availability.detail}</p>
    <dl className="metadata"><dt>Type / detected format</dt><dd>{asset.kind} · {asset.format}</dd>
      <dt>Source</dt><dd>{asset.locator.path}</dd><dt>Size / modified</dt><dd>{asset.identity.size.toLocaleString()} bytes · {new Date(asset.identity.mtimeMs).toLocaleString()}</dd>
      {asset.kind !== 'image' && <><dt>Duration</dt><dd>{durationLabel(asset.duration)}</dd></>}
      {asset.provenance?.provider === 'remotion' && <><dt>Remotion provenance</dt><dd>User-supplied attribution; not verified by the MP4.<br/>Project: {asset.provenance.projectId ?? 'not supplied'}<br/>Project path: {asset.provenance.projectPath ?? 'not supplied'}<br/>Composition: {asset.provenance.compositionId ?? 'not supplied'}<br/>Render timestamp: {asset.provenance.renderedAt ?? 'unknown'}<br/>Render path: {asset.provenance.sourceRenderPath}<br/>Notes: {asset.provenance.notes ?? 'none supplied'}</dd><dt>Rendered content SHA-256</dt><dd>{asset.contentHash ?? 'not recorded'}</dd></>}
{asset.provenance?.provider === 'local-generation' && <><dt>Generation provenance</dt><dd>Produced locally by {asset.provenance.engineId} {asset.provenance.engineVersion}.<br/>Model: {asset.provenance.model}<br/>Generated: {asset.provenance.generatedAt}<br/>Recipe: {asset.provenance.recipe}<br/>Inputs: {asset.provenance.inputs.length ? asset.provenance.inputs.map(input => input.path).join(', ') : 'none'}</dd><dt>Generated content SHA-256</dt><dd>{asset.contentHash ?? 'not recorded'}</dd></>}
      {asset.streams.map(stream => <div key={stream.index}><dt>Stream {stream.index} · {stream.kind}</dt><dd>{stream.codec}{stream.attachedPicture ? ' · attached picture' : ''}
        {stream.kind === 'video' ? <><br/>{stream.width} × {stream.height}{stream.fps && ` · ${stream.fps.numerator}/${stream.fps.denominator} fps`}<br/>Rotation: {stream.rotation ?? 'unknown'} · SAR: {stream.sampleAspectRatio ?? 'unknown'}<br/>Color: {[stream.colorSpace, stream.colorTransfer, stream.colorPrimaries, stream.colorRange].filter(Boolean).join(' / ') || 'unspecified'}<br/>VFR: {stream.vfr} (probe estimate)</> : <><br/>{stream.sampleRate} Hz · {stream.channels} channels · {stream.channelLayout ?? 'layout unspecified'}</>}
      </dd></div>)}
    </dl></section>;
}
