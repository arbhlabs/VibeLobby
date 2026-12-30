import {
  clientMessage, emptyRoom, MAX_FRAME_BYTES, PROBE_TIMEOUT_MS, roomCode,
  type AgentNote, type Challenge, type ClientMessage, type Player, type SharedState, type ServerMessage,
} from "../../src/types/protocol.ts";

export function route(url: string) {
  let path: string;
  try { path = new URL(url, "http://localhost").pathname; }
  catch { return undefined; }
  const match = /^\/ws\/([^/]+)$/.exec(path);
  return roomCode.safeParse(match?.[1]).data;
}

type Peer = {
  send(text: string): void;
  close(code: number, reason: string): void;
  serializeAttachment?(player: Player | null): void;
};

type Pending = {
  peer: Peer;
  player: Player;
  nonce: string;
  timer: ReturnType<typeof setTimeout>;
};

const newNonce = () => Math.random().toString(36).slice(2, 12).padEnd(6, "0");

export class Room {
  private players = new Map<Peer, Player>();
  // A join that is waiting for the socket that already holds the same player id
  // to prove it is alive. Bounded by PROBE_TIMEOUT_MS.
  private pending = new Map<string, Pending>();
  private state: SharedState;
  private save: (state: SharedState) => void;

  constructor(saved?: SharedState, save: (state: SharedState) => void = () => {}) {
    const base = emptyRoom();
    const { bus, timer, chaos, challenges, agentFeed } = base;
    // Older persisted rooms have no challenges list yet.
    this.state = saved
      ? {
          ...base,
          ...saved,
          challenges: Array.isArray(saved.challenges) ? saved.challenges : [],
          agentFeed: Array.isArray(saved.agentFeed) ? saved.agentFeed.slice(-100) : [],
        }
      : { bus, timer, chaos, challenges, agentFeed };
    this.save = save;
  }

  restore(peer: Peer, player: Player | null) {
    if (player) this.players.set(peer, player);
  }

  private send(peer: Peer, data: string) {
    try { peer.send(data); }
    catch { peer.close(1011, "Send failed"); }
  }

  private broadcast(message: ServerMessage, except?: Peer) {
    const data = JSON.stringify(message);
    for (const peer of this.players.keys()) {
      if (peer !== except) this.send(peer, data);
    }
  }

  disconnect(peer: Peer) {
    const player = this.players.get(peer);
    if (!player) {
      // A joiner that left while it was waiting for the seat.
      for (const [id, waiting] of this.pending) {
        if (waiting.peer !== peer) continue;
        clearTimeout(waiting.timer);
        this.pending.delete(id);
      }
      return;
    }
    this.players.delete(peer);
    this.broadcast({ type: "leave", playerId: player.id, timestamp: Date.now() });
    // The socket that held the identity is gone; its waiting replacement takes
    // the seat right away instead of retrying until the backoff expires.
    const waiting = this.pending.get(player.id);
    if (waiting) {
      clearTimeout(waiting.timer);
      this.pending.delete(player.id);
      this.admit(waiting.peer, waiting.player);
    }
  }

  private admit(peer: Peer, player: Player) {
    peer.serializeAttachment?.(player);
    this.players.set(peer, player);
    const timestamp = Date.now();
    const state = { ...this.state, players: [...this.players.values()] };
    this.send(peer, JSON.stringify({ type: "snapshot", state, timestamp } satisfies ServerMessage));
    this.broadcast({ type: "join", player, playerId: player.id, timestamp } satisfies ServerMessage, peer);
  }

  /** Drops a socket with the same identity that failed to answer a probe. */
  private evict(peer: Peer) {
    const old = this.players.get(peer);
    if (!old) return;
    this.players.delete(peer);
    peer.serializeAttachment?.(null);
    this.broadcast({ type: "leave", playerId: old.id, timestamp: Date.now() });
    try {
      peer.close(4001, "Session replaced");
    } catch {
      /* The socket was already gone. */
    }
  }

  receive(peer: Peer, raw: string | ArrayBuffer) {
    if (typeof raw !== "string") return peer.close(1003, "Expected JSON text");
    if (new TextEncoder().encode(raw).length > MAX_FRAME_BYTES) return peer.close(1009, "Frame too large");
    let value: unknown;
    try { value = JSON.parse(raw); }
    catch { return peer.close(1007, "Invalid JSON"); }
    const msg = clientMessage.safeParse(value).data;
    if (!msg) return peer.close(1008, "Invalid room message");
    const player = this.players.get(peer);
    const timestamp = Date.now();
    if (msg.type === "ping") {
      if (!player) return peer.close(1008, "Join first");
      this.send(peer, JSON.stringify({ type: "pong", timestamp } satisfies ServerMessage));
      return;
    }
    if (msg.type === "probe_ack") {
      // Only the socket that already holds the identity can keep it.
      if (!player) return;
      const waiting = this.pending.get(player.id);
      if (!waiting || waiting.nonce !== msg.nonce) return;
      clearTimeout(waiting.timer);
      this.pending.delete(player.id);
      waiting.peer.close(1008, "Player already joined");
      return;
    }
    if (msg.type === "join") {
      if (player) return peer.close(1008, "Player already joined");
      const holder = [...this.players.entries()].find(([, p]) => p.id === msg.player.id);
      if (!holder) {
        this.admit(peer, msg.player);
        return;
      }
      // The identity is seated on another socket. That socket may be dead
      // (sleep, network drop, crashed window) and simply never sent a close
      // frame. Probe it for a bounded time: a live holder acknowledges and
      // keeps the seat, a silent one is evicted and the new socket takes it.
      const [oldPeer] = holder;
      const prior = this.pending.get(msg.player.id);
      if (prior) {
        clearTimeout(prior.timer);
        prior.peer.close(1008, "Join already pending");
      }
      const id = msg.player.id;
      const nonce = newNonce();
      const timer = setTimeout(() => {
        const waiting = this.pending.get(id);
        if (!waiting || waiting.nonce !== nonce) return;
        this.pending.delete(id);
        this.evict(oldPeer);
        this.admit(waiting.peer, waiting.player);
      }, PROBE_TIMEOUT_MS);
      this.pending.set(id, { peer, player: msg.player, nonce, timer });
      this.send(oldPeer, JSON.stringify({ type: "probe", nonce, timestamp } satisfies ServerMessage));
      return;
    }
    if (!player) return peer.close(1008, "Join first");
    let event: ClientMessage = msg;
    switch (msg.type) {
      case "leave":
        peer.serializeAttachment?.(null);
        this.disconnect(peer);
        return peer.close(1000, "Left room");
      case "presence":
        player.status = msg.status;
        peer.serializeAttachment?.(player);
        break;
      case "bus_update": this.persist({ bus: msg.content }); break;
      case "timer": this.persist({ timer: msg.timer }); break;
      case "chaos": this.persist({ chaos: msg.modifier }); break;
      case "challenge_add": {
        // The relay is the source of truth for author and time.
        const challenge: Challenge = {
          id: msg.challenge.id,
          author: player.name.slice(0, 64),
          text: msg.challenge.text,
          createdAt: timestamp,
          resolved: false,
        };
        event = { type: "challenge_add", challenge };
        this.persist({
          challenges: [...this.state.challenges.filter(c => c.id !== challenge.id), challenge].slice(-200),
        });
        break;
      }
      case "challenge_answer": {
        const answer = msg.answer.trim();
        event = { type: "challenge_answer", id: msg.id, answer };
        this.persist({ challenges: this.change(msg.id, { answer }) });
        break;
      }
      case "team_prompt": {
        const note: AgentNote = {
          id: msg.id,
          from: player.id,
          owner: player.name.slice(0, 64),
          kind: "prompt",
          text: msg.text,
          createdAt: timestamp,
        };
        event = { type: "agent_note", note };
        this.persist({ agentFeed: this.feed(note) });
        break;
      }
      case "agent_note": {
        // The relay is the source of truth for owner and time, and a reply may
        // only fill in a note that already exists in the shared feed.
        const note: AgentNote = {
          ...msg.note,
          from: player.id,
          owner: player.name.slice(0, 64),
          createdAt: timestamp,
        };
        event = { type: "agent_note", note };
        this.persist({ agentFeed: this.feed(note) });
        break;
      }
      case "challenge_resolve":
        this.persist({ challenges: this.change(msg.id, { resolved: msg.resolved }) });
        break;
    }
    this.broadcast({ ...event, playerId: player.id, timestamp });
  }

  private feed(note: AgentNote): AgentNote[] {
    return [...this.state.agentFeed.filter(n => n.id !== note.id), note].slice(-100);
  }

  private change(id: string, patch: Partial<Challenge>): Challenge[] {
    return this.state.challenges.map(c => c.id === id ? { ...c, ...patch } : c);
  }

  private persist(change: Partial<SharedState>) {
    const next = { ...this.state, ...change };
    this.save(next);
    this.state = next;
  }
}
