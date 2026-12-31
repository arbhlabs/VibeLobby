import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Check, ListPlus, SquareTerminal } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import type { PresetId } from "../lib/profiles";
import { agentInfo } from "../lib/agents";
import { useDictation } from "../hooks/useDictation";
import { joinTranscript } from "../lib/voice";
import { replyText } from "../lib/challenges";
import { MicButton, VoiceMenu } from "./VoiceButton";
import {
  activitySummary,
  countTools,
  decorateRows,
  diffScreen,
  formatDuration,
  sameLines,
  visibleRows,
  type Row,
} from "../lib/agentView";

type Turn = {
  id: number;
  prompt: string;
  startedAt: number;
  endedAt: number | null;
  baseline: string[];
  lines: string[];
  /** Set when this turn answers a room challenge; the reply posts when it ends. */
  challengeId?: string;
  /** Set when this turn answers a team prompt; the reply posts when it ends. */
  teamNoteId?: string;
  model?: string;
};

type OpenRouterReply = { model: string; text: string };

const suggestions = [
  "Explain this repo's structure",
  "Find and fix the failing test",
  "Add a README section for contributors",
];

const CONTEXT_NOTE =
  "[VibeLobby context: read .agent-bus.md for the Co-op Brain (shared ideas, decisions and handoff notes) and avoid files currently marked as edited by teammates.]";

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
          {turn.model && <span className="status-pill done">Model: {turn.model}</span>}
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
  onSend,
  onOpenTerminal,
  notice,
  solo = true,
  onInvite,
  prefill,
  onPrefillUsed,
  onTurnStart,
  onTurnEnd,
}: {
  agentKey: PresetId;
  agentLabel: string;
  command: string;
  root: string;
  ready: boolean;
  lines: string[];
  busy: boolean;
  onSend: (prompt: string) => boolean;
  onOpenTerminal: () => void;
  notice: (message: string) => void;
  solo?: boolean;
  onInvite?: () => void;
  prefill?: { id: string; text: string; challengeId?: string; teamNoteId?: string } | null;
  onPrefillUsed?: () => void;
  onTurnStart?: (challengeId: string) => void;
  onTurnEnd?: (turn: { challengeId?: string; teamNoteId?: string; reply: string }) => void;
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
  const pendingNote = useRef<{ challengeId?: string; teamNoteId?: string } | null>(null);
  const reported = useRef(new Set<number>());
  const ollamaAbort = useRef<AbortController | null>(null);
  const active = turns.length > 0 && turns[turns.length - 1].endedAt === null;
  const dictation = useDictation({
    onText: (text) => {
      setDraft((value) => joinTranscript(value, text));
      area.current?.focus();
    },
  });

  // A challenge from the room becomes a ready-to-send prompt for this agent.
  useEffect(() => {
    if (!prefill) return;
    setDraft(prefill.text);
    pendingNote.current = { challengeId: prefill.challengeId, teamNoteId: prefill.teamNoteId };
    area.current?.focus();
    onPrefillUsed?.();
  }, [prefill, onPrefillUsed]);

  // A finished turn that answers a challenge reports its hidden reply once.
  useEffect(() => {
    for (const turn of turns) {
      if ((!turn.challengeId && !turn.teamNoteId) || turn.endedAt === null || reported.current.has(turn.id)) continue;
      reported.current.add(turn.id);
      onTurnEnd?.({
        challengeId: turn.challengeId,
        teamNoteId: turn.teamNoteId,
        reply: replyText(turn.lines, turn.prompt),
      });
    }
  }, [turns, onTurnEnd]);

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
    if (!ready && agentKey !== "ollama" && agentKey !== "openrouter") {
      notice("The shell is still starting. Try again in a second.");
      return;
    }
    const id = nextId.current++;
    const startedAt = Date.now();
    setTurns((prev) => [
      ...prev,
      { id, prompt: text, startedAt, endedAt: null, baseline: linesRef.current, lines: [] },
    ]);
    if (agentKey === "openrouter") {
      setDraft("");
      invoke<OpenRouterReply>("openrouter_turn", { prompt: text, model: "openrouter/free" })
        .then((reply) => setTurns((prev) => prev.map((turn) => turn.id === id ? { ...turn, lines: [reply.text], model: reply.model, endedAt: Date.now() } : turn)))
        .catch((error: unknown) => {
          setTurns((prev) => prev.map((turn) => turn.id === id ? { ...turn, lines: [`OpenRouter error: ${String(error)}`], endedAt: Date.now() } : turn));
          notice("Could not reach OpenRouter. Check OPENROUTER_API_KEY.");
        });
      return;
    }
    if (agentKey === "ollama") {
      ollamaAbort.current?.abort();
      const controller = new AbortController();
      ollamaAbort.current = controller;
      setDraft("");
      fetch("http://127.0.0.1:11434/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "qwen2.5-coder:0.5b", messages: [{ role: "user", content: text }], stream: true }),
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok || !response.body) throw new Error(`Ollama HTTP ${response.status}`);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let model = "";
        let answer = "";
        const append = () => setTurns((prev) => prev.map((turn) => turn.id === id ? { ...turn, lines: [answer], model: model || undefined } : turn));
        while (true) {
          const part = await reader.read();
          buffer += decoder.decode(part.value || new Uint8Array(), { stream: !part.done });
          const rows = buffer.split("\n");
          buffer = rows.pop() || "";
          for (const row of rows) {
            if (!row.trim()) continue;
            const data = JSON.parse(row) as { model?: string; message?: { content?: string } };
            model ||= data.model || "";
            answer += data.message?.content || "";
            append();
          }
          if (part.done) break;
        }
        setTurns((prev) => prev.map((turn) => turn.id === id ? { ...turn, lines: [answer || "(Ollama returned no text)"], model: model || "qwen2.5-coder:0.5b", endedAt: Date.now() } : turn));
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setTurns((prev) => prev.map((turn) => turn.id === id ? { ...turn, lines: [`Ollama error: ${String(error)}`], endedAt: Date.now() } : turn));
        notice("Could not reach local Ollama.");
      });
      return;
    }
    if (!onSend(text)) {
      setTurns((prev) => prev.filter((turn) => turn.id !== id));
      notice("Not sent yet. Your agent is still taking in the last message, so try again in a moment.");
      return;
    }
    follow.current = true;
    const note = pendingNote.current;
    const challengeId = note?.challengeId;
    const teamNoteId = note?.teamNoteId;
    pendingNote.current = null;
    setTurns((prev) => prev.map((turn) => turn.id === id ? { ...turn, challengeId, teamNoteId } : turn));
    setDraft("");
    if (challengeId) onTurnStart?.(challengeId);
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
    <section className={!solo && !turns.length ? "chat chat-inline" : "chat"}>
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
                <h2>Ask {agentLabel}</h2>
                <p>
                  Ask your agent to explore or edit <code className="mono">{root || "your repo"}</code>.
                </p>
              </div>
            </div>
            <div className="chips">
              <span className="chips-label" title="Click one to put it in the message box. Nothing runs until you send it.">Suggestions</span>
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
              {solo && onInvite && (
                <button type="button" className="chip invite-chip" onClick={onInvite}>
                  Invite a friend to this session
                </button>
              )}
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
            placeholder={solo ? `Ask ${agentLabel} to build…` : `Ask only ${agentLabel}…`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <MicButton dictation={dictation} />
          <button
            className="send"
            type="submit"
            disabled={!draft.trim() || !ready}
            title={`Send to ${agentLabel}`}
            aria-label={`Send to ${agentLabel}`}
          >
            <ArrowUp />
          </button>
        </div>
        <div className="composer-foot">
          <span className="hint">Enter to send · Shift+Enter new line</span>
          {(dictation.error || dictation.note) && (
            <span
              className={"voice-note" + (dictation.error ? " error" : "")}
              role={dictation.error ? "alert" : "status"}
            >
              {dictation.error || dictation.note}
            </span>
          )}
          <VoiceMenu dictation={dictation} />
          <button
            type="button"
            className="ctx-btn"
            title="Inject Context adds the Co-op Brain notes and a reminder about teammates' files to your prompt before you send it."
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
