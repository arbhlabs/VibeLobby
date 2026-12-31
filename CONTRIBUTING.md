# Contributing

Two people work on VibeLobby. These rules keep it clean and keep the license simple.

## Before you start

1. Read `AGENTS.md` and `docs/FRIEND-SETUP.md`.
2. Check the open branches. Do not start work another person already started.
3. One branch per task: `<person>/<topic>`, for example `aaron/team-prompt` or `jay/usage-bars`.
4. Never commit to the trunk. Open a pull request.

## Sign the agreement first

Every commit needs a `Signed-off-by` line. It records that you accept `CLA.md`.

```
git commit -s -m "your message"
```

A pull request without the sign-off cannot be merged. This is what lets ARBH Labs keep a commercial license option.

## Code rules

- TypeScript, strict. `npm run build` must pass (`tsc --noEmit` plus `vite build`).
- Relay code: `npm run check:relay` must pass.
- Tests: `npm test` must pass. Add a test when you change behavior that already has one.
- No new dependencies without asking the owner first.
- Plain words in the UI. No jargon, no marketing.
- Never commit secrets, keys, tokens, `node_modules`, `dist` or build cache.

## Room rules

- Room Chat is for people. Agent work goes to the agent feed.
- Never let code approve, publish or deploy. A person does that in the app.
- If two people touch one file, say so in the Co-op Brain before you edit.

## What to send in the pull request

- What you changed and why, in two or three lines.
- The exact command you ran to check it, and the result.
- Anything you could not check.

## Sign-off is automatic

The repo installs a `commit-msg` hook (`.githooks/commit-msg`) when you run `npm install`, or `node scripts/install-hooks.mjs`.
It adds the `Signed-off-by` line to every commit that does not have one, so people and agents cannot forget it.

If a commit was made without the hook:

```
git commit --amend -s --no-edit
git push --force-with-lease
```
