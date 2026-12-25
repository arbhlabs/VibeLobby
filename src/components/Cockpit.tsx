import { useEffect, useRef, useState } from "react";
import {
  Copy,
  Dice5,
  LogOut,
  MessageSquare,
  Monitor,
  PanelLeft,
  SquareTerminal,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { useAgentScreen } from "../hooks/useAgentScreen";
import { excludeBus, onFileTouched, startWatching, stopWatching } from "../lib/tauriApi";
import { agentCommand, agentInfo, icons } from "../lib/agents";
import { tuiInputReady } from "../lib/agentView";
import {
  buildLaunchLine,
  cloneProfile,
  detectPlatform,
  loadActiveProfileId,
  loadProfiles,
  presetIds,
  relayAgent,
  removeProfile,
  saveActiveProfileId,
  upsertProfile,
  type AgentProfile,
  type PresetId,
} from "../lib/profiles";
import type { ServerMessage } from "../types/protocol";
import type { Session } from "./LobbyScreen";
import FileTree from "./FileTree";
import AgentBusPanel from "./AgentBusPanel";
import AgentChat from "./AgentChat";
import AgentSwitcher, { type SwitchChoice } from "./AgentSwitcher";
import ProfileModal from "./ProfileModal";
import TerminalPane, { type TerminalHandle } from "./TerminalPane";
import { PreviewPane, RoomChat, type Line } from "./Stage";
import { Battle, Push } from "./RoomTools";

const modifiers = ["Blind Preview", "Swap Alert", "No Undo"];
const platform = detectPlatform();
let watcher = Promise.resolve();
type Tab = "chat" | "room" | "preview" | "terminal";

export default function Cockpit({
  session,
  leave,
}: {
  session: Session;
  leave: () => void;
}) {
  const {
    root,
    code,
    id,
    name,
    agent: sessionAgent,
    preset: sessionPreset,
    custom,
    endpoint,
  } = session;
  const [sidebar, expand] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  const [profiles, setProfiles] = useState<AgentProfile[]>(() => loadProfiles());
  const [profileId, setId] = useState(() => session.profile?.id ?? loadActiveProfileId());
  const [editing, setEditing] = useState<AgentProfile | null>(null);
  const [adding, setAdding] = useState<PresetId | null>(null);
  const [revision, refresh] = useState(0);
  const [busRevision, busRefresh] = useState(0);
  const [message, notice] = useState("");
  const [conflict, setConflict] = useState<{ text: string; until: number } | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [watchError, fail] = useState("");
  const [gitIgnored, setIgnored] = useState(false);
  const [unread, setUnread] = useState(0);
  const [shellReady, setReady] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const log = useRef<Line[]>([]);
  const names = useRef(new Map<string, string>());
  const [acknowledged, acknowledge] = useState(0);
  const [count, total] = useState(0);
  const screen = useAgentScreen();
  const shell = useRef<TerminalHandle>(null);
  const launched = useRef(false);
  const launchAt = useRef(0);
  const tabRef = useRef<Tab>("chat");
  tabRef.current = tab;
  const account = profiles.find((item) => item.id === profileId) ?? null;
  const preset: PresetId =
    account?.agentId ??
    (presetIds.includes(sessionPreset as PresetId)
      ? (sessionPreset as PresetId)
      : (sessionAgent as PresetId));
  const label = account?.label ?? agentInfo(preset).label;
  const command = account ? buildLaunchLine(account, platform) : agentCommand(preset, custom);
  const tui = !!agentInfo(preset).tui;
  const focused = useRef(false);

  function record(player: string, action: string, text = "", time = Date.now()) {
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
        if (event.playerId !== id && tabRef.current !== "room")
          setUnread((n) => n + 1);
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
    { id, name, agent: sessionAgent, status: "idle" },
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
    if (!conflict) return;
    setClock(Date.now());
    const timer = setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= conflict.until) setConflict(null);
    }, 500);
    return () => clearInterval(timer);
  }, [conflict]);

  useEffect(() => {
    if (tab === "room") setUnread(0);
  }, [tab]);

  useEffect(() => {
    let stopped = false;
    excludeBus(root)
      .then((ok) => {
        if (!stopped) setIgnored(ok);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [root]);

  // After launching a CLI, wait for its first paint to go quiet, then type the
  // prompt the user sent from the chat composer.
  useEffect(() => {
    if (queued === null) return;
    const timer = setInterval(() => {
      const now = Date.now();
      const elapsed = now - launchAt.current;
      const quiet = now - screen.lastOutput.current;
      if (elapsed > 5000 || (elapsed > 900 && quiet > 400)) {
        clearInterval(timer);
        setQueued(null);
        shell.current?.write(queued + "\r");
      }
    }, 120);
    return () => clearInterval(timer);
  }, [queued, screen.lastOutput]);

  // Freebuff opens like its own app: start the CLI as soon as the shell is up.
  useEffect(() => {
    if (!tui || !shellReady || launched.current || !command) return;
    const term = shell.current;
    if (!term) return;
    launched.current = true;
    launchAt.current = Date.now();
    term.write(command + "\r");
  }, [tui, shellReady, command]);

  // Once the TUI composer is painted and visibly focused, put the cursor in it
  // so the user can type straight away.
  useEffect(() => {
    if (!tui || !shellReady || focused.current || !tuiInputReady(screen.lines)) return;
    focused.current = true;
    shell.current?.focus();
  }, [tui, shellReady, screen.lines]);

  useEffect(() => {
    let stopped = false;
    let off: (() => void) | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let busTimer: ReturnType<typeof setTimeout> | undefined;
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
          if (path === ".agent-bus.md") {
            busTimer ??= setTimeout(() => {
              busTimer = undefined;
              busRefresh((n) => n + 1);
            }, 250);
            return;
          }
          const now = Date.now();
          if (now - (touches.get(path) ?? 0) < 350) return;
          touches.set(path, now);
          const others = active.current.filter(
            (l) => l.playerId !== id && l.path === path && l.expiresAt > now,
          );
          if (others.length) {
            const lockUntil = Math.max(...others.map((l) => l.expiresAt));
            const alert =
              others.map((l) => names.current.get(l.playerId)).join(", ") +
              " is editing " +
              path +
              " right now. Coordinate in .agent-bus.md before you both change it.";
            setConflict({ text: alert, until: Math.max(lockUntil, now + 8000) });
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
      clearTimeout(busTimer);
      watcher = watcher
        .then(async () => {
          off?.();
          await stopWatching();
        })
        .catch(console.error);
    };
  }, [root, id, name, touchFile]);

  function launch() {
    const term = shell.current;
    if (!term || !command) {
      notice("The shell is still starting…");
      return;
    }
    if (!launched.current) launchAt.current = Date.now();
    launched.current = true;
    term.write(command + "\r");
    setPresence("active");
  }

  function sendPrompt(text: string) {
    const term = shell.current;
    if (!term) return false;
    if (!launched.current) {
      launched.current = true;
      launchAt.current = Date.now();
      setQueued(text);
      term.write(command + "\r");
    } else {
      term.write(text + "\r");
    }
    setPresence("active");
    return true;
  }

  function restartSession() {
    launched.current = false;
    focused.current = false;
    setQueued(null);
    screen.reset();
    setReady(false);
  }

  function switchProfile({ profileId: nextId, preset: nextPreset }: SwitchChoice, force = false) {
    const next = profiles.find((item) => item.id === nextId) ?? null;
    const target = next?.agentId ?? nextPreset;
    if (!force && (next?.id ?? "") === profileId && target === preset) return;
    setId(next?.id ?? "");
    restartSession();
    saveActiveProfileId(next?.id ?? "");
    try {
      const stored = JSON.parse(localStorage.getItem("vibelobby.preferences") || "{}");
      localStorage.setItem(
        "vibelobby.preferences",
        JSON.stringify({
          ...stored,
          agent: relayAgent(target),
          preset: target,
          profileId: next?.id ?? "",
        }),
      );
    } catch {
      /* Preferences are optional. */
    }
    notice(
      `Switched to ${next?.label ?? agentInfo(target).label}. A fresh terminal session started.`,
    );
  }

  function saveProfile(next: AgentProfile) {
    setProfiles(upsertProfile(profiles, next));
    closeProfileModal();
    switchProfile({ profileId: next.id, preset: next.agentId }, true);
  }

  function duplicateProfile(source: AgentProfile) {
    saveProfile(cloneProfile(source, profiles));
  }

  function deleteProfile(target: AgentProfile) {
    if (!window.confirm(`Delete “${target.label}”? The CLI's config folder stays on disk.`)) return;
    const remaining = removeProfile(profiles, target.id);
    setProfiles(remaining);
    closeProfileModal();
    if (target.id !== profileId) return;
    const fallback = remaining.find((item) => item.agentId === target.agentId) ?? null;
    setId(fallback?.id ?? "");
    restartSession();
    saveActiveProfileId(fallback?.id ?? "");
  }

  function addAccount() {
    setEditing(null);
    setAdding(preset);
  }

  function closeProfileModal() {
    setEditing(null);
    setAdding(null);
  }

  function copyRoom() {
    navigator.clipboard.writeText(code).then(
      () => notice("Room code copied."),
      () => notice("Copy failed. Room code " + code),
    );
  }

  const conflictSeconds = conflict
    ? Math.max(0, Math.ceil((conflict.until - clock) / 1000))
    : 0;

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
          <span className="brand">
            <SquareTerminal />
            VibeLobby
          </span>
          <button className="code-pill" title="Copy room code" onClick={copyRoom}>
            <code className="truncate max-w-32">{code}</code>
            <Copy />
          </button>
        </div>
        <AgentSwitcher
          preset={preset}
          profileId={account?.id ?? ""}
          profiles={profiles}
          onSelect={switchProfile}
          onAdd={addAccount}
        />
        <div className="row ml-auto">
          <Battle
            timer={room.timer}
            offset={socket.clockOffset.current}
            update={socket.setTimer}
            online={online}
          />
          <button
            disabled={!online}
            aria-pressed={!!room.chaos}
            title="Chaos Mode — adds a surprise rule for everyone in the room: Blind Preview, Swap Alert or No Undo."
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
        <span className="relay-inline mono">
          <i className={"relay-dot " + (online ? "online" : "offline")} />
          {online
            ? "Relay connected"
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
              title={[p.name, agentInfo(p.agent ?? "custom").label, file]
                .filter(Boolean)
                .join(" · ")}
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
        <div className="banner chaos">
          <Dice5 />
          <strong>{room.chaos}</strong> ·{" "}
          {room.chaos === "Blind Preview"
            ? "Live preview disabled for everyone"
            : room.chaos === "Swap Alert"
              ? "Trade tasks with a teammate"
              : "Challenge rule: avoid undo"}
        </div>
      )}
      {watchError && <p role="alert">File watcher unavailable · {watchError}</p>}
      {conflict && (
        <div role="alert" className="banner conflict">
          <TriangleAlert />
          <strong>Conflict risk</strong>
          <span className="conflict-text">{conflict.text}</span>
          <span className="conflict-count mono">
            lock active · {conflictSeconds}s
          </span>
          <button
            className="plain ml-auto"
            title="Dismiss warning"
            onClick={() => setConflict(null)}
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
            revision={busRevision}
            root={root}
            online={online}
            bus={room.bus}
            update={socket.updateBus}
            gitIgnored={gitIgnored}
          />
        </aside>
        <section className="mainpane">
          <div className="bar tabs" role="group" aria-label="Workspace views">
            <button
              aria-pressed={tab === "chat"}
              onClick={() => setTab("chat")}
            >
              <MessageSquare />
              Agent Chat
            </button>
            <button
              aria-pressed={tab === "room"}
              onClick={() => setTab("room")}
            >
              <Users />
              Room Chat
              <span className="tab-sub">with teammates</span>
              {unread > 0 && <i className="count-badge">{unread}</i>}
            </button>
            <button
              aria-pressed={tab === "preview"}
              onClick={() => setTab("preview")}
            >
              <Monitor />
              Live Preview
            </button>
            {!tui && (
              <button
                aria-pressed={tab === "terminal"}
                onClick={() => setTab("terminal")}
              >
                <SquareTerminal />
                Raw Terminal
              </button>
            )}
          </div>
          <div className="views">
            <div className="view" hidden={tab !== "chat"}>
              {tui ? (
                <>
                  <TerminalPane
                    ref={shell}
                    key={profileId || preset}
                    root={root}
                    command={command}
                    agentLabel={label}
                    title={label}
                    hint={`Type your task below and press Enter. Uses your own ${label} login.`}
                    showLaunch={false}
                    visible
                    onOutput={screen.feed}
                    onReady={setReady}
                    onLaunch={launch}
                    onExit={() => {
                      launched.current = false;
                      setPresence("done");
                    }}
                  />
                </>
              ) : (
                <AgentChat
                  key={profileId || preset}
                  agentKey={preset}
                  agentLabel={label}
                  command={command}
                  root={root}
                  ready={shellReady}
                  lines={screen.lines}
                  busy={screen.busy}
                  onSend={sendPrompt}
                  onOpenTerminal={() => setTab("terminal")}
                  notice={notice}
                />
              )}
            </div>
            {tab === "room" && (
              <RoomChat
                log={log.current}
                count={count}
                code={code}
                chat={socket.chat}
                online={online}
                notice={notice}
              />
            )}
            {tab === "preview" && (
              <PreviewPane
                blind={room.chaos === "Blind Preview"}
                notice={notice}
              />
            )}
            {!tui && (
              <div className="view" hidden={tab !== "terminal"}>
                <TerminalPane
                  ref={shell}
                  key={profileId || preset}
                  root={root}
                  command={command}
                  agentLabel={label}
                  visible={tab === "terminal"}
                  onOutput={screen.feed}
                  onReady={setReady}
                  onLaunch={launch}
                  onExit={() => {
                    launched.current = false;
                    setPresence("done");
                  }}
                />
              </div>
            )}
          </div>
        </section>
      </div>
      {(editing || adding) && (
        <ProfileModal
          preset={(editing?.agentId ?? adding ?? preset) as PresetId}
          profiles={profiles}
          editing={editing}
          onSave={saveProfile}
          onDuplicate={duplicateProfile}
          onDelete={deleteProfile}
          onClose={closeProfileModal}
        />
      )}
    </main>
  );
}
