import { useState, useEffect, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  FolderOpen,
  Shuffle,
  SquareTerminal,
  Unplug,
  X,
  Asterisk,
  Hexagon,
  Box,
  Bot,
  Terminal,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { checkCli } from "../lib/tauriApi";
import { agents, roomCode, type Agent } from "../types/protocol";

export const icons = {
  claude: Asterisk,
  codex: Hexagon,
  opencode: Box,
  ollama: Bot,
  custom: Terminal,
};
const defaults = {
  name: "",
  agent: "claude" as Agent,
  custom: "",
  root: "",
  code: "",
  endpoint: "ws://localhost:8787",
};
export type Session = typeof defaults & { id: string };
const key = "vibelobby.preferences";
function preferences() {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "{}");
    if (
      agents.includes(data.agent) &&
      Object.keys(defaults).every((k) => typeof data[k] === "string")
    )
      return data as typeof defaults;
  } catch {
    /* Storage may be disabled. */
  }
  return defaults;
}

function Cli({ tool }: { tool: string }) {
  const [status, set] = useState("Checking");
  useEffect(() => {
    let current = true;
    const run = () =>
      checkCli(tool)
        .then((ok) => current && set(ok ? "Ready" : "Missing"))
        .catch(() => current && set("Unavailable"));
    const timer = setTimeout(run, 180);
    window.addEventListener("focus", run);
    const interval = setInterval(run, 15000);
    return () => {
      current = false;
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener("focus", run);
    };
  }, [tool]);
  const Icon = status === "Ready" ? Check : status === "Missing" ? X : Unplug;
  return (
    <span className="badge">
      <Icon className={status === "Ready" ? "live" : ""} />
      <code className="truncate">{tool}</code>
      {status}
    </span>
  );
}

export default function LobbyScreen({
  enter,
}: {
  enter: (session: Session) => void;
}) {
  const [advanced, expand] = useState(false);
  const [prefs, set] = useState(preferences);
  const [error, fail] = useState("");
  const change = (patch: Partial<typeof prefs>) =>
    set((prev) => ({ ...prev, ...patch }));
  const { agent, custom, root, name, code, endpoint } = prefs;
  const tool = agent === "custom" ? custom.trim().split(/\s/)[0] : agent;
  async function pick() {
    try {
      const folder = await open({
        directory: true,
        multiple: false,
        title: "Choose repository",
      });
      if (folder) {
        change({ root: folder });
        fail("");
      }
    } catch {
      fail("Open VibeLobby in the desktop app to browse folders.");
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const room = roomCode.safeParse(code.trim()).data;
    if (!room)
      return fail(
        "Use 1–48 letters, digits, hyphens or underscores for the room.",
      );
    if (!name.trim() || !tool || !root.trim())
      return fail("Enter a name, agent command and repository folder.");
    if (agent === "custom" && /[\x00-\x1f\x7f]/.test(custom))
      return fail("Enter a single command line.");
    let url;
    try {
      url = new URL(endpoint.trim() || defaults.endpoint);
    } catch {
      expand(true);
      return fail("Invalid relay URL.");
    }
    if (
      !isRelay(url) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      expand(true);
      return fail(
        "Use a wss:// relay origin or a local ws:// address without a path or credentials.",
      );
    }
    const data = {
      ...prefs,
      name: name.trim(),
      code: room,
      endpoint: url.origin,
      root: root.trim(),
    };
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch {
      /* Still allow joining. */
    }
    enter({ ...data, id: crypto.randomUUID() });
  }
  return (
    <main className="lobby">
      <div className="w-full max-w-[530px]">
        <div className="brand mb-4">
          <SquareTerminal />
          VibeLobby
        </div>
        <form className="panel" onSubmit={submit}>
          <header className="px-5 py-4 border-b border-white/10">
            <h1>Join a room</h1>
            <p>Share a room code to build together.</p>
          </header>
          <div className="grid gap-4 p-5">
            <label>
              Display name
              <input
                autoFocus
                required
                maxLength={64}
                value={name}
                onChange={(e) => change({ name: e.target.value })}
                placeholder="Your name"
              />
            </label>
            <fieldset>
              <legend>Agent preset</legend>
              <div className="flex gap-1 flex-wrap">
                {agents.map((a) => {
                  const Icon = icons[a];
                  return (
                    <button
                      key={a}
                      type="button"
                      className="grow"
                      aria-pressed={agent === a}
                      onClick={() => change({ agent: a })}
                    >
                      <Icon />
                      {a}
                    </button>
                  );
                })}
              </div>
              {agent === "custom" && (
                <input
                  className="mono mt-2"
                  aria-label="Custom command"
                  required
                  value={custom}
                  placeholder="Command and arguments"
                  onChange={(e) => change({ custom: e.target.value })}
                />
              )}
            </fieldset>
            <div>
              <label htmlFor="code">Room code</label>
              <div className="row">
                <input
                  id="code"
                  className="mono uppercase"
                  value={code}
                  required
                  placeholder="VIBE-42"
                  maxLength={48}
                  onChange={(e) => change({ code: e.target.value })}
                />
                <button
                  type="button"
                  onClick={() =>
                    change({
                      code:
                        "VIBE-" + crypto.randomUUID().slice(0, 6).toUpperCase(),
                    })
                  }
                >
                  <Shuffle />
                  Generate
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="repository">Local repository</label>
              <div className="row">
                <input
                  id="repository"
                  className="mono"
                  required
                  value={root}
                  onChange={(e) => change({ root: e.target.value })}
                  placeholder="Path to repository"
                />
                <button type="button" onClick={pick}>
                  <FolderOpen />
                  Browse
                </button>
              </div>
              <small>
                Join trusted rooms only. Shared notes sync to .agent-bus.md.
              </small>
            </div>
            <div>
              <button
                type="button"
                className="advanced"
                aria-expanded={advanced}
                aria-controls="relay-settings"
                onClick={() => expand(!advanced)}
              >
                Advanced <ChevronDown />
              </button>
              <div id="relay-settings" hidden={!advanced}>
                <label className="mt-2">
                  Relay URL
                  <input
                    className="mono"
                    value={endpoint}
                    placeholder={defaults.endpoint}
                    onChange={(e) => change({ endpoint: e.target.value })}
                  />
                  <small>Leave blank for localhost or enter a wss:// Worker URL.</small>
                </label>
              </div>
            </div>
            <div className="row flex-wrap text-xs text-zinc-400">
              CLI status <Cli tool="git" />
              {tool && <Cli key={tool} tool={tool} />}
            </div>
            {error && <p role="alert">{error}</p>}
            <button className="primary h-10">
              Enter Lobby
              <ArrowRight />
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

export const loopback = (url: URL) =>
  ["localhost", "127.0.0.1"].includes(url.hostname);
function isRelay(url: URL) {
  return url.protocol === "wss:" || (url.protocol === "ws:" && loopback(url));
}
