import assert from "node:assert/strict";
import test from "node:test";
import { createRunner, createSender, promptWrites, RUN_LIMIT } from "../src/lib/agentRunner.ts";
import { claude, freebuff, snap, trustPrompt } from "./agent-screens.mjs";

const marker = "(ref 0123abcd)";
const prompt = `do it ${marker}`;
const off = { lines: ["%"], solid: ["%"], alt: false, focus: false };

function start() {
  const writes = [];
  let now = 0;
  const runner = createRunner({ kind: "claude", prompt, marker, write: (data) => writes.push(data) });
  const show = (screen, ms, hold) => {
    let status;
    for (const until = now + ms; now < until; ) status = runner.tick(screen, (now += 200), hold);
    return status;
  };
  return { writes, show };
}

test("types the request, presses Enter separately, returns the answer", () => {
  const { writes, show } = start();
  assert.equal(show(claude([]), 1000).phase, "running");
  assert.deepEqual(writes, [prompt]);
  show(claude([], { box: prompt }), 1000);
  assert.deepEqual(writes, [prompt, "\r"]);
  show(claude([`❯ ${prompt}`, "", "✻ Baking… (1s)"]), 1000);
  const end = show(claude([`❯ ${prompt}`, "", "⏺ Finished."]), 4000);
  assert.deepEqual(end, { phase: "ended", state: "done", text: "Finished." });
  assert.equal(writes.length, 2);
});

test("types nothing at a trust question, in a shell, or while held", () => {
  const { writes, show } = start();
  assert.deepEqual(show(trustPrompt, 60_000), { phase: "queued", why: "blocked" });
  assert.deepEqual(show(off, 60_000), { phase: "queued", why: "off" });
  assert.deepEqual(show(claude([]), 60_000, true), { phase: "queued", why: "hold" });
  assert.deepEqual(writes, []);
});

test("never presses Enter when a question appears after typing", () => {
  const { writes, show } = start();
  show(claude([]), 1000);
  assert.equal(show(trustPrompt, 12_000).state, "failed");
  assert.deepEqual(writes, [prompt]);
});

test("a permission question while running only alerts the user", () => {
  const { writes, show } = start();
  show(claude([]), 1000);
  show(claude([], { box: prompt }), 600);
  show(claude([`❯ ${prompt}`, "✻ Baking… (1s)"]), 1000);
  const ask = snap([" Do you want to proceed?", " ❯ 1. Yes", " esc to cancel"]);
  assert.deepEqual(show(ask, 10_000), { phase: "running", needsYou: true });
  assert.equal(writes.length, 2);
});

test("retries Enter once, then reports that it was not sent", () => {
  const { writes, show } = start();
  show(claude([]), 1000);
  const end = show(claude([], { box: prompt }), 12_000);
  assert.equal(end.state, "failed");
  assert.deepEqual(writes, [prompt, "\r", "\r"]);
});

test("a closed agent and a run that never ends both fail", () => {
  for (const [screen, ms] of [[off, 7000], [claude([`❯ ${prompt}`, "✻ Baking… (1s)"]), RUN_LIMIT + 1000]]) {
    const { show } = start();
    show(claude([]), 1000);
    show(claude([], { box: prompt }), 600);
    show(claude([`❯ ${prompt}`, "✻ Baking… (1s)"]), 1000);
    assert.equal(show(screen, ms).state, "failed");
  }
});

function send() {
  const writes = [];
  let now = 0;
  const sender = createSender({ kind: "claude", text: "hello", write: (data) => writes.push(data) });
  const show = (screen, ms) => {
    let status;
    for (const until = now + ms; now < until; ) status = sender.tick(screen, (now += 100));
    return status;
  };
  return { writes, show };
}

test("a composer message waits out a trust question, then is typed and entered", () => {
  const { writes, show } = send();
  assert.equal(show(trustPrompt, 120_000), "blocked");
  assert.deepEqual(writes, []);
  assert.equal(show(claude([]), 600), "waiting");
  assert.deepEqual(writes, ["hello"]);
  assert.equal(show(claude([], { box: "hello" }), 600), "sent");
  assert.deepEqual(writes, ["hello", "\r"]);
  show(claude([]), 5000);
  assert.equal(writes.length, 2);
});

test("a composer message is never typed into a screen it cannot read", () => {
  const unknown = snap(["Some new question?", "  a) yes", "  b) no"]);
  for (const screen of [unknown, off]) {
    const { writes, show } = send();
    assert.equal(show(screen, 15_000), "waiting");
    assert.equal(show(screen, 15_000), "failed");
    assert.deepEqual(writes, []);
  }
});

test("a composer message does not join text already in the box", () => {
  const { writes, show } = send();
  assert.equal(show(claude([], { box: "half a thought" }), 8000), "failed");
  assert.deepEqual(writes, []);
});

test("a composer message gets no Enter when a question appears after typing", () => {
  const { writes, show } = send();
  show(claude([]), 600);
  assert.equal(show(trustPrompt, 60_000), "blocked");
  assert.equal(show(claude([]), 12_000), "failed");
  assert.deepEqual(writes, ["hello"]);
});

const paste = (text) => `\x1b[200~${text}\x1b[201~`;

test("Freebuff gets pastes, because it reads a typed ? as its help key", () => {
  assert.deepEqual(promptWrites("claude", "why?"), ["why?"]);
  assert.deepEqual(promptWrites("freebuff", "why?"), [paste("why?")]);
});

test("text cannot smuggle Enter, escape codes or the end of a paste", () => {
  assert.deepEqual(promptWrites("claude", "a\r\x1b[Ab\x03"), ["a[Ab"]);
  assert.deepEqual(promptWrites("freebuff", "a\x1b[201~\rb"), [paste("a[201~b")]);
});

test("long text reaches Freebuff in separate pieces, then Enter", () => {
  const text = "x".repeat(3200);
  for (const make of [createRunner, createSender]) {
    const writes = [];
    let now = 0;
    const job = make({ kind: "freebuff", prompt: text, text, marker, write: (data) => writes.push([now, data]) });
    const show = (screen, ms) => {
      for (const until = now + ms; now < until; ) job.tick(screen, (now += 50));
    };
    show(freebuff([]), 600);
    assert.equal(writes.length, 1);
    show(freebuff([], { box: "xxx" }), 1500);
    assert.deepEqual(writes.map(([, data]) => data.length), [1512, 1512, 212, 1]);
    assert.equal(writes[3][1], "\r");
    for (let i = 1; i < 4; i++) assert.ok(writes[i][0] - writes[i - 1][0] >= 250);
  }
});

test("the rest of a long text is held back when a question appears", () => {
  const writes = [];
  let now = 0;
  const job = createRunner({ kind: "freebuff", prompt: "x".repeat(3200), marker, write: (data) => writes.push(data) });
  for (; now < 600; now += 50) job.tick(freebuff([]), now);
  for (; now < 9000; now += 50) job.tick(trustPrompt, now);
  assert.equal(writes.length, 1);
});
