import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { Terminal } from "@xterm/xterm";
import { busyMarker, parseUsage, sameLines, usageScreenDelta, type UsageSnapshot } from "../lib/agentView";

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
  const [state, setState] = useState<{ lines: string[]; busy: boolean; usage: UsageSnapshot | null; usageObservedAt: number | null }>({
    lines: [],
    busy: false,
    usage: null,
    usageObservedAt: null,
  });

  useEffect(() => {
    const mirror = new Terminal({ cols: 120, rows: 40, scrollback: 600 });
    terminal.current = mirror;
    const timer = setInterval(() => {
      const lines = readScreen(mirror);
      const busy = Date.now() - lastOutput.current < 1800 || busyMarker(lines);
      setState((prev) => {
        if (prev.busy === busy && sameLines(prev.lines, lines)) return prev;
        const usage = parseUsage(usageScreenDelta(prev.lines, lines), prev.usage);
        return { lines, busy, usage, usageObservedAt: usage !== prev.usage ? Date.now() : prev.usageObservedAt };
      });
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
    setState({ lines: [], busy: false, usage: null, usageObservedAt: null });
  }, []);

  const lastOutputRef: MutableRefObject<number> = lastOutput;
  return { ...state, feed, reset, lastOutput: lastOutputRef };
}
