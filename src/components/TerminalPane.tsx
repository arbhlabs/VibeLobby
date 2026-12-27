import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Eraser, Play, RotateCcw, Terminal } from "lucide-react";
import { openTerminal } from "../lib/terminal";

type Shell = Awaited<ReturnType<typeof openTerminal>>;
export type TerminalHandle = {
  write: (text: string) => void;
  clear: () => void;
  focus: () => void;
};
const shells = /Win/i.test(navigator.platform)
  ? ["powershell.exe"]
  : /Mac/i.test(navigator.platform)
    ? ["/bin/zsh", "/bin/bash"]
    : ["/bin/bash", "/bin/sh"];

const TerminalPane = forwardRef<
  TerminalHandle,
  {
    root: string;
    command: string;
    agentLabel: string;
    title?: string;
    hint?: string;
    showLaunch?: boolean;
    visible: boolean;
    onOutput: (data: string) => void;
    onSize?: (cols: number, rows: number) => void;
    onReady: (ready: boolean) => void;
    onLaunch: () => void;
    onExit: () => void;
  }
>(function TerminalPane(
  { root, command, agentLabel, title = "Raw Terminal", hint, showLaunch = true, visible, onOutput, onSize, onReady, onLaunch, onExit },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const [shell, set] = useState<Shell>();
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  const output = useRef(onOutput);
  output.current = onOutput;
  const size = useRef(onSize);
  size.current = onSize;
  const ready = useRef(onReady);
  ready.current = onReady;
  const exited = useRef(onExit);
  exited.current = onExit;

  useEffect(() => {
    let stopped = false;
    let instance: Shell | undefined;
    let ended: { dispose(): void } | undefined;
    set(undefined);
    fail("");
    ready.current(false);
    async function start() {
      for (const file of shells) {
        if (stopped) return;
        try {
          const session = await openTerminal(
            host.current!,
            file,
            root,
            [],
            (data) => output.current(data),
            (cols, rows) => size.current?.(cols, rows),
          );
          if (stopped) {
            void session.dispose().catch(console.error);
            return;
          }
          instance = session;
          set(session);
          ready.current(true);
          ended = session.pty.onExit(() => {
            ended?.dispose();
            if (!stopped) {
              set(undefined);
              ready.current(false);
              fail("Shell exited.");
              exited.current();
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
      ready.current(false);
      clearTimeout(timer);
      ended?.dispose();
      void instance?.dispose().catch(console.error);
    };
  }, [root, command, attempt]);

  useImperativeHandle(
    ref,
    () => ({
      write: (text: string) => shell?.pty.write(text),
      clear: () => {
        shell?.terminal.clear();
        shell?.terminal.focus();
      },
      focus: () => shell?.terminal.focus(),
    }),
    [shell],
  );

  return (
    <section className="term" hidden={!visible}>
      <div className="bar term-bar">
        <Terminal />
        <span>{title}</span>
        <small className="term-note">
          {hint ?? `The real ${agentLabel} CLI runs here — Agent Chat mirrors this session.`}
        </small>
        <div className="row ml-auto">
          {showLaunch && (
            <button
              className="plain"
              disabled={!shell}
              title={`Launch ${agentLabel} in the shell`}
              onClick={onLaunch}
            >
              <Play />
              Launch
            </button>
          )}
          <button
            className="plain"
            disabled={!shell}
            title="Clear terminal output"
            onClick={() => {
              shell?.terminal.clear();
              shell?.terminal.focus();
            }}
          >
            <Eraser />
            Clear
          </button>
          <button
            className="plain"
            title="Restart the shell"
            onClick={() => {
              fail("");
              retry(attempt + 1);
            }}
          >
            <RotateCcw />
            Restart
          </button>
        </div>
      </div>
      {error && (
        <div className="term-error">
          <p role="alert">{error}</p>
          <button
            onClick={() => {
              fail("");
              retry(attempt + 1);
            }}
          >
            <RotateCcw />
            Restart shell
          </button>
        </div>
      )}
      <div className="terminal-host" ref={host} hidden={!!error} />
    </section>
  );
});

export default TerminalPane;
