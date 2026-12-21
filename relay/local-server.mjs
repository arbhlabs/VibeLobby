import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { Room, route } from "./src/room.ts";
import { MAX_FRAME_BYTES } from "../src/types/protocol.ts";

const rooms = new Map();
const server = createServer((req, res) => {
  if (req.url === "/health") {
    res
      .writeHead(200, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      })
      .end('{"ok":true}');
    return;
  }
  res.writeHead(route(req.url ?? "/") ? 426 : 404).end();
});
const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });

server.on("upgrade", (req, stream, head) => {
  const code = route(req.url ?? "/");
  if (!code) return stream.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
  sockets.handleUpgrade(req, stream, head, socket => {
    if (!rooms.has(code)) rooms.set(code, new Room());
    /** @type {Room} */
    const room = rooms.get(code);
    socket.on("message", (data, binary) => {
      if (binary) return socket.close(1003, "Expected JSON text");
      room.receive(socket, data.toString());
    });
    socket.on("error", () => socket.terminate());
    socket.on("close", () => room.disconnect(socket));
  });
});

server.listen(Number(process.env.VIBELOBBY_RELAY_PORT ?? 8787), "127.0.0.1", () =>
  console.log(`VibeLobby relay ws://127.0.0.1:${server.address().port}/ws/:roomCode`));
