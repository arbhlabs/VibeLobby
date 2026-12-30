import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTOPILOT_LABELS,
  autopilotState,
  classifyNote,
  flagNotes,
  isHelper,
  pathsIn,
  reportsTestsPassed,
} from "../src/lib/teamState.ts";

const base = { enabled: true, online: true, running: false, queued: 0, activity: null, lastReply: null };

test("autopilot states follow real events only", () => {
  assert.equal(autopilotState({ ...base, enabled: false, online: false }), "off");
  assert.equal(autopilotState({ ...base, online: false, queued: 3 }), "waiting-offline");
  assert.equal(autopilotState({ ...base, running: true, activity: "Needs permission" }), "blocked");
  assert.equal(autopilotState({ ...base, running: true, activity: "Editing files" }), "editing");
  assert.equal(autopilotState({ ...base, running: true, activity: "Running a command" }), "testing");
  assert.equal(autopilotState({ ...base, running: true, activity: null }), "generating");
  assert.equal(autopilotState({ ...base, queued: 2 }), "queued");
  assert.equal(autopilotState({ ...base, lastReply: "Done." }), "ready");
  assert.equal(autopilotState({ ...base, lastReply: "npm test: 14 tests passed" }), "verified");
  assert.equal(autopilotState({ ...base, online: false, lastReply: "14 tests passed" }), "waiting-offline");
  for (const value of Object.values(AUTOPILOT_LABELS)) assert.ok(value.length > 3);
});

test("shared notes are classified by what actually happened", () => {
  assert.equal(classifyNote({ kind: "prompt", text: "Please fix the test" }), "task");
  assert.equal(classifyNote({ kind: "reply", text: "Fixed the parser." }), "reply");
  assert.equal(classifyNote({ kind: "reply", text: "Ran npm test\n  12 passed" }), "test-result");
  assert.equal(classifyNote({ kind: "reply", text: "All tests passed." }), "test-result");
  assert.equal(classifyNote({ kind: "thought", text: "Needs permission: Check Claude on the host computer." }), "blocked");
  assert.equal(classifyNote({ kind: "thought", text: "Ollama · Working on the task" }), "update");
  assert.equal(reportsTestsPassed("I changed the parser"), false);
});

test("stale loops, repeated text and missing paths are flagged", () => {
  const notes = [
    { id: "1", text: "NEXT: refactor kiln/imageio.py — swag loop round 263" },
    { id: "2", text: "Refactor kiln/imageio.py and add tests" },
    { id: "3", text: "refactor   kiln/imageio.py and add tests" },
    { id: "4", text: "Looks fine." },
    { id: "5", text: "Edit src/does-not-exist.ts now" },
  ];
  const known = new Set(["kiln/imageio.py", "src/app.ts"]);
  const flags = flagNotes(notes, known);
  assert.deepEqual(flags["1"], ["stale-loop"]);
  assert.deepEqual(flags["2"], undefined);
  assert.deepEqual(flags["3"], ["repeated"]);
  assert.equal(flags["4"], undefined);
  assert.deepEqual(flags["5"], ["missing-path"]);
  // Without a loaded tree, paths are never flagged.
  assert.deepEqual(flagNotes(notes, null)["5"], undefined);
  assert.deepEqual(flagNotes(notes, new Set())["5"], undefined);
  assert.deepEqual(pathsIn("see kiln/imageio.py, src/a.ts. and https://x.test/a/b.js plus node_modules/pkg/index.js"), ["kiln/imageio.py", "src/a.ts"]);
  // Model tags are not paths.
  assert.deepEqual(pathsIn("koboldcpp/Llama-3.2-3B-Instruct (via aihorde/koboldcpp/Llama-3.2-3B-Instruct)"), []);
  // A real file mentioned next to a model tag is still flagged when missing.
  assert.deepEqual(pathsIn("via koboldcpp/Llama-3.2-3B-Instruct WHERE: kiln/gone.py"), ["kiln/gone.py"]);
});

test("isHelper marks room bots, never a person", () => {
  assert.equal(isHelper({ id: "swag_1a2b", agent: "ollama" }), true);
  assert.equal(isHelper({ id: "mcp_1a2b", agent: "custom" }), true);
  assert.equal(isHelper({ id: "mcp_1a2b" }), true);
  // Someone joining through MCP from their own Claude Code is still a teammate.
  assert.equal(isHelper({ id: "mcp_1a2b", agent: "claude" }), false);
  assert.equal(isHelper({ id: "b7c1d2", agent: "ollama" }), false);
});
