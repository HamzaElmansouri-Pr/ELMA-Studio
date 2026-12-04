# ELMA-005D — Bounded long-documentary acceptance

Assessment: **PASS** for the documented 64-clip / 180.18-second workload.

## Workload and environment

Measured on Linux Mint 22.3, Ryzen 7 PRO 4750U, 16 GiB RAM, Node 22.23.5,
Electron 45.6.0 and FFmpeg/FFprobe 6.1.1. Software video decoding; no GPU renderer.
Generated local fixtures are deliberately small: background 320×180, screen
480×270, transparent PNG 320×180 and three short stereo WAVs. This tests timeline
scale and 1080p composition, not 64 distinct high-resolution camera originals.

The project contains **64 source clip instances**, 30 visual and 34 audio, on
three video/four audio tracks, **5,400 frames / 180.18 seconds**, 1920×1080 at
30000/1001. Background cuts have source in-points, linked original sound and
12-frame gaps; six screen inserts and six rotated transparent evidence images
have independent position/scale/opacity. Narration, music and effects have gain
and five/ten-frame fades. Five documentary markers survive persistence. At the
three sampled windows all seven tracks overlap. The final window has 120 frames;
the first two have 150. No generated sources or outputs enter Git.

## Baseline before production changes

Baseline main: `8935d49812c1dcb25cc12ea27e0d85bbc96d87ca`.
The unmodified 32-input whole-project guard rejected all full-project previews
and export, even though each sampled five-second preview actually needs only
seven inputs. Validation, load and command trials still used the complete
64-clip saved project. A separate **21-clip admitted control** retained the exact
sources, positions, properties and complete duration needed by all sampled
windows. It was not a bypass of production limits.

| Measurement | Three baseline trials (milliseconds) |
|---|---|
| Schema validation | 8.76 / 3.66 / 6.06 |
| Project open and source-status checks | 592.33 / 586.73 / 578.38 |
| Revision-checked marker command | 49.23 / 30.44 / 22.78 |
| Native Electron pointer move, followed by undo | 98.75 / 59.81 / 53.34 |

Real Electron opened all 64 clips in 738.69 ms; baseline application tree peak
was 813,732 KiB RSS. Control stills at frames 30/2730/5280 took
1025.17/469.26/411.64 ms; segments took 7614.07/6702.58/5842.28 ms and cache hits
85.89/81.75/99.52 ms. These are different timeline positions, not three repeated
trials of one identical window. The first includes cold service verification;
subsequent positions reuse verified metadata. OS filesystem caches were not
flushed.

The admitted 21-input control exported all 180.18 seconds in 127.394 s
(111.567 s FFmpeg), peak harness/descendant RSS 757,868 KiB. That supported testing
bounded single-pass export before adding segmented output and new audio seams.

## Decision and implementation

Keep the existing shared compiler, filters, rational timing and one continuous
H.264/AAC export. There is no new compositor, range export or concatenation of
encoded preview files. Preview inputs already intersected the requested range;
the admission guard and renderer preflight now use that same half-open window.
Stills exclude audio inputs. Full export remains a separately bounded invocation.

| Limit | Preview | Full export |
|---|---|---|
| Enabled intersecting source clip inputs | 32 per window | 64 total |
| Combined decoded source pixels | 32 MiPixels | 32 MiPixels |
| Combined transformed canvas pixels | 24 MiPixels | 64 MiPixels |
| Project / individual transformed canvas | ≤4096 per side and ≤8 MiPixels | same |
| Filtergraph bytes | 64,000 | same |
| Worker virtual address space | 4 GiB | same |

The measured fixture sums 2,160,000 decoded source pixels and 41,984,544
transformed canvas pixels; it exceeds the historical 24 MiPixel transform sum
but fits the new export budget. These are workload weights, not memory bytes.

The transform calculation retains the larger of project/preview geometry, so
upscaled previews cannot evade it. Each clip input counts separately, including
linked A/V; no deduplication claim is made. Heavy 4K or dense-cut windows can
still fail explicitly. A 65-input export is rejected; valid project data remains
editable and savable. Existing 24-hour export timeout, preview deadlines,
256 MiB maximum allocation, filter/encoder thread limits, cache quota/cleanup,
source fingerprints, pre-encoder -1 dBFS audio ceiling, revision checks, frozen
snapshots and atomic no-overwrite publication remain in force.

The first 64-input trial hit the **unchanged 4 GiB virtual-address cap** during
decoder thread creation: sampled peak 4,155,484 KiB virtual but only 105,968 KiB
resident, with 48 threads. Available process/thread quotas ruled out a measured
PID ceiling. The focused correction sets `MALLOC_ARENA_MAX=2` only in the FFmpeg
worker environment, bounding glibc arena reservation; the same workload then
completed below the address cap. [GNU libc's allocator documentation](https://sourceware.org/glibc/manual/latest/html_node/Memory-Allocation-Tunables.html)
describes the arena count limit. This can trade allocator contention for bounded
address reservation; portability to other allocators/operating systems is not
claimed.

## Decoded correctness

The complete Node-service export contains exactly 5,400 H.264 frames,
1920×1080, 30000/1001, BT.709 SDR, stereo AAC 48 kHz, 180.18 s, 73,584,552 bytes.
Every decoded frame timestamp equals `n*1001` in the MP4 1/30000 clock. At all
visual cut/layer starts and ends, frames immediately before/at/after the boundary
plus the three benchmark positions were decoded and compared to exact paused
previews: **162 frames**, maximum mean RGB absolute error **3.13590/255** after
320×180 comparison scaling (predeclared tolerance 4). Lossy 1080p export and 720p
preview are not claimed bit-identical. All interior pixels of all 5,400 frames
were not exhaustively compared; all frame timestamps and all cut-adjacent content
were checked.

An independent sample-domain oracle decodes the real short source streams,
applies clip placement/in-points/gain/linear fades, and sums all four tracks.
All **8,648,640 expected stereo sample positions** were compared to decoded export:
error/expected energy **0.00002110**; best offset **zero samples** at all **48**
internal audio boundaries. Decoded AAC has **64 terminal padding samples**;
there are no separately encoded internal segments. This is objective PCM/timing
evidence, not a subjective listening claim.

## Reproduce

Use the README's Linux installation requirements and `npm ci`, then:

```sh
npm run build
npm run test:long-documentary -- generate
npm run test:long-documentary -- acceptance
npm run test:long-documentary -- full-export
npm run test:long-documentary-verify
npm run test:long-documentary-safety
npm run test:long-documentary-desktop
```

Generated fixtures, JSON reports, native screenshots and MP4s are under
`.desktop-test/long-documentary/` (ignored). `generate` replaces only this
benchmark's named fixtures/project; export benchmark modes replace only their
own named output. The production Export action never silently overwrites.
Run measurements sequentially without other render jobs. `baseline` is the
historical admitted-control mode; it does not recreate the old guard on new code.

## Production performance and safety

Three repeated trials per preview position, each with a new service/cache;
filesystem caches remain warm. Beginning stills include tool/metadata/hash
verification, while middle/end reuse it within that trial. Values are median
[min–max], milliseconds; cache hits include completed-file validation.

| Frame | Uncached still | Uncached segment | Cached segment |
|---|---|---|---|
| 30 (150-frame segment) | 722.70 [715.08–1011.27] | 6968.17 [6905.94–8985.58] | 111.79 [101.77–130.40] |
| 2730 (150 frames) | 457.24 [452.76–462.26] | 6648.78 [6501.49–6669.31] | 100.27 [98.64–110.25] |
| 5280 (120 frames) | 421.58 [401.61–430.38] | 5924.87 [5899.91–5993.33] | 96.00 [86.70–101.00] |

Peak preview harness/descendant RSS was 250,432 KiB. Preview graphs were
4,499/4,499/4,522 bytes with seven inputs; generation took 6.71–11.34 ms.
The full export graph is 36,575 bytes with 64 inputs, compiled in 6.18 ms.
Three full-project validation trials were 17.62/4.42/5.13 ms; opens were
636.98/585.10/565.17 ms; representative marker edits were 47.64/29.53/20.64 ms.
Independent six-file verification trials measured hashing 97.49/81.98/89.80 ms
and probing 619.36/575.52/553.10 ms. These are subprocess-inclusive warm-filesystem
costs, not additive attribution of an in-service request.

The full 64-input export took **379.019 s wall / 354.374 s FFmpeg**:
**0.475× realtime**, 2.10× video duration. Peak harness/process-tree RSS was
**1,260,900 KiB (1.20 GiB)**; worker RSS **1,160,008 KiB (1.11 GiB)** and virtual
size **2,554,236 KiB (2.44 GiB)**, sampled at 100 ms with startup at 5 ms.
One complete service export is measured here, not a three-run export median.
This is a feasibility extension, not a latency improvement against the smaller
21-input control. No unrelated five-second target is claimed.

A 64-input export was cancelled after actual progress. Cancellation settled in
864.54 ms, removed its normal partial output, and preserved a destination created
by another writer during rendering. A subsequent export to that existing path
failed without modification. Every fixture's SHA-256 remained unchanged. Normal
cancellation is tested; cleanup after power loss/SIGKILL is not guaranteed.

## Verification scope and remaining limits

TypeScript and the production build passed. The focused command below passed
**46/46 tests**, including legacy short-project preview/export, source timestamps,
VFR, A/V synchronization, cancellation/stale preview rejection, headroom failure,
source mutation, no-overwrite races, frozen snapshots, history, markers and
backward-compatible save/reopen:

```sh
node --experimental-strip-types --test --test-concurrency=1 \
  tests/long-documentary.test.ts tests/preview.test.ts tests/export.test.ts \
  tests/multitrack-render.test.ts tests/timeline.test.ts tests/relink-markers.test.ts
```

The production schema and editing semantics are unchanged. Existing empty and
short projects remain compatible; new limits reject renders without rewriting
projects. Preview remains completed-segment playback with rendering pauses at
boundaries, not seamless full-documentary realtime playback. The existing cache
quota is 256 MiB / 128 entries; no new persistent source or proxy cache is added.
RSS is a sum over the process tree, potentially counting shared pages more than
once, and sampled peaks may miss short transients. The per-worker address cap
is not an aggregate application RSS guarantee. Only this generated 64-clip,
three-minute 1080p workload and the named shorter regressions are accepted; five
minutes, larger clip counts, many unique high-resolution originals and other
operating systems are not claimed tested. The smallest next scalability step
for workloads above these bounds is a separately evidenced bounded-range design
with continuous PCM/audio and exact frame seams, rather than further cap raises.

## Real Electron documentary acceptance

Electron 45.6.0 reopened all 64 clips, six assets and five markers without data
loss. Three native CDP pointer moves of a linked A/V pair, each undone through
the UI, took **81.75 / 57.59 / 32.19 ms**. Open took **615.95 ms**. A 120-interval
idle renderer RAF sample had median/p95 **16.7 ms**, maximum **16.8 ms**; this is
UI scheduling evidence, not guaranteed physical display presentation or an
under-export interaction benchmark. Save/reopen preserved the complete edit;
marker navigation produced real paused previews at frames 0, 2160 and 4320.

The native Export action then rendered frozen revision 7 through the normal
IPC/service, in **395.566 s wall / 369.156 s FFmpeg**, **0.455× realtime**. Peak
application process-tree RSS including render worker was **1,993,772 KiB
(1.90 GiB)**. Its MP4 has the same metadata and is **byte-identical** to the
service export that passed all decoded checks: SHA-256
`50084ad7e3a042a7ca7450caaf3cea88cd942319597db53f156bf49f4464e51f`. The two complete
end-to-end exports took 379.019–395.566 s; these are different host contexts,
not three repeat trials. Screenshot: `.desktop-test/long-documentary/ui-acceptance.png`.
Reports: `ui-acceptance.json`, `electron-export.json`, `verification.json`,
`acceptance.json`, `safety.json` in that same ignored directory.

Legacy real Electron `npm run test:multirender-desktop` passed both create and
reopen phases. Each preview decoded its expected 150 + 11 frames with zero
reported drops, no waiting/stall/error after playback began, decoded audio and
Electron audible activity. Each exported MP4 replay decoded all 181 frames,
zero drops and audible audio. Create segment generation was 4737.13 / 556.76 ms;
reopen cache hits were 441.77 / 100.78 ms. Observed segment-boundary pauses were
598.30 / 150.60 ms, respectively. These counters do not guarantee physical
display presentation. The existing regression assertions were not relaxed.

All acceptance gates passed for the stated workload. There are no known blocking
issues for this bounded acceptance; the resource/portability/playback limitations
above remain explicit. No ELMA-005E or future editing features are implemented.
