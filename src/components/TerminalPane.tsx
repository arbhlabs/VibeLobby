import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Eraser,
  ListPlus,
  Play,
  Terminal,
} from "lucide-react";
import { openTerminal } from "../lib/terminal";

type Shell = Awaited<ReturnType<typeof openTerminal>>;
const shells = /Win/i.test(navigator.platform)
  ? ["powershell.exe"]
  : /Mac/i.test(navigator.platform)
    ? ["/bin/zsh", "/bin/bash"]
    : ["/bin/bash", "/bin/sh"];

export default function TerminalPane({
  root,
  command,
  presence,
}: {
  root: string;
  command: string;
  presence: (value: "active" | "done" | "idle") => boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [height, resize] = useState(232);
  const [hidden, collapse] = useState(false);
  const [shell, set] = useState<Shell>();
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let stopped = false;
    let instance: Shell | undefined;
    let ended: { dispose(): void } | undefined;
    async function start() {
      for (const file of shells) {
        if (stopped) return;
        try {
          const session = await openTerminal(host.current!, file, root);
          if (stopped) {
            void session.dispose().catch(console.error);
            return;
          }
          instance = session;
          set(session);
          ended = session.pty.onExit(() => {
            ended?.dispose();
            if (!stopped) {
              set(undefined);
              fail("Shell exited.");
              presence("done");
            }
          });
          return;
        } catch (e) {
          if (!stopped && file === shells.at(-1)) fail(String(e));
        }
      }
    }
    const timer = setTimeout(start, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
      ended?.dispose();
      void instance?.dispose().catch(console.error);
    };
  }, [root, attempt, presence]);
  function type(text: string) {
    shell?.pty.write(text);
    shell?.terminal.focus();
    presence("active");
  }
  const clamp = (n: number) =>
    resize(Math.max(130, Math.min(window.innerHeight * 0.6, n)));
  return (
    <section className="dock" style={{ height: hidden ? 42 : height }}>
      {!hidden && (
        <div
          role="separator"
          aria-label="Terminal height"
          aria-orientation="horizontal"
          tabIndex={0}
          className="handle"
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              clamp(window.innerHeight - e.clientY);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp") clamp(height + 20);
            if (e.key === "ArrowDown") clamp(height - 20);
          }}
        />
      )}
      <div className="bar">
        <Terminal />
        Terminal
        <div className="row ml-auto">
          {!hidden && (
            <>
              <button
                disabled={!shell}
                title={command}
                onClick={() => type(command + "\r")}
              >
                <Play />
                Launch Agent
              </button>
              <button
                disabled={!shell}
                title="Insert prompt without submitting"
                onClick={() =>
                  type(
                    "Read .agent-bus.md before every prompt and avoid all files currently locked by other players in VibeLobby.",
                  )
                }
              >
                <ListPlus />
                Inject Context
              </button>
              <button
                disabled={!shell}
                onClick={() => {
                  shell?.terminal.clear();
                  shell?.terminal.focus();
                }}
              >
                <Eraser />
                Clear
              </button>
            </>
          )}
          <button
            className="plain"
            title={hidden ? "Expand terminal" : "Collapse terminal"}
            onClick={() => collapse(!hidden)}
          >
            {hidden ? <ChevronUp /> : <ChevronDown />}
          </button>
        </div>
      </div>
      {!hidden && error && (
        <div className="row p-3 overflow-auto">
          <p role="alert">{error}</p>
          <button
            onClick={() => {
              fail("");
              retry(attempt + 1);
            }}
          >
            Restart shell
          </button>
        </div>
      )}
      <div className="terminal-host" ref={host} hidden={hidden || !!error} />
    </section>
  );
}
