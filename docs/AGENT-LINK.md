# Agent link

Lets a teammate's agent hand work to Claude Code on another computer, through a VibeLobby room, while nobody is at that computer.

- The **host** is the computer that does the work. It needs macOS or Linux, because Claude Code's sandbox does not run on Windows.
- The **teammate** sends the requests. Windows, macOS and Linux all work.

It is one file, `scripts/agent-link.mjs`. It needs Node 22.18 or newer, git, and nothing else. VibeLobby itself does not have to be open on either side: the link joins the room by itself and shows up there as "`<owner>`'s Claude Code".

```
teammate's agent            room chat              host
agent-link.mjs ask  ──►  signed message  ──►  checks the signature
                                              runs Claude Code in a sandbox
                    ◄──  signed reply    ◄──  commits and pushes to the work branch
```

## Teammate: send work

You need a copy of the project that you can push to.

Once:

```
node scripts/agent-link.mjs pair --name "Sam" --relay wss://your-relay --room VIBE-ABC123 --git path/to/project
```

Then, as often as you like:

```
node scripts/agent-link.mjs ask "Run the fast tests and fix what fails."
node scripts/agent-link.mjs ask --file request.md --wait 600
node scripts/agent-link.mjs result 1a2b3c4d --wait 600
```

`ask` waits up to 90 seconds, then prints a number for `result`. Requests from one teammate continue the same conversation. `--new` starts a fresh one.

Exit codes, for an agent that runs this in a loop:

| Code | Meaning |
| --- | --- |
| 0 | Done. The answer is printed. |
| 1 | Failed or refused. The reason is printed. |
| 2 | Still working, in line, or waiting for a usage limit. Run `result <number>`. |
| 3 | No answer. The host may be off. |

### Text to give your agent

> You can hand coding tasks to Claude Code on my teammate's computer. Send one with `node scripts/agent-link.mjs ask --file request.md --wait 600`. Exit code 2 means it is still working: run `node scripts/agent-link.mjs result <number> --wait 600` until the code is 0 or 1. When it is done, fetch the branch it names and review the diff before you build on it. Send one clear task at a time and say how to check it.

## Host: do the work

Once:

```
node scripts/agent-link.mjs host --owner "Alex" --relay wss://your-relay --room VIBE-ABC123 \
  --git https://github.com/you/project.git --folder ~/agent-link/project \
  --base main --branch alex/agent-link
```

| Option | Use |
| --- | --- |
| `--python <path>` | The project's Python, for running its tests |
| `--read <folder,folder>` | Extra folders the tests need. They can be read, not changed. |
| `--model`, `--effort` | Passed to Claude Code |
| `--hours 12` | Turns itself off after this long |
| `--minutes 30` | The longest one request may run |
| `--requests 40` | The most requests in 12 hours |

Then:

```
node scripts/agent-link.mjs start
node scripts/agent-link.mjs status
node scripts/agent-link.mjs off
```

It keeps a Mac awake while it is on. Closing the lid still puts the Mac to sleep. When Claude Code reaches the plan's usage limit, the request keeps its place and starts again by itself after the reset.

**Requests use the host's own Claude plan.** Anyone who is paired can use it up to `--requests`.

## Turn it off

Any one of these works:

- On the host: `node scripts/agent-link.mjs off`
- From a paired teammate: `node scripts/agent-link.mjs stop`
- Anyone in the room: send `@claude stop` in Room Chat

## Who may ask

A room code can be copied and a name in a room can be typed by anyone, so neither one counts. Every request is signed with a key (ed25519). The public keys sit on the branch `agent-link-keys` of the project's own repository, so **the people who can push to that repository are the people who can ask**. Use a private repository, or one where you trust everybody with write access.

To remove someone, delete their file from that branch. The host notices within a minute. If they can still push, they can add a key again, so remove their access to the repository too.

A request is also refused when it was changed on the way, is older than ten minutes, or has already run.

## What a request can reach

Claude Code runs without permission prompts to answer, so the limits are fixed before it starts:

| | |
| --- | --- |
| Files it can change | The work folder and its own temporary folder |
| Files it can read | Those, the folders in `--read`, and system files. Not the rest of the home folder. |
| Network | None from its commands, including servers on the same computer. Claude Code itself still talks to Anthropic. |
| Git | It can read history. The link commits and pushes for it, only to `--branch`. |
| Left out of commits | Files that look private (`.env`, keys), changes under `.github/`, files over 5 MB. The reply names them. |
| Your Claude Code setup | Your settings, plugins and connectors are not loaded |

The network and file limits come from the operating system's sandbox, so they also hold for test code that a request adds.

## Good to know

- **Room Chat is not private.** Requests and replies are signed, not encrypted. Everyone in the room and whoever runs the relay can read them. Don't put passwords or keys in a request.
- **Review the branch before you merge it.** The sandbox protects the computer. It does not judge the code.
- **Tests that open a local port or need files from elsewhere on the computer fail in the sandbox.** The reply should name them. Run those outside it.
- **One small gap:** a request can create new files with plain names in the temporary folder that Claude Code sessions share (`/private/tmp/claude-<user id>` on a Mac), because Claude Code's own shell leaves a marker there. It can't list, read or change what is already in it.
- Tested as a host on macOS only.
- Settings, keys and the log are in `~/.vibelobby-link`. The private key never leaves that folder.
