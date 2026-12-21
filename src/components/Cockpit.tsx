import { useEffect, useRef, useState } from "react";
import {
  Copy,
  Dice5,
  LogOut,
  PanelLeft,
  SquareTerminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { onFileTouched, startWatching, stopWatching } from "../lib/tauriApi";
import type { ServerMessage } from "../types/protocol";
import { icons, type Session } from "./LobbyScreen";
import FileTree from "./FileTree";
import AgentBusPanel from "./AgentBusPanel";
import TerminalPane from "./TerminalPane";
import Stage, { type Line } from "./Stage";
import { Battle, Push } from "./RoomTools";

const modifiers = ["Blind Preview", "Swap Alert", "No Undo"];
let watcher = Promise.resolve();

export default function Cockpit({
  session,
  leave,
}: {
  session: Session;
  leave: () => void;
}) {
  const { root, code, id, name, agent, custom, endpoint } = session;
  const [sidebar, expand] = useState(true);
  const [revision, refresh] = useState(0);
  const [message, notice] = useState("");
  const [warning, warn] = useState("");
  const [watchError, fail] = useState("");
  const log = useRef<Line[]>([]);
  const names = useRef(new Map<string, string>());
  const [acknowledged, acknowledge] = useState(0);
  const [count, total] = useState(0);
  function record(
    player: string,
    action: string,
    text = "",
    time = Date.now(),
  ) {
    total(
      log.current.push({
        time: new Date(time).toISOString(),
        player,
        action,
        text,
      }),
    );
  }
  function incoming(event: ServerMessage) {
    if (event.type === "snapshot") {
      for (const player of event.state.players)
        names.current.set(player.id, player.name);
      record(name, "joined", code, event.timestamp);
      return;
    }
    if (event.type === "join")
      names.current.set(event.playerId, event.player.name);
    const add = (action: string, text = "") =>
      record(
        names.current.get(event.playerId) ?? event.playerId,
        action,
        text,
        event.timestamp,
      );
    switch (event.type) {
      case "bus_update":
        if (event.playerId === id) acknowledge((n) => n + 1);
        break;
      case "join":
        add("joined");
        break;
      case "leave":
        add("left");
        break;
      case "file_touch":
        add("edited", event.path);
        break;
      case "chat":
        add("", event.text);
        break;
      case "git_sync":
        add("pushed", event.branch + " · " + event.commit);
        break;
      case "chaos":
        add("set Chaos Mode to", event.modifier ?? "Off");
        break;
      case "timer": {
        const t = event.timer;
        add(
          t.startedAt !== null
            ? "started the timer"
            : t.remainingMs === Number(t.preset) * 60000
              ? "reset the timer"
              : "paused the timer",
          Math.ceil(t.remainingMs / 1000) + "s",
        );
        break;
      }
    }
  }
  const socket = useRoomSocket(
    code,
    { id, name, agent, status: "idle" },
    endpoint,
    incoming,
  );
  const { room, locks, status, setPresence, touchFile } = socket;
  const online = status === "connected";
  const active = useRef(locks);
  active.current = locks;
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => notice(""), 5000);
    return () => clearTimeout(timeout);
  }, [message]);
  useEffect(() => {
    if (!warning) return;
    const timeout = setTimeout(() => warn(""), 14000);
    return () => clearTimeout(timeout);
  }, [warning]);
  useEffect(() => {
    let stopped = false;
    let off: (() => void) | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const touches = new Map<string, number>();
    watcher = watcher
      .then(async () => {
        if (stopped) return;
        off = await onFileTouched(({ path }) => {
          if (stopped) return;
          refreshTimer ??= setTimeout(() => {
            refreshTimer = undefined;
            refresh((n) => n + 1);
          }, 400);
          if (path === ".agent-bus.md") return;
          const now = Date.now();
          if (now - (touches.get(path) ?? 0) < 350) return;
          touches.set(path, now);
          const others = active.current.filter(
            (l) => l.playerId !== id && l.path === path && l.expiresAt > now,
          );
          if (others.length) {
            const alert =
              others.map((l) => names.current.get(l.playerId)).join(", ") +
              " editing " +
              path +
              ". Coordinate in .agent-bus.md.";
            warn(alert);
            record(name, "lock warning", alert);
          }
          if (!touchFile(path)) record(name, "edited locally", path);
        });
        if (!stopped) await startWatching(root);
      })
      .catch((e) => {
        if (!stopped) fail(String(e));
      });
    return () => {
      stopped = true;
      clearTimeout(refreshTimer);
      watcher = watcher
        .then(async () => {
          off?.();
          await stopWatching();
        })
        .catch(console.error);
    };
  }, [root, id, name, touchFile]);
  return (
    <main className="cockpit">
      <header className="top">
        <div className="row">
          <button
            className="plain"
            aria-pressed={sidebar}
            title="Toggle project panel"
            onClick={() => expand(!sidebar)}
          >
            <PanelLeft />
          </button>
          <span className="brand hidden xl:flex">
            <SquareTerminal />
            VibeLobby
          </span>
          <button
            title="Copy room code"
            onClick={() =>
              navigator.clipboard.writeText(code).then(
                () => notice("Room code copied."),
                () => notice("Copy failed. Room code " + code),
              )
            }
          >
            <code className="truncate max-w-32">{code}</code>
            <Copy />
          </button>
        </div>
        <Battle
          timer={room.timer}
          offset={socket.clockOffset.current}
          update={socket.setTimer}
          online={online}
        />
        <div className="row ml-auto">
          <button
            disabled={!online}
            aria-pressed={!!room.chaos}
            onClick={() =>
              socket.setChaos(
                room.chaos
                  ? null
                  : modifiers[Math.floor(Math.random() * modifiers.length)],
              )
            }
          >
            <Dice5 />
            Chaos Mode
          </button>
          <Push root={root} sync={socket.gitSync} notice={notice} />
          <button
            className="plain"
            title="Leave room and close shell"
            onClick={() => {
              socket.leave();
              leave();
            }}
          >
            <LogOut />
          </button>
        </div>
      </header>
      <div className="players row">
        <span className="mono">
          {online
            ? room.players.length + " online"
            : socket.error || status + " · " + endpoint}
        </span>
        {room.players.map((p) => {
          const Icon = icons[p.agent ?? "custom"];
          const file = [...locks]
            .reverse()
            .find((l) => l.playerId === p.id)?.path;
          return (
            <div
              key={p.id}
              className="badge"
              title={[p.name, p.agent, file].filter(Boolean).join(" · ")}
            >
              <i className="dot" />
              <strong className="truncate max-w-32">{p.name}</strong>
              <Icon />
              <span className="truncate max-w-48">
                {file
                  ? "Editing " + file
                  : p.status === "active"
                    ? "Thinking"
                    : p.status === "done"
                      ? "Done"
                      : p.status === "away"
                        ? "Away"
                        : "Idle"}
              </span>
            </div>
          );
        })}
        <select
          className="ml-auto"
          aria-label="My status"
          disabled={!online}
          value={room.players.find((p) => p.id === id)?.status ?? "idle"}
          onChange={(e) =>
            setPresence(e.target.value as "idle" | "active" | "done")
          }
        >
          <option value="idle">Idle</option>
          <option value="active">Thinking</option>
          <option value="done">Done</option>
        </select>
      </div>
      {room.chaos && (
        <div className="banner">
          <Dice5 />
          {room.chaos} ·{" "}
          {room.chaos === "Blind Preview"
            ? "Live preview disabled"
            : room.chaos === "Swap Alert"
              ? "Trade tasks with a teammate"
              : "Challenge rule: avoid undo"}
        </div>
      )}
      {watchError && (
        <p role="alert">File watcher unavailable · {watchError}</p>
      )}
      {warning && (
        <div role="alert" className="banner">
          <TriangleAlert />
          {warning}
          <button
            className="plain ml-auto"
            title="Dismiss warning"
            onClick={() => warn("")}
          >
            <X />
          </button>
        </div>
      )}
      {message && (
        <div role="status" className="banner">
          {message}
          <button
            className="plain ml-auto"
            title="Dismiss"
            onClick={() => notice("")}
          >
            <X />
          </button>
        </div>
      )}
      <div className="workspace">
        <aside hidden={!sidebar}>
          <FileTree
            root={root}
            revision={revision}
            locks={locks}
            players={room.players}
          />
          <AgentBusPanel
            acknowledged={acknowledged}
            root={root}
            online={online}
            bus={room.bus}
            update={socket.updateBus}
          />
        </aside>
        <Stage
          code={code}
          log={log.current}
          count={count}
          online={online}
          chat={socket.chat}
          blind={room.chaos === "Blind Preview"}
          notice={notice}
        />
      </div>
      <TerminalPane
        root={root}
        command={agent === "custom" ? custom : agent}
        presence={setPresence}
      />
    </main>
  );
}
