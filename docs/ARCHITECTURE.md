# VibeLobby architecture

Use Node 22.18+ or 24, npm, stable Rust and the Tauri v2 desktop prerequisites for your OS. Run `npm ci` at the project root. Node runs the shared TypeScript directly with built-in type stripping.

## Entry points

- `npm run relay` runs the loopback server. Both clients use `ws://127.0.0.1:8787/ws/ROOM` with different player IDs.
- `npm run tauri dev` starts Vite on port 1420 and opens the desktop app. Pick a checkout and join a room before launching an agent.
- `npm run worker -w relay` runs the Worker locally as an alternative to Node. The relay workspace shares the root lockfile and protocol.
- `npx tsc --noEmit`, `npm run check:relay`, `npm test`, `npm run build` and `npx tauri build --debug --no-bundle` verify the project. The relay test uses an ephemeral loopback port; the local relay defaults to 8787 and accepts `VIBELOBBY_RELAY_PORT`. Run `cargo check` and `cargo test` from src-tauri.

## Boundaries

- src-tauri/src/lib.rs registers nine asynchronous commands and four plugins. Blocking work runs on the Tauri blocking pool. files.rs and watcher.rs use the same path rules. Tree and event paths are relative to the project, separated by forward slashes. One watcher runs per app. Missing bus files read as empty. Writes replace a regular file via a temporary sibling.
- git.rs operates on a chosen repository root. Commit stages all non-ignored changes, including the bus if tracked or unignored. A push targets the same branch on its configured remote, origin or the sole remote. Push failure leaves a local commit. Use trusted folders only. exclude_bus appends `.agent-bus.md` to `.git/info/exclude` (never tracked, idempotent) so the shared notes stay out of `git status` without editing the repo's `.gitignore`.
- src/lib/tauriApi.ts exposes the IPC boundary. src/lib/terminal.ts connects a caller-supplied local shell to xterm (decodes PTY bytes and forwards text to an optional onOutput callback) and exposes the xterm instance. Call dispose on unmount. Relay messages never write files, execute commands or send terminal input.
- UI is chat-first: LobbyScreen is a two-step flow (pick agent CLI, then repo and Create/Join room) with per-CLI status and a `/health` relay probe (useRelayHealth). Cockpit hosts a hidden xterm mirror (useAgentScreen) fed by the same PTY; AgentChat renders its screen diffs (agentView.ts: diffScreen, classifyLine, decorateRows) as user bubbles, agent cards, tool rows and an indeterminate progress bar. First send from the composer launches the selected CLI command in TerminalPane, then types the prompt once the shell goes quiet. Agent Chat / Room Chat (with teammates) / Live Preview / Raw Terminal are separate tabs; raw terminal is collapsed by default. AgentSwitcher restarts the PTY with another account or CLI and resets the chat view. Agents metadata lives in src/lib/agents.ts (presets, the profile schema, env quoting and localStorage persistence live in src/lib/profiles.ts).
- The terminal mirror parses explicitly reported usage in `agentView.ts` and keeps the latest snapshot and observation time in `useAgentScreen`. `AgentChat` shows that observed value, not a live account estimate; token and context counts are not converted to account quota. No provider requests or credentials are involved. The check button sends only mapped commands to the existing PTY, is disabled during an active turn, and never creates a chat turn. Unsupported agents have no guessed command. Restarting or switching the session clears the snapshot.
- At narrow viewport widths the project sidebar stays beside the main pane instead of covering the composer and usage indicator.
- src/types/protocol.ts defines wire schemas and types. Join with a unique ID, name and status. Receive a snapshot before sending updates. Events echo with relay-assigned player ID and epoch milliseconds. The timer's remainingMs is measured at startedAt, or paused when startedAt is null. Bus updates replace the full text, up to 65,536 UTF-16 code units.
- src/hooks/useRoomSocket.ts keeps 200 events and advisory 30-second locks. Offline sends return false. A reconnect rejoins and takes a fresh snapshot. Chat and file locks are ephemeral.
- relay/src/room.ts runs on both transports. Node retains room data until process exit. The Worker uses SQLite-backed storage for the bus, timer and modifier, and WebSocket attachments for live membership. Both servers answer unauthenticated `GET /health` with `{"ok":true}` and `Access-Control-Allow-Origin: *` (no credentials, no room state). Room codes are case insensitive. Anyone with a code can join. No authentication or public deployment in Phase 1.

## History

2026-12-21 · Initial backend, PTY bridge, relay, protocol and placeholder.
2026-12-21 · Chat-first redesign: two-step Lobby with agent cards and relay health, Agent Chat mirror over the live PTY (tool rows, progress, Inject Context), separate Room Chat tab, agent switcher, persistent lock conflict banner, `.git/info/exclude` for the bus, relay `/health`, `https:` in CSP connect-src.
2026-12-21 - Agent accounts/profiles: 4-field profile schema (id, agentId, label, command, env) in localStorage (vibelobby.profiles), presets expanded with OpenDevin/GitHub Copilot/Anti-Gravity plus defaultEnvKey hints, Account bar under Lobby step 1 with Add/Edit/Duplicate/Delete, ProfileModal, AgentSwitcher grouped by agent with per-account PTY restart, cross-platform env launch lines (PowerShell $env:K='v'; cmd / POSIX K='v' cmd) with %USERPROFILE%/~ expansion and secret-key rejection, tests/profiles.test.mjs (12 tests).
