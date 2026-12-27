// Reads a full-screen agent (Claude Code, Freebuff) from its terminal screen:
// can it take a prompt right now, and what did it finally answer?
// Pure logic without React or Tauri, so node --test can replay recorded screens.
import type { Terminal } from "@xterm/xterm";

export type Snapshot = {
  /** Screen text, one entry per row. */
  lines: string[];
  /** Same rows with dim and inverse cells blanked, which hides placeholders. */
  solid: string[];
  /** Alternate screen buffer in use. */
  alt: boolean;
  /** Focus reporting on. Agents enable it, a plain shell prompt does not. */
  focus: boolean;
};

export type ScreenKind = "claude" | "freebuff";

/**
 * off: no agent on screen. unknown: an agent screen without its prompt box.
 * blocked: it is asking the user something. draft: unsent text in the box.
 */
export type ScreenState = "off" | "unknown" | "blocked" | "draft" | "busy" | "ready";

export const emptySnapshot: Snapshot = { lines: [], solid: [], alt: false, focus: false };

/** Which screen reader understands this agent, if any. */
export function screenKind(preset: string): ScreenKind | null {
  return preset === "claude" || preset === "freebuff" ? preset : null;
}

export function readSnapshot(terminal: Pick<Terminal, "buffer" | "modes" | "cols">): Snapshot {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  const solid: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    // A terminal that got narrower keeps old cells past its new right edge.
    const text = line ? line.translateToString(true, 0, terminal.cols) : "";
    let plain = text;
    // Only the prompt box needs cell styles, and it sits near the bottom.
    if (line && text && i >= buffer.length - 24) {
      plain = "";
      for (let x = 0; x < text.length; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        plain += cell.isDim() || cell.isInverse() ? " " : cell.getChars() || " ";
      }
    }
    if (line?.isWrapped && lines.length) {
      lines[lines.length - 1] += text;
      solid[solid.length - 1] += plain;
    } else {
      lines.push(text);
      solid.push(plain);
    }
  }
  while (lines.length && !lines[lines.length - 1].trim()) {
    lines.pop();
    solid.pop();
  }
  while (lines.length && !lines[0].trim()) {
    lines.shift();
    solid.shift();
  }
  return {
    lines,
    solid,
    alt: buffer.type === "alternate",
    focus: terminal.modes.sendFocusMode,
  };
}

const rule = /^\s*─{10,}/;
const shellPrompt = /[%$#]\s*$|^\s*[❯➜]|^PS .*>\s*$/;
// Stricter, because an agent's own status line may end in a percentage.
const shellBelow = /^\S+@.*[%$#]\s*$|^\s*[%$#]\s*$|^\s*[❯➜]|^PS .*>\s*$/;
const question =
  /enter to (confirm|select)|esc to cancel|do you (want|trust)|trust (this|the) (folder|files)|select login method|choose the text style|paste code here|press enter to continue|^\s*[❯>]?\s*1\.\s+yes\b/i;

type Box = { top: number; bottom: number };

/** The agent's prompt box, only when it is the last thing on the screen. */
function promptBox(kind: ScreenKind, lines: string[]): Box | null {
  const last = lines.length - 1;
  const lowest = Math.max(0, last - 8);
  for (let bottom = last; bottom >= lowest; bottom--) {
    if (kind === "claude" ? !rule.test(lines[bottom]) : !/^\s*╰─{10,}/.test(lines[bottom])) continue;
    for (let top = bottom - 1; top >= Math.max(0, bottom - 200); top--) {
      if (kind === "claude") {
        if (!rule.test(lines[top])) continue;
        if (!/^\s*[❯>]/.test(lines[top + 1])) return null;
      } else if (!/^\s*╭─{10,}/.test(lines[top])) continue;
      const footer = lines.slice(bottom + 1).filter((line) => line.trim());
      if (footer.some((line) => shellBelow.test(line))) return null;
      if (kind === "freebuff" && !footer.some((line) => /for history|\/model|chat:/i.test(line)))
        return null;
      return { top, bottom };
    }
    return null;
  }
  return null;
}

const freebuffIdle = /^enter a coding task\b/i;
const freebuffBusy = /^add to the current task\b/i;

function boxText(kind: ScreenKind, rows: string[], box: Box) {
  return rows
    .slice(box.top + 1, box.bottom)
    .map((row) =>
      (kind === "claude" ? row.replace(/^\s*[❯>]/, "") : row.replace(/[│▍█]/g, "")).trim(),
    )
    .filter(Boolean)
    .join(" ");
}

const spinner = /^ ?[·✻✽✶✳✢∗*]\s+\S.*(…|\.\.\.)/;
const doneLine = /^ ?[✻✽✶✳✢]\s+\S+ for \d/;

export function screenState(kind: ScreenKind, snap: Snapshot): ScreenState {
  if (!snap.alt && !snap.focus) return "off";
  const box = promptBox(kind, snap.lines);
  if (!box) return snap.lines.slice(-30).some((line) => question.test(line)) ? "blocked" : "unknown";
  const text = boxText(kind, kind === "claude" ? snap.solid : snap.lines, box);
  const above = snap.lines
    .slice(0, box.top)
    .filter((line) => line.trim())
    .slice(-14);
  const footer = snap.lines.slice(box.bottom + 1);
  if (kind === "freebuff") {
    if (freebuffBusy.test(text)) return "busy";
    if (above.slice(-2).some((line) => /^\s*(thinking|working|connecting)\.\.\./i.test(line))) return "busy";
    return freebuffIdle.test(text) ? "ready" : "draft";
  }
  const interrupt = /esc\s+(to\s+)?interrupt/i;
  if (footer.some((line) => interrupt.test(line))) return "busy";
  if (above.some((line) => (spinner.test(line) && !doneLine.test(line)) || interrupt.test(line)))
    return "busy";
  return text ? "draft" : "ready";
}

/** True when the screen shows a plain shell waiting for a command. */
export function shellIdle(snap: Snapshot) {
  if (snap.alt || snap.focus) return false;
  const last = [...snap.lines].reverse().find((line) => line.trim());
  return !!last && shellPrompt.test(last);
}

function trimBlank(lines: string[]) {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

/** The conversation above the prompt box, or null while the box is not shown. */
export function conversation(kind: ScreenKind, snap: Snapshot): string[] | null {
  const box = promptBox(kind, snap.lines);
  if (!box) return null;
  // Freebuff draws its scrollbar in the last column once the chat is long.
  let rows = trimBlank(
    snap.lines
      .slice(0, box.top)
      .map((line) => (kind === "freebuff" ? line.replace(/\s+[█▄▀]\s*$/, "") : line).trimEnd()),
  );
  const status =
    kind === "claude"
      ? spinner
      : /^\s*(thinking|working|connecting)\.\.\.|\(\d+%\)|end session\s*$|press ctrl-c again/i;
  while (rows.length && status.test(rows[rows.length - 1])) rows = trimBlank(rows.slice(0, -1));
  return rows;
}

export const GAP = "[…]";

/**
 * Add a newer screen to the text collected so far. A full-screen agent keeps no
 * scrollback, so long answers are rebuilt from overlapping screens.
 */
export function stitch(seen: string[], next: string[]): string[] {
  if (!next.length) return seen;
  if (!seen.length) return next;
  const size = Math.min(3, next.length);
  // The top rows may have been redrawn, so try a few starting points.
  for (let from = 0; from <= Math.min(12, next.length - size); from++) {
    const anchor = next.slice(from, from + size);
    if (!anchor.some((line) => line.trim())) continue;
    for (let at = seen.length - size; at >= 0; at--) {
      if (anchor.every((line, i) => seen[at + i] === line))
        return [...seen.slice(0, at), ...next.slice(from)];
    }
  }
  return [...seen, GAP, ...next];
}

/** Claude folds quick tool calls into one line, such as "Ran 1 shell command". */
const toolSummary =
  /^ {2}(Ran|Read|Searched|Found|Listed|Fetched|Wrote|Edited|Called) .*\d+ .*(command|file|pattern|director|time|line)/;

/** Index of the first row after the echoed prompt that ends with `marker`. */
function afterEcho(rows: string[], marker: string) {
  const squeezed = marker.replace(/\s+/g, "");
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].replace(/\s+/g, "").includes(squeezed)) return i + 1;
    const pair = (rows[i] + (rows[i + 1] ?? "")).replace(/\s+/g, "");
    if (pair.includes(squeezed) && !(rows[i + 1] ?? "").replace(/\s+/g, "").includes(squeezed))
      return i + 2;
  }
  return -1;
}

export function hasPrompt(seen: string[], marker: string) {
  return afterEcho(seen, marker) >= 0;
}

function dedent(rows: string[]) {
  const pad = Math.min(
    ...rows.filter((row) => row.trim()).map((row) => row.length - row.trimStart().length),
  );
  return rows.map((row) => row.slice(Number.isFinite(pad) ? pad : 0).trimEnd());
}

/** Columns the agent wraps its answers to, read off the width of its prompt box. */
export function replyWidth(kind: ScreenKind, snap: Snapshot) {
  const box = promptBox(kind, snap.lines);
  if (!box) return Infinity;
  return snap.lines[box.bottom].trim().length - (kind === "claude" ? 2 : 6);
}

const listItem = /^\s*([-*•]|\d+[.)])\s+/;
const drawn = /[│┃║╭╰┌└├─━═]|^\s*[|>#]/;
const indent = (row: string) => row.length - row.trimStart().length;

/**
 * Rejoin lines the agent broke only because its terminal was full, so an answer
 * reads normally at any width. Lists, tables and code keep their own lines.
 */
export function unwrap(rows: string[], width: number): string[] {
  const out: string[] = [];
  // Where a wrapped line may start: Claude Code indents it under the text of a
  // list item, Freebuff puts it under the number.
  let starts = [0];
  rows.forEach((row, i) => {
    const above = rows[i - 1] ?? "";
    const word = row.trimStart().split(" ", 1)[0];
    const wrapped =
      above.trim() && word && above !== GAP && row !== GAP &&
      !listItem.test(row) && !drawn.test(row) && !drawn.test(above) &&
      starts.includes(indent(row)) && above.length + 1 + word.length > width;
    if (wrapped) {
      // One unbroken word filling the row, such as a long link, was cut in two.
      const cut = above.length >= width && !above.trim().includes(" ");
      const hyphen = /[A-Za-z]-$/.test(above) && !/^(and|or|to)$/.test(word);
      out[out.length - 1] += (cut || hyphen ? "" : " ") + row.trimStart();
      starts = [indent(row)];
    } else {
      out.push(row);
      starts = [indent(row), listItem.exec(row)?.[0].length ?? indent(row)];
    }
  });
  return out;
}

/**
 * The agent's final message after the prompt that ends with `marker`, without
 * tool calls, thinking, timers or hints. Empty when there is no text answer.
 */
export function finalReply(
  kind: ScreenKind,
  seen: string[],
  marker: string,
  width = Infinity,
): string {
  const start = afterEcho(seen, marker);
  if (start < 0) return "";
  const rows = seen.slice(start);
  if (kind === "claude") {
    let block: string[] = [];
    let open = false;
    for (const [i, row] of rows.entries()) {
      const bullet = /^\s?[⏺●]\s+(.*)$/.exec(row);
      if (bullet) {
        const result = rows.slice(i + 1, i + 4).find((line) => line.trim());
        open = !/^[A-Z]\w*\([^)]/.test(bullet[1]) && !/^\s*⎿/.test(result ?? "");
        if (open) block = ["  " + bullet[1]];
        continue;
      }
      // Anything else at the left edge (timers, recaps, a new prompt) ends it.
      if (/^\S/.test(row) && row !== GAP) open = false;
      if (/^\s*⎿/.test(row)) open = false;
      if (open) block.push(row === GAP ? "  " + GAP : row);
    }
    block = trimBlank(block);
    while (block.length > 2 && toolSummary.test(block[block.length - 1]) && !block[block.length - 2].trim())
      block = trimBlank(block.slice(0, -1));
    return unwrap(dedent(block), width).join("\n");
  }
  const end = rows.findIndex((row) => /⎘?\s*•\s*\d+(\.\d+)?(ms|s|m)\b.*△/.test(row));
  const out: string[] = [];
  let skip = false;
  // Freebuff shows a progress note above its first thinking block and removes
  // it later, sometimes after it has scrolled out of view.
  let note = -1;
  for (const row of end < 0 ? rows : rows.slice(0, end)) {
    if (!row.trim()) {
      skip = false;
      out.push("");
    } else if (/^\s*(\$\s|•\s*(thinking|thought)|[▸▾►▼]\s)/i.test(row)) {
      skip = true;
      if (note < 0 && /^\s*•/.test(row)) note = out.length;
    } else if (!skip) out.push(row);
  }
  const answer = trimBlank(out.slice(Math.max(0, note)));
  return unwrap(dedent(answer.length ? answer : trimBlank(out)), width).join("\n").replace(/\n{3,}/g, "\n\n");
}

