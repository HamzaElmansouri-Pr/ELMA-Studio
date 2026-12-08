# Linux Mint release candidate

Version: 1.0.0-rc.1, x86-64. Packaged GUI acceptance passed on 2026-12-08; see
[Packaged acceptance](#packaged-acceptance).

## Host requirements and first run

The AppImage bundles Electron and the application, **not** FFmpeg or system fonts.
On Linux Mint 22.x:

```bash
sudo apt update
sudo apt install -y ffmpeg util-linux coreutils fonts-dejavu-core libfuse2t64
chmod +x ELMA-Studio-1.0.0-rc.1-x86_64.AppImage
./ELMA-Studio-1.0.0-rc.1-x86_64.AppImage --software-video
```

Mint 21 uses `libfuse2` instead of `libfuse2t64`. If FUSE is unavailable, extract
without mounting and launch the extracted application:

```bash
./ELMA-Studio-1.0.0-rc.1-x86_64.AppImage --appimage-extract
./squashfs-root/AppRun --software-video
```

Run as a regular user with a desktop session. The packaged desktop entry runs
`AppRun %U` without `--no-sandbox`; the bundled AppRun launcher adds that flag only
when the host cannot create unprivileged user namespaces. Do not disable Chromium's
sandbox as an installation workaround. The window class is `elma-studio`, matching
the installed `.desktop` entry. Software video is available when GPU decoding is
unusable.

Required host tools: ffmpeg/ffprobe, sha256sum and prlimit. The tested FFmpeg build
is 6.1.1 with libx264, AAC, drawtext, geq, rotate, overlay and audio mixing filters.
ELMA reports unavailable encoders/tools during operations. This is not a portable
standalone media toolchain. Font files are the DejaVu sans/serif/mono faces under
`/usr/share/fonts/truetype/dejavu`. Missing fonts cause an explicit render error.

Projects/media stay where chosen. Electron userData and bounded preview/thumbnail
caches are under the user's XDG configuration location, outside the AppImage.
Never install source footage or project JSON into the application directory.

## Reproducible build

```bash
nvm install
nvm use
npm ci
node node_modules/electron/install.js
npm run build:appimage -- --x64 --publish never
```

Output is `dist-appimage/ELMA-Studio-1.0.0-rc.1-x86_64.AppImage`. The lockfile pins npm
packages. Electron/tool downloads require network on an uncached installation.
To use the already installed Electron binary without downloading it again:

```bash
npm run build
node node_modules/electron-builder/cli.js --linux AppImage --x64 --publish never -c.electronDist=node_modules/electron/dist
```

This documents a reproducible procedure, not a byte-identical-build guarantee.
Generated packages, caches, test media and outputs are ignored by Git.

## Packaged acceptance

`scripts/release-acceptance/packaged-smoke.mjs` launches the built AppImage and attaches
over the Chrome DevTools Protocol. The other acceptance drivers replace the Electron main
process, which a sealed AppImage does not allow, so this one drives the running window.

Result on 2026-12-08, artifact `ELMA-Studio-1.0.0-rc.1-x86_64.AppImage`:

- Renderer loaded from `file://…/renderer/index.html`, so no development server is involved.
- Project creation through the real dialog form.
- Opening Maps, Animate, Photos and Voice left exactly one studio panel mounted.
- Engine status reported without an error banner: `mapcast`, `manim` and `historical`
  available, `voxcpm2` unavailable.
- Window close exited the process naturally with code 0 and no signal; forced termination
  would have been reported as a failure.

Import, timeline editing, save, reopen and export are covered by the unpackaged desktop
smokes (`npm run test:desktop`, `npm run test:export-desktop`), which exercise the same
bundled code. They cannot run against the AppImage because import and export open native
file dialogs that cannot be stubbed from outside the packaged process.

## Optional engines

An unavailable engine never blocks startup. Each studio reports its own status and the
editor stays usable without any of them.

| Engine | Requirement | Packaged status |
| --- | --- | --- |
| Historical Photo Studio | FFmpeg only | available |
| Geographic Studio | pinned `mapcast` 0.1.1 | available when installed |
| Animation Studio | Manim venv plus the bundled `render.py` | available when installed |
| Voice Studio | VoxCPM2 weights | unavailable unless installed |

The Manim templates ship as an unpacked resource at `resources/animation/`, because the
renderer bundle lives inside `app.asar` and Python cannot read from it. No model weights
are packaged.

## Known limitations

- Voice Studio needs a separate VoxCPM2 installation and roughly 4.6 GB of weights; it is
  not bundled and ELMA never downloads it.
- Arabic and Moroccan Darija text rendering is unverified for the Manim templates.
- Mapcast scenes that need online map tiles require network access; ELMA does not fetch
  them silently.
- The AppImage bundles Electron and the application only, not FFmpeg or fonts.
- Export cancellation is not covered by an automated packaged test.

## Notices

Application code has no public open-source license grant in this repository;
package metadata is `UNLICENSED`. Bundled React, ReactDOM, Scheduler and Zod MIT
notices are in `resources/THIRD_PARTY_NOTICES.txt`. Electron LICENSE and Chromium
third-party notices remain in the packaged application. Host FFmpeg and fonts
retain their distribution-provided licenses; no FFmpeg binary is bundled here.
