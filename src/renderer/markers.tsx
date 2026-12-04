import { useState } from 'react';
import type { Marker } from '../shared/timeline.ts';
import type { Fps } from '../shared/time.ts';
import { frameTime, framesFloor } from '../shared/time.ts';
import type { Operation } from '../domain/commands.ts';
export function MarkerDetails({ marker, fps, busy, onEdit }: { marker: Marker; fps: Fps; busy: boolean; onEdit: (operation: Operation) => Promise<boolean> }) {
  const [name, setName] = useState(marker.name), [notes, setNotes] = useState(marker.notes ?? '');
  const [frame, setFrame] = useState(String(framesFloor(marker.position, fps)));
  return <section className="asset-details marker-details" aria-label="Selected marker properties"><div className="section-label">DOCUMENTARY MARKER</div>
    <form onSubmit={e => { e.preventDefault(); void onEdit({ type: 'updateMarker', markerId: marker.id, name, notes }); }}><fieldset disabled={busy}>
      <label>Name<input aria-label="Marker name" required maxLength={160} value={name} onChange={e => setName(e.target.value)}/></label>
      <label>Notes<textarea aria-label="Marker notes" maxLength={1000} rows={3} value={notes} onChange={e => setNotes(e.target.value)}/></label>
      <button>Apply marker details</button></fieldset></form>
    <form onSubmit={e => { e.preventDefault(); void onEdit({ type: 'moveMarker', markerId: marker.id, position: frameTime(BigInt(frame), fps) }); }}><label>Timeline frame<input aria-label="Marker frame" type="number" required min={0} max={Number.MAX_SAFE_INTEGER} step={1} value={frame} onChange={e => setFrame(e.target.value)}/></label><button disabled={busy}>Move marker</button></form>
    <p className="setting-note">{marker.position.numerator}/{marker.position.denominator} s · editorial metadata only</p>
  </section>;
}
