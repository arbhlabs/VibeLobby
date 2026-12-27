# VibeLobby: friend setup (Mac + Claude Code Pro)

Relay is already deployed by Aaron, so the friend does NOT deploy anything and does NOT need Freebuff.

- **Relay (both use this):** `wss://vibelobby-relay.steep-thunder-6d3a.workers.dev`
- **Room code (Aaron sets his app to this):** `VIBE-ARBH`

Paste everything in the block below as one message to your friend's Claude Code on his Mac.

```text
You are helping me join Aaron's VibeLobby room on this Mac. Do only what is listed. Do NOT take control of the screen, do NOT capture windows, do NOT request full-disk or network-volume access. You only run Terminal commands. If a step needs a mouse click, tell me exactly what to click and wait.

STEP 1 - Install VibeLobby (no build, no relay deploy)
- Run: uname -m   (installing the universal build works on Intel and Apple Silicon)
- Download: curl -L -o ~/Downloads/VibeLobby_0.4.0_universal.dmg https://github.com/arbhlabs/VibeLobby/releases/download/v0.4.0/VibeLobby_0.4.0_universal.dmg
- Mount: hdiutil attach ~/Downloads/VibeLobby_0.4.0_universal.dmg
- Find the volume: ls /Volumes
- Copy: cp -R "/Volumes/VibeLobby/VibeLobby.app" /Applications/   (use the real volume name from ls /Volumes)
- Unmount: hdiutil detach "/Volumes/VibeLobby"
- Remove the download flag: xattr -dr com.apple.quarantine /Applications/VibeLobby.app
- Open: open -a VibeLobby
- Check it runs: pgrep -fl VibeLobby
- Tell me if the app window is open.

STEP 2 - Check the relay works from this Mac
- Run: curl -s https://vibelobby-relay.steep-thunder-6d3a.workers.dev/health
- It must print {"ok":true}. If not, stop and show me the error.

STEP 3 - The clicks only I can do (tell me these, do not do them yourself)
1. In VibeLobby: pick the agent "Claude Code". Type my name. Click Browse and choose a folder (make one first: mkdir -p ~/VibeLobby-demo), then click "Start coding".
2. Click "Invite".
3. Click "Relay settings", paste this exact relay: wss://vibelobby-relay.steep-thunder-6d3a.workers.dev
4. Choose "Join with a code", paste this room code: VIBE-ARBH
5. Click "Join room".

STEP 4 - Report
- Run: pgrep -fl VibeLobby ; curl -s https://vibelobby-relay.steep-thunder-6d3a.workers.dev/health
- Tell me in 6 lines: VibeLobby running (yes/no), relay health (yes/no), and any step that failed.
```

## What Aaron does on his PC (2 clicks once)
1. In VibeLobby click **Invite**.
2. Open **Relay settings**, paste `wss://vibelobby-relay.steep-thunder-6d3a.workers.dev`.
3. Set room code `VIBE-ARBH` and click **Start room**.

Both of you then use the same relay and room code, so you appear online together.

## Honest limits
- A command-line agent cannot safely click a desktop app. Steps 1-2 (install + relay check) run alone; the 5 clicks in step 3 need the friend at the keyboard.
- The room shares presence, Room Chat, Challenges, the Co-op Brain, the timer and file-conflict warnings. It does not stream Aaron's screen or terminal.
