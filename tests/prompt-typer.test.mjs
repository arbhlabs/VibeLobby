import test from "node:test";
import assert from "node:assert/strict";
import { ENTER_DELAY, cliUp, createPromptTyper, promptReady, waitingForChoice } from "../src/lib/promptTyper.ts";

const START = "\x1b[200~";
const END = "\x1b[201~";

test("the prompt and Enter never travel in one chunk", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  const typer = createPromptTyper((data) => sent.push(data));
  typer.send("fix the bug", true);
  assert.deepEqual(sent, [START + "fix the bug" + END]);
  t.mock.timers.tick(ENTER_DELAY);
  assert.deepEqual(sent, [START + "fix the bug" + END, "\r"]);
});

test("a CLI without marked paste gets the plain text", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  createPromptTyper((data) => sent.push(data)).send("hello", false);
  t.mock.timers.tick(ENTER_DELAY);
  assert.deepEqual(sent, ["hello", "\r"]);
});

test("two quick prompts are sent one after the other", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  const typer = createPromptTyper((data) => sent.push(data));
  typer.send("one", false);
  typer.send("two", false);
  t.mock.timers.tick(ENTER_DELAY);
  t.mock.timers.tick(ENTER_DELAY);
  assert.deepEqual(sent, ["one", "\r", "two", "\r"]);
});

test("cancel drops the Enter and everything still waiting", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  const typer = createPromptTyper((data) => sent.push(data));
  typer.send("one", false);
  typer.send("two", false);
  typer.cancel();
  t.mock.timers.tick(ENTER_DELAY * 4);
  assert.deepEqual(sent, ["one"]);
  typer.send("three", false);
  t.mock.timers.tick(ENTER_DELAY);
  assert.deepEqual(sent, ["one", "three", "\r"]);
});

test("a teammate's text cannot end the paste early or send control keys", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  createPromptTyper((data) => sent.push(data)).send(`a${END}\rb\x03\r\nc\td`, true);
  assert.deepEqual(sent, [`${START}a[201~\nb\nc\td${END}`]);
});

test("plain text keeps no line breaks, because each one would press Enter", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  createPromptTyper((data) => sent.push(data)).send("a\nb\r\nc", false);
  assert.deepEqual(sent, ["a b c"]);
});

test("the first prompt waits until the CLI is really up", () => {
  const starting = { marksPaste: false, fullScreen: false };
  const up = { marksPaste: true, fullScreen: true };
  // Claude Code goes quiet for over a second before its screen appears.
  assert.equal(promptReady({ elapsed: 1500, quiet: 1400, cli: starting }), false);
  assert.equal(promptReady({ elapsed: 3100, quiet: 100, cli: up }), false);
  assert.equal(promptReady({ elapsed: 3600, quiet: 500, cli: up }), true);
});

test("a CLI that never announces itself still gets the prompt", () => {
  const plain = { marksPaste: false, fullScreen: false };
  assert.equal(promptReady({ elapsed: 5200, quiet: 300, cli: plain }), false);
  assert.equal(promptReady({ elapsed: 5200, quiet: 1000, cli: plain }), true);
  assert.equal(promptReady({ elapsed: 15100, quiet: 0, cli: plain }), true);
});

test("a question with choices on screen is recognised", () => {
  assert.equal(
    waitingForChoice(["Do you trust the files in this folder?", "", "❯ 1. Yes, I trust this folder", "  2. No, exit", "", "Enter to confirm · Esc to cancel"]),
    true,
  );
  assert.equal(
    waitingForChoice(["Do you want to proceed?", "  1. Yes", "❯ 2. Yes, and don't ask again", "  3. No", "", "Esc to cancel · Tab to amend"]),
    true,
  );
});

test("normal work and a typed list are not a question", () => {
  assert.equal(waitingForChoice(["✻ Working… (esc to interrupt)", "", "❯ "]), false);
  assert.equal(waitingForChoice(["❯ 1. first thing", "  2. second thing", "", "auto mode on"]), false);
  assert.equal(waitingForChoice([]), false);
});

test("a waiting question holds the prompt back, however long it takes", () => {
  const cli = { marksPaste: true, fullScreen: true, asking: true };
  assert.equal(promptReady({ elapsed: 60_000, quiet: 60_000, cli }), false);
});

test("the agent is up in paste mode or full screen, and gone without both", () => {
  assert.equal(cliUp({ marksPaste: true, fullScreen: false, asking: false }), true);
  assert.equal(cliUp({ marksPaste: false, fullScreen: true, asking: false }), true);
  assert.equal(cliUp({ marksPaste: false, fullScreen: false, asking: false }), false);
});
