import { DurableObject } from "cloudflare:workers";
import { Room, route } from "./room.ts";
import type { SharedState } from "../../src/types/protocol.ts";

interface Env { ROOMS: DurableObjectNamespace<Lobby> }

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/health") {
      return new Response('{"ok":true}', {
        headers: {
          "content-type": "application/json",
          "access-control-allow-origin": "*",
          "cache-control": "no-store",
        },
      });
    }
    const code = route(request.url);
    if (!code) return new Response("Room not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    return env.ROOMS.get(env.ROOMS.idFromName(code.toUpperCase())).fetch(request);
  },
} satisfies ExportedHandler<Env>;

export class Lobby extends DurableObject<Env> {
  private room: Room;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const kv = ctx.storage.kv;
    this.room = new Room(kv.get<SharedState>("state"), state => kv.put("state", state));
    for (const socket of ctx.getWebSockets()) {
      this.room.restore(socket, socket.deserializeAttachment());
    }
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    this.room.receive(socket, message);
  }

  webSocketClose(socket: WebSocket) {
    this.room.disconnect(socket);
  }

  webSocketError(socket: WebSocket) {
    this.room.disconnect(socket);
    socket.close(1011, "Socket error");
  }
}
