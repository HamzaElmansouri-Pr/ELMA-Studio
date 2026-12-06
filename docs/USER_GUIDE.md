# ELMA Studio 1.0.0-rc.1 user guide

This is a review candidate, not a fully accepted v1.0 release. See
[V1 release evidence and limitations](V1_RELEASE.md).

## Projects and sources

Create a project with the intended resolution and frame rate before adding clips.
Save as project JSON. Open restores assets, timeline, markers, effects and text;
undo history is session-only. Keep originals available at their recorded paths.
Import Media accepts probed local video/audio/images. Import Remotion Render
accepts an existing rendered MP4 with optional user-supplied provenance; ELMA does
not execute Remotion code. Relink source/Refresh Remotion Render validates stream
indices, timing and used ranges, and asks before accepting changed content.
Original media remains unchanged. Missing-source errors require relinking.

## Editing

Add video/audio tracks and choose the linked audio destination before dragging
video with sound into a video lane. Track order determines video layer order;
the upper visible lane covers lower layers. Clips on the same enabled track
cannot overlap. Select clips to move, trim their handles, split at the playhead
or delete. Linked edits are atomic; Unlink permits independent audio placement.
The inspector's Move to time rounds to frames, or samples for independent audio.
Track controls enable, lock, rename, reorder and remove empty tracks.

Ctrl+Z undoes; Ctrl+Shift+Z/Ctrl+Y redoes. S splits the selected clip. Delete removes
selected clips/markers. Trim handles accept left/right arrows. Escape clears
selection and cancels a drag. Text fields retain normal editing shortcuts.
Ctrl+S saves, Ctrl+O opens, Ctrl+N starts a project. Unsaved changes prompt before
closing/opening. Save/reopen is the durable checkpoint; undo is not a backup.

## Transitions and animation

Select a video clip and use Video transitions. Fade from/to black uses an integer
frame duration, at most five seconds, fitting the clip. To dissolve, overlap the
incoming clip on a higher video track and choose a lower outgoing clip covering
the whole fade. Audio stays explicit. Splitting within transitions or a referenced
outgoing clip is rejected; clear the transition first.

In Keyframe animation choose opacity, X/Y, scale or rotation. Set a clip-local
frame, value and linear/constant interpolation, then Add/update. Use playhead
copies its clip-local position. Select list entries or timeline diamonds to seek.
Remove at frame or Clear animation removes keys. Values hold before the first and
after the last key; interpolation belongs to the outgoing key. Trim/split retain
sampled boundary values. Static controls apply when that property has no keys.
Large transforms/dense graphs can exceed resource limits and fail explicitly.

## Titles and subtitles

Add title creates a new video track with a five-second text clip at the playhead.
Select it to edit content, DejaVu font, size in project pixels, color, alignment,
center/bottom anchor, background or shadow. Apply text commits one undo step.
Set duration in frames or trim the clip. Position X/Y offsets the selected anchor;
opacity and position keyframes work. Text rotation, scale animation and video
transitions are unavailable; use font size and opacity keys instead.

Import SRT selects a UTF-8 SubRip file and creates a subtitle track in one undo
step. Cues must be ordered and non-overlapping; times round once to project frames.
The limit is 512 cues/1 MiB per import; the render graph has a separate 64 kB ceiling
and can reject a dense full export sooner. Styling/position extensions are not
interpreted. Text displays literally, including percent signs. Glyph coverage is
limited by installed fonts. Disable the subtitle track to omit burning it into
preview/export. There is no separate subtitle-file export or transcription.

## Audio and preview

Use inspector gain/fades for narration/music. Mute clip silences one audio clip
without hiding linked video. Track Off silences the whole track. Independent
voice-over positions round to 48 kHz samples. Mixing does not normalize: lower
levels if the render rejects a peak above −1 dBFS. Automatic ducking is unavailable.

Click the ruler/markers to seek. Paused frames are exact FFmpeg stills. Play first
renders bounded cached segments; cold startup and complex segments can be slow.
Continuous playback uses one browser media clock, bounded lookahead and cache.
Real-world long-playback presentation and the historical export-replay timeout
remain unverified; read the release report before relying on uninterrupted viewing.

## Export

Export Video → Choose output location → quality → Start export. Export uses a
frozen revision at project resolution/rational frame rate; editing may continue.
Output is H.264/AAC stereo 48 kHz SDR BT.709 MP4. Existing destinations are preserved;
choose a new name. Progress is FFmpeg-derived. Cancel removes partial output.
Only validated output is published. Restore missing/changed sources and reduce
excessive mix levels/resource usage when an actionable validation error appears.
