import { Connections, TeamActivity } from "./TeamActivity";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import {
  Copy,
  Dice5,
  FolderGit2,
  LogOut,
  Monitor,
  PanelLeft,
  SquareTerminal,
  TriangleAlert,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { useAgentScreen } from "../hooks/useAgentScreen";
import {
  listFiles,
  onFileTouched,
  readBus,
  startWatching,
  stopWatching,
  usageRead,
  type FileEntry,
  type UsageAccount,
  type UsageReport,
} from "../lib/tauriApi";
import { agentCommand, agentInfo } from "../lib/agents";
import { sharedActivity, tuiInputReady } from "../lib/agentView";
import { AUTOPILOT_LABELS, autopilotState } from "../lib/teamState";
import { appendDecision } from "../lib/challenges";
import { forgetRoom } from "../lib/savedRoom";
import { cliUp, createPromptTyper, promptReady } from "../lib/promptTyper";
import {
  agentChoice,
  buildLaunchLine,
  cloneProfile,
  detectPlatform,
  loadActiveProfileId,
  loadProfiles,
  presetIds,
  removeProfile,
  saveActiveProfileId,
  upsertProfile,
  type AgentProfile,
  type PresetId,
} from "../lib/profiles";
import type { Challenge, ServerMessage } from "../types/protocol";
import type { Session } from "./LobbyScreen";
import FileTree from "./FileTree";
import AgentBusPanel, { writeBrainQueue } from "./AgentBusPanel";
import AgentChat from "./AgentChat";
import Challenges from "./Challenges";
import AgentSwitcher, { type SwitchChoice } from "./AgentSwitcher";
import InviteModal from "./InviteModal";
import ProfileModal from "./ProfileModal";
import TerminalPane, { type TerminalHandle } from "./TerminalPane";
import { PreviewPane, RoomChat, type Line } from "./Stage";
import { Battle, Push } from "./RoomTools";

const modifiers = ["Blind Preview", "Swap Alert", "No Undo"];
const platform = detectPlatform();
let watcher = Promise.resolve();
type Tab = "chat" | "preview" | "terminal" | "team";

function ago(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`;
}

function collectPaths(entries: FileEntry[], into = new Set<string>()) {
  for (const entry of entries) {
    into.add(entry.path);
    if (entry.children) collectPaths(entry.children, into);
  }
  return into;
}

/**
 * The coding workspace. Opens solo with your agent. A room is optional: press
 * Invite to create or join one, and the agent session keeps running.
 */
export default function Cockpit({
  session,
  room: code,
  setRoom,
  update,
  reset,
}: {
  session: Session;
  room: string;
  setRoom: (code: string) => void;
  update: (patch: Partial<Session>) => void;
  reset: () => void;
}) {
  const {
    root,
    id,
    name,
    agent: sessionAgent,
    preset: sessionPreset,
    custom,
    endpoint,
  } = session;
  const [narrow, narrowNow] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 1000px)").matches,
  );
  const [sidebar, expand] = useState(
    () => typeof window === "undefined" || !window.matchMedia?.("(max-width: 1000px)").matches,
  );
  const [tab, setTab] = useState<Tab>("chat");
  const [invite, setInvite] = useState(false);
  const [nowTick, tickClock] = useState(Date.now());
  const [knownPaths, setKnownPaths] = useState<Set<string> | null>(null);
  const [teamTask, setTeamTask] = useState<string | null>(null);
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
  const [agentPrompt, setAgentPrompt] = useState<{
    id: string;
    text: string;
    challengeId?: string;
    teamNoteId?: string;
  } | null>(null);
  const [answering, setAnswering] = useState<{ challengeId: string } | null>(null);
  const [pendingReplies, setPendingReplies] = useState<
    { challengeId: string; author: string; agent: string; answer: string }[]
  >([]);
  const [shellReady, setReady] = useState(false);
  const [teamDraft, setTeamDraft] = useState("");
  const [autoChallenges, setAutoChallenges] = useState(() => {
    try {
      return localStorage.getItem("vibelobby.autoChallenges") !== "0";
    } catch {
      return true;
    }
  });
  const [teamAutopilot, setTeamAutopilot] = useState(false);
  const [teamQueue, setTeamQueue] = useState<{ id: string; owner: string; text: string }[]>([]);
  const [teamRunning, setTeamRunning] = useState(false);
  const pendingTeam = useRef<string | null>(null);
  const seenTasks = useRef(new Set<string>());
  const [queued, setQueued] = useState<string | null>(null);
  const log = useRef<Line[]>([]);
  const names = useRef(new Map<string, string>());
  const [acknowledged, acknowledge] = useState(0);
  const [count, total] = useState(0);
  const screen = useAgentScreen();
  const [typer] = useState(() => createPromptTyper((data) => shell.current?.write(data)));
  const shell = useRef<TerminalHandle>(null);
  const launched = useRef(false);
  const launchAt = useRef(0);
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
  const folder = root.split(/[\\/]/).filter(Boolean).pop() || root;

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
  // Agents reconnect often. Keep that out of the room log, and keep only
  // the presence pill for them.
  const isAgentName = (who?: string) =>
    !!who && /(claude|codex|gemini|copilot|agent|freebuff|opencode)/i.test(who);

  function incoming(event: ServerMessage) {
    if (event.type === "snapshot") {
      for (const player of event.state.players)
        names.current.set(player.id, player.name);
      // History replayed in a snapshot is never new work: mark every old
      // prompt as seen so a reconnect cannot run an earlier team task again.
      for (const note of event.state.agentFeed)
        if (note.kind === "prompt") seenTasks.current.add(note.id);
      record(name, "joined", code, event.timestamp);
      return;
    }
    if (event.type === "pong" || event.type === "probe") return;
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
        if (!isAgentName(event.player.name)) add("joined");
        break;
      case "leave":
        if (!isAgentName(names.current.get(event.playerId))) add("left");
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
      case "challenge_add":
        add("posted a challenge", event.challenge.text);
        break;
      case "challenge_answer":
        add("answered a challenge", event.answer);
        break;
      case "challenge_resolve":
        add(event.resolved ? "resolved a challenge" : "reopened a challenge");
        break;
      case "agent_note": {
        const note = event.note;
        if (note.kind !== "prompt" || seenTasks.current.has(note.id)) break;
        seenTasks.current.add(note.id);
        if (teamAutopilot) {
          setTeamQueue((q) => [...q, note].slice(0, 5));
        } else if (event.playerId !== id) {
          notice(`Team task from ${note.owner}. Autopilot is off.`);
        }
        break;
      }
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
  const {
    room: state,
    locks,
    status,
    setPresence,
    touchFile,
    sendTeamPrompt: sendTeamPromptRaw,
    sendAgentNote,
  } = socket;
  const online = status === "connected";

  // Consent and in-flight output belong to this room and this account only.
  // An earlier "Autopilot on" choice is kept for the same room and account, so
  // the app answers team tasks again by itself after a restart.
  useEffect(() => {
    let saved = false;
    try {
      saved = localStorage.getItem(`vibelobby.autopilot.${code}.${profileId || "default"}.${preset}`) === "1";
    } catch {
      /* Preferences are optional. */
    }
    setTeamAutopilot(saved);
    setTeamQueue([]);
    setTeamRunning(false);
    seenTasks.current.clear();
    return () => { pendingTeam.current = null; };
  }, [code, endpoint, profileId, preset, root]);

  useEffect(() => {
    try {
      localStorage.setItem("vibelobby.autoChallenges", autoChallenges ? "1" : "0");
    } catch {
      /* Preferences are optional. */
    }
  }, [autoChallenges]);

  // Narrow windows: Files starts collapsed and follows the viewport width.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(max-width: 1000px)");
    const sync = () => {
      narrowNow(query.matches);
      expand(!query.matches);
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  // A visible clock for retry, sync age and usage reading age.
  useEffect(() => {
    if (!code) return;
    const timer = setInterval(() => tickClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [code]);

  // Offline is not a queue: shared tasks wait for a live connection, and
  // nothing collected while offline is replayed when the room comes back.
  useEffect(() => {
    if (status === "connected") return;
    setTeamQueue([]);
    setTeamTask(null);
  }, [status]);

  // The project tree, used only to flag paths in shared notes that do not
  // exist. Loaded once per project: file-touch refreshes would keep cancelling
  // the walk in a repo that is being edited.
  useEffect(() => {
    if (!code) return;
    let stopped = false;
    listFiles(root)
      .then((entries) => {
        if (!stopped) setKnownPaths(collectPaths(entries));
      })
      .catch(() => {
        if (!stopped) setKnownPaths(null);
      });
    return () => {
      stopped = true;
    };
  }, [code, root]);

  // Challenges pick themselves up. The agent answers the other person's open
  // challenge when it is idle, with no click.
  useEffect(() => {
    if (!tui || !code || !online || !autoChallenges || screen.busy || answering || screen.cli().asking) return;
    const next = state.challenges.find(
      (c) =>
        c.author !== name &&
        !c.resolved &&
        !(c.answer ?? "").trim() &&
        !pendingReplies.some((r) => r.challengeId === c.id),
    );
    if (!next) return;
    const prompt = `[Challenge from ${next.author}]: "${next.text}" — Answer this challenge for my teammate. Your final reply is posted to the challenge as the answer they see when your turn finishes, so make the final message the answer itself: short, clear and human. Say what is true, what you disagree with, and what you would change. If the code or the Co-op Brain should change, make the edit.`;
    if (!sendPrompt(prompt)) return;
    setAnswering({ challengeId: next.id });
    notice(`Picked up ${next.author}'s challenge. ${label} is answering.`);
  }, [tui, code, online, autoChallenges, screen.busy, answering, state.challenges, name, label, pendingReplies]);

  // A TUI agent has no chat box, so post its answer when the turn goes idle.
  const wasBusy = useRef(false);
  useEffect(() => {
    const before = wasBusy.current;
    wasBusy.current = screen.busy;
    // Start-up text and questions are not an answer.
    if (!tui || !before || screen.busy || !answering?.challengeId || queued !== null || screen.cli().asking) return;
    const reply = screen.lines
      .filter((line) => line.trim())
      .slice(-12)
      .join("\n")
      .slice(-2000);
    if (reply) agentTurnEnded({ challengeId: answering.challengeId, reply });
  }, [tui, screen.busy, screen.lines, screen.cli, answering, queued]);

  // Share activity labels, never an arbitrary terminal row or shell prompt.
  const lastThought = useRef("");
  const activity = sharedActivity(screen.lines);
  useEffect(() => {
    if (!online || !code || !launched.current) {
      lastThought.current = "";
      return;
    }
    const waiting = activity === "Needs permission";
    const action = waiting ? "Needs permission: Check " + label + " on the host computer."
      : screen.busy ? label + " · " + (activity ?? "Working") : "";
    if (!action || action === lastThought.current) return;
    if (sendAgentNote("thought", action)) lastThought.current = action;
  }, [online, code, screen.busy, activity, label, sendAgentNote]);
  useEffect(() => {
    if (screen.busy || activity === "Needs permission" || !lastThought.current) return;
    const timer = setTimeout(() => {
      if (lastThought.current && online && !teamRunning) {
        sendAgentNote("thought", label + " · No new terminal output");
        setPresence("idle");
        lastThought.current = "";
      }
    }, 5000);
    return () => clearTimeout(timer);
  }, [screen.busy, activity, label, online, teamRunning, sendAgentNote, setPresence]);

  // The relay stores no history, so keep the local room log across restarts.
  useEffect(() => {
    if (!code) return;
    try {
      const raw = localStorage.getItem("vibelobby.log." + code);
      const saved = raw ? (JSON.parse(raw) as typeof log.current) : [];
      if (saved.length && log.current.length === 0) {
        log.current = saved;
        total(saved.length);
      }
    } catch {
      /* a broken cache must not stop the room */
    }
  }, [code]);

  useEffect(() => {
    if (!code || !count) return;
    try {
      localStorage.setItem("vibelobby.log." + code, JSON.stringify(log.current.slice(-300)));
    } catch {
      /* storage may be full; the live view still works */
    }
  }, [code, count]);

  // Live usage from the account files on this machine: 5-hour and weekly.
  const [usageReport, setUsageReport] = useState<UsageReport | null>(null);
  useEffect(() => {
    let stopped = false;
    const load = () => {
      usageRead()
        .then((report) => {
          if (!stopped) setUsageReport(report);
        })
        .catch(() => {
          if (!stopped) setUsageReport(null);
        });
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  // Only live, explicit team tasks trigger a turn. Snapshots, progress and
  // replies never start work, and nothing queued offline runs on reconnect.
  // Each agent writes a separate reply.
  useEffect(() => {
    if (!code || !online || !teamAutopilot || screen.busy || pendingTeam.current || !teamQueue.length) return;
    const next = teamQueue[0];
    const token = crypto.randomUUID();
    pendingTeam.current = token;
    setTeamRunning(true);
    setTeamTask(next.text);
    setTeamQueue(q => q.slice(1));
    const context = state.agentFeed.filter(n => n.kind !== "thought" && n.id !== next.id)
      .slice(-6).map(n => [n.owner, n.text.slice(0, 700)]);
    const prompt = JSON.stringify({ previousMessages: context, task: next.text, from: next.owner });
    const home = preset === "codex" || preset === "claude"
      ? account?.env[preset === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] || null
      : null;
    setPresence("active");
    sendAgentNote("thought", label + " · Working on " + next.owner + "’s team task");
    const finish = (kind: "reply" | "thought", text: string) => {
      if (pendingTeam.current !== token) return;
      pendingTeam.current = null;
      setTeamRunning(false);
      setTeamTask(null);
      setPresence("done");
      if (!sendAgentNote(kind, label + " · " + text)) notice("Room disconnected. The result was not shared; it stays in Agent Chat.");
    };
    invoke<string>("team_turn", { agent: preset, prompt, home })
      .then(reply => finish("reply", reply), error => finish("thought", String(error)));
  }, [code, online, teamAutopilot, screen.busy, teamQueue, teamRunning, state.agentFeed, account, preset, label, setPresence, sendAgentNote]);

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

  useEffect(() => () => typer.cancel(), [typer]);

  // After launching a CLI, wait until it can take input, then type the prompt
  // the user sent from the chat composer.
  useEffect(() => {
    if (queued === null) return;
    let told = false;
    const timer = setInterval(() => {
      const now = Date.now();
      const cli = screen.cli();
      if (cli.asking) {
        // It starts over once answered, so the wait starts over too.
        launchAt.current = now;
        if (!told) notice(`${label} has a question first. Answer it in Raw Terminal, then your message goes out.`);
        told = true;
        return;
      }
      const elapsed = now - launchAt.current;
      const quiet = now - screen.lastOutput.current;
      if (screen.announced.current && !cliUp(cli)) {
        // It quit while the message waited. Typed now, the shell would run it.
        if (quiet < 800) return;
        clearInterval(timer);
        setQueued(null);
        notice(`${label} closed before your message went out. Send it again.`);
        return;
      }
      if (!promptReady({ elapsed, quiet, cli })) return;
      clearInterval(timer);
      setQueued(null);
      typer.send(queued, cli.marksPaste);
    }, 120);
    return () => clearInterval(timer);
  }, [queued, label, typer, screen.cli, screen.announced, screen.lastOutput]);

  // Freebuff opens like its own app: start the CLI as soon as the shell is up.
  useEffect(() => {
    if (!tui || !shellReady || launched.current || !command) return;
    const term = shell.current;
    if (!term) return;
    startAgent(term);
  }, [tui, shellReady, command]);

  // Once the TUI composer is painted and visibly focused, put the cursor in it
  // so the user can type straight away.
  useEffect(() => {
    if (!tui || !shellReady || focused.current || !tuiInputReady(screen.lines)) return;
    focused.current = true;
    shell.current?.focus();
  }, [tui, shellReady, screen.lines]);

  useEffect(() => {
    // Cache and build files are not work. Keep them out of the room feed.
    const noisy = (path: string) =>
      /(^|\/)(\.git|node_modules|dist|build|target|\.venv|venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.next|\.idea|\.tox|\.turbo)(\/|$)/i.test(
        path,
      ) ||
      /\.(pyc|pyo|log|swp|tmp)$/i.test(path) ||
      /(^|\/)\.ds_store$/i.test(path);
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
          if (noisy(path)) return;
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
          if (now - (touches.get(path) ?? 0) < 2500) return;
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
              " right now. Coordinate in the Co-op Brain before you both change it.";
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

  function startAgent(term: TerminalHandle) {
    launched.current = true;
    launchAt.current = Date.now();
    screen.announced.current = false;
    term.write(command + "\r");
  }

  function launch() {
    const term = shell.current;
    if (!term || !command) {
      notice("The shell is still starting…");
      return;
    }
    startAgent(term);
    setPresence("active");
  }

  function sendPrompt(text: string) {
    const term = shell.current;
    if (!term || queued !== null) return false;
    // If the agent quit, the plain shell would run the prompt as a command.
    const quit = screen.announced.current && !cliUp(screen.cli());
    if (!launched.current || quit) startAgent(term);
    // Every prompt waits in the same queue, so none is typed too early.
    setQueued(text);
    setPresence("active");
    return true;
  }

  function sessionEnded() {
    launched.current = false;
    // A killed agent leaves paste mode and full screen on, and the next shell shares this screen.
    screen.feed("\x1b[?2004l\x1b[?1049l");
    typer.cancel();
    setQueued(null);
  }

  function restartSession() {
    sessionEnded();
    focused.current = false;
    setAnswering(null);
    screen.reset();
    setReady(false);
  }

  /** The session holds the choice, so the room shows the agent that really works. */
  function chooseAgent(next: AgentProfile | null, target: PresetId) {
    const choice = agentChoice(next, target);
    setId(choice.profileId);
    restartSession();
    saveActiveProfileId(choice.profileId);
    update(choice);
  }

  function switchProfile({ profileId: nextId, preset: nextPreset }: SwitchChoice, force = false) {
    const next = profiles.find((item) => item.id === nextId) ?? null;
    const target = next?.agentId ?? nextPreset;
    if (!force && (next?.id ?? "") === profileId && target === preset) return;
    chooseAgent(next, target);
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
    chooseAgent(fallback, target.agentId);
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

  function connect(nextCode: string, nextEndpoint: string) {
    if (nextEndpoint !== endpoint) update({ endpoint: nextEndpoint });
    setRoom(nextCode);
    setTab("chat");
    notice(`Connecting to ${nextCode}…`);
  }

  function leaveRoom() {
    socket.leave();
    forgetRoom(root);
    setRoom("");
    setConflict(null);
    notice("You are back in solo mode. Your agent session is still running.");
  }

  function addChallenge(text: string) {
    const challenge: Challenge = {
      id: "c_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
      author: name,
      text,
      createdAt: Date.now(),
    };
    if (!socket.addChallenge(challenge)) {
      notice("Challenge not sent. Check the relay connection.");
      return false;
    }
    return true;
  }

  function submitTeamPrompt() {
    const text = teamDraft.trim();
    if (!text) return;
    if (!online || !sendTeamPromptRaw(text)) {
      notice("Team prompt not sent. Check the room connection.");
      return;
    }
    setTeamDraft("");
    notice("Task shared. Agents with autopilot on can answer.");
  }

  function askAgent(item: Challenge) {
    // One line on purpose: it survives every CLI's terminal input handling.
    const prompt = `[Challenge from ${item.author}]: "${item.text}" — Answer this challenge for my teammate. Your final reply is posted to the challenge as the answer they see when your turn finishes, so make the final message the answer itself: short, clear and human. Say what is true, what you disagree with, and what you would change. If the code or the Co-op Brain should change, make the edit.`;
    setTab("chat");
    if (tui) {
      if (!sendPrompt(prompt)) {
        notice(`${label} can't take it yet. Check the terminal, then try again.`);
        return;
      }
      notice(`Challenge sent to ${label}. Paste the answer in Challenges when it finishes.`);
      return;
    }
    setAgentPrompt({ id: crypto.randomUUID(), challengeId: item.id, text: prompt });
    notice(
      `Challenge ready in Agent Chat. Press Enter to send it. ${label}'s reply posts to the challenge when it finishes.`,
    );
  }

  function agentTurnEnded({ challengeId, reply }: { challengeId?: string; teamNoteId?: string; reply: string }) {
    if (!challengeId) {
      setAnswering(null);
      return;
    }
    setAnswering(null);
    const item = state.challenges.find((c) => c.id === challengeId);
    if (!item) return;
    if (item.resolved) {
      notice(`${label} finished, but ${item.author}'s challenge is already resolved.`);
      return;
    }
    if (!reply.trim()) {
      notice(
        `${label} finished with no text reply. Check Agent Chat, then answer ${item.author}'s challenge.`,
      );
      return;
    }
    if (code && online && socket.answerChallenge(challengeId, reply)) {
      notice(
        `Posted ${label}'s reply to ${item.author}'s challenge. Either of you can edit or resolve it.`,
      );
      return;
    }
    setPendingReplies((prev) => [
      ...prev.filter((r) => r.challengeId !== challengeId),
      { challengeId, author: item.author, agent: label, answer: reply },
    ]);
    notice("Room is offline. The reply is saved under unsent replies. Nothing is sent automatically on reconnect.");
  }

  async function saveChallengeToBrain(item: Challenge) {
    if (!appendDecision("", item)) return;
    if (code && online) {
      const next = appendDecision(state.bus, item);
      if (next === state.bus) {
        notice("That challenge answer is already in the Co-op Brain.");
        return;
      }
      if (!socket.updateBus(next)) {
        notice("Could not update the Co-op Brain. Check the room connection.");
        return;
      }
      try {
        await writeBrainQueue(root, next);
      } catch {
        /* The room still shares the brain; the panel can retry the disk write. */
      }
      notice("Saved the challenge answer to the Co-op Brain.");
      return;
    }
    try {
      const current = await readBus(root);
      const next = appendDecision(current, item);
      if (next === current) {
        notice("That challenge answer is already in the Co-op Brain.");
        return;
      }
      await writeBrainQueue(root, next);
      busRefresh((n) => n + 1);
      notice("Saved the challenge answer to the Co-op Brain.");
    } catch (e) {
      notice("Could not save to the Co-op Brain. " + String(e));
    }
  }

  // Replies finished while the relay was down are kept as drafts. They are
  // only sent when the person presses Post — never automatically on reconnect.
  function postPendingReply(item: { challengeId: string; author: string; agent: string; answer: string }) {
    const current = state.challenges.find((c) => c.id === item.challengeId);
    if (!current || current.resolved) {
      setPendingReplies((prev) => prev.filter((r) => r.challengeId !== item.challengeId));
      notice("That challenge is no longer open. The saved reply was dropped.");
      return;
    }
    if (!online || !socket.answerChallenge(item.challengeId, item.answer)) {
      notice("Still offline. The reply stays here until you post it.");
      return;
    }
    setPendingReplies((prev) => prev.filter((r) => r.challengeId !== item.challengeId));
    notice(`Posted ${item.agent}'s reply to ${item.author}'s challenge. Either of you can edit or resolve it.`);
  }

  const conflictSeconds = conflict
    ? Math.max(0, Math.ceil((conflict.until - clock) / 1000))
    : 0;

  const openChallenges = state.challenges.filter((c) => !c.resolved).length;
  const lastReply =
    [...state.agentFeed].reverse().find((n) => n.kind === "reply" && n.from === id)?.text ?? null;
  const autoState = autopilotState({
    enabled: teamAutopilot,
    online,
    running: teamRunning,
    queued: teamQueue.length,
    activity: screen.busy ? activity : null,
    lastReply,
  });
  const retrySeconds = socket.nextRetryAt
    ? Math.max(0, Math.ceil((socket.nextRetryAt - nowTick) / 1000))
    : null;
  const syncAge = socket.lastSyncAt ? ago(nowTick - socket.lastSyncAt) : null;
  const usageAge = (account: UsageAccount) => {
    if (account.age_minutes == null) return "no reading";
    if (account.age_minutes >= 1440) return `read ${Math.floor(account.age_minutes / 1440)}d ago`;
    if (account.age_minutes > 0) return `read ${account.age_minutes}m ago`;
    const since = Math.max(0, Math.floor((nowTick - (usageReport?.checked_at ?? nowTick)) / 60000));
    return since < 1 ? "read just now" : `read ${since}m ago`;
  };

  return (
    <main className={"cockpit" + (code ? " in-room" : " solo")}>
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
          <button
            className="project-chip"
            title={`${root} · click to change project folder`}
            onClick={reset}
          >
            <FolderGit2 />
            <span className="truncate max-w-40">{folder}</span>
          </button>
        </div>
        <AgentSwitcher
          preset={preset}
          profileId={account?.id ?? ""}
          profiles={profiles}
          onSelect={switchProfile}
          onAdd={addAccount}
        />
        <div className="row ml-auto top-actions">
          {code ? (
            <>
              <button className="code-pill" title="Copy room code" onClick={copyRoom}>
                <code className="truncate max-w-32">{code}</code>
                <Copy />
              </button>
              <Battle
                timer={state.timer}
                offset={socket.clockOffset.current}
                update={socket.setTimer}
                online={online}
              />
              <button
                disabled={!online}
                aria-pressed={!!state.chaos}
                title="Chaos Mode adds a surprise rule for everyone in the room: Blind Preview, Swap Alert or No Undo."
                onClick={() =>
                  socket.setChaos(
                    state.chaos
                      ? null
                      : modifiers[Math.floor(Math.random() * modifiers.length)],
                  )
                }
              >
                <Dice5 />
                Chaos Mode
              </button>
              <Push
                root={root}
                sync={(branch, sha) => socket.gitSync(branch, sha)}
                notice={notice}
              />
              <button
                className="invite-btn"
                title="Invite another teammate"
                onClick={() => setInvite(true)}
              >
                <UserPlus />
                Invite
              </button>
              <button
                className="plain"
                title="Leave room and keep coding solo"
                onClick={leaveRoom}
              >
                <LogOut />
              </button>
            </>
          ) : (
            <>
              <Push root={root} sync={() => true} notice={notice} />
              <button
                className="primary invite-cta"
                title="Create a room and add a teammate to this session"
                onClick={() => setInvite(true)}
              >
                <UserPlus />
                Invite a friend
              </button>
            </>
          )}
        </div>
      </header>
      {code && (
        <div className="players row">
          <span className="relay-inline mono" data-status={status}>
            <i className={"relay-dot " + (online ? "online" : "offline")} />
            {online
              ? "Connected"
              : socket.error || status + " · " + endpoint}
          </span>
          {!online && (
            <span className="relay-sync mono" role="status">
              {retrySeconds !== null
                ? `Retry in ${retrySeconds}s`
                : status === "reconnecting" || status === "connecting"
                  ? "Connecting…"
                  : "Not retrying"}
              {" · "}
              {syncAge ? `Last confirmed sync ${syncAge} ago` : "No confirmed sync yet"}
            </span>
          )}
          {!online && (
            <button type="button" className="mini reconnect" onClick={() => socket.reconnectNow()}>
              Reconnect
            </button>
          )}
          {online && <Connections players={state.players} self={id} locks={locks} running={teamRunning} />}
          {activity === "Needs permission" && !tui && (
            <button type="button" onClick={() => setTab("terminal")}>Review in Terminal</button>
          )}
          <label className="my-presence">My status
          <select
            className="ml-auto"
            aria-label="My status"
            disabled={!online}
            value={state.players.find((p) => p.id === id)?.status ?? "idle"}
            onChange={(e) =>
              setPresence(e.target.value as "idle" | "active" | "done")
            }
          >
            <option value="idle">Available</option>
            <option value="active">Working</option>
            <option value="done">Done</option>
          </select>
          </label>
        </div>
      )}
      {code && state.chaos && (
        <div className="banner chaos">
          <Dice5 />
          <strong>{state.chaos}</strong> ·{" "}
          {state.chaos === "Blind Preview"
            ? "Live preview disabled for everyone"
            : state.chaos === "Swap Alert"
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
            players={state.players}
          />
          <AgentBusPanel
            acknowledged={acknowledged}
            revision={busRevision}
            root={root}
            online={online}
            bus={state.bus}
            update={socket.updateBus}
            name={name}
          />
        </aside>
        <section className="mainpane">
          <div className="bar tabs unified" role="group" aria-label="Workspace actions">
            <strong className="unified-title">Agent Chat</strong>
            <span className="unified-sub" title={teamTask ?? undefined}>
              {code
                ? folder
                : "Local agent"} · {label}
              {teamTask ? ` · working on: ${teamTask}` : ""}
            </span>
            <button className="mini" aria-pressed={tab === "preview"} onClick={() => setTab(tab === "preview" ? "chat" : "preview")}>
              <Monitor />
              Preview
            </button>
            {!tui && (
              <button
                className="mini"
                aria-pressed={tab === "terminal"}
                onClick={() => setTab(tab === "terminal" ? "chat" : "terminal")}
              >
                <SquareTerminal />
                Terminal
              </button>
            )}
            {code && narrow && (
              <button
                className="mini team-tab"
                aria-pressed={tab === "team"}
                aria-controls="team-drawer"
                title="Room Chat and Challenges"
                onClick={() => setTab(tab === "team" ? "chat" : "team")}
              >
                <Users />
                Team
                {openChallenges > 0 && <i className="count-badge">{openChallenges}</i>}
              </button>
            )}
          </div>
          <div className={"views" + (code ? " views-split" : "") + (code && tab === "team" ? " side-open" : "")}>
            <div className="view view-chat">
              {usageReport && (
                <div className="usage-rings" aria-label="Account usage">
                  {usageReport.accounts.map((account) => (
                    <div className="usage-ring-card" key={account.account}>
                      <span className="usage-ring-name">
                        {account.account}
                        {account.state !== "live" && (
                          <i className="usage-ring-state" title={account.note ?? account.state}>
                            {account.state}
                          </i>
                        )}
                      </span>
                      {account.age_minutes != null && (
                        <time className="usage-ring-age">{usageAge(account)}</time>
                      )}
                      {account.note && account.note !== account.state && (
                        <span className="usage-ring-note" title={account.note}>{account.note}</span>
                      )}
                      {account.state === "live" && <div className="usage-ring-row">
                        {([
                          ["5h", account.five_hour],
                          ["week", account.weekly],
                        ] as const).map(([key, slot]) => {
                          if (!slot) return null;
                          const minutes = slot.minutes;
                          const duration = !minutes ? key : minutes % 1440 === 0
                            ? (minutes / 1440) + "d" : minutes % 60 === 0
                              ? (minutes / 60) + "h" : minutes + "m";
                          const pct =
                            account.state === "live" && typeof slot?.used === "number" && Number.isFinite(slot.used)
                              ? Math.max(0, Math.min(100, slot.used))
                              : null;
                          const r = 14;
                          const c = 2 * Math.PI * r;
                          const dash = pct === null ? 0 : (pct / 100) * c;
                          return (
                            <div
                              className="usage-ring"
                              key={key}
                              title={pct === null ? "No number from this account" : `${pct}% used`}
                            >
                              <svg viewBox="0 0 34 34" width="38" height="38" aria-hidden="true">
                                <circle cx="17" cy="17" r={r} className="ring-track" />
                                <circle
                                  cx="17"
                                  cy="17"
                                  r={r}
                                  className="ring-fill"
                                  strokeDasharray={`${dash} ${c}`}
                                  transform="rotate(-90 17 17)"
                                />
                              </svg>
                              <b>{pct === null ? "–" : `${Math.round(pct)}%`}</b>
                              <small>{duration}</small>
                            </div>
                          );
                        })}
                      </div>}
                    </div>
                  ))}
                </div>
              )}
              {code && (
                <div className="teambar">
                  <div className="teambar-top">
                    <strong>{online ? "Live room activity" : "Room history · offline"}</strong>
                    <span className="teambar-sub">
                      {teamAutopilot
                        ? !online
                          ? "Room is offline. New shared tasks are ignored and nothing runs on reconnect."
                          : preset === "ollama"
                            ? "Local Ollama answers shared tasks on this computer · no cloud quota."
                            : "Your agent answers shared tasks using room messages."
                        : "Turn on autopilot to answer new team tasks automatically."}
                    </span>
                    <label className="teambar-toggle">
                      <input
                        type="checkbox"
                        disabled={preset !== "codex" && preset !== "claude" && preset !== "ollama"}
                        checked={teamAutopilot}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setTeamAutopilot(on);
                          if (!on) setTeamQueue([]);
                          try {
                            localStorage.setItem(`vibelobby.autopilot.${code}.${profileId || "default"}.${preset}`, on ? "1" : "0");
                          } catch {
                            /* Preferences are optional. */
                          }
                        }}
                      />
                      Autopilot
                    </label>
                    {tui && <label className="teambar-toggle">
                      <input
                        type="checkbox"
                        checked={autoChallenges}
                        onChange={(e) => setAutoChallenges(e.target.checked)}
                      />
                      Auto-answer challenges
                    </label>}
                  </div>
                  {autoState !== "off" && (
                    <div className={"autopilot-state state-" + autoState} role="status" data-state={autoState}>
                      {AUTOPILOT_LABELS[autoState]}
                      {autoState === "queued" ? ` · ${teamQueue.length}` : ""}
                    </div>
                  )}
                  {pendingReplies.length > 0 && (
                    <div className="pending-replies" role="status">
                      <strong>Unsent agent replies · not sent automatically</strong>
                      {pendingReplies.map((r) => (
                        <div className="pending-reply" key={r.challengeId}>
                          <span className="truncate" title={r.answer}>To {r.author}: {r.answer}</span>
                          <button type="button" disabled={!online} onClick={() => postPendingReply(r)}>Post</button>
                          <button
                            type="button"
                            onClick={() => setPendingReplies((prev) => prev.filter((x) => x.challengeId !== r.challengeId))}
                          >Discard</button>
                        </div>
                      ))}
                    </div>
                  )}
                  <TeamActivity notes={state.agentFeed} events={socket.events} players={state.players} offset={socket.clockOffset.current} knownPaths={knownPaths} />
                  <form
                    className="teambar-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitTeamPrompt();
                    }}
                  >
                    <input
                      value={teamDraft}
                      onChange={(e) => setTeamDraft(e.target.value)}
                      placeholder="Ask the team’s agents…"
                      aria-label="Team prompt"
                    />
                    <button type="submit" disabled={!teamDraft.trim() || !online}>
                      Send to team
                    </button>
                  </form>
                </div>
              )}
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
                      sessionEnded();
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
                  solo={!code}
                  onInvite={() => setInvite(true)}
                  prefill={agentPrompt}
                  onPrefillUsed={() => setAgentPrompt(null)}
                  onTurnStart={(challengeId) => setAnswering({ challengeId })}
                  onTurnEnd={agentTurnEnded}
                />
              )}
            </div>
            {code && (
              <aside className="view-side" id="team-drawer" aria-label="Team">
                <RoomChat
                  log={log.current}
                  count={count}
                  code={code}
                  chat={socket.chat}
                  online={online}
                  notice={notice}
                  notes={state.agentFeed}
                />
                <Challenges
                  challenges={state.challenges}
                  name={name}
                  online={online}
                  onAdd={addChallenge}
                  onAnswer={(challengeId, answer) => {
                    if (!socket.answerChallenge(challengeId, answer))
                      notice("Answer not sent. Check the relay.");
                  }}
                  onResolve={(challengeId, resolved) => {
                    if (!socket.resolveChallenge(challengeId, resolved))
                      notice("Could not update the challenge. Check the relay.");
                  }}
                  onAskAgent={askAgent}
                  answeringId={answering?.challengeId ?? null}
                  agentLabel={label}
                  onSaveToBrain={saveChallengeToBrain}
              />
              </aside>
            )}
            {tab === "preview" && (
              <div className="view-overlay">
                <PreviewPane
                  blind={code ? state.chaos === "Blind Preview" : false}
                  notice={notice}
                />
              </div>
            )}
            {!tui && (
              <div className="view-overlay" hidden={tab !== "terminal"}>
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
                    sessionEnded();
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
      {invite && (
        <InviteModal
          activeCode={code}
          endpoint={endpoint}
          onConnect={connect}
          onDisconnect={leaveRoom}
          onEndpoint={(value) => update({ endpoint: value })}
          onClose={() => setInvite(false)}
        />
      )}
    </main>
  );
}
