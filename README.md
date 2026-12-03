# ELMA Studio

A Linux-first, local-first video editor for technical documentaries.

**ELMA-003:** runnable Electron + React + TypeScript desktop workspace with versioned JSON project persistence. New, Open, Save and project settings work. Media library, preview and timeline are empty workspace panels; media import, playback, editing and rendering are later steps.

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

The explicit Electron installer downloads the pinned desktop binary if npm deferred it. Installation requires network access; project operations work offline. FFprobe is optional for the shell and its actual availability is reported asynchronously in the inspector.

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

`npm test` checks schema validation, round trips, failed/interrupted atomic saves, stale revisions, external changes and asynchronous FFprobe detection. Desktop verification launches two real production Electron processes, creates/saves through the UI, reopens the project after restart, drags all three panel separators, checks minimum window sizing and exercises the sandboxed preload bridge. Only the test process supplies deterministic file chooser answers. Results and screenshot are ignored under `.desktop-test/`; native file-picker interaction still merits manual testing on other desktops.

## Projects and recovery

Create a project with a name, dimensions and rational frame rate, then choose a local `.elma.json` file when saving. Open preserves project ID, name, revision and settings. Apply settings updates the in-memory revision; Save also applies any pending settings. Unsaved changes trigger a discard confirmation on New, Open and window close. Cancelling Save keeps the project dirty.

Schema 1 implements the architecture's empty project document: one timeline and empty media, track, clip, scene and animation maps. Unsupported populated editing documents, unknown fields and newer schemas are rejected without rewriting the file. Settings initially use 48 kHz stereo and SDR BT.709. Documents are limited to 4 MiB for this shell.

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
