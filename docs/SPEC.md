# Phase 1 scope

Historical milestone for the initial scaffold. See the [README](../README.md) for the current release.
Build the Windows/macOS Tauri backend, PTY bridge, typed room protocol and two interchangeable relays.
Accept when the Vite placeholder builds, tsc and cargo check pass, and local clients exchange and recover room state.
Verify with npx tsc --noEmit, npm run build, cargo check and cargo test in src-tauri, and Node relay tests.
Stop at the plumbing. No polished UI, real repository pushes, deployment or installation of the app.
