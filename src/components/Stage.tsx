import { useEffect, useRef, useState } from "react";
import { Download, Monitor, RefreshCw, Send, Users } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { loopback } from "./LobbyScreen";
import type { AgentNote } from "../types/protocol";

export type Line = {
  time: string;
  player: string;
  action: string;
  text: string;
};

export function RoomChat({
  log,
  count,
  code,
  chat,
  online,
  notice,
  notes = [],
}: {
  log: Line[];
  count: number;
  code: string;
  chat: (text: string) => boolean;
  online: boolean;
  notice: (message: string) => void;
  notes?: AgentNote[];
}) {
  const [text, compose] = useState("");
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const el = feed.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [count, notes.length]);
  // People and agents in one stream, oldest first.
  const merged = [
    ...log.slice(-500).map((line, i) => ({
      t: new Date(line.time).getTime() || 0,
      key: "e" + i,
      line,
      note: null as AgentNote | null,
    })),
    ...notes.slice(-100).map((note) => ({ t: note.createdAt, key: "n" + note.id, line: null, note })),
  ].sort((a, b) => a.t - b.t);
  async function download() {
    try {
      const file = await save({
        defaultPath: code + "-session.json",
        filters: [{ name: "Session log", extensions: ["json"] }],
      });
      if (file) {
        await writeTextFile(
          file,
          JSON.stringify({ room: code, events: log }, null, 2),
        );
        notice("Session log saved.");
      }
    } catch (e) {
      notice(String(e));
    }
  }
  return (
    <section className="stage room-chat">
      <div className="bar room-bar">
        <Users />
        <span>Room Chat</span>
        <small className="room-sub">
          with teammates · messages go to people, never to your AI agent
        </small>
        <button
          className="plain ml-auto"
          title="Export Session Log"
          aria-label="Export Session Log"
          onClick={download}
        >
          <Download />
          <span className="hidden lg:inline">Export Session Log</span>
        </button>
      </div>
      <div
        className="feed"
        ref={feed}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {!count && !notes.length && (
          <div className="feed-empty">
            <p>
              {online
                ? "No room activity yet. Say hi to your teammate below — your AI agent lives in the Agent Chat tab."
                : "Waiting for the relay…"}
            </p>
          </div>
        )}
        {merged.map((row) =>
          row.note ? (
            <div className={"event agent-note " + row.note.kind} key={row.key}>
              <time className="mono">{new Date(row.t).toLocaleTimeString("en-GB")}</time>
              <div>
                <strong>{row.note.owner}'s agent</strong>
                {row.note.kind === "thought"
                  ? " thinking: "
                  : row.note.kind === "prompt"
                    ? " got a task: "
                    : " replied: "}
                <span className={row.note.kind === "thought" ? "mono" : ""}>{row.note.text}</span>
              </div>
            </div>
          ) : (
            <div
              className={"event" + (row.line!.action === "" ? " chat-line" : "")}
              key={row.key}
            >
              <time className="mono">{new Date(row.t).toLocaleTimeString("en-GB")}</time>
              <div>
                <strong>{row.line!.player}</strong>
                {row.line!.action ? " " + row.line!.action + " " : ": "}
                <span className={row.line!.action === "edited" ? "mono" : ""}>{row.line!.text}</span>
              </div>
            </div>
          ),
        )}
      </div>
      <form
        className="row p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (chat(text)) {
            compose("");
            follow.current = true;
          } else notice("Message not sent. Check the relay.");
        }}
      >
        <input
          aria-label="Message teammates"
          placeholder={online ? "Message teammates (not your AI agent)…" : "Room chat offline"}
          maxLength={4096}
          disabled={!online}
          value={text}
          onChange={(e) => compose(e.target.value)}
        />
        <button
          className="primary"
          disabled={!online || !text.trim()}
          title="Send to teammates"
        >
          <Send />
        </button>
      </form>
    </section>
  );
}

export function PreviewPane({
  blind,
  notice,
}: {
  blind: boolean;
  notice: (message: string) => void;
}) {
  const [url, edit] = useState("http://localhost:5173");
  const [src, load] = useState(url);
  const [revision, reload] = useState(0);
  const [reachable, setReachable] = useState<"checking" | "up" | "down">("checking");
  useEffect(() => {
    if (blind) return;
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    setReachable("checking");
    fetch(src, {
      mode: "no-cors",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(() => active && setReachable("up"))
      .catch(() => active && setReachable("down"));
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [blind, src, revision]);
  return (
    <section className="stage preview-pane">
      <div className="bar room-bar">
        <Monitor />
        <span>Live Preview</span>
        <small className="room-sub">local dev server of your repo</small>
      </div>
      {blind ? (
        <p className="m-auto">Preview hidden by Blind Preview.</p>
      ) : (
        <>
          <form
            className="row p-2"
            onSubmit={(e) => {
              e.preventDefault();
              try {
                const target = new URL(url);
                if (
                  !loopback(target) ||
                  !["http:", "https:"].includes(target.protocol) ||
                  target.username ||
                  target.password ||
                  target.origin === location.origin
                )
                  throw Error();
                load(target.href);
                reload(revision + 1);
              } catch {
                notice(
                  "Use a local HTTP or HTTPS preview server on a separate port.",
                );
              }
            }}
          >
            <input
              aria-label="Preview URL"
              className="mono"
              value={url}
              onChange={(e) => edit(e.target.value)}
            />
            <button title="Load or reload preview">
              <RefreshCw />
              Reload
            </button>
          </form>
          {reachable === "down" ? (
            <div className="m-auto p-6 text-center max-w-md">
              <p>
                Nothing answered at <code className="mono">{src}</code>.
              </p>
              <p className="mt-2 text-sm">
                Start a dev server (for example <code>npm run dev</code>) or paste a URL
                above, then press Reload.
              </p>
            </div>
          ) : (
            <iframe
              title="Local preview"
              className="flex-1 w-full min-h-0"
              key={revision}
              src={src}
              sandbox="allow-scripts allow-forms allow-same-origin"
            />
          )}
        </>
      )}
    </section>
  );
}
