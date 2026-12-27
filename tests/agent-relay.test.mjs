import assert from "node:assert/strict";
import test from "node:test";
import {
  agentPrompt, applyAgentMessage, decodeAgentMessage, encodeAsk, encodeReply, isOpen, markLost,
  MAX_ASK, newAskId, overLimit, passOn,
} from "../src/lib/agentRelay.ts";
import { clientMessage } from "../src/types/protocol.ts";

const id = "a_0123456789ab";
const names = { p1: "Sam", p2: "Alex", p3: "Kim" };
const apply = (list, chat, sender) =>
  applyAgentMessage(list, decodeAgentMessage(chat), sender, (who) => names[who] ?? "", 1);
const asked = () => apply([], encodeAsk({ id, to: "p2", text: "hello" }), "p1");
const reply = (state, text, to = "p1") => encodeReply({ id, to, state, agent: "Claude Code", text });

test("requests and replies survive the trip through chat", () => {
  assert.match(newAskId(), /^a_[a-f0-9]{12}$/);
  assert.deepEqual(decodeAgentMessage(encodeAsk({ id, to: "p2", text: "a\nb" })), {
    kind: "ask", id, to: "p2", text: "a b",
  });
  assert.deepEqual(decodeAgentMessage(reply("done", "one\ntwo")), {
    kind: "reply", id, to: "p1", state: "done", agent: "Claude Code", text: "one\ntwo",
  });
  assert.equal(decodeAgentMessage("hi @agent ask v1"), null);
  assert.equal(decodeAgentMessage("@agent ask v1 id=nope to=p2\nx"), null);
});

test("the longest messages still fit the relay's own limit", () => {
  for (const text of [encodeAsk({ id, to: "p".repeat(64), text: "x".repeat(MAX_ASK) }), reply("done", "é".repeat(9000))])
    assert.ok(clientMessage.safeParse({ type: "chat", text }).success);
  assert.equal(decodeAgentMessage(encodeAsk({ id, to: "p2", text: "x".repeat(MAX_ASK + 1) })), null);
});

test("hidden characters, escape codes and line breaks never reach the agent", () => {
  const [item] = apply([], encodeAsk({ id, to: "p2", text: "a\u001b[31mb\u202ec\u200bd\u0003\re\r\nf" }), "p1");
  assert.equal(item.text, "abcd e f");
  const { text, marker } = agentPrompt({ ...item, fromName: 'S"]\n\u001b[2Jam' });
  assert.doesNotMatch(text, /[\u0000-\u001f\u200b\u202e]/);
  assert.ok(text.startsWith("[Request from S am through VibeLobby] "));
  assert.ok(text.endsWith(marker));
});

test("a slash command from the room stays plain text", () => {
  const [item] = apply([], encodeAsk({ id, to: "p2", text: "/clear" }), "p1");
  assert.match(agentPrompt(item).text, /^\[Request from Sam through VibeLobby\] "\/clear"/);
});

test("only the asked person can answer, and only while it is open", () => {
  const list = asked();
  assert.equal(apply(list, reply("done", "fake"), "p3"), list);
  assert.equal(apply(list, reply("done", "fake", "p3"), "p2"), list);
  assert.equal(apply(list, encodeAsk({ id, to: "p3", text: "again" }), "p1"), list);
  const done = apply(apply(list, reply("running"), "p2"), reply("done", "real"), "p2");
  assert.equal(done[0].reply, "real");
  assert.equal(apply(done, reply("failed", "late"), "p2"), done);
  assert.equal(apply(apply(list, reply("running"), "p2"), reply("waiting"), "p2")[0].state, "running");
});

test("the working clock starts when the work starts, not when it was asked", () => {
  const at = (list, chat, now) =>
    applyAgentMessage(list, decodeAgentMessage(chat), "p2", (who) => names[who], now);
  const waiting = at(asked(), reply("waiting"), 5_000);
  assert.equal(waiting[0].startedAt, null);
  const running = at(waiting, reply("running"), 60_000);
  assert.equal(running[0].startedAt, 60_000);
  assert.equal(at(running, reply("running", "still going"), 90_000)[0].startedAt, 60_000);
});

test("requests are lost when someone leaves, but finished ones stay", () => {
  assert.equal(markLost(asked(), (who) => who === "p2")[0].state, "lost");
  const done = apply(asked(), reply("done", "x"), "p2");
  assert.equal(markLost(done, () => true), done);
});

test("one person cannot flood the approval list", () => {
  let list = [];
  for (let i = 0; i < 5; i++) {
    assert.equal(overLimit(list, "p2", "p1"), false);
    list = apply(list, encodeAsk({ id: `a_00000000000${i}`, to: "p2", text: "x" }), "p1");
  }
  assert.equal(overLimit(list, "p2", "p1"), true);
  assert.equal(overLimit(list, "p2", "p3"), false);
  assert.ok(list.every(isOpen));
});

test("an answer can be passed on within the size limit", () => {
  const [item] = apply(asked(), reply("done", "word ".repeat(790)), "p2");
  const text = passOn(item);
  assert.ok(text.length <= MAX_ASK);
  assert.match(text, /Alex's agent \(Claude Code\) was asked: "hello" It answered: "word/);
});
