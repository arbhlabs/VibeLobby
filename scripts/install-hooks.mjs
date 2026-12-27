import { execSync } from "node:child_process";
import { chmodSync } from "node:fs";

// Every commit in this repo gets the CLA sign-off, for people and for agents.
try {
  execSync("git config core.hooksPath .githooks", { stdio: "ignore" });
  try {
    chmodSync(".githooks/commit-msg", 0o755);
  } catch {
    /* Windows ignores the bit. */
  }
  console.log("Git hooks ready: commits get the CLA Signed-off-by line automatically.");
} catch {
  console.log("Not a git checkout, so no hooks were installed.");
}
