import { useEffect, useRef, useState } from "react";
import { Download, History, Monitor, RefreshCw, Send } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { loopback } from "./LobbyScreen";

export type Line = {
  time: string;
  player: string;
  action: string;
  text: string;
};
export default function Stage({
  log,
  count,
  code,
  blind,
  chat,
  online,
  notice,
}: {
  log: Line[];
  count: number;
  code: string;
  blind: boolean;
  chat: (text: string) => boolean;
  online: boolean;
  notice: (message: string) => void;
}) {
  const [preview, show] = useState(false);
  const [url, edit] = useState("http://localhost:5173");
  const [src, load] = useState(url);
  const [revision, reload] = useState(0);
  const [text, compose] = useState("");
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const el = feed.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [count, preview]);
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
    <section className="stage">
      <div className="bar tabs">
        <button aria-pressed={!preview} onClick={() => show(false)}>
          <History />
          Session Timeline
        </button>
        <button aria-pressed={preview} onClick={() => show(true)}>
          <Monitor />
          Live Preview
        </button>
        <button
          className="ml-auto plain"
          title="Export Session Log"
          aria-label="Export Session Log"
          onClick={download}
        >
          <Download />
          <span className="hidden lg:inline">Export Session Log</span>
        </button>
      </div>
      {preview ? (
        blind ? (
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
            <iframe
              title="Local preview"
              className="flex-1 w-full min-h-0"
              key={revision}
              src={src}
              sandbox="allow-scripts allow-forms allow-same-origin"
            />
          </>
        )
      ) : (
        <>
          <div
            className="feed"
            ref={feed}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
          >
            {!count && (
              <p className="p-4">
                {online
                  ? "Waiting for room activity…"
                  : "Waiting for the relay…"}
              </p>
            )}
            {log.slice(-500).map((line, i) => (
              <div className="event" key={Math.max(0, count - 500) + i}>
                <time className="mono">
                  {new Date(line.time).toLocaleTimeString("en-GB")}
                </time>
                <div>
                  <strong>{line.player}</strong> {line.action}{" "}
                  <span className={line.action === "edited" ? "mono" : ""}>
                    {line.text}
                  </span>
                </div>
              </div>
            ))}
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
              aria-label="Chat"
              placeholder={online ? "Message the room…" : "Chat offline"}
              maxLength={4096}
              disabled={!online}
              value={text}
              onChange={(e) => compose(e.target.value)}
            />
            <button
              className="primary"
              disabled={!online || !text.trim()}
              title="Send message"
            >
              <Send />
            </button>
          </form>
        </>
      )}
    </section>
  );
}
