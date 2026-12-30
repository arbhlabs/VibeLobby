/**
 * Puts a prompt into a CLI agent's input box and presses Enter.
 *
 * CLIs read text and Enter that arrive together as one paste, so the prompt
 * would sit in the box unsent. The text goes in first, Enter follows on its own.
 */

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

/** Long enough for a CLI to finish taking in the text. */
export const ENTER_DELAY = 400;

/** What the CLI has switched on in the terminal, and whether it is asking something. */
export type CliState = { marksPaste: boolean; fullScreen: boolean; asking: boolean };

/** True while a CLI that announces itself has the terminal, not the plain shell. */
export function cliUp(cli: CliState) {
  return cli.marksPaste || cli.fullScreen;
}

/** True once a freshly started CLI can take a prompt. */
export function promptReady({ elapsed, quiet, cli }: { elapsed: number; quiet: number; cli: CliState }) {
  if (cli.asking) return false;
  if (elapsed > 15000) return true;
  if (cliUp(cli)) return quiet > 400;
  // Some CLIs never announce themselves, so give them time and a longer pause.
  return elapsed > 5000 && quiet > 800;
}

/** True while the CLI shows a list of choices. Enter would pick one, so no prompt may go in. */
export function waitingForChoice(lines: string[]) {
  const tail = lines.filter((line) => line.trim()).slice(-14);
  return (
    tail.some((line) => /[❯›>]\s*\d+\.\s/.test(line)) &&
    tail.slice(-4).some((line) => /esc to cancel|enter to (confirm|select|submit|continue)/i.test(line))
  );
}

/** Prompts can hold a teammate's words: control keys must never reach the terminal. */
function clean(text: string, marksPaste: boolean) {
  const lines = text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
  return marksPaste ? lines : lines.replace(/\n+/g, " ");
}

export function createPromptTyper(write: (data: string) => void) {
  let waiting: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  function next() {
    const text = waiting.shift();
    if (text === undefined) return;
    write(text);
    timer = setTimeout(() => {
      timer = null;
      write("\r");
      next();
    }, ENTER_DELAY);
  }

  return {
    send(text: string, marksPaste: boolean) {
      const body = clean(text, marksPaste);
      waiting.push(marksPaste ? PASTE_START + body + PASTE_END : body);
      if (timer === null) next();
    },
    /** The session is gone: a late Enter must not land in the next one. */
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      waiting = [];
    },
  };
}
