# Geographic Studio

The Geographic Studio renders cinematic map scenes locally with
[mapcast](https://github.com/21prnv/mapcast) and imports the result as an ordinary ELMA
asset. It reuses the generation queue, provenance and media-library path built for the
Voice Studio; nothing about the editor, timeline or export changes.

## Pinned upstream

| Item | Value |
| --- | --- |
| Package | `mapcast` |
| Version | `0.1.1` |
| Licence | MIT |
| Integrity | `sha1-03f8ca1ddfa2d3aea9ab3bc8b3327cfaef8f88a3` |
| Node | `>=20` |
| Runtime deps | `playwright`, `polylabel`, `@modelcontextprotocol/sdk` |

The adapter never runs `npx mapcast@latest`. A moving package would make a saved recipe
unreproducible and could change the scene schema under an existing project, so detection
accepts only an install that reports exactly `0.1.1`.

## Installation

mapcast is not installed by ELMA and is not downloaded automatically. To enable the
studio, install the pinned release into the ELMA data directory:

```bash
mkdir -p ~/.local/share/elma/engines/mapcast
cd ~/.local/share/elma/engines/mapcast
npm init -y
npm install mapcast@0.1.1 --save-exact
npx playwright install chromium
```

Then point ELMA at it, or rely on the default path:

```bash
export ELMA_MAPCAST_BIN=~/.local/share/elma/engines/mapcast/node_modules/.bin/mapcast
```

`npx playwright install chromium` downloads a Chromium build, and the first render
downloads Natural Earth borders, NASA Blue Marble tiles and Sentinel-2 imagery. Both are
large network operations and are deliberately left to the operator.

## Network dependence

This is the one engine that is not offline. mapcast fetches map data and satellite tiles
on first use and caches them. Every render is therefore recorded with
`requiresNetwork: true` in its provenance, and the studio never claims a scene was produced
from local data alone.

## Scene model

`src/shared/geographic.ts` mirrors the pinned scene schema for the subset the studio
exposes. Values are validated before they reach the engine, so an unsupported camera,
basemap or aspect fails in ELMA rather than inside Chromium.

Supported controls: highlights (country, style, colour, label, capital or city), data maps
with a legend, aspect `16:9` / `9:16` / `1:1` / `4:5`, duration, FPS, basemap
(`satellite`, `paper`, `bluemarble`, `sentinel`), camera (`push-in`, `zoom-in`, `static`,
`fly`, `globe`), point of view, colour grade, vignette, blur and neighbour borders.

Presets: cinematic globe reveal, historical paper map, country comparison, geographic
statistics.

## Preview and render

`Preview still` renders a single PNG at `--at 0`, which costs one frame instead of a full
video. `Render MP4` renders the whole scene. Both go through the same bounded queue, so
only one heavy job runs at a time and either can be cancelled.

Output is published atomically and never overwrites. The adapter validates the file with
`ffprobe` before publication, records width, height, frame count, FPS and duration, and
hashes the result.

## Attribution and accuracy

mapcast prints a required credit line after every render; the adapter keeps it in the
asset's provenance and the studio displays it. Sentinel-2 imagery is CC BY 4.0 and must be
credited wherever the video is published.

The studio does not invent borders, distances or routes. Borders come from Natural Earth
through mapcast, and the `pov` control selects whose official view of a disputed boundary
is drawn. Scenes that illustrate a historical or proposed situation should be labelled as
illustrative in the edit; the studio does not add that label automatically.

## Limits

- One heavy job at a time, shared with the Voice Studio.
- 512 MiB output cap, 10 minute render timeout.
- Scene duration is capped at 120 s by the upstream schema.
- Rendering needs Chromium and network access for map data.
- No GPU path; mapcast renders in headless Chromium on the CPU.
