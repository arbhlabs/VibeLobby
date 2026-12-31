import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  FolderOpen,
  GitFork,
  SquareTerminal,
  Unplug,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { checkCli, githubClone } from "../lib/tauriApi";
import { agentCommand, pickableAgents } from "../lib/agents";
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
import { agents, type Agent } from "../types/protocol";
import AccountBar from "./AccountBar";
import ProfileModal from "./ProfileModal";

export type Session = {
  name: string;
  agent: Agent;
  preset: string;
  profileId: string;
  custom: string;
  root: string;
  endpoint: string;
  id: string;
  profile: AgentProfile | null;
};

export type Preferences = {
  name: string;
  agent: Agent;
  preset: string;
  profileId: string;
  custom: string;
  root: string;
  endpoint: string;
};

const defaults: Preferences = {
  name: "",
  agent: "claude",
  preset: "claude",
  profileId: "",
  custom: "",
  root: "",
  endpoint: "ws://localhost:8787",
};
const key = "vibelobby.preferences";

export function loadPreferences(): Preferences {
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

export function savePreferences(prefs: Preferences) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        name: prefs.name,
        agent: prefs.agent,
        preset: prefs.preset,
        profileId: prefs.profileId,
        custom: prefs.custom,
        root: prefs.root,
        endpoint: prefs.endpoint,
      }),
    );
  } catch {
    /* Still allow entering the workspace. */
  }
}

/** Build a Session from saved preferences, or null when this is a first run. */
export function savedSession(): Session | null {
  const prefs = loadPreferences();
  if (!prefs.root.trim() || !prefs.name.trim()) return null;
  const profiles = loadProfiles();
  const account = profiles.find((item) => item.id === prefs.profileId) ?? null;
  return {
    ...prefs,
    name: prefs.name.trim(),
    root: prefs.root.trim(),
    id: crypto.randomUUID(),
    profile: account,
  };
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

/**
 * First-run setup. The app opens straight into the coding workspace once a
 * project and agent are chosen. Rooms are optional and live behind Invite.
 */
export default function LobbyScreen({ enter }: { enter: (session: Session) => void }) {
  const [prefs, set] = useState<Preferences>(() => loadPreferences());
  const [error, fail] = useState("");
  const [profiles, setProfiles] = useState<AgentProfile[]>(() => loadProfiles());
  const [editing, setEditing] = useState<AgentProfile | null>(null);
  const [adding, setAdding] = useState<PresetId | null>(null);
  const [github, setGithub] = useState(false);
  const [repo, setRepo] = useState("");
  const [parent, setParent] = useState("");
  const [cloning, setCloning] = useState(false);
  const change = (patch: Partial<Preferences>) => set((prev) => ({ ...prev, ...patch }));
  const { agent, custom, root, name, profileId } = prefs;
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

  async function pick() {
    try {
      const folder = await open({
        directory: true,
        multiple: false,
        title: "Choose project folder",
      });
      if (folder) {
        change({ root: folder });
        fail("");
      }
    } catch {
      fail("Open VibeLobby in the desktop app to browse folders.");
    }
  }

  async function pickParent() {
    try {
      const folder = await open({
        directory: true,
        multiple: false,
        title: "Choose where to save the project",
      });
      if (folder) {
        setParent(folder);
        fail("");
      }
    } catch {
      fail("Open VibeLobby in the desktop app to browse folders.");
    }
  }

  async function cloneRepo() {
    if (!repo.trim())
      return fail("Paste a GitHub repository address, like https://github.com/owner/repo.");
    if (!parent.trim()) return fail("Choose the folder where the project should be saved.");
    setCloning(true);
    fail("");
    try {
      const folder = await githubClone(repo.trim(), parent.trim());
      change({ root: folder });
      setGithub(false);
      setRepo("");
    } catch (err) {
      fail(String(err));
    } finally {
      setCloning(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return fail("Enter your display name.");
    if (!root.trim()) return fail("Pick the project folder your agent should work in.");
    if (!tool) return fail("Enter the command for your custom agent.");
    if (preset === "custom" && /[\x00-\x1f\x7f]/.test(custom))
      return fail("Enter a single command line.");
    const data: Preferences = {
      ...prefs,
      name: name.trim(),
      agent: relayAgent(account?.agentId ?? preset),
      preset,
      profileId: account?.id ?? "",
      root: root.trim(),
      endpoint: prefs.endpoint.trim() || defaults.endpoint,
    };
    savePreferences(data);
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
              Your AI coding cockpit. Start solo in seconds with your own CLI. Invite a friend
              when you are ready.
            </p>
            <ul className="start-points">
              <li>Works solo first. Rooms are one click away.</li>
              <li>Local voice dictation. Free, no account.</li>
              <li>One shared brain for ideas, in your repo.</li>
              <li>Open a GitHub repo. Challenge each other in one click.</li>
            </ul>
          </div>
        </header>

        <form className="lobby-card" onSubmit={submit}>
          <section className="step" aria-labelledby="step-agent">
            <header className="step-head">
              <span className="step-num">1</span>
              <div>
                <h2 id="step-agent">Pick your agent</h2>
                <p>
                  Runs the real CLI on this computer. Your skills, MCPs and logins keep working.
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

          <section className="step" aria-labelledby="step-project">
            <header className="step-head">
              <span className="step-num">2</span>
              <div>
                <h2 id="step-project">Pick your project</h2>
                <p>
                  Your agent works inside this local folder. Invite a teammate later and they work
                  in their own copy.
                </p>
              </div>
            </header>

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
                <label htmlFor="repository">Project folder</label>
                <div className="row">
                  <input
                    id="repository"
                    className="mono"
                    required
                    value={root}
                    onChange={(e) => change({ root: e.target.value })}
                    placeholder="Path to your local project or repo"
                  />
                  <button type="button" onClick={pick}>
                    <FolderOpen />
                    Browse
                  </button>
                  <button
                    type="button"
                    aria-expanded={github}
                    onClick={() => {
                      setGithub((open) => !open);
                      fail("");
                    }}
                  >
                    <GitFork />
                    GitHub
                  </button>
                </div>
                {github && (
                  <div className="github-open">
                    <label>
                      GitHub repository
                      <input
                        className="mono"
                        value={repo}
                        onChange={(e) => setRepo(e.target.value)}
                        placeholder="https://github.com/owner/repo"
                      />
                    </label>
                    <div className="field">
                      <label htmlFor="github-parent">Save into folder</label>
                      <div className="row">
                        <input
                          id="github-parent"
                          className="mono"
                          value={parent}
                          onChange={(e) => setParent(e.target.value)}
                          placeholder="Choose a folder on this computer"
                        />
                        <button type="button" onClick={pickParent}>
                          <FolderOpen />
                          Browse
                        </button>
                        <button
                          type="button"
                          className="primary"
                          disabled={cloning}
                          onClick={cloneRepo}
                        >
                          <GitFork />
                          {cloning ? "Cloning…" : "Clone and open"}
                        </button>
                      </div>
                      <small>
                        VibeLobby runs <code>git clone</code> for you into a folder named after the
                        repo. Private repos use your GitHub sign-in on this computer.
                      </small>
                    </div>
                  </div>
                )}
                <small>
                  Works with any folder, or clone a GitHub repo. Git is optional until you push.
                  Ideas and notes live in <code>.agent-bus.md</code> inside it.
                </small>
              </div>
            </div>

            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}

            <button className="primary lobby-go">
              Start coding
            </button>
            <small className="start-note">
              Opens straight into your workspace. Add a teammate anytime with{" "}
              <b>Invite a friend</b>.
            </small>
          </section>

          <footer className="lobby-foot">
            <div className="cli-row">
              <span>Git</span>
              <CliStatus tool="git" />
              {tool && (
                <>
                  <span>{picked?.label ?? tool}</span>
                  <CliStatus key={tool} tool={tool} />
                </>
              )}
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
