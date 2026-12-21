# VibeLobby architecture

Use Node 22.18+ or 24, npm, stable Rust and the Tauri v2 desktop prerequisites for your OS. Run `npm ci` at the project root. Node runs the shared TypeScript directly with built-in type stripping.

## Entry points

- `npm run relay` runs the loopback server. Both clients use `ws://127.0.0.1:8787/ws/ROOM` with different player IDs.
- `npm run tauri dev` starts Vite on port 1420 and opens the desktop app. Pick a checkout and join a room before launching an agent.
- `npm run worker -w relay` runs the Worker locally as an alternative to Node. The relay workspace shares the root lockfile and protocol.
- `npx tsc --noEmit`, `npm run check:relay`, `npm test` (requires port 8787 free), `npm run build` and `npx tauri build --debug --no-bundle` verify the project. Run `cargo check` and `cargo test` from src-tauri.

## Boundaries

- src-tauri/src/lib.rs registers eight asynchronous commands and four plugins. Blocking work runs on the Tauri blocking pool. files.rs and watcher.rs use the same path rules. Tree and event paths are relative to the project, separated by forward slashes. One watcher runs per app. Missing bus files read as empty. Writes replace a regular file via a temporary sibling.
- git.rs operates on a chosen repository root. Commit stages all non-ignored changes, including the bus if tracked or unignored. A push targets the same branch on its configured remote, origin or the sole remote. Push failure leaves a local commit. Use trusted folders only.
- src/lib/tauriApi.ts exposes the IPC boundary. src/lib/terminal.ts connects a caller-supplied local shell to xterm. Call dispose on unmount. Relay messages never write files, execute commands or send terminal input.
- src/types/protocol.ts defines wire schemas and types. Join with a unique ID, name and status. Receive a snapshot before sending updates. Events echo with relay-assigned player ID and epoch milliseconds. The timer's remainingMs is measured at startedAt, or paused when startedAt is null. Bus updates replace the full text, up to 65,536 UTF-16 code units.
- src/hooks/useRoomSocket.ts keeps 200 events and advisory 30-second locks. Offline sends return false. A reconnect rejoins and takes a fresh snapshot. Chat and file locks are ephemeral.
- relay/src/room.ts runs on both transports. Node retains room data until process exit. The Worker uses SQLite-backed storage for the bus, timer and modifier, and WebSocket attachments for live membership. Room codes are case insensitive. Anyone with a code can join. No authentication or public deployment in Phase 1.

## History

2026-12-21 · Initial backend, PTY bridge, relay, protocol and placeholder.
