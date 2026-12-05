# Continuous bounded timeline playback

Status: **PARTIAL — draft for independent review.** Short playback continuity and sample-domain audio checks passed, but final-policy long foreground presentation is unverified. The user chose to finish with that check unverified after the desktop repeatedly minimized the test window. Production baseline is main
`7b440072b0871bddf67ed20b4aa2ce4a62a0fd2b`. PR #4 remains open at
`ffc96789e49a3aad11f5426d1ecb893b4a149237`; its production sources are identical
to main. This feature is deliberately stacked on its test/evidence branch,
`test/documentary-release-acceptance`, not silently merged into main. Its test
repairs and documentary generator are an explicit dependency, excluded from this
feature's diff against that branch. Both PRs require independent review.
Unrelated local AppImage packaging changes are preserved and excluded.

## Cause and baseline

Previously: paused still → request one five-second MP4 → mount a new video →
loadeddata/play → timeupdate → ended → clear result/unmount → request next MP4.
No next-segment work occurred before ended. Even a hit repeated source identity
checks, ffprobe validation, IPC, element creation, loading and decoder startup.
Cold rendering was also entirely on the boundary path. Zero reported dropped
frames inside each element did not account for the wall-clock hole between them.

Focused reproduction used the existing saved 150-second documentary, native
Electron open/seek and playback, including the 14.5–15-second trim/gap, camera
cuts, Remotion at 20 seconds and the rotated/scaled layered overlay at 40 seconds.
Narration/music continue through visual cuts/gaps. Ordinary footage is 25 fps,
overlay 24 fps, and the project/Remotion are 30 fps. Originals were not modified.

On Linux Mint 22.3 / Ryzen 7 PRO 4750U / 16 GiB, Node 22.23.5,
Electron 45.6.0 software video and FFmpeg 6.1.1:

- Cold boundaries: 6,548.2 and 13,065.9 ms. Request totals 6,494.2/13,015.4 ms,
  including rendering 6,474.6/12,873.1 ms. Loading/switching adds about 50 ms.
- Two cached repeats: 181.2/171.4 and 172.7/163.4 ms (median 172.05 ms).
  Request totals 119.5–127.9 ms dominate the remainder. No decoded frame drops.
- These are the same saved fixture and host, not a comparison between different
  editors or a claim that the older 855/203 ms figures are worst-case bounds.

The cached defect is primarily late request/element/decoder replacement, not
FFmpeg throughput. Cold throughput is a separate remaining limitation. No cold
compositor optimization was undertaken.

## Design and rejected experiments

One persistent video element plays a single MSE SourceBuffer timeline. The
existing shared compiler still determines every composed picture and mixed
sample. A preview-only transport adapter packages the same output as fragmented
H.264/FLAC MP4. Existing stills, H.264/AAC file previews and final exports remain
unchanged; no new dependency, schema, compositor or rendering framework.

The isolated AAC fragmented-MP4 experiment did play without waiting, but repeated
edit-list/priming handling displaced captured audio by 400 additional samples
per 5.005-second append. A variant without edit lists did not fix this. It was
rejected rather than masking drift with the dropped-frame counter. Independent
video elements were rejected because decoder switching retains independent
clocks and an audio restart at every boundary.

Lossless FLAC eliminates AAC priming. Chromium's short final FLAC-block decode
produced corrupt tail samples in the initial experiment. Complete 4,608-sample
blocks, padded with silence *after* the shared mixed audio, and an exact MSE
append window removed this artifact. An isolated repeated 5.005-second test
matched decoded source audio with error energy about 1.6e-8, without accumulating
displacement. The transport retains the shared pre-encoder headroom check;
padding lies outside the timeline and is discarded by the append window.
This is supported local Electron evidence, not a portable browser claim.

Two prepared startup segments still underrran by about 609 ms when the third
layered segment took longer than the available ten-second buffer. The measured
correction prepares three segments (at most 15 seconds) before starting. This
moves necessary startup work into an explicit preparation state and does not
claim instant playback. After start, one serial worker prepares the next segment
when less than twenty seconds remain. There is no full-timeline background queue.

## State machine and safety

Paused → preparing → playing/preparing-next → ended. Pausing or seeking disposes
the old source, cancels requests/fetches/frame callbacks, detaches the media,
revokes its blob URL and returns to an exact still. Revision/session changes do
this before paint; a new keyed element cannot display the previous snapshot.
Late asynchronous results cannot append to a disposed player. Relink/refresh
uses the same revision invalidation; there is no alternate media-identity path.

An unavailable future segment produces an explicit failed state. A genuine
buffer exhaustion produces a visible buffering/underrun state; Chromium's shared
A/V media clock waits instead of an independent UI timer advancing over frozen
pictures. Frame callbacks map presented media timestamps to project frames;
pausing maps the shared media clock to the exact paused-frame request. End of
timeline terminates the source. Missing/changed sources and admission failures
remain errors, including for speculative preparation.

At most one running preview request/FFmpeg worker and one fetch/append. Retention
is bounded to at most six segment durations (30 s at 30 fps; 30.03 s at 30000/1001),
independent of documentary length. Appends are at most 64 MiB, with a bounded
protocol response. Old coded buffers are removed before appending. Disposal
releases the entire SourceBuffer. The existing 256 MiB/128-file disk cache and
four publication tokens remain bounded. Window admission remains 32 inputs,
export 64 inputs; source/transform pixel limits, 64 kB graph (including transport
padding), audio headroom, source verification, worker timeout, allocator controls
and 4 GiB per-worker address cap are unchanged. Export concurrency policy is
unchanged; speculative preview work does not multiply workers.

## Measured initial candidate results (before final lookahead correction)

Three 25-second native playback trials (start positions 10, 35, 10 seconds):

| Metric | Cold/mixed trial 1 | Cold/mixed trial 2 | Cached repeat |
| --- | ---: | ---: | ---: |
| Startup preparation | 20,540.6 ms | 15,457.9 ms | 798.5 ms |
| Reported drops | 0 | 0 | 0 |
| Waiting/stalls after playing | 0 | 0 | 0 |
| Boundary callback intervals | 33.3 ms | 33.3–50.0 ms | 33.3 ms |
| Full captured mix / AAC reference error energy | 0.00007114 | 0.00009812 | 0.00007114 |

All twelve boundaries had consecutive 30-fps media timestamps. Added wall-clock
boundary time was at most 16.7 ms, within one 33.33 ms frame interval. There was
one element per trial, not a hidden switch to another player. Peak process-tree
RSS including worker and capture instrumentation was 1,094,632 KiB (1.04 GiB).
The source buffers retained at most 15 seconds in these traces; the initial policy bound was four segment durations; the final policy is six, pending foreground measurement. The first trial's Remotion segment alone took
10.18 seconds to render; cached readiness does not make cold throughput faster.

Captured WebAudio samples before the output device were compared with the
accepted full documentary export, allowing 0.005 normalized error for AAC loss.
All twelve checked ±50 ms boundary windows had zero best-fit sample lag and no
zero-sample gaps; the full 25-second comparisons catch replay or drift beyond
those windows. Existing linked audio remains one explicit mixed clip stream.
This does not verify physical speakers, and requestVideoFrameCallback reports
compositor submission rather than guaranteed physical display presentation.
One non-boundary interval in the first mixed/cold trial added 49.97 ms (83.3 ms callback interval, 66.5 ms expected-display interval), despite zero reported drops and no waiting event. This is an observed scheduling/presentation hitch, not a segment switch; the cached repeat stayed within one extra frame interval. Zero drops alone do not establish uniformly smooth presentation.

Initial preload-to-play callbacks are excluded from playback boundary latency;
they can be separated by the deliberate startup preparation interval.

## Verification and reproduction

The fixture is an explicit test dependency from PR #4; this feature does not
redistribute private Remotion renders. Follow its documentary report to generate
the deterministic project and accepted MP4, or supply equivalent saved fixture
paths. Do not use a personal project for controlled mutation tests.

```sh
# Select Node 22.23.5 and install dependencies using README first.
npm run build
ELMA_PLAYBACK_PROJECT=/absolute/path/to/documentary.json npm run test:seamless-playback
ELMA_PLAYBACK_REFERENCE=/absolute/path/to/accepted-documentary.mp4 npm run test:seamless-verify
ELMA_PLAYBACK_PROJECT=/absolute/path/to/documentary.json npm run test:seamless-controls
npm run test:release-regressions
```

Generated audio, media, cache, screenshots and detailed traces stay in ignored
`.desktop-test/seamless/`. The committed evidence contains sanitized numeric
traces, not private paths/media. A cold run requires clearing only the harness's
`after-profile/cache/previews` directory; never delete a user's application cache.

The final scheduler policy has not completed a valid foreground performance run. The results above describe the explicitly identified earlier candidate, not a final-policy PASS.

## Regression evidence available before final playback run

The complete 16-stage regression command passed: editor/domain tests, original
spike tests, typecheck/build, desktop shell, preview, export, multi-track editing,
three-layer/four-audio rendering, relinking/markers, Remotion refresh, long fixture,
window-scoped preview, cancellation/source safety, 64-input Electron export and
independent decoded export verification. A subsequent unit run passed 83 tests
with no skips. Four focused player lifecycle tests passed independently.

The 64-input output contains 5,400 H.264 frames at 30000/1001, 1920×1080,
180.18 seconds, AAC stereo. Render time was 367.71 seconds; total export time
395.67 seconds and peak process-tree RSS 1,947,300 KiB. Its SHA-256 is
`50084ad7e3a042a7ca7450caaf3cea88cd942319597db53f156bf49f4464e51f`:
byte-identical to the accepted baseline output. Independent checks covered 162
pixel samples and 48 audio boundaries. Cancellation took 827.19 ms and removed
partials; the destination and source identity checks passed.

Final-build preview create/reopen passed with 161 decoded frames, zero drops and
at most 0.04 ms extra boundary time. One final multi-render reopen rerun timed out
in its separate exported-MP4 playback window, after successful timeline preview
and export. This remains a recorded failure pending rerun/diagnosis, not a PASS.

Native Electron controls passed five rapid prepare/pause cycles, seeking while
preparing, and a revision-checked opacity edit during active playback. The old
video was paused/detached and its blob revoked. Undo restored the entire original
timeline; the saved project file was not changed by the control harness.

## Full-duration investigation

The first full cold run exposed real buffer exhaustion at timeline 20, 40, 45,
100 and 105 seconds (approximately 0.41, 2.68, 1.92, 1.84 and 3.06 seconds).
Render bursts reached 10.22/11.00 seconds; pairs of layered segments consumed
the previous ten-second steady buffer. The focused correction increases steady
lookahead from two to three segment durations, retaining one serial worker.
The retention policy becomes five segment durations (25 seconds at 30 fps;
25.025 seconds at 30000/1001). Startup remains three segments. This is bounded
preparation, not a faster FFmpeg compositor.

That run is **not foreground presentation acceptance**: callbacks stopped at
90.8 seconds, while audio continued to 150 seconds; 35 drops were reported and
the decoded counter was 3,000. Subsequent X11 inspection showed a maximized,
focused Brave window above Electron. Background suppression is therefore a
specific measurement confounder, not proof that every missing callback was an
output-frame loss. The raw failure is retained. The measurement harness now
keeps its own test window above other windows and records visibility changes;
production window behavior is unchanged. Frame/drop and wall-clock assertions
remain strict. A new foreground run must pass before claiming long playback.


## Final policy, verification gaps and assessment

The fifteen-second steady-lookahead run reduced five underruns to one at 105 s,
lasting 1,341.5 ms. Its consecutive expensive segments took 11,073 and 8,034 ms;
that approximately nineteen-second burst justifies the final twenty-second
steady lookahead. Startup stays at three segments. Final retention is bounded to
six segment durations: 30 s at 30 fps / 30.03 s at 30000/1001. Concurrency remains
one. The final policy is implemented and lifecycle-tested, **not performance
accepted**; no final-policy peak RSS, cold-boundary, or full-length audio-parity
result is claimed.

A further fifteen-second-policy foreground attempt recorded visibility changing
to hidden at 3,913.8 ms, before playback. It reported zero frame callbacks and
29 drops. X11 WM_STATE was Iconic (minimized), despite the above-window flag.
This is an invalid foreground measurement, not a zero-frame playback conclusion.
The final-policy full-length attempt was stopped after the same environment
problem. A small isolated headless Electron capability check decoded the MP4
but also had no presentation callbacks; it was rejected as a substitute for
foreground acceptance. The user explicitly requested finishing with long
presentation unverified. No visibility assertions were removed to obtain PASS.

Final checks after the scheduler correction:

- Typecheck and production build: passed.
- Player lifecycle tests: **4/4**, including exactly three segments before play,
  bounded four-segment steady preparation at a stationary clock and one request
  at a time, even on a million-frame timeline.
- Preview tests: **10/10**, no skips. Includes actual MSE/file decoded-picture
  equality, rational timing, VFR/source clocks, cache/source safety, audio offset,
  and cancellation after a real partial FFmpeg output appears; no partial remains.
- Earlier full unit run: **83/83**, no skips. Earlier full regression: **16/16**.
- Real rapid pause/seek/edit/undo controls passed before the final lookahead-only
  adjustment; they were not rerun on the final policy.
- Export compositor, export service, render worker, admission, commands and
  persistence are byte-identical to accepted main. The earlier 64-input output
  is byte-identical to the accepted export, as recorded above.
- Final multi-render reopen export-playback timeout remains unresolved; its
  earlier complete regression passed. The harness now records timeout state
  and keeps its replay window in front, but this correction was not rerun.
- The updated 150-second release UI driver was not rerun end-to-end; its previous
  one-segment-ended condition was incompatible with a continuous player. It now
  requires every one of the first 150 frame timestamps, audio activity and zero
  drops, rather than substituting a claimed segment completion.

**PARTIAL:** the demonstrated short/cached boundary improvement is useful, but
long foreground presentation, final-policy performance/memory, final full-length
sample comparison, and final Electron reruns remain acceptance blockers. Cold
render throughput is still workload-dependent. Startup can be slow; a workload
whose sustained render time exceeds playback time will eventually underrun any
finite buffer. No freeze is hidden behind an advancing UI clock. There was also
a measured non-boundary hitch in the initial candidate; no uniformly perfect
presentation or physical monitor/speaker guarantee is made.

The original cold/cached profiling was performed on the same fixture/host, with
some small transport experiments overlapping parts of initial profiling. A
quiescent matched rerun was not completed. Do not interpret the cold timings as
a controlled FFmpeg speedup or universal performance bound.

## Changed files and review scope

- `src/domain/playback-transport.ts`: lossless fragmented transport adapter only.
- `src/main/preview.ts`, `src/shared/preview.ts`: typed transport selection,
  validation, separate cache identity and bounded payload.
- `src/renderer/playback.ts`, `src/renderer/preview.tsx`, `index.html`: single
  buffered A/V clock, revision/seek disposal, explicit states and blob media CSP.
- `tests/playback.test.ts`, `tests/preview.test.ts`: lifecycle, transport parity,
  worker cancellation and source-safety checks.
- `scripts/seamless-*`: bounded PCM/visibility/timestamp diagnostics, verification
  and native control checks. Existing preview/multi-render/documentary drivers
  measure one continuous element instead of waiting for old element replacement.
- `package.json`: four test commands, no dependency changes. README, ADR evidence,
  this report and sanitized [numeric evidence](evidence/seamless-playback.json).

For a valid full-length rerun, keep Electron visible for the entire check:

```sh
ELMA_PLAYBACK_MODE=acceptance ELMA_PLAYBACK_SECONDS=150 ELMA_PLAYBACK_POSITIONS='[0]' npm run test:seamless-playback
ELMA_PLAYBACK_MODE=acceptance ELMA_PLAYBACK_SECONDS=150 ELMA_PLAYBACK_REFERENCE=/absolute/path/to/accepted-documentary.mp4 npm run test:seamless-verify
npm run test:seamless-controls
npm run test:multirender-desktop
npm run test:release-desktop
npm run test:release-verify
```

The verifier rejects hidden-page traces, any reported drop or in-playback wait,
non-consecutive boundary timestamps, more than one extra boundary frame interval,
unbounded retention, audio gaps/drift and mix mismatch. Its checks are for this
150-second, 30-fps deterministic fixture, not arbitrary project formats. The
PCM capture queue is limited to eight 4,096-sample blocks, drained to disk every
250 ms; overflow invalidates measurement. It does not accumulate all PCM in RAM.
Do not clear another application's cache or overwrite a personal project.

The PR remains a draft, stacked on PR #4. Do not merge until the outstanding
foreground and regression acceptance has been completed and independently reviewed.

## Operator follow-up: no GUI acceptance (2026-12-05)

Starting commit: `a4a6bf071cb6aa03af7fcb1ec79b0fccc76af12b`. Status remains
**PARTIAL**. The operator now excludes Electron/Chromium/Playwright launches,
long-documentary acceptance, 64-input stress and full export. Previously passed
checks are reused when their relevant implementation has not changed.

### Export-replay timeout investigation

The saved failure log reaches `Export playback timeout` in the separate MP4
replay window, after successful timeline preview and successful export. It has
no replay-window visibility, event timestamps, buffer ranges or media state at
the failure. The outer screenshot captures the editor, not the replay window.
The other run's minimized-window evidence is a plausible confounder, **not a
proven cause of this particular timeout**.

Offline inspection of the existing failure artifact (no new render/export):

- MP4: 1,312,169 bytes; H.264, 1280×720, 30000/1001; metadata reports 181 frames
  and video duration 6.039367 s.
- AAC stereo, 48 kHz, duration 6.037000 s. Stream-duration difference 2.367 ms
  is less than one output frame; it does not prove perceived synchronization.
- Full six-second video/audio decode using installed FFmpeg with `-xerror` and
  null output completed successfully with empty error output. This establishes
  FFmpeg decodability, not Chromium replay completion or physical presentation.

The existing timeout and all completion/drop/audio/stall assertions remain
unchanged. On a future permitted timeout, the harness now saves a dedicated JSON
snapshot and replay-window screenshot: native visible/minimized/focused state,
visibility history, timestamped media events, current time/duration, ready and
network states, paused/seeking/ended state, buffered intervals, decode/drop
counters and media error. This diagnostic path has been syntax-checked but has
not been executed in Electron under the new policy. No timeout fix is claimed.

### Static safety review (not runtime acceptance)

- Cancellation: disposal aborts fetch and buffer waits, cancels IPC/frame callback
  and timer, detaches the video and revokes its blob. Async continuations check
  disposal before fetch/append/start. A completed SourceBuffer is released by
  media detachment/load even after endOfStream.
- Revisions: renderer sequence/session/revision checks combine with main-process
  revision checks before publication and protocol token resolution. Revision
  changes dispose playback before paint; no alternate source-validation path.
- Bounds: one serial request/fetch/append; refill below four segment durations
  can append one more, making at most five ahead plus one behind (six retained).
  The misleading four-ready-segments comment was corrected; behavior did not
  change. Each transport is capped at 64 MiB and existing disk/worker/input
  limits remain. No array of decoded frames or whole-documentary PCM is owned
  by production playback. Actual browser allocation/GC and peak RSS remain
  unverified on the final policy.
- Audio: transport still uses the shared finite composition and exact global
  rational sample boundaries, pads complete FLAC blocks and clips padding with
  appendWindow. No extra linked-audio mixing path was introduced. Existing
  sample comparisons remain historical evidence, not a new full-length result.

### Checks and deliberate skips

Passed this follow-up: bounded offline inspection/decode of the existing
six-second timeout artifact, Node syntax checks for the modified driver and its
embedded diagnostic JavaScript, documentation link validation and Git whitespace
checks. No newly run check failed. The original replay timeout is still unresolved.

Production behavior, cache, cancellation and audio implementation are unchanged;
therefore the already passed typecheck/build, 4 lifecycle tests, 10 preview tests,
83-test unit run and 16-stage regression were **not rerun**. No new performance
or GUI acceptance is inferred from those results. Electron launches, Chromium/
Playwright, documentary acceptance, 64-input stress and full exports were all
skipped per operator policy. PR #5 stays draft and unmerged, with the earlier
foreground/frame/audio/memory acceptance gaps explicitly open. No next milestone
was started.
