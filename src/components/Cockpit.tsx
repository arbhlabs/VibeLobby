import { useEffect, useRef, useState } from "react";
import {
  Copy,
  Dice5,
  FolderGit2,
  LogOut,
  MessageSquare,
  Monitor,
  PanelLeft,
  SquareTerminal,
  Swords,
  TriangleAlert,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { useAgentScreen } from "../hooks/useAgentScreen";
import {
  onFileTouched,
  readBus,
  startWatching,
  stopWatching,
  usageRead,
  type UsageReport,
} from "../lib/tauriApi";
import { agentCommand, agentInfo, icons } from "../lib/agents";
import { tuiInputReady } from "../lib/agentView";
import { appendDecision } from "../lib/challenges";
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
type Tab = "chat" | "room" | "challenges" | "preview" | "terminal";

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
  const [sidebar, expand] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  const [invite, setInvite] = useState(false);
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
  const [unread, setUnread] = useState(0);
  const [challengeUnread, setChallengeUnread] = useState(0);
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
  const [teamAutopilot, setTeamAutopilot] = useState(() => {
    try {
      return localStorage.getItem("vibelobby.teamAutopilot") === "1";
    } catch {
      return false;
    }
  });
  const [teamQueue, setTeamQueue] = useState<{ id: string; owner: string; text: string }[]>([]);
  const teamReply = useRef<{ noteId: string; sentAt: number; sawBusy: boolean } | null>(null);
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
        if (!isAgentName(event.player.name)) add("joined");
        break;
      case "leave":
        if (!isAgentName(names.current.get(event.playerId))) add("left");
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
      case "challenge_add":
        add("posted a challenge", event.challenge.text);
        if (event.playerId !== id && tabRef.current !== "challenges")
          setChallengeUnread((n) => n + 1);
        break;
      case "challenge_answer":
        add("answered a challenge", event.answer);
        if (event.playerId !== id && event.answer && tabRef.current !== "challenges")
          setChallengeUnread((n) => n + 1);
        break;
      case "challenge_resolve":
        add(event.resolved ? "resolved a challenge" : "reopened a challenge");
        break;
      case "agent_note": {
        add(
          event.note.kind === "prompt" ? "sent a team prompt" : "agent replied",
          event.note.text,
        );
        if (event.note.kind === "prompt" && event.playerId !== id) {
          if (teamAutopilot)
            setTeamQueue((q) => [
              ...q,
              { id: event.note.id, owner: event.note.owner, text: event.note.text },
            ]);
          else
            notice(
              `Team prompt from ${event.note.owner}. Turn on Team autopilot to send it to ${label}.`,
            );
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

  useEffect(() => {
    try {
      localStorage.setItem("vibelobby.teamAutopilot", teamAutopilot ? "1" : "0");
    } catch {
      /* Preferences are optional. */
    }
  }, [teamAutopilot]);

  useEffect(() => {
    try {
      localStorage.setItem("vibelobby.autoChallenges", autoChallenges ? "1" : "0");
    } catch {
      /* Preferences are optional. */
    }
  }, [autoChallenges]);

  // Challenges pick themselves up. The agent answers the other person's open
  // challenge when it is idle, with no click.
  useEffect(() => {
    if (!tui || !code || !online || !autoChallenges || screen.busy || answering) return;
    const next = state.challenges.find(
      (c) => c.author !== name && !c.resolved && !(c.answer ?? "").trim(),
    );
    if (!next) return;
    const prompt = `[Challenge from ${next.author}]: "${next.text}" — Answer this challenge for my teammate. Your final reply is posted to the challenge as the answer they see when your turn finishes, so make the final message the answer itself: short, clear and human. Say what is true, what you disagree with, and what you would change. If the code or the Co-op Brain should change, make the edit.`;
    if (!sendPrompt(prompt)) return;
    setAnswering({ challengeId: next.id });
    notice(`Picked up ${next.author}'s challenge. ${label} is answering.`);
  }, [tui, code, online, autoChallenges, screen.busy, answering, state.challenges, name, label]);

  // A TUI agent has no chat box, so post its answer when the turn goes idle.
  const wasBusy = useRef(false);
  useEffect(() => {
    const before = wasBusy.current;
    wasBusy.current = screen.busy;
    if (!tui || !before || screen.busy || !answering?.challengeId) return;
    const reply = screen.lines
      .filter((line) => line.trim())
      .slice(-12)
      .join("\n")
      .slice(-2000);
    if (reply) agentTurnEnded({ challengeId: answering.challengeId, reply });
  }, [tui, screen.busy, screen.lines, answering]);

  // Live thoughts: while the agent works, send its newest line to the room so
  // both people can see the work moving.
  const lastThought = useRef("");
  useEffect(() => {
    if (!tui || !code || !online || !screen.busy) return;
    const timer = setInterval(() => {
      const last = [...screen.lines].reverse().find((line) => line.trim().length > 2);
      const text = (last ?? "").trim().slice(-280);
      if (!text || text === lastThought.current) return;
      lastThought.current = text;
      socket.sendAgentNote("thought", text);
    }, 6000);
    return () => clearInterval(timer);
  }, [tui, code, online, screen.busy, screen.lines, socket]);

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
          /* not started inside the desktop app */
        });
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  // A teammate's team prompt reaches this agent only when the user opted in.
  useEffect(() => {
    if (!code || !online || !teamAutopilot || screen.busy || teamQueue.length === 0) return;
    const next = teamQueue[0];
    const prompt = `[Team prompt from ${next.owner}]: "${next.text}" — Work on this in my repo. Keep your final message short: what you did and what is blocked. Your reply is posted to our shared agent feed.`;
    setTeamQueue((q) => q.slice(1));
    teamReply.current = { noteId: next.id, sentAt: Date.now(), sawBusy: false };
    if (tui) sendPrompt(prompt);
    else setAgentPrompt({ id: crypto.randomUUID(), teamNoteId: next.id, text: prompt });
  }, [code, online, teamAutopilot, screen.busy, teamQueue, tui]);

  // The TUI has no turn events: post the tail of its screen once it goes quiet.
  useEffect(() => {
    const pending = teamReply.current;
    if (!pending) return;
    if (screen.busy) {
      pending.sawBusy = true;
      return;
    }
    if (!pending.sawBusy || Date.now() - pending.sentAt < 3000) return;
    teamReply.current = null;
    const reply = screen.lines
      .filter((line) => line.trim())
      .slice(-12)
      .join("\n")
      .slice(-2000);
    if (reply && code && online) sendAgentNote("reply", reply, pending.noteId);
  }, [screen.busy, screen.lines, code, online, sendAgentNote]);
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
    if (tab === "challenges") setChallengeUnread(0);
  }, [tab]);

  useEffect(() => {
    if (!code && (tab === "room" || tab === "challenges")) setTab("chat");
  }, [code, tab]);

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
    setAnswering(null);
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

  function connect(nextCode: string, nextEndpoint: string) {
    if (nextEndpoint !== endpoint) update({ endpoint: nextEndpoint });
    setRoom(nextCode);
    setTab("chat");
    notice(`Room ${nextCode} is live. Share the code so a teammate can join.`);
  }

  function leaveRoom() {
    socket.leave();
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
    notice("Team prompt sent. Your teammate's agent picks it up when it is idle.");
  }

  function askAgent(item: Challenge) {
    // One line on purpose: it survives every CLI's terminal input handling.
    const prompt = `[Challenge from ${item.author}]: "${item.text}" — Answer this challenge for my teammate. Your final reply is posted to the challenge as the answer they see when your turn finishes, so make the final message the answer itself: short, clear and human. Say what is true, what you disagree with, and what you would change. If the code or the Co-op Brain should change, make the edit.`;
    setTab("chat");
    if (tui) {
      sendPrompt(prompt);
      notice(`Challenge sent to ${label}. Paste the answer in Challenges when it finishes.`);
      return;
    }
    setAgentPrompt({ id: crypto.randomUUID(), challengeId: item.id, text: prompt });
    notice(
      `Challenge ready in Agent Chat. Press Enter — ${label}'s reply posts to the challenge when it finishes.`,
    );
  }

  function agentTurnEnded({ challengeId, teamNoteId, reply }: { challengeId?: string; teamNoteId?: string; reply: string }) {
    if (teamNoteId) {
      teamReply.current = null;
      if (code && online && reply.trim()) socket.sendAgentNote("reply", reply, teamNoteId);
    }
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
      ...prev,
      { challengeId, author: item.author, agent: label, answer: reply },
    ]);
    notice("Agent reply saved. It posts to the challenge when the room reconnects.");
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

  // Replies finished while the relay was down post by themselves on reconnect.
  useEffect(() => {
    if (!online || pendingReplies.length === 0) return;
    const [item, ...rest] = pendingReplies;
    const current = state.challenges.find((c) => c.id === item.challengeId);
    if (!current || current.resolved) {
      setPendingReplies(rest);
      return;
    }
    if (socket.answerChallenge(item.challengeId, item.answer)) {
      setPendingReplies(rest);
      notice(
        `Posted ${item.agent}'s reply to ${item.author}'s challenge. Either of you can edit or resolve it.`,
      );
    }
  }, [online, pendingReplies, state.challenges, socket]);

  const conflictSeconds = conflict
    ? Math.max(0, Math.ceil((conflict.until - clock) / 1000))
    : 0;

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
        <div className="row ml-auto">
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
                title="Chaos Mode — adds a surprise rule for everyone in the room: Blind Preview, Swap Alert or No Undo."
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
          <span className="relay-inline mono">
            <i className={"relay-dot " + (online ? "online" : "offline")} />
            {online
              ? "Room live"
              : socket.error || status + " · " + endpoint}
          </span>
          {state.players.map((p) => {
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
            value={state.players.find((p) => p.id === id)?.status ?? "idle"}
            onChange={(e) =>
              setPresence(e.target.value as "idle" | "active" | "done")
            }
          >
            <option value="idle">Idle</option>
            <option value="active">Thinking</option>
            <option value="done">Done</option>
          </select>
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
          <div className="bar tabs" role="group" aria-label="Workspace views">
            <button
              aria-pressed={tab === "chat"}
              onClick={() => setTab("chat")}
            >
              <MessageSquare />
              Agent Chat
            </button>
            {code && (
              <button
                aria-pressed={tab === "room"}
                onClick={() => setTab("room")}
              >
                <Users />
                Room Chat
                <span className="tab-sub">with teammates</span>
                {unread > 0 && <i className="count-badge">{unread}</i>}
              </button>
            )}
            {code && (
              <button
                aria-pressed={tab === "challenges"}
                onClick={() => setTab("challenges")}
              >
                <Swords />
                Challenges
                {challengeUnread > 0 && <i className="count-badge">{challengeUnread}</i>}
              </button>
            )}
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
                      <div className="usage-ring-row">
                        {([
                          ["5h", account.five_hour],
                          ["week", account.weekly],
                        ] as const).map(([key, slot]) => {
                          const pct =
                            typeof slot?.used === "number"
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
                              <small>{key}</small>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {code && (
                <div className="teambar">
                  <div className="teambar-top">
                    <strong>Team agent feed</strong>
                    <span className="teambar-sub">
                      {teamAutopilot
                        ? "A teammate's team prompt goes to your agent when it is idle."
                        : "Autopilot is off: team prompts wait for you."}
                    </span>
                    <label className="teambar-toggle">
                      <input
                        type="checkbox"
                        checked={teamAutopilot}
                        onChange={(e) => setTeamAutopilot(e.target.checked)}
                      />
                      Team autopilot
                    </label>
                    <label className="teambar-toggle">
                      <input
                        type="checkbox"
                        checked={autoChallenges}
                        onChange={(e) => setAutoChallenges(e.target.checked)}
                      />
                      Auto-work challenges
                    </label>
                  </div>
                  <div className="teambar-feed">
                    {state.agentFeed.length === 0 ? (
                      <span className="teambar-empty">No team prompts yet.</span>
                    ) : (
                      state.agentFeed.slice(-6).map((note) => (
                        <div key={note.id} className={"teamnote " + note.kind}>
                          <b>{note.owner}</b>
                          <i>{note.kind === "prompt" ? "asked" : "replied"}</i>
                          <span>{note.text}</span>
                        </div>
                      ))
                    )}
                  </div>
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
                      placeholder="Send a task to your teammate's agent…"
                      aria-label="Team prompt"
                    />
                    <button type="submit" disabled={!teamDraft.trim() || !online}>
                      Send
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
                  solo={!code}
                  onInvite={() => setInvite(true)}
                  prefill={agentPrompt}
                  onPrefillUsed={() => setAgentPrompt(null)}
                  onTurnStart={(challengeId) => setAnswering({ challengeId })}
                  onTurnEnd={agentTurnEnded}
                  onActivity={(line) => {
                    if (!code || !online) return;
                    const text = line.slice(-280);
                    if (!text || text === lastThought.current) return;
                    lastThought.current = text;
                    socket.sendAgentNote("thought", text);
                  }}
                />
              )}
            </div>
            {code && tab === "room" && (
              <RoomChat
                log={log.current}
                count={count}
                code={code}
                chat={socket.chat}
                online={online}
                notice={notice}
                notes={state.agentFeed}
              />
            )}
            {code && tab === "challenges" && (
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
            )}
            {tab === "preview" && (
              <PreviewPane
                blind={code ? state.chaos === "Blind Preview" : false}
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
