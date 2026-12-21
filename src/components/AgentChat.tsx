import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Check, ListPlus, SquareTerminal } from "lucide-react";
import type { PresetId } from "../lib/profiles";
import { agentInfo } from "../lib/agents";
import {
  activitySummary,
  countTools,
  decorateRows,
  diffScreen,
  formatDuration,
  sameLines,
  usageLevel,
  visibleRows,
  type Row,
  type UsageSnapshot,
} from "../lib/agentView";

type Turn = {
  id: number;
  prompt: string;
  startedAt: number;
  endedAt: number | null;
  baseline: string[];
  lines: string[];
};

const suggestions = [
  "Explain this repo's structure",
  "Find and fix the failing test",
  "Add a README section for contributors",
];

const CONTEXT_NOTE =
  "[VibeLobby context: read .agent-bus.md for shared handoff notes and avoid files currently marked as edited by teammates.]";

function cleanDelta(raw: string[], prompt: string, command: string) {
  const rows = visibleRows(raw);
  const p = prompt.trim();
  const cmd = command.trim();
  const out: Row[] = [];
  let seen = false;
  for (const row of rows) {
    if (row.kind === "blank") {
      if (seen) out.push(row);
      continue;
    }
    const t = row.text.trim();
    if (!seen) {
      const bare = t.replace(/^[>❯›]\s*/, "");
      if (bare === p || (cmd && t === cmd)) continue;
      if (/^[>❯›]\s/.test(t) && p && bare.includes(p.slice(0, Math.min(24, p.length))))
        continue;
    }
    seen = true;
    out.push(row);
  }
  while (out.length && out[out.length - 1].kind === "blank") out.pop();
  return out.map((row) => row.text);
}

function RowView({ row }: { row: Row }) {
  if (row.kind === "blank") return <div className="row-gap" />;
  if (row.kind === "tool" || row.kind === "activity" || row.kind === "error") {
    const state = row.error ? "error" : row.running ? "running" : "done";
    const name = row.tool ?? "";
    const rest = row.tool ? row.text.replace(/^[⏺●◆▸✎]\s*/, "") : row.text;
    return (
      <div className={`tool-row ${state}`}>
        <i className="d" />
        {name ? <span className="tm">{name}</span> : null}
        <span className="nm mono">{rest.replace(new RegExp(`^${name}\\s*`), "") || rest}</span>
        {row.kind !== "activity" && (
          <span className="st">{row.running ? "running" : row.error ? "error" : "done"}</span>
        )}
      </div>
    );
  }
  if (row.kind === "result") {
    return (
      <div className={`result-row mono${row.error ? " error" : ""}`}>
        {row.text.replace(/^[⎿└╰]\s*/, "↳ ")}
      </div>
    );
  }
  return <div className="chat-text">{row.text}</div>;
}

function TurnCard({
  turn,
  agentKey,
  agentLabel,
  running,
  elapsedMs,
  activity,
}: {
  turn: Turn;
  agentKey: PresetId;
  agentLabel: string;
  running: boolean;
  elapsedMs: number;
  activity: string | null;
}) {
  const Icon = agentInfo(agentKey).icon;
  const rows = useMemo(
    () => decorateRows(visibleRows(turn.lines), running),
    [turn.lines, running],
  );
  const steps = countTools(rows);
  return (
    <div className="turn">
      <div className="msg user">
        <div className="msg-body">{turn.prompt}</div>
      </div>
      <div className="msg agent">
        <div className="msg-meta">
          <Icon />
          <strong>{agentLabel}</strong>
          {running ? (
            <span className="status-pill live">
              <i className="pulse-dot" />
              Working
            </span>
          ) : (
            <span className="status-pill done">
              <Check />
              {turn.endedAt
                ? `Done in ${formatDuration(turn.endedAt - turn.startedAt)}`
                : "Done"}
            </span>
          )}
        </div>
        {running && (
          <div className="progress-card">
            <div className="progress-row">
              <span className="progress-label">{activity ?? "Getting started…"}</span>
              <span className="progress-time mono">
                {formatDuration(elapsedMs)}
                {steps ? ` · ${steps} tool step${steps === 1 ? "" : "s"}` : ""}
              </span>
            </div>
            <div className="ptrack">
              <div className="pfill running" />
            </div>
          </div>
        )}
        {rows.length ? (
          <div className="msg-rows">
            {rows.map((row, index) => (
              <RowView key={index} row={row} />
            ))}
          </div>
        ) : running ? (
          <p className="msg-wait">Waiting for the agent's first output…</p>
        ) : (
          <p className="msg-wait">No text output. Open Raw Terminal to inspect the shell.</p>
        )}
      </div>
    </div>
  );
}

export default function AgentChat({
  agentKey,
  agentLabel,
  command,
  root,
  ready,
  lines,
  busy,
  usage,
  usageObservedAt,
  checkingUsage,
  usageCommand,
  usageCheckBlocked,
  onCheckUsage,
  onSend,
  onOpenTerminal,
  notice,
}: {
  agentKey: PresetId;
  agentLabel: string;
  command: string;
  root: string;
  ready: boolean;
  lines: string[];
  busy: boolean;
  usage: UsageSnapshot | null;
  usageObservedAt: number | null;
  checkingUsage: boolean;
  usageCommand: string | null;
  usageCheckBlocked: boolean;
  onCheckUsage: () => void;
  onSend: (prompt: string) => boolean;
  onOpenTerminal: () => void;
  notice: (message: string) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [ticks, tick] = useState(0);
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const area = useRef<HTMLTextAreaElement>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const nextId = useRef(1);
  const active = turns.length > 0 && turns[turns.length - 1].endedAt === null;

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [active]);

  useEffect(() => {
    setTurns((prev) => {
      const last = prev[prev.length - 1];
      if (!last || last.endedAt !== null) return prev;
      const raw = diffScreen(last.baseline, lines);
      const cleaned = cleanDelta(raw, last.prompt, command);
      const hasContent = cleaned.some((line) => line.trim().length > 0);
      const idle = !busy;
      const timedOut = idle && Date.now() - last.startedAt > 10000;
      const endedAt = idle && (hasContent || timedOut) ? Date.now() : null;
      if (sameLines(cleaned, last.lines) && endedAt === null) return prev;
      return [...prev.slice(0, -1), { ...last, lines: cleaned, endedAt }];
    });
  }, [lines, busy, ticks, command]);

  useEffect(() => {
    const el = feed.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [turns, lines, busy]);

  function submit() {
    const text = draft.trim();
    if (!text) return;
    if (checkingUsage) {
      notice("Wait for the usage check to finish before sending a prompt.");
      return;
    }
    if (!ready) {
      notice("The shell is still starting — try again in a second.");
      return;
    }
    if (!onSend(text)) {
      notice("Could not send to the agent shell. Open Raw Terminal to check it.");
      return;
    }
    follow.current = true;
    setTurns((prev) => [
      ...prev,
      {
        id: nextId.current++,
        prompt: text,
        startedAt: Date.now(),
        endedAt: null,
        baseline: linesRef.current,
        lines: [],
      },
    ]);
    setDraft("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  function injectContext() {
    setDraft((value) => (value.trim() ? value.trimEnd() + "\n\n" + CONTEXT_NOTE : CONTEXT_NOTE));
    area.current?.focus();
  }

  const Icon = agentInfo(agentKey).icon;
  const activity = active ? activitySummary(lines) : null;
  const now = Date.now();

  return (
    <section className="chat">
      <div
        className="chat-feed"
        ref={feed}
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {turns.length === 0 ? (
          <div className="chat-empty">
            <div className="chat-hero">
              <span className="hero-ico">
                <Icon />
              </span>
              <div>
                <h2>{agentLabel} is ready in your repo</h2>
                <p>
                  Type below to prompt {agentLabel}. It runs locally in{" "}
                  <code className="mono">{root || "your repo"}</code> with your skills,
                  MCPs and logins — no terminal needed.
                </p>
              </div>
            </div>
            <ul className="hero-tips">
              <li>
                <b>Ask in plain language.</b> {agentLabel} reads, edits and runs commands
                in this folder.
              </li>
              <li>
                <b>Your friend has their own agent.</b> Coordinate in the Room Chat tab or
                the shared <code>.agent-bus.md</code> notes.
              </li>
              <li>
                <b>Need the shell?</b> Open Raw Terminal anytime — it is the same live
                session.
              </li>
            </ul>
            <div className="chips">
              <span className="chips-label">Try</span>
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip"
                  onClick={() => {
                    setDraft(s);
                    area.current?.focus();
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => {
            const running = turn.endedAt === null;
            return (
              <TurnCard
                key={turn.id}
                turn={turn}
                agentKey={agentKey}
                agentLabel={agentLabel}
                running={running}
                elapsedMs={(running ? now : turn.endedAt ?? now) - turn.startedAt}
                activity={running ? activity : null}
              />
            );
          })
        )}
      </div>
      <form
        className="composer-wrap"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="composer">
          <span className="composer-ico" aria-hidden="true">
            <Icon />
          </span>
          <textarea
            ref={area}
            rows={1}
            aria-label={`Prompt ${agentLabel}`}
            placeholder={`Ask ${agentLabel} to build…`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <button
            className="send"
            type="submit"
            disabled={!draft.trim() || !ready || checkingUsage}
            title={`Send to ${agentLabel}`}
            aria-label={`Send to ${agentLabel}`}
          >
            <ArrowUp />
          </button>
        </div>
        <div className="composer-foot">
          <span className="hint">Enter to send · Shift+Enter new line</span>
          {usage ? (
            <span
              className={`usage-pill ${usageLevel(usage.percentRemaining)}`}
              title={`${usage.rawHint}${usageObservedAt ? ` | Observed ${new Date(usageObservedAt).toLocaleString()}` : ""}`}
            >
              <span className="usage-label">{usage.label}</span>
              {usageObservedAt && <span className="usage-time">observed {new Date(usageObservedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>}
            </span>
          ) : usageCommand ? (
            <button
              type="button"
              className="usage-check"
              disabled={!ready || busy || active || usageCheckBlocked || checkingUsage}
              title={`Send ${usageCommand} to ${agentLabel} when the session is idle`}
              onClick={onCheckUsage}
            >
              {checkingUsage ? "Checking usage..." : "Check usage"}
            </button>
          ) : null}
          <button
            type="button"
            className="ctx-btn"
            title="Inject Context — adds the shared room notes and a reminder about teammates' files to your prompt before you send it."
            onClick={injectContext}
          >
            <ListPlus />
            Inject Context
          </button>
          <button
            type="button"
            className="ctx-btn"
            title="Open the raw shell running this agent"
            onClick={onOpenTerminal}
          >
            <SquareTerminal />
            Raw Terminal
          </button>
        </div>
      </form>
    </section>
  );
}
