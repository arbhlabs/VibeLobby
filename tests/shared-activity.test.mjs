import test from "node:test";
import assert from "node:assert/strict";
import { sharedActivity } from "../src/lib/agentView.ts";

test("share a category, never terminal contents or credentials", () => {
  assert.equal(sharedActivity(["● Bash(echo SECRET)"]), "Running a command");
  assert.equal(sharedActivity(["⏺ Read(/private/key)","● Edit(private)"]), "Editing files");
  assert.equal(sharedActivity(["PS C:\\Users\\example>", "I was editing files"]), null);
});
test("an explicit permission request is distinct from an idle connection", () => {
  assert.equal(sharedActivity(["Would you like to run the following command?", "echo SECRET"]), "Needs permission");
  assert.equal(sharedActivity([]), null);
  assert.equal(sharedActivity(["Idle"]), null);
});
