#!/usr/bin/env node
// VibeLobby MCP server: lets any agent talk to a room without the app window.
//
// It connects to the VibeLobby relay as a normal room player, then answers
// Model Context Protocol calls on stdin/stdout. No dependencies: Node 22+ has
// a global WebSocket.
//
//   VIBELOBBY_ROOM=VIBE-EBE102 node mcp/vibelobby.mjs
//
// Environment:
//   VIBELOBBY_RELAY  wss://vibelobby-relay.steep-thunder-6d3a.workers.dev
//   VIBELOBBY_ROOM   room code, for example VIBE-EBE102
//   VIBELOBBY_NAME   name other people see, default "MCP agent"

import { createInterface } from "node:readline";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const RELAY = process.env.VIBELOBBY_RELAY || "wss://vibelobby-relay.steep-thunder-6d3a.workers.dev";
const ROOM = (process.env.VIBELOBBY_ROOM || "").trim().toUpperCase();
const NAME = (process.env.VIBELOBBY_NAME || "MCP agent").slice(0, 64);
const AGENT = process.env.VIBELOBBY_AGENT || "custom";
const ME = "mcp_" + Math.random().toString(36).slice(2, 10);

let ws = null;
let ready = null;
let online = false;
let state = { players: [], challenges: [], agentFeed: [], bus: "" };
let events = [];

function log(...args) {
  // stdout is the MCP channel, so logs go to stderr.
  console.error("[vibelobby-mcp]", ...args);
}

function send(message) {
  if (!ws || ws.readyState !== 1) return false;
  ws.send(JSON.stringify(message));
  return true;
}

function connect() {
  if (ready) return ready;
  if (!ROOM) return Promise.reject(new Error("VIBELOBBY_ROOM is not set"));
  ready = new Promise((resolve, reject) => {
    const url = new URL("/ws/" + ROOM, RELAY);
    const socket = new WebSocket(url);
    ws = socket;
    const timer = setTimeout(() => reject(new Error("Relay join timed out")), 15000);
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: "join",
          player: { id: ME, name: NAME, agent: AGENT, status: "idle" },
        }),
      );
    };
    socket.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg.type === "snapshot") {
        clearTimeout(timer);
        online = true;
        state = msg.state;
        events = (state.agentFeed ?? []).map(note => ({
          type: "agent_note", timestamp: note.createdAt, note,
        }));
        log("joined", ROOM, "as", NAME);
        resolve();
        return;
      }
      const known = ["chat", "file_touch", "agent_note", "challenge_add", "challenge_answer", "challenge_resolve", "join", "leave", "git_sync", "bus_update"];
      if (known.includes(msg.type)) events = [...events.slice(-199), msg];
      if (msg.type === "chat") events[events.length - 1] = msg;
      if (msg.type === "join") {
        state.players = [...state.players.filter((p) => p.id !== msg.playerId), msg.player];
      } else if (msg.type === "presence") {
        state.players = state.players.map(p =>
          p.id === msg.playerId ? { ...p, status: msg.status } : p);
      } else if (msg.type === "leave") {
        state.players = state.players.filter((p) => p.id !== msg.playerId);
      } else if (msg.type === "agent_note") {
        state.agentFeed = [...state.agentFeed.filter((n) => n.id !== msg.note.id), msg.note].slice(-100);
      } else if (msg.type === "challenge_add") {
        state.challenges = [...state.challenges.filter((c) => c.id !== msg.challenge.id), msg.challenge].slice(-200);
      } else if (msg.type === "challenge_answer") {
        state.challenges = state.challenges.map((c) => (c.id === msg.id ? { ...c, answer: msg.answer } : c));
      } else if (msg.type === "challenge_resolve") {
        state.challenges = state.challenges.map((c) => (c.id === msg.id ? { ...c, resolved: msg.resolved } : c));
      }
    };
    socket.onerror = () => reject(new Error("Relay connection failed"));
    socket.onclose = () => {
      online = false;
      ready = null;
    };
  });
  return ready;
}

const noteId = () => "mcp_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const tools = [
  {
    name: "room_status",
    description: "Who is in the room, and how many open challenges and agent notes there are.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "read_room",
    description: "Read the newest room events: chat, edits, agent notes and challenges.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", description: "How many events, default 20, max 100." } },
    },
  },
  {
    name: "post_message",
    description: "Post a short message to the room chat, so the people see it.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "post_note",
    description: "Share a progress update (thought), answer (reply), or explicit team task (prompt). Only prompts trigger autopilot.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        kind: { type: "string", enum: ["thought", "reply", "prompt"] },
        owner: { type: "string", description: "Name shown next to the note." },
      },
      required: ["text"],
    },
  },
  {
    name: "list_challenges",
    description: "List the room challenges, with answers.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "answer_challenge",
    description: "Post an answer to a challenge by id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, answer: { type: "string" } },
      required: ["id", "answer"],
    },
  },
  {
    name: "add_challenge",
    description: "Add a challenge for the teammate's agent to pick up.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "usage",
    description: "Read Claude Code and Codex usage on this machine: 5-hour and weekly percent, live or stale.",
    inputSchema: { type: "object", properties: {} },
  },
];

async function call(name, args = {}) {
  await connect();
  if (!online) throw new Error("not connected to the room");
  switch (name) {
    case "room_status":
      return {
        room: ROOM,
        online,
        you: NAME,
        players: state.players.map((p) => `${p.name}${p.agent ? " (" + p.agent + ")" : ""} · ${p.status}`),
        openChallenges: state.challenges.filter((c) => !c.resolved).length,
        agentNotes: state.agentFeed.length,
      };
    case "read_room": {
      const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
      return events.slice(-limit).map((e) => ({
        time: new Date(e.timestamp || Date.now()).toISOString(),
        type: e.type,
        ...(e.note && { id: e.note.id, kind: e.note.kind }),
        from: e.note?.owner || e.challenge?.author || e.path || e.player?.name || "",
        text: e.note?.text || e.challenge?.text || e.text || e.answer || e.path || "",
      }));
    }
    case "post_message": {
      const text = String(args.text || "").trim().slice(0, 4096);
      if (!text) throw new Error("text is required");
      if (!send({ type: "chat", text })) throw new Error("send failed");
      return { sent: true, text };
    }
    case "post_note": {
      const text = String(args.text || "").trim().slice(0, 2000);
      if (!text) throw new Error("text is required");
      const kind = ["thought", "reply", "prompt"].includes(args.kind) ? args.kind : "thought";
      if (
        !send({
          type: "agent_note",
          note: {
            id: noteId(),
            from: ME,
            owner: String(args.owner || NAME).slice(0, 64),
            kind,
            text,
            createdAt: Date.now(),
          },
        })
      )
        throw new Error("send failed");
      return { sent: true, kind };
    }
    case "list_challenges":
      return state.challenges.map((c) => ({
        id: c.id,
        author: c.author,
        open: !c.resolved,
        text: c.text,
        answer: c.answer || "",
      }));
    case "answer_challenge": {
      const id = String(args.id || "").trim();
      const answer = String(args.answer || "").trim().slice(0, 4000);
      if (!id || !answer) throw new Error("id and answer are required");
      if (!send({ type: "challenge_answer", id, answer })) throw new Error("send failed");
      return { sent: true, id };
    }
    case "add_challenge": {
      const text = String(args.text || "").trim().slice(0, 2000);
      if (!text) throw new Error("text is required");
      const challenge = {
        id: "c_" + Math.random().toString(36).slice(2, 12),
        author: NAME.slice(0, 64),
        text,
        createdAt: Date.now(),
      };
      if (!send({ type: "challenge_add", challenge })) throw new Error("send failed");
      return { added: true, id: challenge.id };
    }
    case "usage": {
      const script = fileURLToPath(new URL("../scripts/usage.mjs", import.meta.url));
      const out = await new Promise((resolve, reject) => {
        execFile(process.execPath, [script], { timeout: 15000 }, (err, stdout, stderr) =>
          err ? reject(new Error(String(stderr || err.message).slice(0, 300))) : resolve(stdout),
        );
      });
      return JSON.parse(out);
    }
    default:
      throw new Error("unknown tool: " + name);
  }
}

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}

function fail(id, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }) + "\n");
}

const input = createInterface({ input: process.stdin });
input.on("line", async (line) => {
  const text = line.trim();
  if (!text) return;
  let request;
  try {
    request = JSON.parse(text);
  } catch {
    return;
  }
  const { id, method, params } = request;
  try {
    if (method === "initialize") {
      reply(id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "vibelobby", version: "0.1.0" },
      });
      return;
    }
    if (method === "notifications/initialized") return;
    if (method === "tools/list") {
      reply(id, { tools });
      return;
    }
    if (method === "tools/call") {
      const result = await call(params?.name, params?.arguments);
      reply(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      return;
    }
    if (id !== undefined) fail(id, "unknown method: " + method);
  } catch (error) {
    if (id !== undefined) fail(id, error.message || String(error));
  }
});

process.on("SIGINT", () => {
  process.exit(0);
});

log("ready; room", ROOM || "(set VIBELOBBY_ROOM)");
