// Small versions of real Claude Code and Freebuff screens.
export const snap = (lines) => ({ lines, solid: lines, alt: true, focus: true });
const line = "─".repeat(60);

export const claude = (rows, { box = "", footer = "  ? for shortcuts" } = {}) =>
  snap([...rows, "", line, `❯ ${box}`, line, footer]);

export const freebuff = (rows, { box = "Enter a coding task or / for commands" } = {}) =>
  snap([
    ...rows, " 7.2K (1%)      ✕ End session",
    `╭${line}╮`, `│  ▍${box}`.padEnd(61) + "│", `╰${line}╯`,
    " /model to change", " ← for history · ? for help",
  ]);

export const trustPrompt = snap([
  line, " Trust this folder?", "", " /tmp/demo", "",
  " ❯ No, exit", "   Yes, I trust this folder", "", " enter to confirm · esc to cancel",
]);
