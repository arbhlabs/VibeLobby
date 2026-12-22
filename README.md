# VibeLobby

**Free-forever, no-API-key multiplayer vibe coding powered by your own Claude Code, Codex, OpenCode, or Ollama CLI.**

[![MIT License](https://img.shields.io/badge/license-MIT-22863a)](LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24c8db?logo=tauri)](https://v2.tauri.app/)
[![Windows and macOS](https://img.shields.io/badge/desktop-Windows%20%2F%20macOS-526477)](#download-vibelobby)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-8250df)](#contributing--mit-license)

[Run locally](#local-quickstart) · [Host a relay](#2-minute-free-cloudflare-deploy) · [Architecture](docs/ARCHITECTURE.md)

## Download VibeLobby

[![Download for Mac](https://img.shields.io/badge/Download%20for%20Mac-DMG-24292f?style=for-the-badge&logo=apple)](https://github.com/arbhlabs/VibeLobby/releases/download/v0.1.0-preview.1/VibeLobby_0.1.0_universal.dmg)
[![Download for Windows](https://img.shields.io/badge/Download%20for%20Windows-EXE-0078d4?style=for-the-badge)](https://github.com/arbhlabs/VibeLobby/releases/download/v0.1.0-preview.1/VibeLobby_0.1.0_x64-setup.exe)

**Mac (Apple Silicon and Intel).** Open the DMG and drag VibeLobby into Applications. This preview is not notarized, so macOS may block the first launch.

**Windows (x64).** Open the downloaded installer and follow the setup prompts.

After installation, choose a CLI you already have installed. To share a room, connect both apps to the same [relay](#2-minute-free-cloudflare-deploy).


## Demo

**VibeLobby V3 launch video · 45 seconds**

https://github.com/user-attachments/assets/218a472b-6f2d-461b-bd98-6c4da708d25f

| Lobby | Cockpit |
| --- | --- |
| ![VibeLobby Lobby with agent presets, room code, and repository picker](docs/assets/lobby.png) | ![VibeLobby Cockpit with teammate presence, shared notes, session timeline, and terminal](docs/assets/cockpit.png) |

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

## Local quickstart

Install Node.js 22.18+, npm, Git, Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). First installs and Rust builds take longer.

```sh
git clone https://github.com/arbhlabs/VibeLobby.git
cd VibeLobby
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

## What we verified

<details>
<summary>Verification results & automated test suite</summary>

| Check | Result |
| --- | --- |
| Local room smoke test | Two simulated clients joined from separate dummy Git checkouts on `main`. Both saw presence updates and back-to-back touches on `src/App.tsx`. The relay preserved the exact `.agent-bus.md` payload and synced the 15-minute timer, chaos setting, and chat. A third client received current membership, notes, timer, and chaos in its first snapshot. |
| Node and Cloudflare relay tests | 4 passed. Coverage includes reconnects, local Cloudflare workerd with SQLite, lock expiry, and room state restoration. |
| Rust tests | 4 passed. Coverage includes workspace and CLI discovery, file watching, Git with a local remote, and PTY startup and exit. |
| Windows desktop | Two debug executable instances opened concurrently, rendered windows on an isolated desktop, and were still running after three seconds. |
| Frontend and relay checks | TypeScript, Vite production build, and relay syntax checks passed. |

The smoke test used synthetic fixtures with a dummy README and `src/App.tsx` in each checkout. macOS runtime testing and a live Cloudflare deployment were outside this run.

To reproduce the automated checks, free port 8787 first, then run these from the project root.

```sh
node --check relay/local-server.mjs
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run check:relay
npm run build
```

[Relay tests and fixtures](tests/relay.test.mjs) · [Rust tests and fixtures](src-tauri/src/tests.rs)

</details>

## Contributing & MIT License

PRs are welcome. For bugs, include your OS, the relay you used, and the steps to reproduce. See the [architecture and test commands](docs/ARCHITECTURE.md) before opening a PR. VibeLobby is released under the [MIT License](LICENSE).
