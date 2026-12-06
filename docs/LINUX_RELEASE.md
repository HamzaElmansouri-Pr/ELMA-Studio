# Linux Mint release candidate

Version: 1.0.0-rc.1, x86-64. GUI release acceptance is pending.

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

## Notices

Application code has no public open-source license grant in this repository;
package metadata is `UNLICENSED`. Bundled React, ReactDOM, Scheduler and Zod MIT
notices are in `resources/THIRD_PARTY_NOTICES.txt`. Electron LICENSE and Chromium
third-party notices remain in the packaged application. Host FFmpeg and fonts
retain their distribution-provided licenses; no FFmpeg binary is bundled here.
