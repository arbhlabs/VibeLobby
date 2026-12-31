import { z } from "zod";

export const LOCK_TTL_MS = 30_000;
export const MAX_FRAME_BYTES = 512 * 1024;
/** How long the relay waits for a live old socket to answer a liveness probe. */
export const PROBE_TIMEOUT_MS = 2_000;
export const roomCode = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/).transform(s => s.toUpperCase());
const id = z.string().regex(/^[\w-]{1,64}$/);
const status = z.enum(["active", "idle", "away", "done"]);
export const agents = ["claude", "codex", "opencode", "ollama", "openrouter", "opendevin", "copilot", "antigravity", "freebuff", "custom"] as const;
export type Agent = typeof agents[number];
const player = z.object({ id, name: z.string().trim().min(1).max(64), agent: z.enum(agents).optional(), status });
const time = z.number().int().nonnegative();
const timer = z.object({ remainingMs: time, preset: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional(), startedAt: time.nullable() });
const chaos = z.string().max(256).nullable();
const content = z.string().max(65536);
const challengeId = z.string().regex(/^[\w-]{1,40}$/);
const challenge = z.object({
  id: challengeId,
  author: z.string().trim().min(1).max(64),
  text: z.string().trim().min(1).max(2000),
  createdAt: time,
  answer: z.string().max(4000).optional(),
  resolved: z.boolean().optional(),
});
const noteId = z.string().regex(/^[\w-]{1,64}$/);
export const agentNote = z.object({
  id: noteId,
  from: id,
  owner: z.string().trim().min(1).max(64),
  kind: z.enum(["prompt", "reply", "thought"]),
  text: z.string().trim().min(1).max(2000),
  createdAt: time,
});
const path = z.string().min(1).max(1024)
  .refine(p => !/[\\:\0]/.test(p) && p.split("/").every(x => x && x !== "." && x !== ".."));

export const clientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("join"), player }),
  z.object({ type: z.literal("leave") }),
  z.object({ type: z.literal("presence"), status }),
  z.object({ type: z.literal("file_touch"), path }),
  z.object({ type: z.literal("bus_update"), content }),
  z.object({ type: z.literal("chat"), text: z.string().trim().min(1).max(4096) }),
  z.object({ type: z.literal("timer"), timer }),
  z.object({ type: z.literal("chaos"), modifier: chaos }),
  z.object({ type: z.literal("git_sync"), branch: z.string().min(1).max(256), commit: z.string().regex(/^[a-f0-9]{7,64}$/i) }),
  z.object({ type: z.literal("challenge_add"), challenge }),
  z.object({ type: z.literal("challenge_answer"), id: challengeId, answer: z.string().max(4000) }),
  z.object({ type: z.literal("challenge_resolve"), id: challengeId, resolved: z.boolean() }),
  z.object({ type: z.literal("team_prompt"), id: noteId, text: z.string().trim().min(1).max(2000) }),
  z.object({ type: z.literal("agent_note"), note: agentNote }),
  // Liveness: a client pings, the relay answers pong. The relay probes an old
  // socket that still holds the same player id; the client acknowledges it.
  z.object({ type: z.literal("ping") }),
  z.object({ type: z.literal("probe_ack"), nonce: z.string().regex(/^[a-z0-9]{1,32}$/) }),
]);
const nonce = z.string().regex(/^[a-z0-9]{1,32}$/);

const room = z.object({
  players: z.array(player),
  bus: content,
  timer,
  chaos,
  challenges: z.array(challenge).max(200),
  agentFeed: z.array(agentNote).max(100),
});
const event = clientMessage.and(z.object({ playerId: id, timestamp: time }));
export const serverMessage = z.union([
  z.object({ type: z.literal("snapshot"), state: room, timestamp: time }),
  z.object({ type: z.literal("pong"), timestamp: time }),
  z.object({ type: z.literal("probe"), nonce, timestamp: time }),
  event,
]);

export type Player = z.infer<typeof player>;
export type Challenge = z.infer<typeof challenge>;
export type AgentNote = z.infer<typeof agentNote>;
export type TimerState = z.infer<typeof timer>;
export type RoomState = z.infer<typeof room>;
export type SharedState = Omit<RoomState, "players">;
export type ClientMessage = z.infer<typeof clientMessage>;
export type RoomEvent = z.infer<typeof event>;
export type ServerMessage = z.infer<typeof serverMessage>;
export type FileLock = { playerId: string; path: string; expiresAt: number };

export function emptyRoom(): RoomState {
  return { players: [], bus: "", timer: { remainingMs: 0, startedAt: null }, chaos: null, challenges: [], agentFeed: [] };
}

export function applyEvent(state: RoomState, msg: RoomEvent): RoomState {
  switch (msg.type) {
    case "join": return { ...state, players: [...state.players.filter(p => p.id !== msg.playerId), msg.player] };
    case "leave": return { ...state, players: state.players.filter(p => p.id !== msg.playerId) };
    case "presence": return { ...state, players: state.players.map(p =>
      p.id === msg.playerId ? { ...p, status: msg.status } : p) };
    case "bus_update": return { ...state, bus: msg.content };
    case "timer": return { ...state, timer: msg.timer };
    case "chaos": return { ...state, chaos: msg.modifier };
    case "challenge_add": return {
      ...state,
      challenges: [...state.challenges.filter(c => c.id !== msg.challenge.id), msg.challenge].slice(-200),
    };
    case "challenge_answer": return {
      ...state,
      challenges: state.challenges.map(c => c.id === msg.id ? { ...c, answer: msg.answer } : c),
    };
    case "agent_note": return {
      ...state,
      agentFeed: [...state.agentFeed.filter(n => n.id !== msg.note.id), msg.note].slice(-100),
    };
    case "challenge_resolve": return {
      ...state,
      challenges: state.challenges.map(c => c.id === msg.id ? { ...c, resolved: msg.resolved } : c),
    };
    default: return state;
  }
}
