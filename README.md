# ELMA Studio

A Linux-first, local-first video editor for technical documentaries.

**ELMA-004A:** Electron + React + TypeScript desktop workspace with real local media import, an asset library and versioned JSON project persistence. New, Open, Save and project settings work. Playback, timeline editing and export remain later steps.

## Linux Mint installation

Tested on Linux Mint 22.3 with Node 22.23.5, Electron 45.6.0 and FFprobe 6.1.1. Install Node through [nvm](https://github.com/nvm-sh/nvm#installing-and-updating) if needed, then run:

```bash
sudo apt update
sudo apt install -y git ffmpeg
git clone https://github.com/HamzaElmansouri-Pr/ELMA-Studio.git
cd ELMA-Studio
nvm install
nvm use
npm ci
node node_modules/electron/install.js
npm run dev
```

The explicit Electron installer downloads the pinned desktop binary if npm deferred it. Installation requires network access; project operations work offline. FFprobe is required for media import; FFmpeg is required for video/image thumbnails. Their binaries come from the system `ffmpeg` package. FFprobe availability is reported asynchronously in the inspector.

If the local GPU path is unavailable, launch with software video:

```bash
npm run dev -- --software-video
```

The development command starts Vite and Electron together; closing the window stops the dev server. Renderer changes use Vite HMR. Restart the command after changing Electron main/preload code. Native window controls, minimize/fullscreen menu actions and single-instance focus are supported. Ctrl+N, Ctrl+O and Ctrl+S invoke project operations.

## Build and verification

```bash
npm run typecheck
npm test
npm run build
npm start -- --software-video
# Requires a working desktop display, after building:
npm run test:desktop
```

`npm test` generates tiny real fixtures under a temporary directory and checks all requested media formats, metadata, duplicate handling, missing/unsupported sources, source hashes/mtime, thumbnails and save/reopen. It also checks schema validation, failed/interrupted atomic saves, stale revisions and asynchronous FFprobe detection. Desktop verification launches two real production Electron processes, creates/imports/saves through the UI, verifies duplicates, thumbnails and selected asset details, reopens after restart with one deliberately missing fixture, drags all three panel separators, checks minimum window sizing and exercises the sandboxed preload bridge. Only the test process supplies deterministic file chooser answers. Results and screenshot are ignored under `.desktop-test/`; native file-picker interaction still merits manual testing on other desktops.

## Local media library

Create or open a project, then click **Import Media** and select one or more local files. The library shows the detected type, dimensions or audio format, duration, count and availability. Select an asset to inspect its path, identity and streams, including rational frame rate, rotation and available color metadata. Importing an unchanged canonical file again does not add another asset or revision. A batch can succeed partially; failures are listed by file.

Supported detected containers are MP4/MOV/M4A, WebM/MKV, WAV, MP3 and FLAC; still images are PNG, JPEG and WebP. The file-picker extension filter is only a convenience: [FFprobe JSON output](https://ffmpeg.org/ffprobe.html) determines type and metadata, including files selected through “All files.” HDR PQ/HLG is rejected by the current SDR contract. Metadata probing is not a full-file integrity/decode scan, and a matching average/nominal frame rate does not prove CFR; VFR remains unknown or possibly variable until a later mapping step.

Sources are referenced by canonical external paths and never copied, moved or rewritten. Size and modification time identify an unchanged file; no content-hash deduplication or relinking is provided. Reopen probes each source, retains its metadata if missing/unsupported, and marks availability changes as an unsaved revision. Changed source identity requires a fresh import rather than silently replacing metadata. This step does not watch files continuously; reopen to refresh availability.

Import probes run sequentially with a 10-second timeout, bounded output and a limit of 100 selections per batch. Visible video/image rows request a single 160×90-bounded JPEG asynchronously. One thumbnail worker uses a disposable 20 MiB cache under Electron's user-data `cache/thumbnails` folder, keyed by session and asset identity. This is not a reusable render cache. Audio has a type indicator; thumbnail failure leaves metadata usable. Source metadata and locators persist; thumbnail bytes do not enter project JSON or Git.

## Projects and recovery

Create a project with a name, dimensions and rational frame rate, then choose a local `.elma.json` file when saving. Open preserves project ID, name, revision and settings. Apply settings updates the in-memory revision; Save also applies any pending settings. Unsaved changes trigger a discard confirmation on New, Open and window close. Cancelling Save keeps the project dirty.

Schema 1 now supports MediaAsset records alongside one empty timeline. Existing empty ELMA-003 projects remain compatible. Track, clip, scene and animation maps remain empty; populated editing documents, unknown fields and newer schemas are rejected without rewriting the file. Settings initially use 48 kHz stereo and SDR BT.709. Documents are limited to 4 MiB for this shell.

The main process validates all mutations and owns the revision and write queue. Saves use a flushed sibling temporary file and atomic rename, plus directory fsync. Before replacing an existing valid project, its exact previous bytes are saved as `<project-file>.bak`. Failed pre-commit writes preserve the previous file and leave changes dirty. A crash may leave an unused hidden temporary file; Open uses only the chosen project file. A backup can be opened explicitly for recovery. Stale session/revision requests and detected external changes are rejected. Cross-process writes from unrelated tools are not a supported collaboration mechanism; a final external-write race cannot be made an atomic compare-and-swap with ordinary filesystem rename. Unsaved changes do not survive process termination.

## Documentation

- [Architecture and core contracts](docs/ARCHITECTURE.md)
- [Foundation audit and licensing](docs/EDITOR_FOUNDATION_AUDIT.md)
- [Implementation roadmap](docs/ROADMAP.md)
- [Architecture decisions](docs/DECISIONS.md)
- [Preview benchmark](docs/PREVIEW_BENCHMARK.md)
- [Repository rules](AGENTS.md)

The existing FFmpeg preview benchmark harness is preserved; this shell does not integrate it yet. No accounts, cloud backend or paid APIs are required.

## Licensing status

No ELMA Studio distribution license has been selected. Upstream licenses do not automatically license ELMA's original work. Before distribution, resolve FFmpeg binary obligations and codec patents, third-party notices, asset rights, model licenses, and any embedded Remotion rights. See the foundation audit.
