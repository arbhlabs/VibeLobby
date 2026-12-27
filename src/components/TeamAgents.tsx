import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bot, ChevronDown, ChevronUp, Forward, Play, Send, TriangleAlert, X } from "lucide-react";
import type { TeamAgentsState } from "../hooks/useTeamAgents";
import { isOpen, MAX_ASK, passOn, type Exchange } from "../lib/agentRelay";
import { agentInfo, icons } from "../lib/agents";
import type { Player } from "../types/protocol";

const SILENT = 10_000;
const plural = (name: string) => name + (/s$/i.test(name) ? "'" : "'s");

function clock(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function Card({
  item,
  me,
  label,
  folder,
  team,
  others,
  online,
  now,
  onStart,
  onOpenTerminal,
}: {
  item: Exchange;
  me: string;
  label: string;
  folder: string;
  team: TeamAgentsState;
  others: Player[];
  online: boolean;
  now: number;
  onStart: () => void;
  onOpenTerminal: () => void;
}) {
  const mine = item.to === me;
  const asker = item.from === me ? "You" : item.fromName;
  const target = mine ? "your agent" : plural(item.toName) + " agent";
  const agent = item.agent || (mine ? label : "Agent");
  const status = team.statusOf(item);
  const run = typeof status === "object" ? status : null;
  const waiting = status === "next" || run?.phase === "queued";

  const worked = item.startedAt ? now - item.startedAt : 0;

  let progress = "";
  let start = false;
  let attention = false;
  if (status === "next") progress = "Next in line for " + label + ".";
  else if (run?.phase === "queued") {
    const why = run.why;
    start = why === "off";
    attention = why !== "hold" && why !== "busy" && why !== "ready";
    progress =
      why === "off"
        ? `${label} is not running. Start it to run this.`
        : why === "blocked"
          ? `${label} is asking you something. Answer it in the terminal first.`
          : why === "draft"
            ? `Send or clear the text you left in ${plural(label)} prompt box first.`
            : why === "unknown"
              ? `Waiting for ${label} to be ready. If this stays, check the terminal.`
              : why === "ready"
                ? `Sending to ${label}…`
                : `Waiting for ${label} to finish your own work.`;
  } else if (run?.phase === "running") {
    attention = run.needsYou;
    progress = run.needsYou
      ? `${label} needs your answer in the terminal.`
      : `${label} is working on it. ${clock(worked)}`;
  } else if (status !== "approve" && isOpen(item)) {
    if (item.state === "running") progress = `${agent} is working on it. ${clock(worked)}`;
    else if (mine) progress = "Sending the answer…";
    else if (item.state === "waiting") progress = `Waiting for ${item.toName} to allow it.`;
    else if (now - item.at > SILENT)
      progress = `No answer from ${plural(item.toName)} app. It may need the new VibeLobby version.`;
    else progress = "Sent.";
  } else if (item.state === "lost")
    progress = `${mine ? item.fromName : item.toName} left or the connection dropped before an answer came back.`;

  const live = item.state === "running" || run?.phase === "running";
  const done = item.state === "done";

  return (
    <article className={"challenge exchange" + (status === "approve" ? " needs-ok" : "")}>
      <header>
        <span className="challenge-avatar">{(asker[0] ?? "?").toUpperCase()}</span>
        <div>
          <strong>
            {asker} asked {target}
          </strong>
          <small>{new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
        </div>
      </header>
      <p className="challenge-text">{item.text}</p>

      {status === "approve" && (
        <div className="exchange-ok">
          <p>
            This runs on this computer in <code>{folder}</code>, with your account and your
            agent's permissions. The answer is shared with the room.
          </p>
          <div className="exchange-actions">
            <button type="button" className="primary" disabled={!online} onClick={() => team.approve(item)}>
              <Play />
              Run once
            </button>
            <button type="button" disabled={!online} onClick={() => team.approve(item, true)}>
              Always allow {item.fromName} until they leave
            </button>
            <button type="button" className="plain" onClick={() => team.decline(item)}>
              Decline
            </button>
          </div>
        </div>
      )}

      {progress && (
        <div className={attention || item.state === "lost" ? "exchange-note amber" : "challenge-answering"}>
          {attention || item.state === "lost" ? <TriangleAlert /> : live && <span className="pulse-dot" />}
          <span>{progress}</span>
        </div>
      )}
      {(start || waiting || attention) && (
        <div className="exchange-actions">
          {start && (
            <button type="button" className="primary" onClick={onStart}>
              <Play />
              Start {label}
            </button>
          )}
          {attention && !start && (
            <button type="button" onClick={onOpenTerminal}>
              Open terminal
            </button>
          )}
          {waiting && (
            <button type="button" className="plain" onClick={() => team.decline(item)}>
              Cancel
            </button>
          )}
        </div>
      )}

      {(done || item.state === "failed" || item.state === "declined") && (
        <div className={"exchange-reply" + (done ? "" : " failed")}>
          <strong>
            {done
              ? `${agent} answered`
              : item.state === "declined"
                ? mine
                  ? "You declined this."
                  : `${item.toName} declined this.`
                : "It did not finish"}
          </strong>
          {item.reply && <p>{item.reply}</p>}
        </div>
      )}
      {done && (
        <footer>
          {!mine && (
            <button
              type="button"
              className="ask-agent"
              disabled={!online}
              title="Ask your agent to review this answer"
              onClick={() => team.ask([me], passOn(item))}
            >
              <Forward />
              Pass to my agent
            </button>
          )}
          {others
            .filter((player) => player.id !== item.to)
            .map((player) => (
              <button
                type="button"
                className="ask-agent"
                key={player.id}
                disabled={!online}
                title={`Ask ${plural(player.name)} agent to review this answer`}
                onClick={() => team.ask([player.id], passOn(item))}
              >
                <Forward />
                Pass to {plural(player.name)} agent
              </button>
            ))}
        </footer>
      )}
    </article>
  );
}

/**
 * Everyone's agents side by side with the local one. A question typed here goes
 * straight to the chosen agents, and the answers come back to the whole room.
 */
export default function TeamAgents({
  team,
  me,
  players,
  label,
  canRun,
  folder,
  online,
  onStart,
  onOpenTerminal,
}: {
  team: TeamAgentsState;
  me: string;
  players: Player[];
  label: string;
  /** False when this app cannot drive the user's own agent. */
  canRun: boolean;
  folder: string;
  online: boolean;
  onStart: () => void;
  onOpenTerminal: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState("");
  const [picked, pick] = useState("");
  const [now, setNow] = useState(Date.now());
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const others = players.filter((player) => player.id !== me);
  const waiting = team.items.filter((item) => team.statusOf(item) === "approve").length;
  const ticking = team.items.some(isOpen);

  // The first teammate is the usual target: your own agent has its own composer.
  const everyone = [...(canRun ? [me] : []), ...others.map((player) => player.id)];
  const target =
    (picked === "all" && everyone.length > 1) || everyone.includes(picked)
      ? picked
      : (others[0]?.id ?? (canRun ? me : ""));

  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  // A request for approval must not stay hidden behind a closed panel.
  useEffect(() => {
    if (waiting) setOpen(true);
  }, [waiting]);

  useEffect(() => {
    const el = feed.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [team.revision, open]);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const value = text.trim();
    if (!value || !target || !online) return;
    if (!team.ask(target === "all" ? everyone : [target], value)) return;
    setText("");
    follow.current = true;
  }

  return (
    <section className={"team-agents" + (open ? "" : " closed")} aria-label="Team agents">
      <button
        type="button"
        className="bar team-head"
        aria-expanded={open}
        aria-label={waiting ? `Team agents, ${waiting} waiting for you` : "Team agents"}
        onClick={() => setOpen(!open)}
      >
        <Bot />
        <span>Team agents</span>
        {waiting > 0 && <i className="count-badge">{waiting}</i>}
        {open ? <ChevronDown className="ml-auto" /> : <ChevronUp className="ml-auto" />}
      </button>
      {open && (
        <>
          <ul className="team-roster">
            {players.map((player) => {
              const Icon = icons[player.agent ?? "custom"];
              const own = player.id === me;
              const busy = own
                ? !!team.running
                : team.items.some((item) => item.to === player.id && item.state === "running");
              return (
                <li key={player.id}>
                  <Icon />
                  <span>
                    <b>{own ? "You" : player.name}</b>{" "}
                    {own ? label : agentInfo(player.agent ?? "custom").label}
                  </span>
                  <small className={busy ? "on" : ""}>{busy ? "answering" : player.status}</small>
                </li>
              );
            })}
          </ul>
          {team.trusted.map((id) => {
            const name = players.find((player) => player.id === id)?.name ?? "Teammate";
            return (
              <div className="team-trust" key={id}>
                <span>Requests from {name} run without asking you.</span>
                <button type="button" className="plain" onClick={() => team.untrust(id)}>
                  <X />
                  Turn off
                </button>
              </div>
            );
          })}
          <div
            className="challenge-feed"
            ref={feed}
            onScroll={(event) => {
              const el = event.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
            }}
          >
            {team.items.length === 0 ? (
              <div className="feed-empty">
                <p>
                  {others.length
                    ? "Ask a teammate's agent here. They approve it, their agent works on it, and the answer comes back to everyone."
                    : "When a teammate joins, their agent shows up here and you can ask it directly."}
                </p>
              </div>
            ) : (
              team.items.map((item) => (
                <Card
                  key={item.key}
                  item={item}
                  me={me}
                  label={label}
                  folder={folder}
                  team={team}
                  others={others}
                  online={online}
                  now={now}
                  onStart={onStart}
                  onOpenTerminal={onOpenTerminal}
                />
              ))
            )}
          </div>
          <form className="team-composer" onSubmit={submit}>
            <div className="team-targets" role="group" aria-label="Which agent to ask">
              {canRun && (
                <button type="button" aria-pressed={target === me} onClick={() => pick(me)}>
                  My agent
                </button>
              )}
              {others.map((player) => (
                <button
                  type="button"
                  key={player.id}
                  aria-pressed={target === player.id}
                  onClick={() => pick(player.id)}
                >
                  {plural(player.name)} agent
                </button>
              ))}
              {everyone.length > 1 && (
                <button type="button" aria-pressed={target === "all"} onClick={() => pick("all")}>
                  {everyone.length > 2 ? "All agents" : "Both agents"}
                </button>
              )}
            </div>
            <div className="challenge-answer">
              <textarea
                aria-label="Ask the team's agents"
                rows={2}
                maxLength={MAX_ASK}
                disabled={!online || !target}
                placeholder={
                  !online
                    ? "Room offline"
                    : target
                      ? "Everyone in the room sees this…"
                      : "Waiting for a teammate…"
                }
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
              <button
                className="primary"
                title="Ask"
                aria-label="Ask"
                disabled={!online || !target || !text.trim()}
              >
                <Send />
              </button>
            </div>
            {!canRun && (
              <small className="team-note">
                {label} can't take shared requests yet. Claude Code and Freebuff can.
              </small>
            )}
          </form>
        </>
      )}
    </section>
  );
}
