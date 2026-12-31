import { useEffect, useState } from "react";
import { agentInfo } from "../lib/agents";
import {
  FEED_ACTION_LABELS,
  NOTE_FLAG_LABELS,
  classifyNote,
  flagNotes,
  isHelper,
  type NoteFlag,
} from "../lib/teamState";
import type { AgentNote, FileLock, Player, RoomEvent } from "../types/protocol";

export function Connections({ players, self, locks, running }: {
  players: Player[]; self: string; locks: FileLock[]; running: boolean;
}) {
  const helpers = players.filter(p => p.id !== self && isHelper(p));
  const people = players.filter(p => !helpers.includes(p)).sort((a,b) => Number(b.id === self) - Number(a.id === self) ||
    Number(b.status === "active") - Number(a.status === "active") || a.name.localeCompare(b.name));
  return <>{people.map(p => {
    const local = p.id === self;
    const tool = agentInfo(p.agent ?? "custom").label;
    const title = p.name.toLowerCase().includes(tool.toLowerCase()) ? p.name : p.name + " · " + tool;
    const file = [...locks].reverse().find(l => l.playerId === p.id)?.path;
    const state = file ? "Editing " + file : local && running ? "Working on team task"
      : p.status === "active" ? "Reports active" : p.status === "done" ? "Finished"
      : p.status === "away" ? "Away" : local ? "Available" : "No task reported";
    return <span className="connection" key={p.id} title={title + ": " + state}>
      <strong>{local ? "You · " + tool : title}</strong>
      <span className={file || p.status === "active" ? "working" : ""}>{state}</span>
    </span>;
  })}
  {helpers.length > 0 && <span className="connection helpers"
    title="Automatic room bots. They are not people and not your agent.">
    <strong>Background helpers</strong>
    <span>{helpers.map(p => p.name).join(", ")}</span>
  </span>}</>;
}

export function TeamActivity({ notes, events, players, offset, knownPaths }: {
  notes: AgentNote[]; events: RoomEvent[]; players: Player[]; offset: number;
  knownPaths?: Set<string> | null;
}) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refresh(n => n + 1), 5000);
    return () => clearInterval(timer);
  }, []);
  const visible = notes.filter(n => !/^PS [a-z]:\\.*>$/i.test(n.text.trim()));
  const flags = flagNotes(visible, knownPaths);
  const rows: {
    id: string; owner: string; time: number; text: string; action: string; kind: string;
    flags?: NoteFlag[];
  }[] = visible.map(n => {
    const action = classifyNote(n);
    return {
      id: n.id, owner: n.owner, time: n.createdAt, text: n.text,
      action: FEED_ACTION_LABELS[action], kind: action, flags: flags[n.id],
    };
  });
  const names = new Map(players.map(p => [p.id, p.name]));
  for (const e of events) {
    if (e.type === "join") names.set(e.playerId, e.player.name);
    if (e.type !== "file_touch" && e.type !== "git_sync") continue;
    const file = e.type === "file_touch";
    const text = file ? e.path : e.branch + " · " + e.commit;
    const id = e.playerId + ":" + text;
    const previous = rows.findIndex(row => row.id === id);
    if (previous >= 0) rows.splice(previous, 1);
    rows.push({ id, owner: names.get(e.playerId) ?? "Workspace", time: e.timestamp,
      action: file ? "File changed" : "Pushed", kind: file ? "file" : "push", text });
  }
  rows.sort((a,b) => b.time - a.time);
  return <div className="activity-stream" aria-label="Shared agent updates">
    {!rows.length && <p>Waiting for a shared task, file change or agent update.</p>}
    {rows.map(row => {
      const elapsed = Math.max(0, Math.floor((Date.now() + offset - row.time) / 1000));
      const age = elapsed < 10 ? "Just now" : elapsed < 60 ? elapsed + "s ago"
        : elapsed < 3600 ? Math.floor(elapsed / 60) + "m ago"
        : new Date(row.time).toLocaleString();
      return <article key={row.id} className={(elapsed < 15 ? "recent " : "") + "kind-" + row.kind}>
        <header><strong>{row.owner}</strong><span>{row.action}</span>
          {row.flags?.map(flag => <em key={flag} className={"flag flag-" + flag}
            title={flag === "missing-path" ? "This path is not in the project tree"
              : flag === "repeated" ? "The same text already appeared in the feed"
              : "Round number in a loop-like message"}>{NOTE_FLAG_LABELS[flag]}</em>)}
          <time title={new Date(row.time).toLocaleString()}>{age}</time>
        </header>
        <p>{row.text}</p>
      </article>;
    })}
  </div>;
}
