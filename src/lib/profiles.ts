import type { Agent } from "../types/protocol";

/**
 * Agent accounts (profiles). One schema for every CLI: a label, a launch
 * command, and an optional env map that points the CLI at its own config
 * folder so two accounts never share a login.
 *
 * Nothing here stores credentials. Keys that look like secrets are rejected.
 */

export type Platform = "win32" | "posix";

export const presetIds = [
  "claude",
  "codex",
  "opencode",
  "ollama",
  "openrouter",
  "opendevin",
  "copilot",
  "antigravity",
  "freebuff",
  "custom",
] as const;

export type PresetId = (typeof presetIds)[number];

export type Preset = {
  id: PresetId;
  label: string;
  subtitle: string;
  /** Launch command. Empty for Custom CLI, which the user types. */
  command: string;
  placeholder: string;
  /** Env var that points this CLI at its config folder. */
  defaultEnvKey: string;
  /** Suggested config folder, written home-relative. */
  configFolder: string;
  /** One-line first-run hint shown when this CLI is not on PATH. */
  setup?: string;
  /** Full-screen terminal UI: show the live terminal in the chat pane. */
  tui?: boolean;
};

export const presets: Preset[] = [
  {
    id: "claude",
    label: "Claude Code",
    subtitle: "Anthropic CLI · deep multi-file edits",
    command: "claude",
    placeholder: "Ask Claude Code to build…",
    defaultEnvKey: "CLAUDE_CONFIG_DIR",
    configFolder: "~/.claude",
  },
  {
    id: "codex",
    label: "Codex",
    subtitle: "OpenAI CLI · fast, focused changes",
    command: "codex",
    placeholder: "Ask Codex to build…",
    defaultEnvKey: "CODEX_HOME",
    configFolder: "~/.codex",
  },
  {
    id: "opencode",
    label: "OpenCode",
    subtitle: "Open-source CLI · any model",
    command: "opencode",
    placeholder: "Ask OpenCode to build…",
    defaultEnvKey: "OPENCODE_CONFIG_DIR",
    configFolder: "~/.config/opencode",
  },
  {
    id: "ollama",
    label: "Ollama",
    subtitle: "Local model · works offline",
    command: "ollama",
    placeholder: "Ask Ollama to build…",
    defaultEnvKey: "OLLAMA_MODELS",
    configFolder: "~/.ollama/models",
  },
  {
    id: "openrouter",
    label: "OpenRouter Free",
    subtitle: "Cloud models · free router",
    command: "",
    placeholder: "Ask OpenRouter Free…",
    defaultEnvKey: "OPENROUTER_API_KEY",
    configFolder: "~/.config/openrouter",
  },
  {
    id: "opendevin",
    label: "OpenDevin",
    subtitle: "Open agent platform · runs tasks end to end",
    command: "opendevin",
    placeholder: "Ask OpenDevin to build…",
    defaultEnvKey: "OPENDEVIN_CONFIG_DIR",
    configFolder: "~/.opendevin",
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    subtitle: "GitHub CLI · edit the command if yours differs",
    command: "gh copilot",
    placeholder: "Ask Copilot to build…",
    defaultEnvKey: "GH_CONFIG_DIR",
    configFolder: "~/.config/gh",
  },
  {
    id: "antigravity",
    label: "Anti-Gravity",
    subtitle: "Custom launcher · edit the command to match yours",
    command: "antigravity",
    placeholder: "Ask Anti-Gravity to build…",
    defaultEnvKey: "ANTIGRAVITY_CONFIG_DIR",
    configFolder: "~/.antigravity",
  },
  {
    id: "freebuff",
    label: "Freebuff",
    subtitle: "Free coding agent · ads keep it free",
    command: "freebuff",
    placeholder: "Ask Freebuff to build…",
    defaultEnvKey: "FREEBUFF_CONFIG_DIR",
    configFolder: "~/.config/manicode",
    setup: "Freebuff is not installed yet. Run `npm install -g freebuff`, then `freebuff login` in a terminal.",
    tui: true,
  },
  {
    id: "custom",
    label: "Custom CLI",
    subtitle: "Any command line you already run",
    command: "",
    placeholder: "Ask your agent to build…",
    defaultEnvKey: "",
    configFolder: "~/.my-cli",
  },
];

export function presetInfo(id: PresetId): Preset {
  return presets.find((preset) => preset.id === id) ?? presets[presets.length - 1];
}

export type AgentProfile = {
  id: string;
  agentId: PresetId;
  /** Friendly name, e.g. "Codex — Personal". */
  label: string;
  /** Launch command, inherits the preset default and stays editable. */
  command: string;
  /** Optional key/value map for config-dir isolation. Never secrets. */
  env: Record<string, string>;
};

export const MAX_ENV = 8;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Anything that smells like a credential stays out of localStorage. */
const SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION)/i;
const CONTROL = /[\x00-\x1f\x7f]/g;

export const cleanText = (value: string) => value.replace(CONTROL, "").trim();

export function detectPlatform(): Platform {
  const platform =
    typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent || "";
  return /win/i.test(platform) ? "win32" : "posix";
}

export function isSecretKey(key: string) {
  return SECRET_KEY.test(key);
}

/** Every preset has its own relay agent key, so presence shows the real CLI name. */
const relayAgents: Agent[] = [...presetIds];

export function relayAgent(id: PresetId): Agent {
  return relayAgents.includes(id as Agent) ? (id as Agent) : "custom";
}

/**
 * What the session must become after picking an agent. All four fields move
 * together: a leftover preset would keep showing, and sharing, the old agent.
 */
export function agentChoice(profile: AgentProfile | null, preset: PresetId) {
  const target = profile?.agentId ?? preset;
  return { agent: relayAgent(target), preset: target, profileId: profile?.id ?? "", profile };
}

export function profileId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  return "p_" + (uuid ? uuid.replace(/-/g, "").slice(0, 12) : Math.random().toString(36).slice(2, 14));
}

/* ---------- folder suggestions ---------- */

/** `~/.codex` -> `%USERPROFILE%\.codex` on Windows, unchanged elsewhere. */
export function homeFolder(folder: string, platform: Platform) {
  if (platform !== "win32") return folder;
  return folder.replace(/^~\//, "%USERPROFILE%\\").replace(/\//g, "\\");
}

/** First account gets `~/.codex`, the next `~/.codex-2`, then `-3`. */
export function suggestConfigFolder(presetId: PresetId, existing: number, platform: Platform) {
  const base = presetInfo(presetId).configFolder;
  return homeFolder(existing === 0 ? base : `${base}-${existing + 1}`, platform);
}

export function suggestEnv(
  presetId: PresetId,
  existing: AgentProfile[],
  platform: Platform,
): { key: string; value: string } {
  const used = existing.filter((profile) => profile.agentId === presetId).length;
  return {
    key: presetInfo(presetId).defaultEnvKey,
    value: suggestConfigFolder(presetId, used, platform),
  };
}

/* ---------- quoting ---------- */

/**
 * PowerShell: expand a home prefix, double-quote it so `$env:USERPROFILE`
 * expands, and single-quote plain paths so `$` stays literal.
 */
function windowsValue(raw: string) {
  const value = cleanText(raw);
  const home = /^(%USERPROFILE%|~|\$HOME|\$env:USERPROFILE)(?=$|[\\/])/i.exec(value);
  if (!home) return `'${value.replace(/'/g, "''")}'`;
  const rest = value.slice(home[0].length).replace(/[`"$]/g, (char) => "`" + char);
  return `"$env:USERPROFILE${rest}"`;
}

/** POSIX: single-quoted paths, `~` expands to `$HOME` inside double quotes. */
function posixValue(raw: string) {
  const value = cleanText(raw);
  const home = /^(%USERPROFILE%|~|\$HOME|\$\{HOME\})(?=$|[\\/])/.exec(value);
  if (!home) return `'${value.replace(/'/g, `'\\''`)}'`;
  const rest = value.slice(home[0].length).replace(/[\\"`$]/g, (char) => "\\" + char);
  return `"$HOME${rest}"`;
}

export function envEntries(env: Record<string, string> | undefined): [string, string][] {
  if (!env) return [];
  return Object.entries(env)
    .map(([key, value]) => [cleanText(key), cleanText(value)] as [string, string])
    .filter(([key, value]) => key && value && ENV_KEY.test(key) && !isSecretKey(key))
    .slice(0, MAX_ENV);
}

/**
 * `$env:CODEX_HOME='C:\Users\sam\.codex-2'; ` on Windows,
 * `CODEX_HOME='/Users/sam/.codex-2' ` on macOS/Linux. Empty when there is
 * nothing to set.
 */
export function buildEnvPrefix(env: Record<string, string> | undefined, platform: Platform) {
  const pairs = envEntries(env);
  if (!pairs.length) return "";
  if (platform === "win32")
    return pairs.map(([key, value]) => `$env:${key}=${windowsValue(value)}`).join("; ");
  return pairs.map(([key, value]) => `${key}=${posixValue(value)}`).join(" ") + " ";
}

/** The exact line typed into the PTY shell for this profile. */
export function buildLaunchLine(
  profile: Pick<AgentProfile, "command" | "env">,
  platform: Platform,
) {
  const command = cleanText(profile.command);
  if (!command) return "";
  const prefix = buildEnvPrefix(profile.env, platform);
  if (!prefix) return command;
  return platform === "win32" ? `${prefix}; ${command}` : `${prefix}${command}`;
}

/* ---------- create, clone, validate ---------- */

export type Check = { ok: true } | { ok: false; error: string };

export function validateProfile(profile: AgentProfile): Check {
  if (!presetIds.includes(profile.agentId)) return { ok: false, error: "Pick an agent." };
  const label = cleanText(profile.label);
  if (!label) return { ok: false, error: "Give this account a label." };
  if (label.length > 64) return { ok: false, error: "Keep the label under 64 characters." };
  const command = cleanText(profile.command);
  if (!command) return { ok: false, error: "Enter the command that starts this CLI." };
  if (command.length > 500) return { ok: false, error: "That command is too long." };
  const rows = Object.entries(profile.env ?? {});
  if (rows.length > MAX_ENV)
    return { ok: false, error: `Use at most ${MAX_ENV} environment variables.` };
  for (const [key, value] of rows) {
    const name = cleanText(key);
    const val = cleanText(value);
    if (!name && !val) continue;
    if (!ENV_KEY.test(name))
      return { ok: false, error: `“${name || key}” is not a valid variable name.` };
    if (isSecretKey(name))
      return {
        ok: false,
        error: `${name} looks like a credential. VibeLobby never stores keys or tokens.`,
      };
    if (!val) return { ok: false, error: `Fill in a value for ${name}.` };
  }
  return { ok: true };
}

/** Keep only the env rows that survive validation, so nothing odd is persisted. */
export function normalizeProfile(profile: AgentProfile): AgentProfile {
  const env: Record<string, string> = {};
  for (const [key, value] of envEntries(profile.env)) env[key] = value;
  return {
    id: profile.id || profileId(),
    agentId: profile.agentId,
    label: cleanText(profile.label),
    command: cleanText(profile.command),
    env,
  };
}

export function newProfile(
  presetId: PresetId,
  existing: AgentProfile[] = [],
  platform: Platform = detectPlatform(),
): AgentProfile {
  const preset = presetInfo(presetId);
  const used = existing.filter((profile) => profile.agentId === presetId).length;
  const { key, value } = suggestEnv(presetId, existing, platform);
  return {
    id: profileId(),
    agentId: presetId,
    label: `${preset.label} — ${used === 0 ? "Personal" : `Account ${used + 1}`}`,
    command: preset.command,
    env: key ? { [key]: value } : {},
  };
}

/** `Codex — Personal` -> `Codex — Account 2`, never colliding with a saved label. */
export function nextLabel(label: string, taken: string[]) {
  const stem = cleanText(label).split(" — ")[0] || "Account";
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${stem} — Account ${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
  return `${stem} — ${profileId()}`;
}

export function cloneProfile(profile: AgentProfile, existing: AgentProfile[] = []): AgentProfile {
  return {
    ...profile,
    id: profileId(),
    label: nextLabel(profile.label, existing.map((item) => item.label)),
    env: { ...profile.env },
  };
}

/* ---------- storage ---------- */

export const PROFILES_KEY = "vibelobby.profiles";
export const ACTIVE_KEY = "vibelobby.activeProfile";

function store() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readProfile(raw: unknown): AgentProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Partial<AgentProfile>;
  if (typeof data.id !== "string" || !data.id) return null;
  if (!presetIds.includes(data.agentId as PresetId)) return null;
  if (typeof data.label !== "string" || typeof data.command !== "string") return null;
  const env: Record<string, string> = {};
  if (data.env && typeof data.env === "object") {
    for (const [key, value] of Object.entries(data.env)) {
      if (typeof value !== "string") continue;
      const name = cleanText(key);
      if (!ENV_KEY.test(name) || isSecretKey(name)) continue;
      env[name] = cleanText(value);
    }
  }
  return normalizeProfile({
    id: data.id,
    agentId: data.agentId as PresetId,
    label: data.label,
    command: data.command,
    env,
  });
}

export function loadProfiles(): AgentProfile[] {
  const storage = store();
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(PROFILES_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(readProfile)
      .filter((profile): profile is AgentProfile => profile !== null);
  } catch {
    return [];
  }
}

export function saveProfiles(profiles: AgentProfile[]) {
  const storage = store();
  if (!storage) return;
  try {
    storage.setItem(PROFILES_KEY, JSON.stringify(profiles.map(normalizeProfile)));
  } catch {
    /* Storage may be disabled; the session still works. */
  }
}

export function loadActiveProfileId(): string {
  const storage = store();
  if (!storage) return "";
  try {
    return storage.getItem(ACTIVE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveActiveProfileId(id: string) {
  const storage = store();
  if (!storage) return;
  try {
    if (id) storage.setItem(ACTIVE_KEY, id);
    else storage.removeItem(ACTIVE_KEY);
  } catch {
    /* Optional. */
  }
}

/** Add or replace a profile in the saved list and persist it. */
export function upsertProfile(profiles: AgentProfile[], profile: AgentProfile): AgentProfile[] {
  const saved = normalizeProfile(profile);
  const exists = profiles.some((item) => item.id === saved.id);
  const next = exists
    ? profiles.map((item) => (item.id === saved.id ? saved : item))
    : [...profiles, saved];
  saveProfiles(next);
  return next;
}

export function removeProfile(profiles: AgentProfile[], id: string): AgentProfile[] {
  const next = profiles.filter((profile) => profile.id !== id);
  saveProfiles(next);
  return next;
}
