// Types one approved request into the local agent and collects its answer.
// Pure state machine: the caller passes in screens and the time, so it can be
// tested without a terminal.
import {
  conversation,
  finalReply,
  hasPrompt,
  replyWidth,
  screenState,
  stitch,
  type ScreenKind,
  type ScreenState,
  type Snapshot,
} from "./agentScreen.ts";
import { sameLines } from "./agentView.ts";

export type RunStatus =
  /** Not typed yet; `why` says what it waits for. */
  | { phase: "queued"; why: ScreenState | "hold" }
  | { phase: "running"; needsYou: boolean }
  | { phase: "ended"; state: "done" | "failed"; text: string };

const SETTLE = 400;
const RETRY = 3_000;
const QUIET = 2_000;
const NEEDS_YOU = 3_000;
const GONE = 5_000;
export const RUN_LIMIT = 15 * 60_000;
const PIECE_GAP = 250;

/**
 * The writes that put `text` in the agent's prompt box, without Enter.
 * Freebuff reads a typed "?" as its help key, so it gets pastes. It folds a
 * long paste into a card and loses pastes that arrive together, so long text
 * goes in pieces, PIECE_GAP apart. Claude Code takes typed text as it is and
 * would hide a paste behind "[Pasted text]".
 */
export function promptWrites(kind: ScreenKind, text: string): string[] {
  const plain = text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
  if (kind === "claude") return [plain];
  return (plain.match(/[\s\S]{1,1500}/gu) ?? []).map((piece) => `\x1b[200~${piece}\x1b[201~`);
}

export function createRunner({
  kind,
  prompt,
  marker,
  write,
}: {
  kind: ScreenKind;
  prompt: string;
  marker: string;
  write: (data: string) => void;
}) {
  const pieces = promptWrites(kind, prompt);
  let step: "queued" | "typed" | "entered" | "running" | "ended" = "queued";
  let since = 0;
  let enteredAt = 0;
  let retried = false;
  let state: ScreenState | "" = "";
  let stateAt = 0;
  let seen: string[] = [];
  let last: string[] = [];
  let changedAt = 0;
  let width = Infinity;
  let result: RunStatus = { phase: "queued", why: "off" };

  function end(outcome: "done" | "failed", text: string): RunStatus {
    step = "ended";
    return (result = { phase: "ended", state: outcome, text });
  }

  function collect(snap: Snapshot, now: number) {
    const next = conversation(kind, snap);
    if (!next || sameLines(next, last)) return;
    last = next;
    changedAt = now;
    width = replyWidth(kind, snap);
    seen = stitch(seen, next);
  }

  /** Call often. `hold` keeps an untyped request waiting. */
  function tick(snap: Snapshot, now: number, hold = false): RunStatus {
    if (step === "ended") return result;
    const next = screenState(kind, snap);
    if (next !== state) {
      state = next;
      stateAt = now;
    }
    const steady = now - stateAt;

    if (step === "queued") {
      if (hold) return { phase: "queued", why: "hold" };
      if (state !== "ready" || steady < SETTLE) return { phase: "queued", why: state };
      step = "typed";
      since = now;
      write(pieces.shift() ?? "");
      return { phase: "running", needsYou: false };
    }

    if (state === "off" && steady > GONE)
      return end("failed", "The agent was closed before it finished.");

    if (step === "typed") {
      if (pieces.length && state === "draft") {
        if (now - since >= PIECE_GAP) {
          since = now;
          write(pieces.shift()!);
        }
        return { phase: "running", needsYou: false };
      }
      // Enter also confirms permission questions, so it is only ever pressed
      // while the text is visibly waiting in the prompt box.
      if (state === "draft" && now - since >= SETTLE) {
        step = "entered";
        since = enteredAt = now;
        write("\r");
      } else if (now - since > 10_000)
        return end("failed", "The request could not be typed into the agent.");
      return { phase: "running", needsYou: false };
    }

    if (step === "entered") {
      collect(snap, now);
      if (state === "busy" || hasPrompt(seen, marker)) step = "running";
      else if (state === "draft" && now - since > RETRY) {
        if (retried)
          return end("failed", "The request is still in the agent's prompt box and was not sent.");
        retried = true;
        since = now;
        write("\r");
      } else if (state !== "draft" && now - since > 30_000)
        return end("failed", "The agent did not start on the request.");
      return { phase: "running", needsYou: state === "blocked" };
    }

    collect(snap, now);
    if (now - enteredAt > RUN_LIMIT)
      return end("failed", "The agent was still working after 15 minutes.");
    const idle = state === "ready" || state === "draft";
    if (idle && steady >= QUIET && now - changedAt >= QUIET) {
      const text = finalReply(kind, seen, marker, width);
      return text
        ? end("done", text)
        : end("failed", "The agent finished, but no text answer could be read.");
    }
    return {
      phase: "running",
      needsYou: (state === "blocked" || state === "unknown") && steady > NEEDS_YOU,
    };
  }

  return { tick };
}

/** waiting: not ready yet. blocked: it is asking the user something. */
export type SendStatus = "waiting" | "blocked" | "sent" | "failed";

/**
 * Types a message the user wrote in the composer. It types only on a screen it
 * recognises as taking input, so it can never answer a question the agent is
 * showing (such as "do you trust this folder?").
 */
export function createSender({
  kind,
  text,
  write,
}: {
  kind: ScreenKind;
  text: string;
  write: (data: string) => void;
}) {
  const pieces = promptWrites(kind, text);
  let typedAt = 0;
  let state: ScreenState | "" = "";
  let stateAt = 0;
  let result: SendStatus = "waiting";

  return {
    tick(snap: Snapshot, now: number): SendStatus {
      if (result === "sent" || result === "failed") return result;
      const next = screenState(kind, snap);
      if (next !== state) {
        state = next;
        stateAt = now;
      }
      const steady = now - stateAt;
      if (state === "blocked") {
        if (typedAt) typedAt = now;
        return (result = "blocked");
      }
      result = "waiting";
      if (!typedAt) {
        // A working agent accepts messages and queues them itself.
        if ((state === "ready" || state === "busy") && steady >= SETTLE) {
          typedAt = now;
          write(pieces.shift() ?? "");
        } else if (steady > (state === "draft" ? 5_000 : 20_000)) result = "failed";
        return result;
      }
      const typing = state === "draft" || state === "busy";
      if (pieces.length && typing) {
        if (now - typedAt >= PIECE_GAP) {
          typedAt = now;
          write(pieces.shift()!);
        }
        return result;
      }
      if (typing && now - typedAt >= SETTLE) {
        write("\r");
        return (result = "sent");
      }
      if (now - typedAt > 10_000 || (state === "off" && steady > GONE)) result = "failed";
      return result;
    },
  };
}
