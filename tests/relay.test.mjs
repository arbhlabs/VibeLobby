import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import React from "react";
import { act, create } from "react-test-renderer";
import { WebSocket } from "ws";
import { unstable_dev } from "wrangler";
import { serverMessage } from "../src/types/protocol.ts";
import { Room, route } from "../relay/src/room.ts";
import { updateLocks, useRoomSocket } from "../src/hooks/useRoomSocket.ts";

const player = id => ({ id, name: id, status: "active" });
const join = id => ({ type: "join", player: player(id) });
async function until(test) {
  for (let i = 0; i < 250; i++) {
    if (test()) return;
    await sleep(20);
  }
  assert.fail("Timed out waiting for " + test);
}

async function client(t, base, code) {
  const ws = new WebSocket(base + "/ws/" + code);
  t.after(() => ws.terminate());
  const messages = [];
  ws.on("message", data => messages.push(serverMessage.parse(JSON.parse(data))));
  await once(ws, "open");
  return {
    ws,
    send: msg => ws.send(JSON.stringify(msg)),
    async next(type) {
      await until(() => messages.length);
      const msg = messages.shift();
      assert.equal(msg.type, type);
      return msg;
    },
  };
}

async function exercise(t, base) {
  const a = await client(t, base, "abc");
  a.send(join("a"));
  assert.deepEqual((await a.next("snapshot")).state.players, [player("a")]);
  const timer = { remainingMs: 2000, startedAt: Date.now() };
  for (const msg of [
    { type: "bus_update", content: "ready ✓" },
    { type: "timer", timer },
    { type: "chaos", modifier: "swap" },
    { type: "presence", status: "idle" },
  ]) {
    a.send(msg);
    await a.next(msg.type);
  }
  a.send({ type: "challenge_add", challenge: { id: "c_1", author: "spoof", text: "Why use this over Slack?", createdAt: 1 } });
  const added = await a.next("challenge_add");
  assert.equal(added.challenge.author, "a");
  assert.equal(added.challenge.text, "Why use this over Slack?");
  assert.equal(added.challenge.resolved, false);
  assert.ok(added.challenge.createdAt > 1);
  const b = await client(t, base, "ABC");
  b.send(join("b"));
  const { challenges: found, ...snapB } = (await b.next("snapshot")).state;
  assert.deepEqual(found, [{ ...added.challenge }]);
  assert.deepEqual(snapB, {
    players: [{ ...player("a"), status: "idle" }, player("b")],
    bus: "ready ✓", timer, chaos: "swap",
    agentFeed: [],
  });
  assert.equal((await a.next("join")).playerId, "b");
  b.send({ type: "challenge_answer", id: "c_1", answer: "  It is solo first.  " });
  assert.equal((await a.next("challenge_answer")).answer, "It is solo first.");
  await b.next("challenge_answer");
  a.send({ type: "challenge_resolve", id: "c_1", resolved: true });
  assert.equal((await b.next("challenge_resolve")).resolved, true);
  await a.next("challenge_resolve");
  const other = await client(t, base, "other");
  other.send(join("a"));
  assert.equal((await other.next("snapshot")).state.bus, "");
  for (const msg of [
    { type: "chat", text: "hello" }, { type: "file_touch", path: "src/a.ts" },
    { type: "git_sync", branch: "main", commit: "a1b2c3d" },
  ]) {
    b.send({ ...msg, playerId: "fake" });
    assert.equal((await a.next(msg.type)).playerId, "b");
    await b.next(msg.type);
  }
  b.send({ type: "team_prompt", id: "task", text: "Review this" });
  const task = (await a.next("agent_note")).note;
  assert.equal(task.kind, "prompt");
  assert.equal((await b.next("agent_note")).note.id, task.id);
  for (const [client, id, kind] of [[a, "progress", "thought"], [a, "one", "reply"], [b, "two", "reply"]]) {
    client.send({ type: "agent_note", note: { ...task, id, kind, text: id, owner: "fake" } });
    const event = await a.next("agent_note");
    assert.equal(event.note.from, client === a ? "a" : "b");
    assert.notEqual(event.note.owner, "fake");
    assert.deepEqual((await b.next("agent_note")).note, event.note);
  }
  b.ws.close();
  assert.equal((await a.next("leave")).playerId, "b");
  const bad = await client(t, base, "ABC");
  bad.send({ type: "bus_update", content: "unjoined" });
  assert.equal((await once(bad.ws, "close"))[0], 1008);
  const c = await client(t, base, "abc");
  c.send(join("c"));
  const snapC = (await c.next("snapshot")).state;
  assert.equal(snapC.bus, "ready ✓");
  assert.deepEqual(snapC.agentFeed.map(n => n.id), ["task", "progress", "one", "two"]);
  assert.equal(snapC.challenges.length, 1);
  assert.equal(snapC.challenges[0].answer, "It is solo first.");
  assert.equal(snapC.challenges[0].resolved, true);
  a.send({ type: "leave" });
  assert.equal((await c.next("leave")).playerId, "a");
  c.ws.send("{");
  assert.equal((await once(c.ws, "close"))[0], 1007);
}

function local() {
  return spawn(process.execPath, ["relay/local-server.mjs"], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
}

test("Node relay, hook reconnect and cleanup", { timeout: 25000 }, async t => {
  let process = local();
  t.after(() => process.kill());
  await once(process.stdout, "data");
  const base = "ws://127.0.0.1:8787";
  const health = await fetch("http://127.0.0.1:8787/health");
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(await health.json(), { ok: true });
  await exercise(t, base);
  let current;
  function Probe() { current = useRoomSocket("hook", player("probe")); return null; }
  let view;
  act(() => { view = create(React.createElement(Probe)); });
  t.after(() => act(() => view.unmount()));
  await until(() => current.status === "connected");
  assert.ok(current.touchFile("src/index.ts"));
  await until(() => current.locks.length === 1);
  assert.equal(current.events.at(-1).type, "file_touch");
  process.kill();
  await once(process, "exit");
  await until(() => current.status === "reconnecting");
  assert.equal(current.chat("offline"), false);
  assert.equal(current.locks.length, 0);
  process = local();
  await once(process.stdout, "data");
  await until(() => current.status === "connected");
  assert.equal(current.room.players.length, 1);
  act(() => current.leave());
  assert.equal(current.status, "offline");
});

test("Worker and SQLite Durable Object on workerd", { timeout: 30000 }, async t => {
  const worker = await unstable_dev("relay/src/index.ts", {
    config: "relay/wrangler.toml", local: true, persist: false, port: 0,
    experimental: { disableExperimentalWarning: true, watch: false },
  });
  t.after(() => worker.stop());
  await exercise(t, "ws://127.0.0.1:" + worker.port);
  const health = await fetch("http://127.0.0.1:" + worker.port + "/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
});

test("locks expire independently per player and path after 30 seconds", () => {
  const touch = { type: "file_touch", playerId: "a", path: "a.ts" };
  let locks = updateLocks([], touch, 0);
  locks = updateLocks(locks, { ...touch, playerId: "b" }, 0);
  locks = updateLocks(locks, { ...touch, path: "b.ts" }, 10);
  locks = updateLocks(locks, touch, 100);
  assert.equal(locks.length, 3);
  assert.deepEqual(updateLocks(locks, { type: "chat" }, 30010),
    [{ playerId: "a", path: "a.ts", expiresAt: 30100 }]);
  assert.deepEqual(updateLocks(locks, { type: "leave", playerId: "a" }, 30000), []);
});

test("room presence keeps every CLI agent name, including Freebuff", () => {
  const room = new Room();
  for (const agent of ["freebuff", "opendevin", "copilot", "antigravity"]) {
    let snapshot;
    const peer = {
      send: raw => { snapshot = JSON.parse(raw); },
      close: () => assert.fail("unexpected close"),
    };
    const id = "p-" + agent;
    room.receive(peer, JSON.stringify({ type: "join", player: { id, name: agent, agent, status: "idle" } }));
    assert.equal(JSON.parse(JSON.stringify(snapshot)).state.players.find(p => p.id === id).agent, agent);
  }
});

test("room reconstruction restores only attached players and persisted data", () => {
  assert.equal(route("//["), undefined);
  assert.equal(route("/ws/abc/extra"), undefined);
  let saved, attachment, received;
  const peer = {
    send: raw => { received = serverMessage.parse(JSON.parse(raw)); },
    close: () => assert.fail("unexpected close"),
    serializeAttachment: value => { attachment = structuredClone(value); },
  };
  const room = new Room(undefined, state => { saved = structuredClone(state); });
  room.receive(peer, JSON.stringify(join("a")));
  room.receive(peer, JSON.stringify({ type: "presence", status: "away" }));
  room.receive(peer, JSON.stringify({ type: "bus_update", content: "persisted" }));
  const restored = new Room(saved);
  restored.restore(peer, attachment);
  restored.restore({}, null);
  let snapshot;
  restored.receive({ send: raw => { snapshot = JSON.parse(raw); } }, JSON.stringify(join("b")));
  assert.equal(snapshot.state.bus, "persisted");
  assert.deepEqual(snapshot.state.players, [{ ...player("a"), status: "away" }, player("b")]);
  assert.equal(received.type, "join");
});
