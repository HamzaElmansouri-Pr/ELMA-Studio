# ELMA Studio

A Linux-first, local-first video editor for software engineering, AI, and technical documentaries.

**Status: ELMA-001 architecture and foundation audit only.** No editor, application scaffold, dependency installation, or runnable build exists yet.

The selected direction is Electron with React and TypeScript, a narrow custom timeline, and native FFmpeg for media processing, cached composite preview, and export. Projects use versioned JSON. Existing Remotion compositions remain in their original project and can supply rendered media; Remotion is not a mandatory editor dependency. Ollama is an optional local command-proposal service.

## Documentation

- [Architecture and core contracts](docs/ARCHITECTURE.md)
- [Foundation audit, source evidence, environment, and licensing](docs/EDITOR_FOUNDATION_AUDIT.md)
- [Incremental implementation roadmap](docs/ROADMAP.md)
- [Architecture decisions and tradeoffs](docs/DECISIONS.md)
- [Mandatory rules for Codex tasks](AGENTS.md)

The first usable editor is scoped to cuts, trims, layered video/stills, linked audio, gain/fades, project save/reopen, and a real local export. Preview performance must pass a Linux hardware spike before broader implementation. No account, cloud backend, billing, or paid API is required.

## Development status

The inspected host has Linux Mint 22.3, a Ryzen 7 PRO 4750U, approximately 16 GB RAM, Node 20.20.2, npm 10.8.2, Python 3.12.3, and FFmpeg/ffprobe 6.1.1. The roadmap requires checking a supported Node LTS before scaffolding; the current Node installation is an observation, not an approved future baseline. Rust is absent and is unnecessary for the chosen initial stack.

There are no application tests or build commands in this documentation-only step. Documentation validation covers required files, links, contracts, decision consistency, and scope.

## Licensing status

No ELMA Studio distribution license has been selected. Upstream licenses do not automatically license ELMA's original work. Before distribution, resolve FFmpeg binary obligations and codec patents, third-party notices, asset rights, model licenses, and any embedded Remotion rights. Producing a video with Remotion and distributing a Remotion-enabled software product are separate licensing questions; see the audit.
