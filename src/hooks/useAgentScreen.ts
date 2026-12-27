import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { Terminal } from "@xterm/xterm";
import { emptySnapshot, readSnapshot, type Snapshot } from "../lib/agentScreen";
import { busyMarker, sameLines } from "../lib/agentView";

/**
 * A hidden screen mirror of the PTY stream. xterm does the ANSI/alt-screen
 * work, and the chat view reads clean screen snapshots from its buffer.
 */
export function useAgentScreen() {
  const terminal = useRef<Terminal | null>(null);
  const lastOutput = useRef(0);
  const snapshot = useRef<Snapshot>(emptySnapshot);
  const [state, setState] = useState<{ lines: string[]; busy: boolean }>({
    lines: [],
    busy: false,
  });

  useEffect(() => {
    const mirror = new Terminal({ cols: 120, rows: 40, scrollback: 600 });
    terminal.current = mirror;
    const timer = setInterval(() => {
      snapshot.current = readSnapshot(mirror);
      const { lines } = snapshot.current;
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
    snapshot.current = emptySnapshot;
    setState({ lines: [], busy: false });
  }, []);

  // The mirror must match the real terminal, or full-screen agents draw over
  // the wrong rows.
  const resize = useCallback((cols: number, rows: number) => {
    terminal.current?.resize(cols, rows);
  }, []);

  const lastOutputRef: MutableRefObject<number> = lastOutput;
  return {
    lines: state.lines,
    busy: state.busy,
    feed,
    reset,
    resize,
    snapshot,
    lastOutput: lastOutputRef,
  };
}
