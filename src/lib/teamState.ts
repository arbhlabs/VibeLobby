// Pure helpers for honest Autopilot labels and shared-feed flags.
// No React or Tauri here so the logic is unit-tested with node --test.
// Every state below is derived from something that actually happened (room
// connection, an in-flight team turn, the live terminal screen or a reply).

/** Room bots join with these id prefixes; people get a plain random id. */
const HELPER_ID = /^(mcp|swag)_/;

/**
 * True for a background bot (the MCP room client on auto, Swag loop) so it is not
 * shown as a teammate. A person who joins over MCP reports their own CLI.
 */
export function isHelper(player: { id: string; agent?: string }) {
  return HELPER_ID.test(player.id) && ["ollama", "custom"].includes(player.agent ?? "custom");
}

export type AutopilotInput = {
  enabled: boolean;
  online: boolean;
  /** A team turn is in flight in this session. */
  running: boolean;
  /** Team tasks waiting, not yet started. */
  queued: number;
  /** sharedActivity() label of the live terminal screen, when it is busy. */
  activity: string | null;
  /** The latest reply note written by this agent in this room. */
  lastReply?: string | null;
};

export type AutopilotState =
  | "off"
  | "waiting-offline"
  | "blocked"
  | "editing"
  | "testing"
  | "generating"
  | "queued"
  | "verified"
  | "ready";

export const AUTOPILOT_LABELS: Record<AutopilotState, string> = {
  off: "Autopilot off",
  "waiting-offline": "Autopilot on · offline, so new tasks are not queued",
  blocked: "Blocked · needs permission on this computer",
  editing: "Working · editing files",
  testing: "Working · running a command",
  generating: "Working · generating a reply",
  queued: "Queued",
  verified: "Reply reports tests passed",
  ready: "Autopilot on · waiting for new team tasks",
};

/** "Tests passed" only as a claim in the agent's own reply text. */
export function reportsTestsPassed(text: string) {
  return /\b(\d+\s+(?:tests?|specs?)\s+passed|all\s+tests?\s+pass(?:ed)?|tests?\s+pass(?:ed)?|build\s+succeeded|0\s+errors?|no\s+errors?)\b/i.test(text);
}

export function autopilotState(input: AutopilotInput): AutopilotState {
  if (!input.enabled) return "off";
  if (!input.online) return "waiting-offline";
  if (input.running) {
    if (input.activity === "Needs permission") return "blocked";
    if (input.activity === "Editing files") return "editing";
    if (input.activity === "Running a command") return "testing";
    return "generating";
  }
  if (input.queued > 0) return "queued";
  if (input.lastReply && reportsTestsPassed(input.lastReply)) return "verified";
  return "ready";
}

export type FeedAction =
  | "task"
  | "reply"
  | "test-result"
  | "blocked"
  | "update";

export const FEED_ACTION_LABELS: Record<FeedAction, string> = {
  task: "Team task",
  reply: "Reply",
  "test-result": "Test result (reported)",
  blocked: "Blocked",
  update: "Update",
};

/** What kind of thing a shared agent note is, from its own text only. */
export function classifyNote(note: { kind: string; text: string }): FeedAction {
  if (note.kind === "prompt") return "task";
  const text = note.text;
  if (/^Needs permission:/i.test(text)) return "blocked";
  if (note.kind === "reply") {
    const testLine = /(?:^|\n)\s*(?:PASS|FAIL|ok|✓|✔|✗)\b|\b\d+\s+(?:passed|failed|failing|passing)\b|\btests?:\s*(?:pass|passed|fail|failed)\b/i;
    if (reportsTestsPassed(text) || testLine.test(text)) return "test-result";
    return "reply";
  }
  return "update";
}

export type NoteFlag = "stale-loop" | "repeated" | "missing-path";

export const NOTE_FLAG_LABELS: Record<NoteFlag, string> = {
  "stale-loop": "Possible stale loop",
  repeated: "Repeated text",
  "missing-path": "Path not found in project",
};

const LOOP_TEXT = /(?:\bloop\b[^\n]{0,48}\bround\s*\d{2,}\b)|(?:\bround\s*\d{2,}\b[^\n]{0,48}\bloop\b)/i;
// A path token ends in a letter-led file extension and is not followed by more
// of a version or model tag (so `koboldcpp/Llama-3.2-3B-Instruct` is not read
// as a path). A sentence-ending period after a real path is allowed and stripped.
const PATH_TOKEN =
  /(?:^|[\s`'"(])((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z][A-Za-z0-9]{0,7})(?![A-Za-z0-9_-])/g;
const SKIP_PATH = /^(?:\.|~|node_modules\/|dist\/|build\/|target\/|\.venv\/|venv\/)/;

/** Relative path-looking tokens in text, e.g. `kiln/imageio.py`. */
export function pathsIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(PATH_TOKEN)) {
    const path = match[1].replace(/[.,;:]+$/, "");
    if (SKIP_PATH.test(path)) continue;
    if (/\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(path) && !found.includes(path)) found.push(path);
  }
  return found;
}

function norm(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Flags for the shared feed. `knownPaths` is the project tree when it loaded;
 * when it is null or empty, paths are never flagged.
 */
export function flagNotes(
  notes: { id: string; text: string }[],
  knownPaths?: Set<string> | null,
): Record<string, NoteFlag[]> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    const key = norm(note.text);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const seen = new Set<string>();
  const out: Record<string, NoteFlag[]> = {};
  const hasTree = !!knownPaths && knownPaths.size > 0;
  for (const note of notes) {
    const flags: NoteFlag[] = [];
    const key = norm(note.text);
    if (LOOP_TEXT.test(note.text)) flags.push("stale-loop");
    if ((counts.get(key) ?? 0) > 1) {
      if (seen.has(key)) flags.push("repeated");
      seen.add(key);
    }
    if (hasTree && pathsIn(note.text).some((path) => !knownPaths!.has(path))) flags.push("missing-path");
    if (flags.length) out[note.id] = flags;
  }
  return out;
}
