import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyEvent, clientMessage, emptyRoom, LOCK_TTL_MS, roomCode, serverMessage,
  type Challenge, type ClientMessage, type FileLock, type Player, type RoomEvent, type TimerState, type ServerMessage,
} from "../types/protocol.ts";

type Status = "offline" | "connecting" | "connected" | "reconnecting" | "error";
type Outgoing = Exclude<ClientMessage, { type: "join" | "leave" }>;

/** Capped exponential backoff for reconnect attempts (attempt 0 is the first retry). */
export function retryDelay(attempt: number) {
  return Math.min(15_000, 500 * 2 ** Math.max(0, attempt));
}

/** While connected the client pings this often and expects any frame back. */
export const HEARTBEAT_MS = 10_000;
/** A socket that sent nothing for this long is treated as dead (sleep, dropped network). */
export const SILENCE_MS = 25_000;
const LIVE_ELSEWHERE = "Player already joined";

export type SocketTiming = { heartbeatMs?: number; silenceMs?: number };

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
  timing: SocketTiming = {},
) {
  const { id, name, agent, status: initialStatus } = player;
  const heartbeatMs = timing.heartbeatMs ?? HEARTBEAT_MS;
  const silenceMs = timing.silenceMs ?? SILENCE_MS;
  const [status, setStatus] = useState<Status>("offline");
  const [error, setError] = useState<string | null>(null);
  const [room, setRoom] = useState(emptyRoom);
  const [events, setEvents] = useState<RoomEvent[]>([]);
  const [locks, setLocks] = useState<FileLock[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [nextRetryAt, setNextRetryAt] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const listener = useRef(onMessage);
  listener.current = onMessage;
  const clockOffset = useRef(0);
  const ready = useRef<WebSocket | null>(null);
  const leaveRef = useRef<() => void>(() => {});
  const reconnectRef = useRef<() => void>(() => {});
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
    let retry: ReturnType<typeof setTimeout> | undefined;
    let retryPending = false;
    let handshake: ReturnType<typeof setTimeout> | undefined;
    let beat: ReturnType<typeof setInterval> | undefined;
    // True once the relay admitted this socket (snapshot received).
    let seated = false;
    let lastFrame = 0;
    setRoom(emptyRoom());
    setEvents([]);
    setLocks([]);
    setError(null);
    setLastSyncAt(null);
    setNextRetryAt(null);
    setAttempt(0);
    presence.current = initialStatus;
    const key = roomCode.safeParse(code.trim()).data;
    const join = () => ({ type: "join", player: { id, name, agent, status: presence.current } } as const);
    if (!code.trim()) { setStatus("offline"); return; }
    if (!key || !clientMessage.safeParse(join()).success) {
      setError("Invalid room code or player");
      setStatus("error");
      return;
    }

    const stopBeating = () => {
      if (beat !== undefined) { clearInterval(beat); beat = undefined; }
    };

    // Throws away the current socket without letting its close handler retry.
    const drop = () => {
      stopBeating();
      clearTimeout(handshake);
      seated = false;
      ready.current = null;
      const old = socket;
      socket = undefined;
      try { old?.close(1000); } catch { /* already closed */ }
      setLocks([]);
      setRoom(current => ({ ...current, players: [] }));
    };

    // Sends a ping every heartbeat and expects the relay's pong back; a socket
    // silent for `silenceMs` is dead (sleep, dropped network, half-open proxy)
    // and is replaced at once.
    const beacon = (ws: WebSocket) => ws.send(JSON.stringify({ type: "ping" }));
    const beatNow = () => {
      const ws = socket;
      if (!ws || ws.readyState !== WebSocket.OPEN || !seated) return;
      if (Date.now() - lastFrame > silenceMs) {
        drop();
        setError("Connection went silent · reconnecting");
        setStatus("reconnecting");
        arm(250 + Math.random() * 250);
        return;
      }
      beacon(ws);
    };

    const arm = (delay: number) => {
      clearTimeout(retry);
      retryPending = true;
      setNextRetryAt(Date.now() + delay);
      retry = setTimeout(() => {
        retryPending = false;
        setNextRetryAt(null);
        connect();
      }, delay);
    };

    function connect() {
      if (stopped) return;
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
      seated = false;
      lastFrame = Date.now();
      handshake = setTimeout(() => { if (socket === ws) ws.close(4000, "Join timeout"); }, 10_000);
      ws.onopen = () => {
        if (!stopped && socket === ws) ws.send(JSON.stringify(join()));
      };
      ws.onmessage = ({ data }) => {
        if (stopped || ws !== socket) return;
        let msg;
        try { msg = serverMessage.parse(JSON.parse(data)); }
        catch { ws.close(4002, "Invalid server message"); return; }
        lastFrame = Date.now();
        // The relay is asking whether this socket still holds the identity.
        if (msg.type === "probe") {
          ws.send(JSON.stringify({ type: "probe_ack", nonce: msg.nonce }));
          return;
        }
        listener.current?.(msg);
        if (msg.type === "snapshot") {
          clearTimeout(handshake);
          attempts = 0;
          seated = true;
          clockOffset.current = msg.timestamp - Date.now();
          ready.current = ws;
          setError(null);
          setAttempt(0);
          setNextRetryAt(null);
          setRoom(msg.state);
          setLocks([]);
          setStatus("connected");
          setLastSyncAt(Date.now());
          stopBeating();
          beat = setInterval(beatNow, heartbeatMs);
          return;
        }
        if (msg.type === "pong") return;
        const now = Date.now();
        setRoom(state => applyEvent(state, msg));
        setEvents(log => [...log.slice(-199), msg]);
        if (msg.type === "file_touch" || msg.type === "leave") {
          setLocks(current => updateLocks(current, msg, now));
        }
      };
      ws.onclose = event => {
        if (socket !== ws) return;
        clearTimeout(handshake);
        stopBeating();
        seated = false;
        if (stopped) return;
        ready.current = null;
        setLocks([]);
        setRoom(state => ({ ...state, players: [] }));
        // This socket was frozen too long and another window took the seat.
        if (event.code === 4001) {
          setStatus("error");
          setError("Session replaced by another window");
          return;
        }
        const duplicate = event.code === 1008 && event.reason === LIVE_ELSEWHERE;
        if (!duplicate && [1003, 1007, 1008, 1009, 4002].includes(event.code)) {
          setStatus("error");
          setError(event.reason || "Room rejected the connection");
          return;
        }
        setError(duplicate ? "Session still held by an earlier connection · retrying" : null);
        setStatus("reconnecting");
        const delay = retryDelay(attempts) + Math.random() * 250;
        attempts += 1;
        setAttempt(attempts);
        arm(delay);
      };
    }

    // Skips the backoff for a scheduled retry (user action, back online, tab visible).
    const retryNow = () => {
      if (stopped || seated || !retryPending) return;
      clearTimeout(retry);
      retryPending = false;
      attempts = 0;
      setAttempt(0);
      setNextRetryAt(null);
      setError(null);
      connect();
    };

    function stop() {
      stopped = true;
      retryPending = false;
      clearTimeout(retry);
      clearTimeout(handshake);
      stopBeating();
      ready.current = null;
      const old = socket;
      socket = undefined;
      seated = false;
      if (old?.readyState === WebSocket.OPEN) old.send(JSON.stringify({ type: "leave" }));
      old?.close(1000);
    }
    leaveRef.current = () => {
      stop();
      setStatus("offline");
      setRoom(emptyRoom());
      setLocks([]);
      setNextRetryAt(null);
    };
    reconnectRef.current = () => {
      if (stopped) return;
      clearTimeout(retry);
      retryPending = false;
      attempts = 0;
      setAttempt(0);
      setNextRetryAt(null);
      setError(null);
      drop();
      connect();
    };
    const wakeUp = () => {
      if (seated) {
        const ws = socket;
        lastFrame = Date.now();
        if (ws?.readyState === WebSocket.OPEN) beacon(ws);
        return;
      }
      retryNow();
    };
    const onVisible = () => { if (document.visibilityState === "visible") wakeUp(); };
    const hasWindow = typeof window !== "undefined" && typeof document !== "undefined";
    if (hasWindow) {
      window.addEventListener("online", wakeUp);
      document.addEventListener("visibilitychange", onVisible);
    }
    connect();
    return () => {
      if (hasWindow) {
        window.removeEventListener("online", wakeUp);
        document.removeEventListener("visibilitychange", onVisible);
      }
      leaveRef.current = () => {};
      reconnectRef.current = () => {};
      stop();
    };
  }, [code, endpoint, id, name, agent, initialStatus, heartbeatMs, silenceMs]);

  const send = useCallback((message: Outgoing) => {
    const ws = ready.current;
    const parsed = clientMessage.safeParse(message);
    if (!parsed.success || !ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(parsed.data));
    if (message.type === "presence") presence.current = message.status;
    return true;
  }, []);

  const reconnectNow = useCallback(() => reconnectRef.current(), []);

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

  return { clockOffset, status, error, room, events, locks, lastSyncAt, nextRetryAt, attempt, reconnectNow, ...actions };
}
