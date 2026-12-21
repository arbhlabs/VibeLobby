import { invoke } from "@tauri-apps/api/core";
import { attach } from "tauri-pty";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";

// Only a local user action should create a shell. Never pass relay input here.
export async function openTerminal(
  host: HTMLElement,
  file: string,
  cwd: string,
  args: string[] = [],
  onOutput?: (data: string) => void,
) {
  const terminal = new Terminal({
    fontFamily: "Consolas, Menlo, monospace",
    fontSize: 13,
    cursorBlink: true,
    scrollback: 5000,
    theme: { background: "#09090b", foreground: "#e4e4e7", cursor: "#10b981" },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(new WebLinksAddon());
  terminal.open(host);
  fit.fit();
  // The raw terminal tab may be hidden at startup; keep the PTY at a readable
  // width so the chat view can format the agent's output properly.
  if (terminal.cols < 40 || terminal.rows < 10) {
    terminal.resize(120, 34);
  }

  // Await spawn explicitly so a missing executable rejects the caller's promise.
  const pid = await invoke<number>("plugin:pty|spawn", {
    file,
    args,
    cwd,
    cols: terminal.cols,
    rows: terminal.rows,
    env: { TERM: "xterm-256color" },
  }).catch((error: unknown) => {
    terminal.dispose();
    throw error;
  });
  const pty = attach(pid);
  const observer = new ResizeObserver(() => {
    if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit();
  });
  const decoder = new TextDecoder();
  const output = pty.onData((data) => {
    terminal.write(data);
    onOutput?.(decoder.decode(data, { stream: true }));
  });
  const input = terminal.onData((data) => pty.write(data));
  const size = terminal.onResize(({ cols, rows }) => pty.resize(cols, rows));
  let exited = false;
  const exit = pty.onExit(() => {
    exited = true;
    input.dispose();
    size.dispose();
    observer.disconnect();
  });
  observer.observe(host);
  let disposed = false;
  return {
    terminal,
    pid,
    pty,
    async dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      for (const listener of [input, output, size, exit]) listener.dispose();
      terminal.dispose();
      if (!exited) await invoke("plugin:pty|kill", { pid }).catch(() => {});
    },
  };
}
