# VibeLobby

**The co-op cockpit for AI coding.** Start solo with your own Claude Code, Codex, OpenCode, Freebuff or Ollama CLI. Invite a friend when you want. One shared brain for ideas. Free, local voice dictation. No API keys, no per-seat fees.

[![AGPL-3.0 License](https://img.shields.io/badge/license-AGPL--3.0-22863a)](LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24c8db?logo=tauri)](https://v2.tauri.app/)
[![Windows and macOS](https://img.shields.io/badge/desktop-Windows%20%2F%20macOS-526477)](#download-vibelobby)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-8250df)](#contributing)

[Download](#download-vibelobby) · [Why VibeLobby](#why-vibelobby) · [GitHub projects](#open-a-github-project) · [Challenges](#challenges-let-your-friend-challenge-the-code) · [Voice dictation](#local-voice-dictation) · [Co-op Brain](#the-co-op-brain) · [Architecture](docs/ARCHITECTURE.md)

## Download VibeLobby

[![Download for Mac](https://img.shields.io/badge/Download%20for%20Mac-DMG-24292f?style=for-the-badge&logo=apple)](https://github.com/arbhlabs/VibeLobby/releases/download/v0.5.0/VibeLobby_0.5.0_universal.dmg)
[![Download for Windows](https://img.shields.io/badge/Download%20for%20Windows-EXE-0078d4?style=for-the-badge&logo=windows)](https://github.com/arbhlabs/VibeLobby/releases/download/v0.5.0/VibeLobby_0.5.0_x64-setup.exe)

- **Mac (Apple Silicon and Intel):** open the DMG and drag VibeLobby into Applications. The preview is not notarized, so macOS blocks the first launch. Allow it once in System Settings → Privacy & Security → Open Anyway. If macOS calls the app damaged, run `xattr -dr com.apple.quarantine /Applications/VibeLobby.app`.
- **Windows (x64):** run the installer and follow the setup prompts.
- **Linux:** in development. The stack is cross-platform; a Linux build is not shipped yet.

The app opens straight into your workspace. Pick a CLI you already use, pick a project folder, and start.

## Demo

**VibeLobby V3 launch video · 45 seconds**

https://github.com/user-attachments/assets/218a472b-6f2d-461b-bd98-6c4da708d25f

## Why VibeLobby

Your friend asks: *why not Slack, or just GitHub?*

Because Slack is talk and GitHub is paperwork. Neither one drives your agent. People copy a plan into Slack, copy it into a terminal, copy the result into a GitHub comment, and repeat — minutes per handoff, and the agent never sees any of it.

VibeLobby is the shared live state your agents actually read and act on. Each person keeps their own checkout, editor and CLI login. Events cross the relay in milliseconds, not minutes:

| | Slack | GitHub | **VibeLobby** |
| --- | --- | --- | --- |
| Who reads it | People | People (later) | **People and their AI agents, live** |
| Speed of a handoff | Copy, paste, wait | Commit, push, pull, comment | **Relay event in milliseconds** |
| Drives your coding agent | No | No | **Yes — it runs in the app** |
| Good solo | Awkward | Yes, for code | **Yes — chat-first cockpit from second one** |
| Shared ideas and decisions | Scroll forever | Issues and PRs | **Co-op Brain file in your repo, synced live** |
| Voice input | Paid add-ons | No | **Built-in local dictation, free** |
| Price | Per seat | Per seat for teams | **Free, open source, bring your own CLI login** |

**The pitch in one line:** open the app and you are already coding solo with your agent. Add people when you want — no lobby to set up first, no room to leave your work for. While you are together, the app does the glue work in code: it watches files, warns about edit conflicts, shares the brain, and pushes the branch in one click.

### Solo first, invite when ready

1. **Open VibeLobby.** It opens straight into your workspace — no room picker in the way.
2. **Work solo.** Your agent runs in your project folder. Every idea goes into the Co-op Brain. Push the branch when you like.
3. **Press Invite a friend.** Create a room, copy the code, send it. Your agent session keeps running. Your friend joins with the code. Both of you now share live presence, Room Chat, the same brain, the timer and conflict warnings.
4. **Leave anytime.** Leave room and keep coding solo in the same session.

## Key features

| Feature | What you get |
| --- | --- |
| Solo-first workspace | Opens straight into Agent Chat in your project. No lobby gate. |
| Open from GitHub | Paste a repo address, click Clone and open. Your project is ready in one step. |
| Challenges | Your friend challenges the code or the idea. Send it to your agent with one click. When its turn finishes, the reply posts to the challenge as the answer automatically. Either of you can edit it or resolve it. |
| Challenge decisions in the Brain | One click on an answered challenge saves the question and answer to the Co-op Brain (`.agent-bus.md`), so every agent keeps the decision. |
| Agent Presence | See who is in the room, which CLI they use, and what they are doing. |
| Co-op Brain | Ideas, decisions and handoffs in `.agent-bus.md` inside your repo. Every agent reads it. Live-synced in a room, in git otherwise. |
| Local voice dictation | Press the mic and talk. A local Whisper model turns speech into text on your computer. Free, offline after one download. |
| No-Nuke Soft File Locks | A 30-second advisory warning when a teammate edits the same path. You can still edit it. |
| Room Chat | Message people, separate from your agent. Unread counter in the tab. |
| Build Battle Timer | Shared 15-, 30- or 60-minute countdown. |
| Chaos Mode | A surprise shared rule for the round: Blind Preview, Swap Alert or No Undo. |
| One-click Push Branch | Review changes, commit and push from the app. |
| Session Log Export | Save the room timeline as JSON. |

## The Co-op Brain

The Co-op Brain is one Markdown file in the root of your project: `.agent-bus.md`.

- **Type an idea** in the Co-op Brain panel and press Enter. It adds a checkbox line with your name and time. Tick ideas off as you go. You can also edit the Markdown directly.
- **Your agent reads it.** Each prompt can carry a context note pointing to the brain. Any CLI or editor that writes the file syncs to the room.
- **Alone:** the brain is saved in the repo, so it travels with your code. Commit it.
- **With friends:** in a room it syncs live in milliseconds. When you invite someone into a fresh room, your solo brain comes with you.
- **Share it across machines:** push the repo to GitHub — teammates pull the brain with the code. Or keep the repo in a Google Drive folder to share the whole project and brain through Drive.

## Open a GitHub project

On the start screen, click **GitHub** next to the project folder.

1. Paste the repo address: `https://github.com/owner/repo`, `git@github.com:owner/repo.git` or `owner/repo`.
2. Choose where to save it. **Browse** opens the folder picker.
3. Click **Clone and open**. VibeLobby runs `git clone` into a new folder named after the repo and opens it as your project.

Private repos use your GitHub sign-in on this computer. If the folder already exists, open it locally with **Browse**.

## Challenges: let your friend challenge the code

Your friend can push back on the code and the ideas from inside the lobby.

1. In a room, open the **Challenges** tab.
2. **Post a challenge.** Example: *Why would I use this instead of Slack?* or *This merge logic looks wrong.*
3. On a teammate's challenge, click **Ask my agent**. The challenge goes to Agent Chat as a ready prompt. Press Enter.
4. Your agent answers: what is true, what it disagrees with, and what it would change. It can edit the code or the Co-op Brain in the same turn.
5. **The reply posts itself.** When the turn finishes, the agent's final text lands in the challenge answer box, and your friend sees it. The card shows *“Claude Code is writing an answer…”* while the agent works. If the relay dropped, the reply posts when the room reconnects.
6. Either of you can edit the answer in the box. Click **Resolve** when the question is settled. The room timeline logs the challenge, the answer and the resolution.
7. Click **Save to Co-op Brain** on an answered challenge to add the decision to `.agent-bus.md`. Every agent reads it, and it travels with the repo to GitHub or Drive.

Challenges stay in the room, so people who join later see open and answered challenges too. The answer box has a 4,000-character limit; long replies are cut with a marker that points to Agent Chat. Full-screen terminal agents (Freebuff) cannot signal the end of a turn, so for those you paste the answer in the card yourself.

## Agent link: keep working while your friend is away

One computer can take coding requests from a teammate's agent through the room, with nobody sitting at it. Claude Code does each request in a sandbox and pushes the result to its own branch. Only people who can push to the project can ask, and anyone in the room can turn it off with `@claude stop`. Setup and limits: [docs/AGENT-LINK.md](docs/AGENT-LINK.md).

## The co-op layer for AI coding agents

Coding agent CLIs are built for one person at one keyboard. They are strong alone. They have no shared live room where two people and their agents see the same state.

VibeLobby adds that layer without replacing any CLI:

- Each person runs the real CLI on their own computer, with their own login, skills, MCPs and files.
- A small relay shares presence, challenges, answers, the Co-op Brain, the timer and file locks in milliseconds.
- Any CLI that runs in a terminal works today, Freebuff included.
- Free and open source (AGPL-3.0). No accounts, no API keys, no per-seat fee.

We are looking for a launch partner: an agent company that wants co-op as a first-class feature. Read [docs/PITCH.md](docs/PITCH.md) for the short pitch, the live demo script and what a Freebuff integration could look like.

## Local voice dictation

Press the microphone in the Agent Chat composer, speak, and press it again. The text lands in your prompt.

- **Local model:** Whisper runs in a Web Worker on this computer with Transformers.js (ONNX). No account, no subscription, no WhisperFlow.
- **Pick your quality** under **Voice** in the composer footer:

  | Model | Download | Notes |
  | --- | --- | --- |
  | Balanced (default) | ~80 MB | Fast on any computer. Tuned for English. |
  | Best | ~250 MB | Higher accuracy for English, takes a few seconds per sentence. |

- **Downloads once.** The model is cached by the app. After that, dictation works offline. Audio never leaves the computer.
- **30-second clips.** Recording stops by itself at 30 seconds. Press **Download model now** in the Voice menu to pre-download.
- **Microphone permission:** the first recording asks for microphone access. On macOS, allow VibeLobby in System Settings → Privacy & Security → Microphone.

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

Each client runs its own CLI locally. The relay shares presence, room chat, challenges, the Co-op Brain, the timer and Chaos Mode. Use Git to exchange source changes. The Node relay forgets rooms on exit. Cloudflare persists the brain, timer and Chaos state.

## Local quickstart

Install Node.js 22.18+, npm, Git, Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/arbhlabs/VibeLobby.git
cd VibeLobby
npm install
node relay/local-server.mjs
```

Leave the relay running. In another terminal at the project root:

```sh
npm run tauri dev
```

Pick your agent, name and project folder, then click **Start coding**. To invite someone, click **Invite a friend**, create a room and share the code. The room connects to `ws://localhost:8787` by default; change it under **Relay settings**.

### 2-minute free Cloudflare relay

Anyone with a room code can join. The relay has no authentication. Use trusted rooms only.

1. After npm install, run `npx wrangler login` if needed.
2. From the project root run `cd relay && npx wrangler deploy`. `wrangler.toml` defines the ROOMS binding and Lobby migration.
3. Change the printed Worker origin from `https://` to `wss://`. Put it under **Invite → Relay settings** on each client.

Keep secrets out of the brain. Review notes before sharing them with agents.

## What we verified

<details>
<summary>Verification results and automated checks</summary>

| Check | Result |
| --- | --- |
| Frontend build and TypeScript | `npm run build` passes. |
| Node tests | Agent view, profiles, brain, challenge reply and brain helpers, voice helpers, relay and hook tests pass. |
| Rust tests | Workspace, file watching, Git with a local remote, PTY and instance helpers pass. |
| Installers | Windows NSIS installer built on Windows. macOS universal DMG and Windows installer built by GitHub Actions on a `v*` tag. |

macOS runtime behavior and a live Cloudflare deployment are not verified by these checks. The Mac build is not notarized.

```sh
node --check relay/local-server.mjs
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run check:relay
npm run build
```

</details>

## Contributing

PRs are welcome. For bugs, include your OS, the relay you used, and steps to reproduce. Read the [architecture notes](docs/ARCHITECTURE.md) before opening a PR.

## License

VibeLobby is open source under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later). See `LICENSE`.

For a commercial license that does not use the AGPL, see `LICENSE-COMMERCIAL.md`.
The name and logo are trademarks: see `TRADEMARK.md`.
Contributions need the agreement in `CLA.md` and a `Signed-off-by` line on every commit.
