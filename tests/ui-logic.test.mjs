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
  parseUsage,
  sameLines,
  usageCommand,
  usageLevel,
  usageScreenDelta,
  visibleRows,
} from "../src/lib/agentView.ts";

test("usage commands are limited to known agent CLIs", () => {
  assert.equal(usageCommand("claude"), "/status");
  assert.equal(usageCommand("codex"), "/usage");
  assert.equal(usageCommand("opencode"), "/usage");
  assert.equal(usageCommand("custom"), null);
});

test("usage colors change at the requested remaining-percentage thresholds", () => {
  assert.equal(usageLevel(9.9), "critical");
  assert.equal(usageLevel(10), "low");
  assert.equal(usageLevel(24.9), "low");
  assert.equal(usageLevel(25), "normal");
  assert.equal(usageLevel(), "normal");
});

test("usage parser recognizes quota windows and reset text without confusing used and left", () => {
  assert.deepEqual(parseUsage(["\u001b[32m│ 5h limit: 30% used │ resets in 2h 5m │\u001b[0m"]), {
    label: "5h 70% left",
    percentRemaining: 70,
    resetText: "resets in 2h 5m",
    rawHint: "5h limit: 30% used │ resets in 2h 5m",
  });
  assert.deepEqual(parseUsage(["Weekly quota: 12% remaining", "Resets at 10:00"]), {
    label: "Weekly 12% left",
    percentRemaining: 12,
    resetText: "Resets at 10:00",
    rawHint: "Weekly quota: 12% remaining | Resets at 10:00",
  });
  assert.equal(parseUsage(["45% left"])?.percentRemaining, 45);
  assert.equal(parseUsage(["Quota: 20% used, 80% remaining"])?.percentRemaining, 80);
  assert.equal(parseUsage(["Credits remaining: 42"])?.label, "Credits remaining: 42");
  assert.equal(parseUsage(["weekly usage: 101% used"]), null);
});

test("usage parser keeps cost, tokens and context distinct from quota", () => {
  assert.equal(parseUsage(["Session cost: $1.23"])?.label, "Session cost: $1.23");
  assert.equal(parseUsage(["Tokens used: 12,000"])?.label, "Tokens used: 12,000");
  assert.equal(parseUsage(["Total tokens: 12,000"])?.label, "Total tokens: 12,000");
  assert.deepEqual(parseUsage(["Context: 32% used"]), {
    label: "Context 32% used", rawHint: "Context: 32% used",
  });
});

test("usage parser ignores unrelated output and preserves the latest useful snapshot", () => {
  assert.equal(parseUsage(["Build 50% complete", "50% left in tests", "no usage shown"]), null);
  assert.equal(parseUsage(["The session cost is unknown"]), null);
  assert.equal(parseUsage(["quota: 1000% left", "quota: -2% left"]), null);
  const first = parseUsage(["5h limit: 80% left"]);
  assert.strictEqual(parseUsage(["unrelated output"], first), first);
  assert.strictEqual(parseUsage(["5h limit: 80% left"], first), first);
  assert.equal(parseUsage(["Weekly limit: 9% left"], first)?.percentRemaining, 9);
  assert.equal(parseUsage(["5h limit: 80% left", "Weekly limit: 9% left"])?.percentRemaining, 9);
});

test("usage screen changes exclude unchanged rows after a redraw", () => {
  assert.deepEqual(usageScreenDelta(["5h limit: 80% left", "old"], ["5h limit: 80% left", "new"]), ["new"]);
  assert.deepEqual(usageScreenDelta(["5h limit: 80% left"], ["5h limit: 80% left", "5h limit: 80% left"]), ["5h limit: 80% left"]);
});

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

test("visibleRows drops terminal chrome", () => {
  const rows = visibleRows(["Welcome to Claude Code", "? for shortcuts", "Hello"]);
  assert.deepEqual(
    rows.map((row) => row.text),
    ["Hello"],
  );
});
