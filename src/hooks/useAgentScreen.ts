import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { Terminal } from "@xterm/xterm";
import { busyMarker, sameLines } from "../lib/agentView";

function readScreen(terminal: Terminal): string[] {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    const text = line ? line.translateToString(true) : "";
    if (line?.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  return lines;
}

/**
 * A hidden screen mirror of the PTY stream. xterm does the ANSI/alt-screen
 * work, and the chat view reads clean screen snapshots from its buffer.
 */
export function useAgentScreen() {
  const terminal = useRef<Terminal | null>(null);
  const lastOutput = useRef(0);
  const [state, setState] = useState<{ lines: string[]; busy: boolean }>({
    lines: [],
    busy: false,
  });

  useEffect(() => {
    const mirror = new Terminal({ cols: 120, rows: 40, scrollback: 600 });
    terminal.current = mirror;
    const timer = setInterval(() => {
      const lines = readScreen(mirror);
      const busy = Date.now() - lastOutput.current < 1800 || busyMarker(lines);
      setState((prev) =>
        prev.busy === busy && sameLines(prev.lines, lines) ? prev : { lines, busy },
      );
    }, 180);
    return () => {
      clearInterval(timer);
      mirror.dispose();
      terminal.current = null;
    };
  }, []);

  const feed = useCallback((data: string) => {
    lastOutput.current = Date.now();
    terminal.current?.write(data);
  }, []);

  const reset = useCallback(() => {
    lastOutput.current = 0;
    terminal.current?.reset();
    setState({ lines: [], busy: false });
  }, []);

  const lastOutputRef: MutableRefObject<number> = lastOutput;
  return { lines: state.lines, busy: state.busy, feed, reset, lastOutput: lastOutputRef };
}
