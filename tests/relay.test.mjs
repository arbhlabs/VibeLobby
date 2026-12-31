import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import React from "react";
import { act, create } from "react-test-renderer";
import { WebSocket, WebSocketServer } from "ws";
import { unstable_dev } from "wrangler";
import { emptyRoom, PROBE_TIMEOUT_MS, serverMessage } from "../src/types/protocol.ts";
import { Room, route } from "../relay/src/room.ts";
import { retryDelay, updateLocks, useRoomSocket } from "../src/hooks/useRoomSocket.ts";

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
  // The old socket holds the session ID, never closes and never answers the
  // probe (a sleeping laptop or half-open connection). The relay evicts it
  // after a bounded wait and the new connection recovers on its own.
  const previous = await client(t, base, "hook");
  previous.send(join("probe"));
  await previous.next("snapshot");
  let current;
  function Probe() { current = useRoomSocket("hook", player("probe")); return null; }
  let view;
  act(() => { view = create(React.createElement(Probe)); });
  t.after(() => act(() => view.unmount()));
  const closed = once(previous.ws, "close");
  await until(() => current.status === "connected");
  assert.equal((await closed)[0], 4001);
  assert.equal(current.room.players.length, 1);
  assert.ok(current.lastSyncAt > 0);
  assert.equal(current.nextRetryAt, null);
  assert.ok(current.touchFile("src/index.ts"));
  await until(() => current.locks.length === 1);
  assert.equal(current.events.at(-1).type, "file_touch");
  process.kill();
  await once(process, "exit");
  await until(() => current.status === "reconnecting");
  assert.equal(current.chat("offline"), false);
  assert.equal(current.locks.length, 0);
  assert.ok(current.nextRetryAt >= Date.now());
  assert.ok(current.attempt >= 1);
  process = local();
  await once(process.stdout, "data");
  // The Reconnect action skips the remaining backoff.
  act(() => current.reconnectNow());
  await until(() => current.status === "connected");
  assert.equal(current.room.players.length, 1);
  act(() => current.leave());
  assert.equal(current.status, "offline");
});

test("stale socket is evicted after a bounded probe; a live one keeps its seat", { timeout: 10000 }, async () => {
  // 1. Silent old socket: never answers the probe and never closes.
  const room = new Room();
  const oldInbox = [];
  const oldClosed = [];
  const oldPeer = {
    send: raw => oldInbox.push(JSON.parse(raw)),
    close: (code, reason) => oldClosed.push([code, reason]),
  };
  const otherInbox = [];
  const otherPeer = { send: raw => otherInbox.push(JSON.parse(raw)), close: () => assert.fail("other player closed") };
  room.receive(oldPeer, JSON.stringify(join("a")));
  assert.equal(oldInbox.at(-1).type, "snapshot");
  room.receive(otherPeer, JSON.stringify(join("b")));
  const newcomerInbox = [];
  const newcomerClosed = [];
  const newcomer = {
    send: raw => newcomerInbox.push(JSON.parse(raw)),
    close: (code, reason) => newcomerClosed.push([code, reason]),
  };
  const started = Date.now();
  room.receive(newcomer, JSON.stringify(join("a")));
  assert.equal(oldInbox.at(-1).type, "probe");
  assert.equal(newcomerInbox.length, 0, "admitted only after the probe window");
  assert.equal(serverMessage.parse(otherInbox.at(-1)).type, "snapshot");
  await sleep(PROBE_TIMEOUT_MS + 150);
  assert.ok(Date.now() - started >= PROBE_TIMEOUT_MS - 20);
  const snap = serverMessage.parse(newcomerInbox.at(-1));
  assert.equal(snap.type, "snapshot");
  assert.deepEqual(snap.state.players.map(p => p.id).sort(), ["a", "b"]);
  assert.deepEqual(oldClosed, [[4001, "Session replaced"]]);
  assert.equal(newcomerClosed.length, 0);
  // The different player id was never probed, closed or removed.
  assert.ok(!otherInbox.some(m => m.type === "probe"));
  const seenByOther = otherInbox.slice(1).map(m => serverMessage.parse(m).type);
  assert.deepEqual(seenByOther, ["leave", "join"]);
  assert.equal(serverMessage.parse(otherInbox[1]).playerId, "a");
});

test("a live holder answers the probe and keeps the seat (two windows)", { timeout: 10000 }, async () => {
  const room = new Room();
  const liveInbox = [];
  const liveClosed = [];
  const live = {
    send: raw => liveInbox.push(JSON.parse(raw)),
    close: (code, reason) => liveClosed.push([code, reason]),
  };
  room.receive(live, JSON.stringify(join("a")));
  const waitingClosed = [];
  const waitingInbox = [];
  const waiting = {
    send: raw => waitingInbox.push(JSON.parse(raw)),
    close: (code, reason) => waitingClosed.push([code, reason]),
  };
  room.receive(waiting, JSON.stringify(join("a")));
  const probe = liveInbox.at(-1);
  assert.equal(probe.type, "probe");
  assert.equal(waitingInbox.length, 0, "the newcomer waits while the holder is asked");
  // A wrong nonce from another socket changes nothing.
  const strangerClosed = [];
  const stranger = { send: () => {}, close: (code, reason) => strangerClosed.push([code, reason]) };
  room.receive(stranger, JSON.stringify(join("c")));
  room.receive(stranger, JSON.stringify({ type: "probe_ack", nonce: "wrong" }));
  assert.deepEqual(strangerClosed, []);
  assert.equal(waitingClosed.length, 0);
  assert.equal(waitingInbox.length, 0);
  // The live window answers and keeps the seat.
  room.receive(live, JSON.stringify({ type: "probe_ack", nonce: probe.nonce }));
  assert.deepEqual(waitingClosed, [[1008, "Player already joined"]]);
  assert.equal(waitingInbox.length, 0);
  assert.deepEqual(liveClosed, []);
  await sleep(PROBE_TIMEOUT_MS + 100);
  assert.deepEqual(liveClosed, [], "live window is never evicted");
  // The live holder still owns the room.
  let heard;
  const watcher = { send: raw => { heard = JSON.parse(raw); }, close: () => {} };
  room.receive(watcher, JSON.stringify(join("b")));
  liveInbox.length = 0;
  room.receive(live, JSON.stringify({ type: "chat", text: "still here" }));
  assert.equal(liveInbox.at(-1).text, "still here");
  assert.equal(JSON.parse(JSON.stringify(heard)).text, "still here");
  assert.deepEqual(strangerClosed, []);
});

test("two windows with the same identity: the live one keeps the seat", { timeout: 15000 }, async t => {
  const process = local();
  t.after(() => process.kill());
  await once(process.stdout, "data");
  let first, second;
  function One() { first = useRoomSocket("twins", player("twin")); return null; }
  function Two() { second = useRoomSocket("twins", player("twin")); return null; }
  let a, b;
  act(() => { a = create(React.createElement(One)); });
  t.after(() => act(() => a.unmount()));
  await until(() => first.status === "connected");
  act(() => { b = create(React.createElement(Two)); });
  await until(() => second.status === "reconnecting");
  assert.match(second.error, /still held by an earlier connection/);
  assert.ok(second.nextRetryAt > Date.now());
  assert.equal(first.status, "connected");
  assert.equal(first.room.players.length, 1);
  assert.equal(first.error, null);
  act(() => b.unmount());
});

test("switching agent on the same session rejoins as the new agent", { timeout: 15000 }, async t => {
  const process = local();
  t.after(() => process.kill());
  await once(process.stdout, "data");
  let current;
  function Probe({ agent }) {
    current = useRoomSocket("switch", { id: "p-switch", name: "P", agent, status: "active" });
    return null;
  }
  let view;
  act(() => { view = create(React.createElement(Probe, { agent: "claude" })); });
  t.after(() => act(() => view.unmount()));
  await until(() => current.status === "connected");
  assert.equal(current.room.players[0].agent, "claude");
  act(() => view.update(React.createElement(Probe, { agent: "codex" })));
  await until(() => current.status === "connected" && current.room.players[0]?.agent === "codex");
  assert.equal(current.room.players.length, 1);
});

async function fakeRelay(mode) {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(wss, "listening");
  let connections = 0;
  const seen = [];
  wss.on("connection", ws => {
    connections += 1;
    ws.on("message", data => {
      const msg = JSON.parse(data.toString());
      seen.push(msg.type);
      if (msg.type === "join") ws.send(JSON.stringify({ type: "snapshot", state: emptyRoom(), timestamp: Date.now() }));
      // The relay answers ping with pong; in "silent" mode (a frozen machine) it sends nothing.
      if (mode === "live" && msg.type === "ping") ws.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
    });
    if (mode === "live") ws.send(JSON.stringify({ type: "probe", nonce: "abc123", timestamp: Date.now() }));
  });
  return { wss, seen, url: "ws://127.0.0.1:" + wss.address().port, count: () => connections };
}

test("sleep/resume: a silent socket is detected and replaced", { timeout: 15000 }, async t => {
  const relay = await fakeRelay("silent");
  t.after(() => relay.wss.close());
  let current;
  function Probe() {
    current = useRoomSocket("sleep", player("sleeper"), relay.url, undefined, { heartbeatMs: 40, silenceMs: 120 });
    return null;
  }
  let view;
  act(() => { view = create(React.createElement(Probe)); });
  t.after(() => act(() => view.unmount()));
  await until(() => current.status === "connected");
  await until(() => relay.seen.includes("ping"));
  await until(() => relay.count() >= 2);
  await until(() => current.status === "connected");
  assert.ok(current.lastSyncAt > 0);
});

test("a responsive socket answers probes and stays connected", { timeout: 15000 }, async t => {
  const relay = await fakeRelay("live");
  t.after(() => relay.wss.close());
  let current;
  function Probe() {
    current = useRoomSocket("awake", player("awake"), relay.url, undefined, { heartbeatMs: 30, silenceMs: 120 });
    return null;
  }
  let view;
  act(() => { view = create(React.createElement(Probe)); });
  t.after(() => act(() => view.unmount()));
  await until(() => current.status === "connected");
  await sleep(350);
  assert.equal(relay.count(), 1);
  assert.equal(current.status, "connected");
  assert.ok(relay.seen.includes("probe_ack"));
  assert.ok(relay.seen.filter(t => t === "ping").length >= 3, "heartbeat is ping/pong");
  assert.ok(!relay.seen.includes("presence"), "heartbeat no longer uses presence");
  assert.equal(retryDelay(0), 500);
  assert.equal(retryDelay(10), 15000);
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
