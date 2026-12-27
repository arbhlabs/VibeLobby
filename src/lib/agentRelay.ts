// Messages between teammates' agents. They travel inside the room's normal
// chat message, so the relay and older app versions keep working unchanged.
// Everything here treats text from the room as untrusted. No React or Tauri.
import { clip } from "./challenges.ts";

export const MAX_ASK = 3000;
const MAX_CHAT = 4096;
const MAX_EXCHANGES = 100;
const MAX_WAITING_EACH = 5;
const MAX_WAITING = 20;

export type ReplyState = "waiting" | "running" | "done" | "declined" | "failed";
/** sent: no answer from their app yet. lost: someone left before it finished. */
export type ExchangeState = "sent" | "lost" | ReplyState;

export type AgentMessage =
  | { kind: "ask"; id: string; to: string; text: string }
  | { kind: "reply"; id: string; to: string; state: ReplyState; agent: string; text: string };

export type Exchange = {
  key: string;
  id: string;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  text: string;
  state: ExchangeState;
  agent: string;
  reply: string;
  at: number;
  /** When the agent began, so time spent waiting for a yes is not counted. */
  startedAt: number | null;
};

// Escape codes, control characters, and characters that are invisible or
// reorder text: what a person approves must be exactly what the agent gets.
const hidden =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff0-\ufffb\u{e0000}-\u{e0fff}]/gu;
const escapes = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?)/g;

export function cleanText(text: string) {
  return text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(escapes, "")
    .replace(hidden, "")
    .replace(/\t/g, "  ");
}

/** One visible line, because a line break would submit a half-typed prompt. */
export function oneLine(text: string) {
  return cleanText(text).replace(/\s+/g, " ").trim();
}

const askLine = /^@agent ask v1 id=(a_[a-f0-9]{12}) to=([\w-]{1,64})\n([\s\S]+)$/;
const replyLine =
  /^@agent reply v1 id=(a_[a-f0-9]{12}) to=([\w-]{1,64}) state=(waiting|running|done|declined|failed) agent=([^\n]{0,64})(?:\n([\s\S]*))?$/;

export function newAskId() {
  return "a_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

export function encodeAsk(ask: { id: string; to: string; text: string }) {
  return `@agent ask v1 id=${ask.id} to=${ask.to}\n${oneLine(ask.text)}`;
}

export function encodeReply(reply: {
  id: string;
  to: string;
  state: ReplyState;
  agent: string;
  text?: string;
}) {
  const agent = oneLine(reply.agent).slice(0, 64);
  const head = `@agent reply v1 id=${reply.id} to=${reply.to} state=${reply.state} agent=${agent}`;
  const text = cleanText(reply.text ?? "").trim();
  return text ? head + "\n" + clip(text, MAX_CHAT - head.length - 1) : head;
}

/** Null for ordinary chat, and for anything malformed or too long. */
export function decodeAgentMessage(chat: string): AgentMessage | null {
  const ask = askLine.exec(chat);
  if (ask) {
    const text = oneLine(ask[3]);
    return text && text.length <= MAX_ASK ? { kind: "ask", id: ask[1], to: ask[2], text } : null;
  }
  const reply = replyLine.exec(chat);
  if (!reply) return null;
  return {
    kind: "reply",
    id: reply[1],
    to: reply[2],
    state: reply[3] as ReplyState,
    agent: oneLine(reply[4]) || "Agent",
    text: cleanText(reply[5] ?? "").trim(),
  };
}

const order: Record<ExchangeState, number> = {
  sent: 0,
  lost: 0,
  waiting: 1,
  running: 2,
  done: 3,
  declined: 3,
  failed: 3,
};

export function isOpen(item: Exchange) {
  return order[item.state] < 3 && item.state !== "lost";
}

/**
 * Apply one room message. `sender` must be the id the relay attached, never one
 * from the text: only the asked person can answer, and only to the asker.
 * Returns the same array when the message changes nothing.
 */
export function applyAgentMessage(
  list: Exchange[],
  message: AgentMessage,
  sender: string,
  nameOf: (id: string) => string,
  now: number,
): Exchange[] {
  if (message.kind === "ask") {
    const key = sender + ":" + message.id;
    if (list.some((item) => item.key === key)) return list;
    const next: Exchange[] = [
      ...list,
      {
        key,
        id: message.id,
        from: sender,
        fromName: oneLine(nameOf(sender)) || "Teammate",
        to: message.to,
        toName: oneLine(nameOf(message.to)) || "Teammate",
        text: message.text,
        state: "sent",
        agent: "",
        reply: "",
        at: now,
        startedAt: null,
      },
    ];
    if (next.length <= MAX_EXCHANGES) return next;
    const old = next.findIndex((item) => !isOpen(item));
    return next.filter((_, i) => i !== Math.max(0, old));
  }
  const index = list.findIndex(
    (item) => item.id === message.id && item.from === message.to && item.to === sender,
  );
  const item = list[index];
  if (!item || order[item.state] >= 3 || order[message.state] < order[item.state]) return list;
  if (item.state === message.state && !message.text) return list;
  const next = [...list];
  next[index] = {
    ...item,
    state: message.state,
    agent: message.agent,
    reply: message.text,
    startedAt: item.startedAt ?? (message.state === "running" ? now : null),
  };
  return next;
}

/** Unfinished requests with someone who is gone will probably get no answer. */
export function markLost(list: Exchange[], gone: (playerId: string) => boolean): Exchange[] {
  if (!list.some((item) => isOpen(item) && (gone(item.from) || gone(item.to)))) return list;
  return list.map((item) =>
    isOpen(item) && (gone(item.from) || gone(item.to)) ? { ...item, state: "lost" } : item,
  );
}

/** True when this person has too many unanswered requests on this computer. */
export function overLimit(list: Exchange[], me: string, sender: string) {
  if (sender === me) return false;
  const waiting = list.filter((item) => item.to === me && item.from !== me && isOpen(item));
  return (
    waiting.length >= MAX_WAITING ||
    waiting.filter((item) => item.from === sender).length >= MAX_WAITING_EACH
  );
}

/**
 * The exact line typed into the local agent. The fixed start and end keep room
 * text from being read as a slash command, shell escape or file completion.
 * `marker` is unique, so the reply is only ever read from below this prompt.
 */
export function agentPrompt(item: Pick<Exchange, "id" | "from" | "fromName" | "to" | "text">) {
  const marker = `(ref ${item.id.slice(2, 10)})`;
  const name = oneLine(item.fromName).replace(/["[\]]/g, "").slice(0, 64) || "a teammate";
  const head =
    item.from === item.to
      ? "[Shared with the room through VibeLobby]"
      : `[Request from ${name} through VibeLobby]`;
  const tail =
    item.from === item.to
      ? "Your final reply is shown to the room."
      : "Your final reply is sent to them.";
  return { text: `${head} "${oneLine(item.text)}" ${tail} ${marker}`, marker };
}

/** A new request that hands one agent's answer to another agent. */
export function passOn(item: Exchange, note = "") {
  const lead = oneLine(note) || "Please review this and say what you would change.";
  const head = `${lead} ${item.toName}'s agent (${item.agent || "agent"}) was asked: "`;
  const question = oneLine(item.text).slice(0, 500);
  const middle = `" It answered: "`;
  const room = MAX_ASK - head.length - question.length - middle.length - 1;
  const answer = oneLine(item.reply);
  return head + question + middle + (answer.length > room ? answer.slice(0, room - 1) + "…" : answer) + '"';
}
