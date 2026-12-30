import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { forgetRoom, loadRoom, saveRoom, validRoom } from "../src/lib/savedRoom.ts";

const relay = "wss://vibelobby-relay.example.workers.dev";
const kiln = "C:\\Users\\sam\\Projects\\kiln";

beforeEach(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
});

test("a project gets its own room back after a restart", () => {
  saveRoom(kiln, "VIBE-ABC123", relay);
  assert.deepEqual(loadRoom(kiln), { code: "VIBE-ABC123", endpoint: relay });
});

test("another project never inherits the room", () => {
  saveRoom(kiln, "VIBE-ABC123", relay);
  assert.equal(loadRoom("C:\\Users\\sam\\Projects\\other"), null);
});

test("two projects keep two rooms", () => {
  saveRoom(kiln, "VIBE-ABC123", relay);
  saveRoom("/Users/jo/app", "VIBE-AAAAAA", relay);
  assert.equal(loadRoom(kiln).code, "VIBE-ABC123");
  assert.equal(loadRoom("/Users/jo/app").code, "VIBE-AAAAAA");
});

test("the same Windows folder matches whatever its slashes or case", () => {
  saveRoom(kiln, "VIBE-ABC123", relay);
  assert.equal(loadRoom("c:/users/SAM/projects/kiln/").code, "VIBE-ABC123");
});

test("Mac and Linux folders stay case sensitive", () => {
  saveRoom("/home/sam/Kiln", "VIBE-ABC123", relay);
  assert.equal(loadRoom("/home/sam/kiln"), null);
});

test("leaving a room forgets only that project's room", () => {
  saveRoom(kiln, "VIBE-ABC123", relay);
  saveRoom("/Users/jo/app", "VIBE-AAAAAA", relay);
  forgetRoom(kiln);
  assert.equal(loadRoom(kiln), null);
  assert.equal(loadRoom("/Users/jo/app").code, "VIBE-AAAAAA");
});

test("a damaged or tampered save opens solo instead of connecting", () => {
  for (const raw of ["{", "[]", "null", '{"c:/users/sam/projects/kiln":{"code":"../x","endpoint":"wss://a.b"}}', '{"c:/users/sam/projects/kiln":{"code":"VIBE-ABC123","endpoint":"https://a.b/path"}}']) {
    localStorage.setItem("vibelobby.rooms", raw);
    assert.equal(loadRoom(kiln), null, raw);
  }
});

test("a local test relay is allowed, plain ws elsewhere is not", () => {
  assert.equal(validRoom("VIBE-ABC123", "ws://localhost:8787"), true);
  assert.equal(validRoom("VIBE-ABC123", "ws://127.0.0.1:8787"), true);
  assert.equal(validRoom("VIBE-ABC123", "ws://relay.example.com"), false);
});

test("blocked storage does not break the app", () => {
  globalThis.localStorage = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
  };
  saveRoom(kiln, "VIBE-ABC123", relay);
  forgetRoom(kiln);
  assert.equal(loadRoom(kiln), null);
});
