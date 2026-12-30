// Pure helpers that turn a terminal screen snapshot into chat-friendly rows.
// No React or Tauri here so the logic can be unit-tested with node --test.

export type RowKind = "blank" | "chrome" | "tool" | "result" | "activity" | "error" | "text";

export type Row = {
  kind: RowKind;
  text: string;
  tool?: string;
  running?: boolean;
  error?: boolean;
};

const TOOL_NAMES =
  "Read|Write|Edit|MultiEdit|Bash|Glob|Grep|Task|Agent|WebFetch|WebSearch|TodoWrite|NotebookEdit|LS|BashOutput|KillShell|Update|Create|Search|Shell|Run|Exec|View|apply_patch";
const toolStart = new RegExp(`^[⏺●◆▸✎]\\s*(${TOOL_NAMES})\\b`);
const toolCall = /^[⏺●◆▸✎]\s*[A-Z][A-Za-z]*\s*\(/;
const resultGlyph = /^[⎿└╰]/;
const errorGlyph = /^[✗✕✖]/;
const spinnerGlyph = /^[✻✶✳∗·⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*\S/;
const chromePattern =
  /(esc|ctrl\+c)\s+(to\s+)?(interrupt|cancel|exit)|shift\+tab to cycle|\? for shortcuts|accept edits on|plan mode on|bypass permissions|^[>❯›]\s*$|^PS [A-Za-z]:\\[^>]*>|^Windows PowerShell\b|^Copyright \(C\) Microsoft Corporation|^Install the latest PowerShell|^[╭╮╰╯│─┌┐└┘├┤┬┴┼═║╔╗╚╝\s]+$|^Welcome to (Claude|Codex|OpenCode|Ollama)|^OpenAI Codex|^\s*Tips for getting started|^\s*\/help for help|^\s*cwd:/i;

function trimBlank(lines: string[]) {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

export function sameLines(a: string[], b: string[]) {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

/**
 * Lines that appeared on the terminal screen after `prev`, tolerating an
 * append-only screen and one that scrolls old lines off the top.
 * Falls back to the whole next screen after a full redraw.
 */
export function diffScreen(prev: string[], next: string[]): string[] {
  const a = trimBlank(prev);
  const b = trimBlank(next);
  if (!b.length) return [];
  if (!a.length) return b;
  if (sameLines(a, b)) return [];
  const max = Math.min(a.length, b.length);
  for (let k = max; k > 0; k--) {
    let matches = true;
    for (let i = 0; i < k; i++) {
      if (a[a.length - k + i] !== b[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return trimBlank(b.slice(k));
  }
  return b;
}

export function classifyLine(raw: string): Row {
  const text = raw.replace(/\s+$/, "");
  const t = text.trim();
  if (!t) return { kind: "blank", text: "" };
  if (/esc\s+(to\s+)?(interrupt|cancel)/i.test(t)) return { kind: "activity", text, running: true };
  if (errorGlyph.test(t)) return { kind: "error", text, error: true };
  if (resultGlyph.test(t))
    return { kind: "result", text, error: /\b(error|failed|could not|denied)\b/i.test(t) };
  const tool = toolStart.exec(t);
  if (tool) return { kind: "tool", text, tool: tool[1] };
  if (toolCall.test(t)) {
    const name = /^[⏺●◆▸✎]\s*([A-Z][A-Za-z]*)/.exec(t);
    return { kind: "tool", text, tool: name?.[1] };
  }
  if (spinnerGlyph.test(t) && (/…|\.\.\.|\(/.test(t) || /\d+s\b/.test(t)))
    return { kind: "activity", text, running: true };
  if (chromePattern.test(t)) return { kind: "chrome", text };
  if (/^(error|fatal):/i.test(t)) return { kind: "error", text, error: true };
  return { kind: "text", text };
}

/** Marks the newest tool row as running until its result line shows up. */
export function decorateRows(rows: Row[], active: boolean): Row[] {
  const out = rows.map((row) =>
    row.kind === "activity" ? { ...row, running: active } : { ...row },
  );
  const tools = out
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.kind === "tool");
  tools.forEach(({ row, index }, position) => {
    const end = position + 1 < tools.length ? tools[position + 1].index : out.length;
    const results = out.slice(index + 1, end).filter((r) => r.kind === "result");
    const failed = results.some((r) => r.error);
    const last = position === tools.length - 1;
    row.error = failed;
    row.running = active && !failed && results.length === 0 && last;
  });
  return out;
}

export function countTools(rows: Row[]) {
  return rows.filter((row) => row.kind === "tool").length;
}

/**
 * True when a full-screen TUI (Freebuff) has painted its composer and can take
 * a prompt. Before this point typed text lands on a half-drawn screen and is lost.
 */
export function tuiInputReady(lines: string[]) {
  return lines.some((line) => /ask freebuff|new chat|for history|\? for help/i.test(line));
}

export function busyMarker(lines: string[]) {
  return lines.slice(-12).some((line) => /esc\s+(to\s+)?(interrupt|cancel)/i.test(line));
}

/** The line that best says what the agent is doing right now. */
export function activitySummary(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i--) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/esc\s+(to\s+)?(interrupt|cancel)/i.test(line))
      return line.replace(/^[^A-Za-z0-9]+/, "").slice(0, 140);
    if (spinnerGlyph.test(line) || /^[⏺●◆▸✎]/.test(line))
      return line.replace(/^[^A-Za-z0-9]+/, "").slice(0, 140);
  }
  return null;
}

export function visibleRows(lines: string[]): Row[] {
  return lines.map(classifyLine).filter((row) => row.kind !== "chrome");
}

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export const CHROME_FILTER = chromePattern;

// Export labels only. Terminal rows can contain credentials, paths or prompts.
export function sharedActivity(lines: string[]): string | null {
  for (const raw of lines.slice(-10).reverse()) {
    const line = raw.trim();
    if (/^(?:[│>❯›]\s*)?(?:Would you like to run the following command\?|Do you want to (?:allow|proceed\?|make this edit)|Allow Claude to |Would you like to make the following edits\?)/i.test(line))
      return "Needs permission";
    const tool = toolStart.exec(line)?.[1];
    if (!tool) continue;
    if (/^(Read|View|LS)$/.test(tool)) return "Reading files";
    if (/^(Glob|Grep|Search|WebSearch)$/.test(tool)) return "Searching";
    if (/^(Edit|MultiEdit|Write|Create|apply_patch)$/.test(tool)) return "Editing files";
    if (/^(Bash|Run|Exec|Shell)$/.test(tool)) return "Running a command";
  }
  return null;
}
