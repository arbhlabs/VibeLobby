# VibeLobby

**Free-forever, no-API-key multiplayer vibe coding powered by your own Claude Code, Codex, OpenCode, or Ollama CLI.**

[![MIT License](https://img.shields.io/badge/license-MIT-22863a)](LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24c8db?logo=tauri)](https://v2.tauri.app/)
[![Windows and macOS](https://img.shields.io/badge/desktop-Windows%20%2F%20macOS-526477)](#5-second-local-quickstart)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-8250df)](#contributing--mit-license)

[Run locally](#5-second-local-quickstart) · [Host a relay](#2-minute-free-cloudflare-deploy) · [Architecture](docs/ARCHITECTURE.md)

## Demo

*45-second demo video/GIF and screenshots coming soon.*

## Why VibeLobby?

Cloud IDEs can put multiplayer behind a paywall or meter AI work with credits. VibeLobby gives you a shared room while each teammate keeps their own checkout, editor, and CLI. Bring the CLI subscription or local model you already use. VibeLobby adds no per-seat fees or AI credits, and your CLI provider's login, plan, and limits still apply.

## Key features

| Feature | What you get |
| --- | --- |
| Agent Presence | See who is in the room, which agent they picked, and their status. |
| No-Nuke Soft File Locks | Get a 30-second advisory warning when a teammate touches the same path. You can still edit the file. |
| Live `.agent-bus.md` sync | Share decisions and handoffs as Markdown. Each update replaces the shared note. |
| Build Battle Timer | Start a shared 15-, 30-, or 60-minute countdown. |
| Chaos Mode | Set a shared challenge for the round. |
| Session Log Export | Save your session event timeline as JSON with **Export Session Log**. |

## How it works

```text
Local shell, Git, files               Local shell, Git, files
          | Rust / Tauri IPC                    | Rust / Tauri IPC
    React + xterm.js                      React + xterm.js
          |                                     |
          +------ WebSocket /ws/<room-code> ----+
                             |
                     Shared room logic
                      /             \
             Node (memory)     Cloudflare Worker
                               + SQLite Durable Object
```

Use Git to exchange source changes. The Node relay forgets rooms on exit. Cloudflare persists notes, timer and challenge state.

## 5-second local quickstart

Install Node.js 22.18+, npm, Git, Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). First installs and Rust builds take longer. The Windows debug build was smoke-tested. macOS is a target and still needs runtime verification.

```sh
npm install
node relay/local-server.mjs
```

Leave the relay running. In another terminal at the project root run

```sh
npm run tauri dev
```

Pick a name, agent, room code and repository. **Advanced → Relay URL** defaults to `ws://localhost:8787`. Joining saves preferences locally. Click **Launch Agent** to start the CLI.

For two Windows clients, keep the relay running and replace the dev command with these PowerShell commands. Snap the windows left and right with Win+Left and Win+Right. Use distinct names, separate checkouts and the same room code.

```powershell
npx tauri build --debug --no-bundle
1..2 | ForEach-Object { Start-Process .\src-tauri\target\debug\vibelobby.exe }
```

## 2-minute free Cloudflare deploy

The included SQLite Durable Object supports [Workers Free limits](https://developers.cloudflare.com/durable-objects/platform/pricing/).

1. After npm install, run `npx wrangler login` if needed.
2. From the project root run `cd relay && npx wrangler deploy`. The included wrangler.toml defines the ROOMS binding and Lobby migration.
3. Change the printed Worker origin from `https://` to `wss://`. Paste it under **Advanced → Relay URL** on each client without a room path.

**Use trusted rooms only.** Anyone with the endpoint and room code can join, see shared paths and messages, and change shared notes. The relay has no authentication. Back up existing notes before joining, keep secrets out of the bus and review synced instructions before sharing them with agents.

## Contributing & MIT License

PRs are welcome. For bugs, include your OS, the relay you used, and the steps to reproduce. See the [architecture and test commands](docs/ARCHITECTURE.md) before opening a PR. VibeLobby is released under the [MIT License](LICENSE).
