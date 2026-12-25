import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  FolderOpen,
  Shuffle,
  SquareTerminal,
  Unplug,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { checkCli } from "../lib/tauriApi";
import { agentCommand, icons, pickableAgents } from "../lib/agents";
import {
  cloneProfile,
  loadProfiles,
  presetIds,
  relayAgent,
  removeProfile,
  saveActiveProfileId,
  upsertProfile,
  type AgentProfile,
  type PresetId,
} from "../lib/profiles";
import { useRelayHealth } from "../hooks/useRelayHealth";
import { agents, roomCode, type Agent } from "../types/protocol";
import AccountBar from "./AccountBar";
import ProfileModal from "./ProfileModal";

export { icons };

const defaults = {
  name: "",
  agent: "claude" as Agent,
  preset: "claude",
  profileId: "",
  custom: "",
  root: "",
  code: "",
  endpoint: "ws://localhost:8787",
};
export type Session = typeof defaults & { id: string; profile: AgentProfile | null };
const key = "vibelobby.preferences";

function preferences(): typeof defaults {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "{}");
    if (!data || typeof data !== "object") return { ...defaults };
    // Saves from before profiles have no `preset`; fall back to the agent key.
    const merged = {
      ...defaults,
      ...data,
      preset:
        typeof data.preset === "string"
          ? data.preset
          : typeof data.agent === "string"
            ? data.agent
            : defaults.agent,
    };
    if (
      agents.includes(merged.agent) &&
      Object.keys(defaults).every((k) => typeof merged[k] === "string")
    )
      return merged;
  } catch {
    /* Storage may be disabled. */
  }
  return { ...defaults };
}

function freshCode() {
  const raw = crypto.randomUUID().replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase();
  return "VIBE-" + raw;
}

type CliState = "checking" | "ready" | "missing" | "unavailable";
function useCli(tool: string): CliState {
  const [state, setState] = useState<CliState>("checking");
  useEffect(() => {
    if (!tool) return;
    let current = true;
    const run = () =>
      checkCli(tool)
        .then((ok) => current && setState(ok ? "ready" : "missing"))
        .catch(() => current && setState("unavailable"));
    const timer = setTimeout(run, 160);
    const interval = setInterval(run, 15000);
    window.addEventListener("focus", run);
    return () => {
      current = false;
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener("focus", run);
    };
  }, [tool]);
  return state;
}

function CliStatus({ tool }: { tool: string }) {
  const status = useCli(tool);
  const Icon = status === "ready" ? Check : status === "missing" ? X : Unplug;
  const label =
    status === "ready"
      ? "Ready"
      : status === "missing"
        ? "Not found"
        : status === "unavailable"
          ? "Unavailable"
          : "Checking…";
  return (
    <span
      className={`cli-status ${status}`}
      title={`Local command “${tool}”: ${label}`}
    >
      <Icon />
      {label}
    </span>
  );
}

function AgentSetupHint({ tool, text }: { tool: string; text: string }) {
  const status = useCli(tool);
  if (status !== "missing") return null;
  return <p className="hint agent-setup">{text}</p>;
}

function RelayStatus({ endpoint }: { endpoint: string }) {
  const health = useRelayHealth(endpoint);
  let hint = "";
  if (health === "offline") {
    try {
      const url = new URL(endpoint);
      hint = loopback(url)
        ? "Relay unreachable. Run `npm run relay` in the VibeLobby folder."
        : "Relay unreachable. Check the relay URL under Advanced.";
    } catch {
      hint = "Relay unreachable. Check the relay URL under Advanced.";
    }
  }
  return (
    <div className={`relay-box ${health}`}>
      <span
        className="relay-pill"
        role="status"
        title={
          health === "online"
            ? `Relay is reachable at ${endpoint}`
            : `Relay check for ${endpoint}`
        }
      >
        <i className="relay-dot" />
        {health === "online"
          ? "Relay reachable"
          : health === "offline"
            ? "Relay unreachable"
            : "Checking relay…"}
      </span>
      {hint && <small className="relay-hint">{hint}</small>}
    </div>
  );
}

export default function LobbyScreen({ enter }: { enter: (session: Session) => void }) {
  const [advanced, expand] = useState(false);
  const [mode, setMode] = useState<"create" | "join">("create");
  const [prefs, set] = useState(() => {
    const saved = preferences();
    return saved.code ? saved : { ...saved, code: freshCode() };
  });
  const [error, fail] = useState("");
  const [copied, setCopied] = useState(false);
  const [profiles, setProfiles] = useState<AgentProfile[]>(() => loadProfiles());
  const [editing, setEditing] = useState<AgentProfile | null>(null);
  const [adding, setAdding] = useState<PresetId | null>(null);
  const change = (patch: Partial<typeof prefs>) => set((prev) => ({ ...prev, ...patch }));
  const { agent, custom, root, name, code, endpoint, profileId } = prefs;
  const preset = (presetIds.includes(prefs.preset as PresetId)
    ? prefs.preset
    : agent) as PresetId;
  const account = profiles.find((item) => item.id === profileId) ?? null;
  const accounts = profiles.filter((item) => item.agentId === preset);
  const tool = account ? account.command : agentCommand(preset, custom);
  const picked = pickableAgents.find((item) => item.key === preset);

  function selectPreset(next: PresetId) {
    const first = profiles.find((item) => item.agentId === next);
    change({ preset: next, agent: relayAgent(next), profileId: first?.id ?? "" });
    fail("");
  }

  function selectAccount(id: string) {
    const found = profiles.find((item) => item.id === id);
    const target = found?.agentId ?? preset;
    change({ profileId: id, preset: target, agent: relayAgent(target) });
    fail("");
  }

  function saveAccount(next: AgentProfile) {
    setProfiles(upsertProfile(profiles, next));
    change({ profileId: next.id, preset: next.agentId, agent: relayAgent(next.agentId) });
    saveActiveProfileId(next.id);
    closeModal();
    fail("");
  }

  function duplicateAccount(source: AgentProfile) {
    saveAccount(cloneProfile(source, profiles));
  }

  function deleteAccount(target: AgentProfile) {
    if (!window.confirm(`Delete “${target.label}”? The CLI's config folder stays on disk.`)) return;
    const next = removeProfile(profiles, target.id);
    setProfiles(next);
    closeModal();
    if (target.id === profileId)
      change({ profileId: next.find((item) => item.agentId === target.agentId)?.id ?? "" });
  }

  function addAccount() {
    setEditing(null);
    setAdding(preset);
  }

  function closeModal() {
    setEditing(null);
    setAdding(null);
  }

  function switchMode(next: "create" | "join") {
    setMode(next);
    fail("");
    if (next === "create" && !code.trim()) change({ code: freshCode() });
  }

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

  function copyCode() {
    const value = code.trim().toUpperCase();
    if (!value) return;
    navigator.clipboard.writeText(value).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      },
      () => fail("Copy failed. Select the room code and copy it: " + value),
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const room = roomCode.safeParse(code.trim()).data;
    if (!room)
      return fail("Use 1–48 letters, digits, hyphens or underscores for the room code.");
    if (!name.trim()) return fail("Enter your display name.");
    if (!root.trim()) return fail("Pick the repository folder your agent should work in.");
    if (!tool) return fail("Enter the command for your custom agent.");
    if (preset === "custom" && /[\x00-\x1f\x7f]/.test(custom))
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
      agent: relayAgent(account?.agentId ?? preset),
      preset,
      profileId: account?.id ?? "",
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
    enter({ ...data, id: crypto.randomUUID(), profile: account });
  }

  return (
    <main className="lobby">
      <div className="lobby-wrap">
        <header className="lobby-head">
          <div>
            <div className="brand">
              <SquareTerminal />
              VibeLobby
            </div>
            <p className="tagline">
              Two people, two agents, one repo. Pick your CLI, share a room code and vibe
              code — no terminal required.
            </p>
          </div>
          <RelayStatus endpoint={endpoint} />
        </header>

        <form className="lobby-card" onSubmit={submit}>
          <section className="step" aria-labelledby="step-agent">
            <header className="step-head">
              <span className="step-num">1</span>
              <div>
                <h2 id="step-agent">Pick your agent</h2>
                <p>
                  Runs the real CLI on this PC — your local skills, MCPs and logins keep
                  working.
                </p>
              </div>
            </header>
            <div className="agent-grid">
              {pickableAgents.map((a) => {
                const Icon = a.icon;
                return (
                  <button
                    key={a.key}
                    type="button"
                    className="agent-card"
                    aria-pressed={preset === a.key}
                    onClick={() => selectPreset(a.key)}
                  >
                    <span className="agent-ico">
                      <Icon />
                    </span>
                    <span className="agent-text">
                      <strong>{a.label}</strong>
                      <small>{a.subtitle}</small>
                    </span>
                    <CliStatus tool={a.command!} />
                  </button>
                );
              })}
            </div>
            {picked?.setup && picked.command && (
              <AgentSetupHint tool={picked.command} text={picked.setup} />
            )}
            <AccountBar
              profiles={accounts}
              activeId={account?.id ?? ""}
              empty="No saved accounts for this agent yet."
              onSelect={selectAccount}
              onAdd={addAccount}
              onEdit={setEditing}
              onDuplicate={duplicateAccount}
              onDelete={deleteAccount}
            />
            <div className="custom-row">
              <button
                type="button"
                className="custom-toggle"
                aria-pressed={preset === "custom"}
                onClick={() => selectPreset("custom")}
              >
                <Unplug />
                Custom CLI
              </button>
              {preset === "custom" ? (
                account ? (
                  <input
                    className="mono"
                    aria-label="Account command"
                    readOnly
                    value={account.command}
                  />
                ) : (
                  <input
                    className="mono"
                    aria-label="Custom command"
                    required
                    value={custom}
                    placeholder="e.g. aider --model sonnet"
                    onChange={(e) => change({ custom: e.target.value })}
                  />
                )
              ) : (
                <small>
                  Or run your own CLI: pick Custom CLI and type the command line.
                </small>
              )}
            </div>
          </section>

          <section className="step" aria-labelledby="step-room">
            <header className="step-head">
              <span className="step-num">2</span>
              <div>
                <h2 id="step-room">Pick your repo &amp; room</h2>
                <p>Your agent works inside a local folder. Your friend runs their own.</p>
              </div>
            </header>

            <div className="seg" role="tablist" aria-label="Room mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "create"}
                aria-pressed={mode === "create"}
                onClick={() => switchMode("create")}
              >
                Create Room
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "join"}
                aria-pressed={mode === "join"}
                onClick={() => switchMode("join")}
              >
                Join Friend
              </button>
            </div>

            <div className="form-grid">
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

              <div className="field">
                <label htmlFor="repository">Repository folder</label>
                <div className="row">
                  <input
                    id="repository"
                    className="mono"
                    required
                    value={root}
                    onChange={(e) => change({ root: e.target.value })}
                    placeholder="Path to your local repo"
                  />
                  <button type="button" onClick={pick}>
                    <FolderOpen />
                    Browse
                  </button>
                </div>
                <small>
                  Shared handoff notes sync to <code>.agent-bus.md</code> — kept out of
                  git status.
                </small>
              </div>

              {mode === "create" ? (
                <div className="field">
                  <label htmlFor="code">Room code to share</label>
                  <div className="row">
                    <input
                      id="code"
                      className="mono uppercase"
                      value={code}
                      required
                      maxLength={48}
                      placeholder="VIBE-XXXXXX"
                      onChange={(e) => change({ code: e.target.value })}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      type="button"
                      title="Generate a new room code"
                      onClick={() => {
                        change({ code: freshCode() });
                        setCopied(false);
                      }}
                    >
                      <Shuffle />
                      New
                    </button>
                    <button
                      type="button"
                      className={copied ? "copied" : ""}
                      title="Copy the room code so you can send it to your friend"
                      disabled={!code.trim()}
                      onClick={copyCode}
                    >
                      {copied ? <Check /> : <Copy />}
                      {copied ? "Copied" : "Copy Room Code"}
                    </button>
                  </div>
                  <small>Your friend chooses “Join Friend” and pastes this code.</small>
                </div>
              ) : (
                <label>
                  Friend's room code
                  <input
                    className="mono uppercase"
                    required
                    value={code}
                    maxLength={48}
                    placeholder="Paste the code your friend sent you"
                    onChange={(e) => change({ code: e.target.value })}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <small>Use trusted rooms only: anyone with the code can join.</small>
                </label>
              )}
            </div>

            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}

            <button className="primary lobby-go">
              {mode === "create" ? "Create Room & Start" : "Join Friend's Room"}
              <ArrowRight />
            </button>
          </section>

          <footer className="lobby-foot">
            <div className="cli-row">
              <span>CLI check</span>
              <CliStatus tool="git" />
              {tool && <CliStatus key={tool} tool={tool} />}
            </div>
            <div className="advanced-wrap">
              <button
                type="button"
                className="advanced"
                aria-expanded={advanced}
                aria-controls="relay-settings"
                onClick={() => expand(!advanced)}
              >
                Advanced relay settings <ChevronDown />
              </button>
              <div id="relay-settings" hidden={!advanced}>
                <label>
                  Relay URL
                  <input
                    className="mono"
                    value={endpoint}
                    placeholder={defaults.endpoint}
                    onChange={(e) => change({ endpoint: e.target.value })}
                  />
                  <small>
                    Leave as is for the local relay (start it with{" "}
                    <code>npm run relay</code>), or enter a wss:// relay address.
                  </small>
                </label>
              </div>
            </div>
          </footer>
        </form>
      </div>
      {(editing || adding) && (
        <ProfileModal
          preset={(editing?.agentId ?? adding ?? preset) as PresetId}
          profiles={profiles}
          editing={editing}
          onSave={saveAccount}
          onDuplicate={duplicateAccount}
          onDelete={deleteAccount}
          onClose={closeModal}
        />
      )}
    </main>
  );
}

export const loopback = (url: URL) =>
  ["localhost", "127.0.0.1"].includes(url.hostname);
function isRelay(url: URL) {
  return url.protocol === "wss:" || (url.protocol === "ws:" && loopback(url));
}
