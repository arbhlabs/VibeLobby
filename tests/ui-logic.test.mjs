import test from "node:test";
import assert from "node:assert/strict";
import {
  activitySummary,
  busyMarker,
  classifyLine,
  countTools,
  decorateRows,
  diffScreen,
  formatDuration,
  sameLines,
  tuiInputReady,
  visibleRows,
} from "../src/lib/agentView.ts";

test("diffScreen returns only newly appended lines", () => {
  const prev = ["$ claude", "Welcome", ""];
  const next = ["$ claude", "Welcome", "⏺ Read(src/a.ts)", "  ⎿  Read 12 lines", ""];
  assert.deepEqual(diffScreen(prev, next), ["⏺ Read(src/a.ts)", "  ⎿  Read 12 lines"]);
});

test("diffScreen tolerates old lines scrolling off the top", () => {
  const prev = ["a", "b", "c"];
  const next = ["b", "c", "d", "e"];
  assert.deepEqual(diffScreen(prev, next), ["d", "e"]);
});

test("diffScreen returns nothing for an unchanged screen and everything after a redraw", () => {
  assert.deepEqual(diffScreen(["a", "b"], ["a", "b", ""]), []);
  assert.deepEqual(diffScreen(["a", "b"], ["totally", "new"]), ["totally", "new"]);
  assert.deepEqual(diffScreen(["a"], []), []);
  assert.equal(sameLines(["x"], ["x"]), true);
  assert.equal(sameLines(["x"], ["y"]), false);
});

test("classifyLine separates tool rows, results, activity, chrome and text", () => {
  assert.equal(classifyLine("⏺ Read(src/lib/room.ts)").kind, "tool");
  assert.equal(classifyLine("⏺ Read(src/lib/room.ts)").tool, "Read");
  assert.equal(classifyLine("● Bash(npm test)").tool, "Bash");
  assert.equal(classifyLine("  ⎿  Read 120 lines").kind, "result");
  assert.equal(classifyLine("  ⎿  Error: file not found").error, true);
  assert.equal(classifyLine("✻ Thinking… (4s · esc to interrupt)").kind, "activity");
  assert.equal(classifyLine("✻ Thinking…").running, true);
  assert.equal(classifyLine("  esc to interrupt").kind, "activity");
  assert.equal(classifyLine("accept edits on (shift+tab to cycle)").kind, "chrome");
  assert.equal(classifyLine("────────────────────").kind, "chrome");
  assert.equal(classifyLine("> ").kind, "chrome");
  assert.equal(classifyLine("I updated the header and ran the tests.").kind, "text");
  assert.equal(classifyLine("Error: ENOSPC").kind, "error");
  assert.equal(classifyLine("  ✗ tests failed").kind, "error");
  assert.equal(classifyLine("").kind, "blank");
});

test("decorateRows marks a pending tool as running only while the agent is active", () => {
  const screen = [
    "⏺ Read(src/a.ts)",
    "  ⎿  Read 12 lines",
    "Here is what I found.",
    "⏺ Edit(src/a.ts)",
    "This is mid-sentence on the next turn",
  ];
  const running = decorateRows(visibleRows(screen), true);
  const tools = running.filter((row) => row.kind === "tool");
  assert.equal(tools.length, 2);
  assert.equal(tools[0].running, false);
  assert.equal(tools[0].error, false);
  assert.equal(tools[1].running, true);
  assert.equal(countTools(running), 2);

  const idle = decorateRows(visibleRows(screen), false);
  assert.equal(idle.filter((row) => row.kind === "tool")[1].running, false);
});

test("decorateRows flags a tool with an error result", () => {
  const rows = decorateRows(
    visibleRows(["⏺ Bash(npm test)", "  ⎿  Error: 2 failing tests", "Done"]),
    true,
  );
  const tool = rows.find((row) => row.kind === "tool");
  assert.equal(tool.error, true);
  assert.equal(tool.running, false);
});

test("activity helpers report the current busy marker", () => {
  assert.equal(busyMarker(["Reading files", "  esc to interrupt"]), true);
  assert.equal(busyMarker(["All done."]), false);
  assert.equal(
    activitySummary(["older line", "✻ Cogitating… (12s · esc to interrupt)"]),
    "Cogitating… (12s · esc to interrupt)",
  );
  assert.equal(activitySummary(["plain text only"]), null);
});

test("formatDuration renders mm:ss", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(65_000), "1:05");
  assert.equal(formatDuration(-5), "0:00");
});

test("tuiInputReady waits for the full-screen TUI composer to paint", () => {
  assert.equal(tuiInputReady([]), false);
  assert.equal(tuiInputReady(["███████ ██ ██ ██ ███████", "Loading…"]), false);
  assert.equal(tuiInputReady(["Chat: New chat", "← for history · ? for help"]), true);
  assert.equal(tuiInputReady(["Ask Freebuff…"]), true);
});

test("visibleRows drops terminal chrome", () => {
  const rows = visibleRows(["Welcome to Claude Code", "? for shortcuts", "Hello"]);
  assert.deepEqual(
    rows.map((row) => row.text),
    ["Hello"],
  );
});
