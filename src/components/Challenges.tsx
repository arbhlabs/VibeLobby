import { useEffect, useState, type FormEvent } from "react";
import { Brain, CheckCircle2, MessageCircleQuestion, Send, Swords, Undo2 } from "lucide-react";
import type { Challenge } from "../types/protocol";

function stamp(ms: number) {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** Grow the answer box with its text, so long agent replies read well. */
function answerRows(text: string) {
  const lines = text.split("\n");
  const wrapped = lines.reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 92)), 0);
  return Math.min(10, Math.max(2, wrapped));
}

function ChallengeCard({
  item,
  mine,
  online,
  onAskAgent,
  onAnswer,
  onResolve,
  answering,
  agentLabel,
  onSaveToBrain,
}: {
  item: Challenge;
  mine: boolean;
  online: boolean;
  onAskAgent: (item: Challenge) => void;
  onAnswer: (id: string, answer: string) => void;
  onResolve: (id: string, resolved: boolean) => void;
  answering: boolean;
  agentLabel: string;
  onSaveToBrain?: (item: Challenge) => void;
}) {
  const [answer, setAnswer] = useState(item.answer ?? "");
  useEffect(() => {
    setAnswer(item.answer ?? "");
  }, [item.answer]);
  const dirty = answer.trim() !== (item.answer ?? "").trim();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!online || item.resolved || !dirty || !answer.trim()) return;
    onAnswer(item.id, answer.trim());
  }

  return (
    <article className={"challenge" + (item.resolved ? " resolved" : "")}>
      <header>
        <span className="challenge-avatar" aria-hidden="true">
          {item.author.slice(0, 1).toUpperCase()}
        </span>
        <div>
          <strong>{item.author}</strong>
          <small>
            {stamp(item.createdAt)} · {item.resolved ? "resolved" : mine ? "your challenge" : "open challenge"}
          </small>
        </div>
        {item.resolved && (
          <span className="challenge-state">
            <CheckCircle2 /> Resolved
          </span>
        )}
      </header>
      <p className="challenge-text">{item.text}</p>
      {answering && (
        <div className="challenge-answering" role="status">
          <i className="pulse-dot" />
          {agentLabel} is writing an answer… It posts here when the turn finishes.
        </div>
      )}
      <form className="challenge-answer" onSubmit={submit}>
        <textarea
          aria-label={`Answer to ${item.author}`}
          rows={answerRows(answer)}
          maxLength={4000}
          disabled={!online || item.resolved}
          placeholder={
            item.resolved
              ? "Resolved"
              : item.answer
                ? "Edit the answer…"
                : "Write the answer for the room…"
          }
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
        />
        <button
          type="submit"
          className="primary"
          title="Send answer"
          aria-label="Send answer"
          disabled={!online || item.resolved || !dirty || !answer.trim()}
        >
          <Send />
        </button>
      </form>
      <footer>
        {!mine && !item.resolved && (
          <button
            type="button"
            className="ask-agent"
            disabled={!online || answering}
            title={
              answering
                ? `${agentLabel} is answering this challenge.`
                : "Send this challenge to your AI agent. Its reply posts here as the answer when the turn finishes."
            }
            onClick={() => onAskAgent(item)}
          >
            <Swords />
            {answering ? "Agent answering…" : "Ask my agent"}
          </button>
        )}
        {item.answer?.trim() && onSaveToBrain && (
          <button
            type="button"
            className="save-brain"
            title="Add this question and answer to the Co-op Brain (.agent-bus.md) so every agent keeps the decision."
            onClick={() => onSaveToBrain(item)}
          >
            <Brain />
            Save to Co-op Brain
          </button>
        )}
        <button
          type="button"
          className="plain resolve"
          disabled={!online}
          onClick={() => onResolve(item.id, !item.resolved)}
        >
          {item.resolved ? (
            <>
              <Undo2 /> Reopen
            </>
          ) : (
            <>
              <CheckCircle2 /> Resolve
            </>
          )}
        </button>
      </footer>
    </article>
  );
}

/**
 * Challenges: the teammate view of "why would I use this instead of X?".
 * Anyone can post a challenge, answer one, or send a teammate's challenge to
 * their own AI agent with one click.
 */
export default function Challenges({
  challenges,
  name,
  online,
  onAdd,
  onAnswer,
  onResolve,
  onAskAgent,
  answeringId = null,
  agentLabel = "Your agent",
  onSaveToBrain,
}: {
  challenges: Challenge[];
  name: string;
  online: boolean;
  onAdd: (text: string) => boolean;
  onAnswer: (id: string, answer: string) => void;
  onResolve: (id: string, resolved: boolean) => void;
  onAskAgent: (item: Challenge) => void;
  answeringId?: string | null;
  agentLabel?: string;
  onSaveToBrain?: (item: Challenge) => void;
}) {
  const [text, setText] = useState("");
  const sorted = [...challenges].sort(
    (a, b) => Number(!!a.resolved) - Number(!!b.resolved) || b.createdAt - a.createdAt,
  );
  const open = challenges.filter((c) => !c.resolved).length;

  function post(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    if (onAdd(value)) setText("");
  }

  return (
    <section className="stage challenges">
      <div className="bar room-bar">
        <Swords />
        <span>Challenges</span>
        <small className="room-sub">
          Ask hard questions. Your teammate can send yours straight to their AI agent.
        </small>
        {open > 0 && <span className="challenge-count">{open} open</span>}
      </div>
      <form className="challenge-new" onSubmit={post}>
        <MessageCircleQuestion />
        <input
          aria-label="New challenge"
          maxLength={2000}
          disabled={!online}
          placeholder="Ask a question…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          className="primary"
          title="Post challenge"
          disabled={!online || !text.trim()}
        >
          <Send />
          Post
        </button>
      </form>
      <div className="challenge-feed">
        {sorted.length === 0 ? (
          <div className="feed-empty">
            <p>
              {online
                ? "No challenges yet. Post what you are skeptical about. Your teammate can send it to their AI agent with one click."
                : "Waiting for the relay…"}
            </p>
          </div>
        ) : (
          sorted.map((item) => (
            <ChallengeCard
              key={item.id}
              item={item}
              mine={item.author === name}
              online={online}
              onAskAgent={onAskAgent}
              onAnswer={onAnswer}
              onResolve={onResolve}
              answering={answeringId === item.id}
              agentLabel={agentLabel}
              onSaveToBrain={onSaveToBrain}
            />
          ))
        )}
      </div>
    </section>
  );
}
