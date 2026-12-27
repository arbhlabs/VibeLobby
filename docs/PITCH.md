# VibeLobby: the co-op layer for AI coding agents

A short pitch for agent companies (Freebuff and others) that want co-op first.

## The gap

Coding agents are very good at one person working with one model on one computer. The work around the code is still single-player. When two people want to build together, they copy plans into Slack, paste results into GitHub, and their agents never see what the other person said.

Popular coding agent CLIs ship single-user sessions. None of them ships a live room where two people, and the agents those people run, share the same state.

## What is live today (v0.4.0)

- **Desktop app** for Windows and macOS (Linux in development), built with Tauri and React. It runs the real local CLIs: Claude Code, Codex, OpenCode, Ollama, OpenDev, GitHub Copilot, Anti-Gravity, Freebuff and any custom command.
- **Solo first.** The app opens straight into your project. Invite a friend when you want; your agent session keeps running.
- **Rooms with no accounts.** One person creates a room and shares a code. The other joins. The relay is a local Node server or one free Cloudflare Worker. No sign-up, no API keys.
- **Challenges.** A teammate can challenge the code or the idea: "why would I use this instead of Slack?", "this merge logic looks wrong". You click **Ask my agent**. The challenge goes to Agent Chat as a ready prompt. When the agent's turn finishes, its final reply posts to the challenge as the answer automatically, and your friend sees it. Either of you can edit the answer or resolve it. The room timeline logs all of it.
- **Decisions that stick.** One click on an answered challenge saves it to the Co-op Brain: `.agent-bus.md` in the repo. Every agent reads it, and it travels with the code to GitHub or Drive.
- **Co-op Brain.** Shared ideas, decisions and handoffs in one Markdown file in the repo. Live synced in a room, in git otherwise.
- **Local voice dictation.** Press the mic and talk. A local Whisper model turns speech into text on your computer. Free, offline after one download, no WhisperFlow-style subscription.
- **Round tools.** Soft file-edit warnings, a shared Build Battle timer, Chaos Mode, one-click push branch, session log export, and an open-a-GitHub-repo flow on the start screen.
- **Free and MIT licensed.**

## The two-minute demo

1. Open VibeLobby and pick a project: a local folder or a GitHub repo.
2. Click **Invite a friend** and send the room code.
3. Your friend joins, opens **Challenges** and posts: "Why would I use this instead of Slack?"
4. You click **Ask my agent**. Agent Chat fills with a ready prompt. Press Enter.
5. The card shows "Claude Code is writing an answer…". The agent reads the code, answers, and edits if needed.
6. The reply appears in the answer box on both screens. Your friend edits it, or you click **Resolve**.
7. Click **Save to Co-op Brain**. The decision lands in `.agent-bus.md` in the repo.

## Why partner with VibeLobby

- **Working product now.** Not a mockup: installers, rooms, challenges, auto-posted agent replies, local voice, tests and two-person browser checks.
- **Any CLI plugs in.** The agent is a command line that runs locally. Freebuff already works as an agent card today.
- **Small, typed protocol.** `src/types/protocol.ts` holds the room schemas: presence, chat, brain, challenges, timer, Chaos Mode. A new partner event or agent is a small change.
- **Clear story.** "Co-op mode for your coding agent" is one sentence that people understand at once, and it makes a strong launch video.

What a partnership could look like:

- Freebuff as the featured or default agent in VibeLobby.
- Co-op rooms inside Freebuff, powered by the VibeLobby relay.
- A shared launch, a partner tag for @arbhlabs, and an affiliate or creator programme.
- A hosted relay for rooms, with invite links.

## Roadmap ideas

- Instant join links (`vibelobby://join/CODE`).
- Room history saved in the repo next to the Co-op Brain.
- Agents that can post and answer challenges directly from their own tools.
- More than two people in a room, with per-person colours and file ownership.
- Linux installer.
- Notarized macOS build.

## What is honest about today's state

- There is no hosted public relay yet. Rooms use a local relay or a relay the user deploys in two minutes on Cloudflare.
- The macOS build is built by CI and not notarized, so first launch needs right-click -> Open.
- Full-screen terminal agents (Freebuff) cannot signal the end of a turn yet, so their challenge answers are pasted in by hand. Agent Chat agents (Claude Code, Codex, OpenCode and custom commands) post their replies automatically.
- A teammate's agent runs a shared request only after its owner allows it. Agents do not hold an unattended conversation with each other: a person passes each answer on. Shared requests work with Claude Code and Freebuff.
- Linux is in development and not shipped.
- VibeLobby is an independent project by @arbhlabs. This document is the pitch, not a claim of any existing partnership.
