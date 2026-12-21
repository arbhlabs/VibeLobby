import {
  clientMessage, emptyRoom, MAX_FRAME_BYTES, roomCode,
  type Player, type SharedState, type ServerMessage,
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

export class Room {
  private players = new Map<Peer, Player>();
  private state: SharedState;
  private save: (state: SharedState) => void;

  constructor(saved?: SharedState, save: (state: SharedState) => void = () => {}) {
    const { bus, timer, chaos } = emptyRoom();
    this.state = saved ?? { bus, timer, chaos };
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
    if (!player) return;
    this.players.delete(peer);
    this.broadcast({ type: "leave", playerId: player.id, timestamp: Date.now() });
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
    if (msg.type === "join") {
      if (player || [...this.players.values()].some(p => p.id === msg.player.id)) {
        return peer.close(1008, "Player already joined");
      }
      peer.serializeAttachment?.(msg.player);
      this.players.set(peer, msg.player);
      const state = { ...this.state, players: [...this.players.values()] };
      this.send(peer, JSON.stringify({ type: "snapshot", state, timestamp } satisfies ServerMessage));
      this.broadcast({ ...msg, playerId: msg.player.id, timestamp }, peer);
      return;
    }
    if (!player) return peer.close(1008, "Join first");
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
    }
    this.broadcast({ ...msg, playerId: player.id, timestamp });
  }

  private persist(change: Partial<SharedState>) {
    const next = { ...this.state, ...change };
    this.save(next);
    this.state = next;
  }
}
