# Phase 1 handoff

The scaffold milestone built the Tauri backend, PTY bridge, room protocol, and local and Cloudflare relays. See the [README](../README.md) for the current desktop workflow.

## Verification at the milestone

- TypeScript checks, Vite build, Cargo check, Rust formatting, and Clippy passed.
- Four Rust tests covered workspace and CLI discovery, file notifications, Git with a local remote, and the PTY plugin through Tauri IPC.
- Four JavaScript tests covered the local relay, reconnect behavior, workerd with SQLite, lock expiry, and room reconstruction.
- The Windows Tauri debug build launched on an isolated desktop, and the Worker deployment dry run passed.

## Agent usage indicator

- The agent screen mirror retains the latest explicitly reported usage and its observation time. The composer shows that value or offers a supported CLI's usage command; unsupported commands are not guessed.
- Session restart and profile switching clear the snapshot. Checks use the existing PTY, do not add a composer turn, and are blocked during an active turn.
- The relay integration test uses a separate ephemeral port, leaving an existing relay untouched.
- Verification: frontend build, JavaScript tests, Rust tests with a process-local `safe.bareRepository=all` setting, and the Tauri debug build passed. A hidden-desktop fixture sent `/status`, displayed its usage, and cleared the snapshot on restart. At the 740px native minimum, the composer and pill remained visible beside the sidebar. Actual provider output was not verified.
