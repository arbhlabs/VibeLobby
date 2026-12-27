import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyEvent, clientMessage, emptyRoom, LOCK_TTL_MS, roomCode, serverMessage,
  type Challenge, type ClientMessage, type FileLock, type Player, type RoomEvent, type TimerState, type ServerMessage,
} from "../types/protocol.ts";

type Status = "offline" | "connecting" | "connected" | "reconnecting" | "error";
type Outgoing = Exclude<ClientMessage, { type: "join" | "leave" }>;

function newNoteId() {
  return "n_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function updateLocks(locks: FileLock[], event: RoomEvent, now: number): FileLock[] {
  const active = locks.filter(lock => lock.expiresAt > now);
  if (event.type === "leave") return active.filter(lock => lock.playerId !== event.playerId);
  if (event.type !== "file_touch") return active;
  const { playerId, path } = event;
  const others = active.filter(lock => lock.path !== path || lock.playerId !== playerId);
  return [...others, { playerId, path, expiresAt: now + LOCK_TTL_MS }];
}

export function useRoomSocket(
  code: string,
  player: Player,
  endpoint = "ws://127.0.0.1:8787",
  onMessage?: (message: ServerMessage) => void,
) {
  const { id, name, agent, status: initialStatus } = player;
  const [status, setStatus] = useState<Status>("offline");
  const [error, setError] = useState<string | null>(null);
  const [room, setRoom] = useState(emptyRoom);
  const [events, setEvents] = useState<RoomEvent[]>([]);
  const [locks, setLocks] = useState<FileLock[]>([]);
  const listener = useRef(onMessage);
  listener.current = onMessage;
  const clockOffset = useRef(0);
  const ready = useRef<WebSocket | null>(null);
  const leaveRef = useRef<() => void>(() => {});
  const presence = useRef(initialStatus);

  useEffect(() => {
    if (!locks.length) return;
    const next = Math.min(...locks.map(lock => lock.expiresAt));
    const timeout = setTimeout(() => {
      const now = Date.now();
      setLocks(current => current.filter(lock => lock.expiresAt > now));
    }, Math.max(0, next - Date.now()));
    return () => clearTimeout(timeout);
  }, [locks]);

  useEffect(() => {
    let stopped = false;
    let attempts = 0;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let handshake: ReturnType<typeof setTimeout>;
    setRoom(emptyRoom());
    setEvents([]);
    setLocks([]);
    setError(null);
    presence.current = initialStatus;
    const key = roomCode.safeParse(code.trim()).data;
    const join = () => ({ type: "join", player: { id, name, agent, status: presence.current } } as const);
    if (!code.trim()) { setStatus("offline"); return; }
    if (!key || !clientMessage.safeParse(join()).success) {
      setError("Invalid room code or player");
      setStatus("error");
      return;
    }

    function connect() {
      setStatus(attempts ? "reconnecting" : "connecting");
      let ws: WebSocket;
      try {
        ws = new WebSocket(new URL("/ws/" + key, endpoint));
      } catch {
        setError("Invalid relay address");
        setStatus("error");
        return;
      }
      socket = ws;
      handshake = setTimeout(() => ws.close(4000, "Join timeout"), 10_000);
      ws.onopen = () => {
        if (!stopped) ws.send(JSON.stringify(join()));
      };
      ws.onmessage = ({ data }) => {
        if (stopped || ws !== socket) return;
        let msg;
        try { msg = serverMessage.parse(JSON.parse(data)); }
        catch { ws.close(4002, "Invalid server message"); return; }
        listener.current?.(msg);
        if (msg.type === "snapshot") {
          clearTimeout(handshake);
          attempts = 0;
          clockOffset.current = msg.timestamp - Date.now();
          ready.current = ws;
          setError(null);
          setRoom(msg.state);
          setLocks([]);
          setStatus("connected");
          return;
        }
        const now = Date.now();
        setRoom(state => applyEvent(state, msg));
        setEvents(log => [...log.slice(-199), msg]);
        if (msg.type === "file_touch" || msg.type === "leave") {
          setLocks(current => updateLocks(current, msg, now));
        }
      };
      ws.onclose = event => {
        clearTimeout(handshake);
        if (stopped || socket !== ws) return;
        ready.current = null;
        setLocks([]);
        setRoom(state => ({ ...state, players: [] }));
        if ([1003, 1007, 1008, 1009, 4002].includes(event.code)) {
          setStatus("error");
          setError(event.reason || "Room rejected the connection");
          return;
        }
        setStatus("reconnecting");
        const delay = Math.min(15_000, 500 * 2 ** attempts++);
        retry = setTimeout(connect, delay + Math.random() * 250);
      };
    }

    function stop() {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(handshake);
      ready.current = null;
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "leave" }));
      socket?.close(1000);
    }
    leaveRef.current = () => {
      stop();
      setStatus("offline");
      setRoom(emptyRoom());
      setLocks([]);
    };
    connect();
    return () => {
      leaveRef.current = () => {};
      stop();
    };
  }, [code, endpoint, id, name, agent, initialStatus]);

  const send = useCallback((message: Outgoing) => {
    const ws = ready.current;
    const parsed = clientMessage.safeParse(message);
    if (!parsed.success || !ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(parsed.data));
    if (message.type === "presence") presence.current = message.status;
    return true;
  }, []);

  const actions = useMemo(() => ({
    send,
    leave: () => leaveRef.current(),
    setPresence: (status: Player["status"]) => send({ type: "presence", status }),
    touchFile: (path: string) => send({ type: "file_touch", path }),
    updateBus: (content: string) => send({ type: "bus_update", content }),
    chat: (text: string) => send({ type: "chat", text }),
    setTimer: (timer: TimerState) => send({ type: "timer", timer }),
    setChaos: (modifier: string | null) => send({ type: "chaos", modifier }),
    gitSync: (branch: string, commit: string) => send({ type: "git_sync", branch, commit }),
    addChallenge: (challenge: Challenge) => send({ type: "challenge_add", challenge }),
    answerChallenge: (id: string, answer: string) => send({ type: "challenge_answer", id, answer }),
    resolveChallenge: (id: string, resolved: boolean) => send({ type: "challenge_resolve", id, resolved }),
    sendTeamPrompt: (text: string) =>
      send({ type: "team_prompt", id: newNoteId(), text: text.trim().slice(0, 2000) }),
    sendAgentNote: (kind: "prompt" | "reply" | "thought", text: string, noteId?: string) =>
      send({
        type: "agent_note",
        note: {
          id: noteId ?? newNoteId(),
          from: id,
          owner: name.slice(0, 64),
          kind,
          text: text.trim().slice(0, 2000),
          createdAt: Date.now(),
        },
      }),
  }), [send]);

  return { clockOffset, status, error, room, events, locks, ...actions };
}
