import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  conversation, finalReply, GAP, hasPrompt, readSnapshot, replyWidth, screenKind, screenState, shellIdle, stitch, unwrap,
} from "../src/lib/agentScreen.ts";
import { claude, freebuff, snap, trustPrompt } from "./agent-screens.mjs";

const ref = "(ref 0123abcd)";
const prompt = `[Request from Sam through VibeLobby] "Run it." Your final reply is sent to them. ${ref}`;
const read = (kind, screen) => finalReply(kind, conversation(kind, screen), ref);

test("only agents whose screens are understood are supported", () => {
  assert.equal(screenKind("claude"), "claude");
  assert.equal(screenKind("freebuff"), "freebuff");
  assert.equal(screenKind("codex"), null);
});

test("Claude Code states", () => {
  assert.equal(screenState("claude", claude([])), "ready");
  assert.equal(screenState("claude", claude([], { box: "half typed" })), "draft");
  assert.equal(screenState("claude", claude(["✻ Baking… (3s)"])), "busy");
  assert.equal(screenState("claude", claude(["✻ Baked for 3s"])), "ready");
  assert.equal(screenState("claude", claude([], { footer: "  esc to interrupt" })), "busy");
});

test("a dim placeholder does not count as unsent text", () => {
  const screen = claude([], { box: 'Try "fix lint errors"' });
  screen.solid = claude([]).lines;
  assert.equal(screenState("claude", screen), "ready");
});

test("Freebuff states", () => {
  assert.equal(screenState("freebuff", freebuff([])), "ready");
  assert.equal(screenState("freebuff", freebuff([], { box: "half typed" })), "draft");
  assert.equal(screenState("freebuff", freebuff([], { box: "Add to the current task" })), "busy");
});

test("a trust or permission question is blocked, never ready", () => {
  assert.equal(screenState("claude", trustPrompt), "blocked");
  const permission = snap(["⏺ Bash(rm x)", "─".repeat(60), " Do you want to proceed?", " ❯ 1. Yes", "   2. No", " esc to cancel"]);
  assert.equal(screenState("claude", permission), "blocked");
});

test("a closed agent is off, even with its old box still on screen", () => {
  const old = claude([]);
  assert.equal(screenState("claude", { ...old, alt: false, focus: false }), "off");
  const shell = { ...snap(["~/demo %"]), alt: false, focus: false };
  assert.equal(shellIdle(shell), true);
  assert.equal(shellIdle({ ...shell, lines: ["Installing"] }), false);
  assert.equal(shellIdle(old), false);
});

test("Claude's answer comes without tool calls and timers", () => {
  const screen = claude([
    `❯ ${prompt}`, "", "⏺ Checking.", "", "⏺ Bash(echo hi)", "  ⎿  hi", "",
    "⏺ It printed hi.", "", "  - one", "  - two", "", "✻ Baked for 3s",
  ]);
  assert.equal(read("claude", screen), "It printed hi.\n\n- one\n- two");
});

test("an answer that looks like code is not mistaken for a tool call", () => {
  const screen = claude([`❯ ${prompt}`, "", "⏺ The function foo() does nothing."]);
  assert.equal(read("claude", screen), "The function foo() does nothing.");
});

test("Freebuff's answer survives its scrollbar", () => {
  const bar = (line) => line.padEnd(118) + "█";
  const screen = freebuff([
    `  ${prompt} ⎘`, "", "  $ echo hi", "  hi", "", "  It printed hi.", `${" ".repeat(80)}⎘ • 3s • △▽`,
  ].map(bar));
  assert.equal(read("freebuff", screen), "It printed hi.");
});

test("only text below this request's own marker is read", () => {
  const screen = claude(["❯ earlier (ref ffffffff)", "", "⏺ Private answer."]);
  assert.equal(read("claude", screen), "");
  assert.equal(hasPrompt(["… them. (ref 0123", "  abcd)"], ref), true);
});

test("long answers are rebuilt from overlapping screens", () => {
  const rows = Array.from({ length: 60 }, (_, i) => `line ${i}`);
  let seen = [];
  for (let at = 0; at <= 40; at += 5) seen = stitch(seen, rows.slice(at, at + 20));
  assert.deepEqual(seen, rows);
  assert.ok(stitch(["a", "b", "c"], ["x", "y", "z"]).includes(GAP));
});

test("text left over from a wider terminal is not read as part of the screen", async () => {
  globalThis.window ??= globalThis;
  globalThis.self ??= globalThis;
  const { Terminal } = createRequire(import.meta.url)("@xterm/xterm");
  const terminal = new Terminal({ cols: 80, rows: 5, allowProposedApi: true });
  await new Promise((done) => terminal.write(`\x1b[?1049h${"x".repeat(80)}`, done));
  terminal.resize(40, 5);
  const lines = readSnapshot(terminal).lines.map((line) => (typeof line === "string" ? line : line.text));
  assert.equal(lines[0], "x".repeat(40));
  terminal.dispose();
});

test("lines the terminal broke are rejoined, lists and code are not", () => {
  const rows = [
    "time. Each worktree has its own files, index, and HEAD, but they all share the",
    "same underlying object database, branches, and remotes, so it is lighter than",
    "making a second clone.",
    "",
    "- One branch per worktree: Git won't check out the same branch in two",
    "  worktrees by default, so give each one its own branch.",
    "- Clean up properly.",
    "",
    "npm test",
    "npm run build",
  ];
  assert.deepEqual(unwrap(rows, 78), [
    "time. Each worktree has its own files, index, and HEAD, but they all share the same underlying object database, branches, and remotes, so it is lighter than making a second clone.",
    "",
    "- One branch per worktree: Git won't check out the same branch in two worktrees by default, so give each one its own branch.",
    "- Clean up properly.",
    "",
    "npm test",
    "npm run build",
  ]);
  assert.deepEqual(unwrap(["https://example.test/", "a/b"], 21), ["https://example.test/a/b"]);
  // Freebuff starts wrapped list lines under the number and breaks after hyphens.
  assert.deepEqual(
    unwrap([
      "3. Name the real dangerous action. The harm is not",
      "that others \"pulled\" the branch. It is that a force-",
      "push replaces commits they already have. Say that",
      "instead.",
      "4. Next.",
      "Done.",
    ], 53),
    [
      "3. Name the real dangerous action. The harm is not that others \"pulled\" the branch. It is that a force-push replaces commits they already have. Say that instead.",
      "4. Next.",
      "Done.",
    ],
  );
  assert.deepEqual(unwrap(["use pre-", "and post-checks"], 10), ["use pre- and post-checks"]);
  assert.deepEqual(unwrap(["if (a) {", "  b();", "}"], 9), ["if (a) {", "  b();", "}"]);
  assert.equal(replyWidth("claude", claude([])), 58);
  assert.equal(replyWidth("freebuff", freebuff([])), 56);
});

test("Freebuff's progress note above its thinking is not part of the answer", () => {
  const rows = [`   ${ref} ⎘`, "", "  Drafting two tips for Sam.", "", "  • Thinking", "    Just answer.", ""];
  assert.equal(finalReply("freebuff", [...rows, "  1. Keep it short.", "", "  2. Say why."], ref), "1. Keep it short.\n\n2. Say why.");
  assert.equal(finalReply("freebuff", rows, ref), "Drafting two tips for Sam.");
});
