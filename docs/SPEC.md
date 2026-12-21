# Phase 1 scope

Historical milestone for the initial scaffold. See the [README](../README.md) for the current release.
Build the Windows/macOS Tauri backend, PTY bridge, typed room protocol and two interchangeable relays.
Accept when the Vite placeholder builds, tsc and cargo check pass, and local clients exchange and recover room state.
Verify with npx tsc --noEmit, npm run build, cargo check and cargo test in src-tauri, and Node relay tests.
Stop at the plumbing. No polished UI, real repository pushes, deployment or installation of the app.

## Agent usage indicator

Read usage reported in the active CLI's terminal output without provider calls or credential storage. Show the latest recognized usage, with its source text and reset when available, or offer the supported CLI's usage command while the agent is idle. Reset the indicator when the terminal session changes. Never infer quota from token counts.

Accept when focused parser tests, the project build and tests, and a debug artifact smoke test pass. Stop if the real artifact or its controls cannot be verified.
