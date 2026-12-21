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

export type UsageSnapshot = {
  label: string;
  percentRemaining?: number;
  resetText?: string;
  rawHint: string;
};

const resetPattern = /\bresets?\s+(?:in|at|on)\s+[^|│\r\n]+/i;

export function usageCommand(agent: string): string | null {
  if (agent === "claude") return "/status";
  if (agent === "codex" || agent === "opencode") return "/usage";
  return null;
}

export function usageLevel(percentRemaining?: number): "critical" | "low" | "normal" {
  if (percentRemaining !== undefined && percentRemaining < 10) return "critical";
  if (percentRemaining !== undefined && percentRemaining < 25) return "low";
  return "normal";
}

export function usageScreenDelta(previous: string[], next: string[]): string[] {
  const counts = new Map<string, number>();
  for (const line of previous) counts.set(line, (counts.get(line) ?? 0) + 1);
  return next.filter((line) => {
    const count = counts.get(line) ?? 0;
    if (!count) return true;
    counts.set(line, count - 1);
    return false;
  });
}

/** Reads only explicit usage lines. Token and context counts are not account quota. */
export function parseUsage(lines: string[], previous: UsageSnapshot | null = null): UsageSnapshot | null {
  let latest = previous;
  let found = false;
  for (const raw of lines) {
    const line = raw
      .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
      .replace(/^[\s│┃╭╰├└⎿●•◆]+|[\s│┃╮╯┤┘]+$/g, "")
      .trim();
    if (!line) continue;
    const resetText = resetPattern.exec(line)?.[0].trim();
    const withoutReset = line.replace(resetPattern, "").trim();
    const window = /\b(?:5[\s-]*(?:h|hours?)|five[\s-]*hour|weekly|week(?:ly)?|7[\s-]*(?:d|days?))\b/i.exec(withoutReset)?.[0];
    const numberPercent = "(?<![\\d.-])(\\d{1,3}(?:\\.\\d+)?)\\s*%";
    const leftPercent = new RegExp(`${numberPercent}\\s*(?:remaining|left|available)\\b|\\b(?:remaining|left|available)\\s*:?\\s*${numberPercent}`, "i").exec(withoutReset);
    const usedPercent = new RegExp(`${numberPercent}\\s*(?:used|utili[sz]ed)\\b|\\b(?:used|utili[sz]ed)\\s*:?\\s*${numberPercent}`, "i").exec(withoutReset);
    const genericPercent = new RegExp(numberPercent).exec(withoutReset);
    const percentage = leftPercent?.[1] ?? leftPercent?.[2] ?? usedPercent?.[1] ?? usedPercent?.[2] ?? genericPercent?.[1];
    const remaining = !!leftPercent;
    const used = !!usedPercent;
    const quota = /\b(?:quota|credits?|rate[\s-]*limit|limit|usage)\b/i.test(withoutReset) || !!window;
    const bareRemaining = /^(?:\d{1,3}(?:\.\d+)?\s*%\s*(?:remaining|left|available)|(?:remaining|left|available)\s*:?\s*\d{1,3}(?:\.\d+)?\s*%)$/i.test(withoutReset);
    const context = /\bcontext\b/i.test(withoutReset);
    let snapshot: UsageSnapshot | null = null;
    if (percentage !== undefined && Number(percentage) <= 100 && (context || (quota && (remaining || used)) || bareRemaining)) {
      const value = Number(percentage);
      if (context) {
        snapshot = { label: `Context ${percentage}%${remaining ? " left" : used ? " used" : ""}`, rawHint: line };
      } else {
        const percentRemaining = remaining ? value : 100 - value;
        snapshot = { label: `${window ? `${window} ` : ""}${percentRemaining}% left`, percentRemaining, rawHint: line };
      }
    } else if (/\b(?:(?:session|total)\s+cost\b|cost\s*:)/i.test(withoutReset) && /(?:[$€£]\s*\d|\d+\s*(?:USD|EUR))/i.test(withoutReset)) {
      snapshot = { label: withoutReset, rawHint: line };
    } else if (/\b(?:tokens?\s+(?:used|consumed)|(?:total\s+)?tokens?\s*:\s*[\d,.]+|token\s+usage\s*:\s*[\d,.]+|(?:used|consumed)\s+[\d,.]+\s*[kKmM]?\s+tokens?|[\d,.]+\s*[kKmM]?\s+tokens?\s+(?:used|consumed))\b/i.test(withoutReset)) {
      snapshot = { label: withoutReset, rawHint: line };
    } else if (!withoutReset.includes("%") && /\b(?:quota|credits?)\b/i.test(withoutReset) && /\b(?:left|remaining|available)\b/i.test(withoutReset) && /\d/.test(withoutReset)) {
      snapshot = { label: withoutReset, rawHint: line };
    }
    if (snapshot) {
      latest = { ...snapshot, ...(resetText ? { resetText } : {}) };
      found = true;
    } else if (resetText && latest && (found || !withoutReset)) {
      latest = { ...latest, resetText, rawHint: `${latest.rawHint} | ${line}` };
    }
  }
  if (latest && previous && latest.label === previous.label &&
      latest.percentRemaining === previous.percentRemaining &&
      latest.resetText === previous.resetText && latest.rawHint === previous.rawHint) return previous;
  return latest;
}

const TOOL_NAMES =
  "Read|Write|Edit|MultiEdit|Bash|Glob|Grep|Task|Agent|WebFetch|WebSearch|TodoWrite|NotebookEdit|LS|BashOutput|KillShell|Update|Create|Search|Shell|Run|Exec|View|apply_patch";
const toolStart = new RegExp(`^[⏺●◆▸✎]\\s*(${TOOL_NAMES})\\b`);
const toolCall = /^[⏺●◆▸✎]\s*[A-Z][A-Za-z]*\s*\(/;
const resultGlyph = /^[⎿└╰]/;
const errorGlyph = /^[✗✕✖]/;
const spinnerGlyph = /^[✻✶✳∗·⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*\S/;
const chromePattern =
  /(esc|ctrl\+c)\s+(to\s+)?(interrupt|cancel|exit)|shift\+tab to cycle|\? for shortcuts|accept edits on|plan mode on|bypass permissions|^[>❯›]\s*$|^PS [A-Za-z]:\\[^>]*>\s*$|^[╭╮╰╯│─┌┐└┘├┤┬┴┼═║╔╗╚╝\s]+$|^Welcome to (Claude|Codex|OpenCode|Ollama)|^OpenAI Codex|^\s*Tips for getting started|^\s*\/help for help|^\s*cwd:/i;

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
