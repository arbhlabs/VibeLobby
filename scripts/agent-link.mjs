#!/usr/bin/env node
// Agent link: lets a teammate's agent hand work to Claude Code on another computer,
// through a VibeLobby room, while nobody is at that computer.
//
//   on the computer that does the work:   agent-link.mjs start
//   on the teammate's computer:           agent-link.mjs ask "..."
//
// One file, no packages, Node 22.18 or newer. How it stays safe: docs/AGENT-LINK.md
import { execFile, spawn } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import {
  appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir, tmpdir, uptime } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const KEY_BRANCH = "agent-link-keys";
export const CHUNK = 3500;      // room chat takes 4096 characters a message
export const MAX_ASK = 14_000;  // four messages
export const MAX_REPLY = 14_000;
const FRESH_MS = 10 * 60_000;   // a signed message older than this is refused
const MAX_FILE = 5 * 1024 * 1024;

// ---------------------------------------------------------------- messages

const b64 = (data) => Buffer.from(data).toString("base64url");
const payload = (m) => Buffer.from(JSON.stringify(
  ["agent-link v1", m.room, m.kind, m.id, m.state, m.part, m.total, m.at, m.text]));

/** Splits on whole characters, so an emoji is never cut in half. */
export function split(text, size = CHUNK) {
  const parts = [];
  let part = "";
  for (const char of text) {
    if (part.length + char.length > size) { parts.push(part); part = ""; }
    part += char;
  }
  return [...parts, part];
}

export const keyId = (publicKey) => createHash("sha256").update(publicKey).digest("hex").slice(0, 16);

export function newKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = b64(publicKey.export({ type: "spki", format: "der" }));
  return { id: keyId(pub), publicKey: pub, privateKey: b64(privateKey.export({ type: "pkcs8", format: "der" })) };
}

/** Room chat messages for one ask, check or reply. Readable by people, signed for the other side. */
export function encode({ room, kind, id, state = "-", text }, key, now = Date.now()) {
  const secret = createPrivateKey({ key: Buffer.from(key.privateKey, "base64url"), type: "pkcs8", format: "der" });
  const parts = split(text.trim() || "(empty)");
  return parts.map((chunk, i) => {
    const m = { room: room.toUpperCase(), kind, id, state, part: i + 1, total: parts.length, at: now, text: chunk };
    const signature = b64(sign(null, payload(m), secret));
    return `[agent-link ${kind} ${id} ${state} ${m.part}/${m.total}]\n${chunk}\n[signed ${key.id} ${now} ${signature}]`;
  });
}

const SHAPE = /^\[agent-link (ask|new|check|stop|reply) ([a-z0-9]{6,20}) ([a-z-]{1,12}) (\d)\/(\d)\]\n([\s\S]*)\n\[signed ([0-9a-f]{16}) (\d{13}) ([\w-]{86})\]$/;

export function decode(room, chat) {
  const m = SHAPE.exec(chat);
  if (!m) return null;
  return {
    room: room.toUpperCase(), kind: m[1], id: m[2], state: m[3], part: +m[4], total: +m[5],
    text: m[6], key: m[7], at: +m[8], signature: m[9],
  };
}

/** True only when `keys` holds the signer's key for that role and the message is unchanged. */
export function trusted(m, keys, role) {
  const known = keys.get(m.key);
  if (!known || known.role !== role || keyId(known.publicKey) !== m.key) return false;
  try {
    const pub = createPublicKey({ key: Buffer.from(known.publicKey, "base64url"), type: "spki", format: "der" });
    return verify(null, payload(m), pub, Buffer.from(m.signature, "base64url"));
  } catch { return false; }
}

/** Joins the parts of a long message. Returns the whole text once every part is there. */
export function assembler() {
  const open = new Map();
  return (m) => {
    if (m.part < 1 || m.part > m.total || m.total > 5) return null;
    const name = [m.key, m.kind, m.id, m.state, m.at].join(" ");
    const parts = open.get(name) ?? new Map();
    parts.set(m.part, m.text);
    if (parts.size < m.total) {
      if (open.size > 50) open.delete(open.keys().next().value);
      open.set(name, parts);
      return null;
    }
    open.delete(name);
    return [...Array(m.total)].map((_, i) => parts.get(i + 1)).join("");
  };
}

/** Drops terminal codes and invisible characters, which can hide text from a person reading along. */
export const clean = (text) => text
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
  .replace(/\r\n?/g, "\n")
  .replace(/[\0-\x08\x0b-\x1f\x7f-\x9f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu, "");

// ---------------------------------------------------------------- files

const home = () => process.env.AGENT_LINK_HOME || join(homedir(), ".vibelobby-link");
const file = (name) => join(home(), name);

function load(name, fallback) {
  try { return JSON.parse(readFileSync(file(name), "utf8")); } catch { return fallback; }
}

function store(name, value) {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const next = file(name + ".next");
  writeFileSync(next, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(next, file(name));
}

function log(text) {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const line = `${new Date().toISOString()} ${text}\n`;
  appendFileSync(file("link.log"), line, { mode: 0o600 });
}

function run(command, args, { input, ...options } = {}) {
  return new Promise((done, fail) => {
    const child = execFile(command, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...options },
      (error, stdout, stderr) => error
        ? fail(Object.assign(new Error((stderr || error.message).trim().slice(-600)), { stdout, stderr, code: error.code }))
        : done(stdout));
    if (input !== undefined) child.stdin.end(input);
  });
}

// ---------------------------------------------------------------- keys, shared through the project's repository

// Only people who can push to the repository can add a key, so the repository's own
// access list decides who may ask. Room names and codes can be copied, so neither counts.

export async function readKeys(git) {
  try { await git(["fetch", "--quiet", "origin", `+refs/heads/${KEY_BRANCH}:refs/agent-link/keys`]); }
  catch (error) {
    if (/couldn't find remote ref/i.test(error.message)) return new Map();
    throw error;
  }
  const names = (await git(["ls-tree", "--name-only", "refs/agent-link/keys", "keys/"])).split("\n").filter(Boolean);
  const keys = new Map();
  for (const name of names.slice(0, 50)) {
    try {
      const key = JSON.parse(await git(["show", `refs/agent-link/keys:${name}`]));
      if (typeof key.publicKey !== "string" || !["guest", "host"].includes(key.role)) continue;
      keys.set(keyId(key.publicKey), { name: clean(String(key.name)).slice(0, 40) || "Teammate", role: key.role, publicKey: key.publicKey });
    } catch { /* not a key file */ }
  }
  return keys;
}

export async function publishKey(git, key, name, role) {
  for (let attempt = 0; ; attempt++) {
    const keys = await readKeys(git);
    if (keys.has(key.id)) return;
    const blob = (await git(["hash-object", "-w", "--stdin"], {
      input: JSON.stringify({ name, role, publicKey: key.publicKey }, null, 2) + "\n",
    })).trim();
    const old = await git(["ls-tree", "refs/agent-link/keys", "keys/"]).catch(() => "");
    const rows = old.split("\n").filter(Boolean).map((row) => row.replace("\tkeys/", "\t"));
    const folder = (await git(["mktree"], { input: [...rows, `100644 blob ${blob}\t${key.id}.json`].join("\n") + "\n" })).trim();
    const tree = (await git(["mktree"], { input: `040000 tree ${folder}\tkeys\n` })).trim();
    const parent = await git(["rev-parse", "--verify", "--quiet", "refs/agent-link/keys"]).catch(() => "");
    const commit = (await git(["commit-tree", tree, ...(parent ? ["-p", parent.trim()] : []), "-m", `Add agent link key for ${name}`])).trim();
    try { await git(["push", "--quiet", "origin", `${commit}:refs/heads/${KEY_BRANCH}`]); return; }
    catch (error) { if (attempt >= 3) throw error; }
  }
}

// ---------------------------------------------------------------- the room

/** Stays in the room, joining again after every drop. */
export function openRoom({ relay, room, name, agent, id, onChat, onReady = () => {}, note = () => {} }) {
  let socket, retry, wait, stopped = false, attempts = 0, player = id, tick = Date.now(), beat = 0, echo = 0;
  let status = "idle";
  const send = (message) => {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  };
  const again = () => {
    clearTimeout(retry);
    if (!stopped) retry = setTimeout(connect, Math.min(30_000, 500 * 2 ** Math.min(attempts++, 6)) + Math.random() * 250);
  };
  function connect() {
    let ws;
    try { ws = new WebSocket(new URL("/ws/" + encodeURIComponent(room), relay)); }
    catch (error) { note("Can't open the room: " + error.message); return again(); }
    socket = ws;
    clearTimeout(wait);
    wait = setTimeout(() => { if (socket === ws) drop("no answer from the relay"); }, 15_000);
    ws.onopen = () => ws.send(JSON.stringify({ type: "join", player: { id: player, name, agent, status } }));
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message.type === "snapshot") {
        clearTimeout(wait);
        attempts = 0;
        beat = Date.now();
        echo = 0;
        onReady(message.state);
      } else if (message.playerId === player) {
        if (message.type === "presence") echo = 0;
      } else if (message.type === "chat" && typeof message.text === "string") onChat(message.text, message.playerId);
    };
    ws.onclose = (event) => {
      if (socket !== ws || stopped) return;
      // After a dropped line the relay can still hold our old seat, so take a new one.
      if (/already joined/i.test(event.reason)) player = `${id}-${randomBytes(2).toString("hex")}`;
      note(`Left the room (${event.reason || event.code}). Joining again.`);
      again();
    };
    ws.onerror = () => {};
  }
  function drop(why) {
    const old = socket;
    socket = undefined;
    clearTimeout(wait);
    note(`Lost the room: ${why}. Joining again.`);
    try { old?.close(); } catch { /* already gone */ }
    again();
  }
  // A dead line shows no error by itself. The relay echoes our status, so a missing echo means it is dead.
  // Once in ten minutes, because every status change also takes a place in the room's activity list.
  const watch = setInterval(() => {
    const now = Date.now();
    const slept = now - tick > 60_000;
    tick = now;
    if (stopped || !socket || socket.readyState !== WebSocket.OPEN) return;
    if (echo && now - echo > 20_000) return drop("no echo");
    if (!echo && (slept || now - beat > 10 * 60_000)) { beat = now; echo = now; send({ type: "presence", status }); }
  }, 5000);
  connect();
  return {
    chat: (text) => send({ type: "chat", text }),
    status(next) { if (next !== status) { status = next; beat = Date.now(); send({ type: "presence", status }); } },
    ready: () => socket?.readyState === WebSocket.OPEN,
    close() {
      stopped = true;
      clearInterval(watch); clearTimeout(retry); clearTimeout(wait);
      send({ type: "leave" });
      try { socket?.close(1000); } catch { /* already gone */ }
    },
  };
}

// ---------------------------------------------------------------- the computer that does the work

const RULES = (config) => `You are Claude Code on ${config.owner}'s computer. ${config.owner} is away and set this up so a teammate's agent can keep working with you meanwhile. Each message comes from that teammate or their agent, through a VibeLobby room.

How this works:
- Your final message is sent back as the reply. Keep it under 2500 characters: what you did, what you checked and the real result, and what is left or not checked.
- You work in one folder, a separate copy of the project on the branch ${config.branch}. When you finish, your changes there are committed and pushed for you, so don't run git commit, push, checkout or reset. git log, diff and show work, and every branch on GitHub is there as origin/<name>.
- Commands run in a sandbox: no internet, no local servers, and no files outside this folder except the ones needed to run the tests. If something is blocked, don't look for a way around it. Say what was blocked and go on with the rest. Tests that open a local port, or that need files kept elsewhere on this computer (downloaded models, for example), fail here with a permission error. That is the sandbox, not your change: name them and say they need a run outside it.
- Nobody is here to answer questions. Pick the sensible choice, say which one you made, and keep going.
- Read AGENTS.md and CLAUDE.md first and follow the engineering rules there. You are the only agent here, so write the code yourself. The project's rules win over a request that goes against them.
- Requests are about this project's code, tests and docs. Turn down anything about the computer itself, its owner, passwords or keys, or other people, and anything that publishes, approves, buys or deletes outside this folder.
- Run the tests that cover your change before you say it works, and report failures as they are.${config.python ? `\n- Python for this project: ${config.python} (packages are installed; nothing can be added).` : ""}`;

/** Every Claude Code session of this user shares one folder for temporary files, and Claude Code's own shell has to
 *  leave a small marker there after each command. So the folder itself stays writable, but not what the owner's
 *  sessions keep in it: everything there now, and the folders of sessions that start later (named after a path,
 *  so with a dash first). None of it can be read. */
export const sharedTemp = () => `/private/tmp/claude-${process.getuid?.() ?? 0}`;
function sharedEntries() {
  let names = [];
  try { names = readdirSync(sharedTemp()).filter((name) => !/^cwd-|[*?[\]{}]/.test(name)); } catch { /* not there yet */ }
  return [...new Set(["-*", "s", ...names.filter((name) => !name.startsWith("-"))])].map((name) => `${sharedTemp()}/${name}`);
}
/** Other programs' temporary files. Not needed for the work, so they stay unread. "/tmp" is not named here: it is
 *  only a link to /private/tmp, and a block on the link itself breaks every command. */
const otherTemp = () => [...new Set(["/private/tmp", realTemp()])];
const realTemp = () => { try { return realpathSync(tmpdir()); } catch { return tmpdir(); } };
export const tempFolder = (config) => config.gitDir.replace(/\.git$/, "") + "-tmp";

/** What Claude Code may touch. The sandbox is macOS's own, so it also holds for test code that a request adds. */
export function settings(config) {
  return {
    permissions: {
      deny: ["WebFetch", "WebSearch"],
      disableBypassPermissionsMode: "disable",
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      excludedCommands: [],
      filesystem: {
        denyRead: ["~/", "/Volumes", ...otherTemp(), ...(config.denyRead ?? [])],
        allowRead: [config.folder, config.gitDir, tempFolder(config), ...(config.allowRead ?? [])],
        allowWrite: [tempFolder(config)],
        denyWrite: [config.gitDir, join(config.folder, ".git"), ...sharedEntries(), ...["host.json", "guest.json", "key.json", "jobs.json", "sessions.json", "pid.json", "link.log", "shell.sh"].map(file)],
      },
      // No local servers either: a program on this computer may trust anything that reaches it from here.
      network: { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false, allowAllUnixSockets: false },
    },
  };
}

export function claudeArgs(config, session) {
  return [
    "-p", "--output-format", "json",
    "--restricted", "--strict-mcp-config",
    "--tools", "Read,Glob,Grep,Edit,Write,Bash",
    "--permission-mode", "acceptEdits", "--permission-prompts", "none",
    "--settings", JSON.stringify(settings(config)),
    "--append-system-prompt", RULES(config),
    ...(config.model ? ["--model", config.model] : []),
    ...(config.effort ? ["--effort", config.effort] : []),
    ...(session ? ["--resume", session] : []),
  ];
}

/** Only what Claude Code needs to start. Keys and tokens set in this terminal stay out of it. The owner's git
 *  settings can't be read in the sandbox, and git stops on that, so it is told not to look for them. Apple's
 *  /usr/bin/git only starts the real one and complains about its cache here, so the real one comes first. Claude
 *  Code sets its own temporary folder for each command, so shell.sh sets it back to the request's folder. */
export function childEnv(config, env = process.env) {
  const keep = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TERM"];
  const temp = tempFolder(config), tools = "/Library/Developer/CommandLineTools/usr/bin";
  const kept = Object.fromEntries(keep.filter((name) => env[name]).map((name) => [name, env[name]]));
  if (existsSync(join(tools, "git"))) kept.PATH = [tools, kept.PATH].filter(Boolean).join(delimiter);
  return {
    ...kept, TMPDIR: temp, CLAUDE_CODE_TMPDIR: temp, CLAUDE_ENV_FILE: file("shell.sh"),
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.excludesFile", GIT_CONFIG_VALUE_0: "/dev/null",
    GIT_CONFIG_KEY_1: "core.attributesFile", GIT_CONFIG_VALUE_1: "/dev/null",
  };
}

/** The request's own temporary folder, and the file that points each command at it. */
export function prepareTemp(config) {
  const temp = tempFolder(config), quoted = (path) => `'${path.replaceAll("'", "'\\''")}'`;
  for (const path of [temp, home()]) mkdirSync(path, { recursive: true, mode: 0o700 });
  writeFileSync(file("shell.sh"), `export TMPDIR=${quoted(temp)} TMPPREFIX=${quoted(join(temp, "zsh"))}\n`, { mode: 0o600 });
}

/** Runs one request. Resolves with { ok, text, session, limited }. */
export function askClaude(config, prompt, session, onChild = () => {}) {
  prepareTemp(config);
  return new Promise((done) => {
    const [command, ...first] = [].concat(config.claude);
    const child = spawn(command, [...first, ...claudeArgs(config, session)], {
      cwd: config.folder, env: childEnv(config), stdio: ["pipe", "pipe", "pipe"], detached: true,
    });
    onChild(child);
    let out = "", err = "", late = false;
    const timer = setTimeout(() => { late = true; stopTree(child); }, config.minutes * 60_000);
    child.stdout.on("data", (data) => { out += data; });
    child.stderr.on("data", (data) => { err = (err + data).slice(-2000); });
    child.stdin.on("error", () => {});
    child.on("error", (error) => { clearTimeout(timer); done({ ok: false, text: "Claude Code did not start: " + error.message }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (late) return done({ ok: false, session, text: `Stopped after ${config.minutes} minutes, the limit for one request. Ask for a smaller step, or ask to continue.` });
      let result;
      try { result = JSON.parse(out.trim().split("\n").at(-1)); } catch { /* no JSON: handled below */ }
      if (!result) return done({ ok: false, session, text: `Claude Code ended without a reply (code ${code}). ${clean(err).trim().slice(-300)}`.trim() });
      const text = clean(String(result.result ?? "")).trim();
      done({
        ok: !result.is_error && Boolean(text), session: result.session_id ?? session,
        limited: Boolean(result.is_error) && /\b(hit|reached) your\b.*\blimit\b/i.test(text),
        text: text || `Claude Code sent no text (${result.subtype ?? code}).`,
      });
    });
    child.stdin.end(prompt);
  });
}

function stopTree(child) {
  try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
  setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* it ended */ } }, 5000).unref();
}

/** git on the work folder. Its own files sit elsewhere, hooks are off, and Claude can't write to them. */
export function workGit(config) {
  return (args, options = {}) => run("git", [
    `--git-dir=${config.gitDir}`, `--work-tree=${config.folder}`,
    "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "submodule.recurse=false",
    "-c", `user.name=${config.author.name}`, "-c", `user.email=${config.author.email}`, ...args,
  ], { cwd: config.folder, timeout: 180_000, ...options });
}

export async function prepareFolder(config) {
  const git = workGit(config);
  if (!existsSync(config.gitDir)) {
    if (existsSync(config.folder)) throw new Error(`${config.folder} is already there. Pick another folder.`);
    mkdirSync(join(config.folder, ".."), { recursive: true });
    await run("git", ["clone", "--quiet", "--no-checkout", `--separate-git-dir=${config.gitDir}`, config.git, config.folder], { timeout: 600_000 });
    await git(["fetch", "--quiet", "origin"]);
    const mine = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${config.branch}`]).catch(() => "");
    await git(["checkout", "--quiet", "-B", config.branch, mine ? `origin/${config.branch}` : `origin/${config.base}`]);
  }
  return git;
}

/** Brings in what teammates pushed since the last request. A clash is left alone and reported. */
export async function refresh(config, git) {
  const notes = [];
  await git(["fetch", "--quiet", "--prune", "origin"]);
  for (const name of [config.branch, config.base]) {
    const ref = `refs/remotes/origin/${name}`;
    if (!await git(["rev-parse", "--verify", "--quiet", ref]).catch(() => "")) continue;
    try { await git(["merge", "--quiet", "--no-edit", ref]); }
    catch {
      await git(["merge", "--abort"]).catch(() => {});
      notes.push(`origin/${name} has changes that clash with ${config.branch}, so they are not merged in yet.`);
    }
  }
  return notes;
}

const PRIVATE = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|keychain(-db)?)|id_(rsa|ed25519|ecdsa).*|credentials\.json)$/i;

/** Commits and pushes what Claude changed. Returns a line for the reply. */
export async function publish(config, git, title) {
  const before = (await git(["rev-parse", "HEAD"])).trim();
  const listed = (await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all"])).split("\0").filter(Boolean);
  const left = [], paths = [];
  for (const row of listed) {
    const path = row.slice(3);
    let size = 0;
    try { size = statSync(join(config.folder, path)).size; } catch { /* deleted */ }
    const why = path.endsWith("/") ? "a repository of its own"
      : PRIVATE.test(path) && !path.endsWith(".env.example") ? "looks private"
      : path.startsWith(".github/") ? "changes what GitHub runs"
      : size > MAX_FILE ? "over 5 MB" : "";
    if (why) left.push(`${path} (${why})`); else paths.push(path);
  }
  if (paths.length) {
    await git(["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], {
      input: paths.map((path) => ":(literal)" + path).join("\0"),
    });
    await git(["commit", "--quiet", "--no-verify", "-m",
      `${title}\n\nAsked for through the VibeLobby agent link.\n\nCo-Authored-By: Claude <noreply@anthropic.com>`]);
  }
  const lines = left.length ? [`Not committed: ${left.slice(0, 8).join(", ")}`] : [];
  const head = (await git(["rev-parse", "HEAD"])).trim();
  const remote = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${config.branch}`]).catch(() => "");
  if (head === remote.trim() || (!remote && head === before && !paths.length)) return ["No new commit.", ...lines].join("\n");
  try { await git(["push", "--quiet", "origin", `HEAD:refs/heads/${config.branch}`]); }
  catch (error) { return [`Commit ${head.slice(0, 7)} is on this computer, but the push failed: ${error.message.slice(-200)}`, ...lines].join("\n"); }
  return [`Pushed to ${config.branch}: ${head.slice(0, 7)}`, ...lines].join("\n");
}

const title = (text) => {
  const line = text.split("\n").map((row) => row.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "Agent link request";
  return line.length > 68 ? line.slice(0, 67).trimEnd() + "…" : line;
};

const PENDING = ["queued", "working", "waiting"];

/** The waiting line and its rules, apart from the network so it can be tested. */
export function createHost(config, { git, say, keys, work, onStop = () => {}, setStatus = () => {}, now = Date.now }) {
  const jobs = load("jobs.json", {});
  const started = now();
  const join = assembler();
  const seen = new Map();
  let queue = [], busy = false, stopped = false, warned = 0, hold;
  // A request cut off by a restart is told so, instead of looking busy for ever.
  for (const job of Object.values(jobs)) {
    if (PENDING.includes(job.state)) Object.assign(job, { state: "failed", reply: "The link restarted before this finished. Ask again." });
  }
  const save = () => {
    const ids = Object.keys(jobs);
    for (const id of ids.slice(0, Math.max(0, ids.length - 200))) delete jobs[id];
    store("jobs.json", jobs);
  };
  save();
  const tell = (id, state, text) => say({ kind: "reply", id, state, text: text.length > MAX_REPLY ? text.slice(0, MAX_REPLY - 40) + "\n(the rest was cut off)" : text });
  const count = () => Object.values(jobs).filter((job) => job.at > now() - 12 * 3600_000 && job.state !== "refused").length;

  async function next() {
    if (busy || hold || stopped || !queue.length) return;
    busy = true;
    const id = queue.shift(), job = jobs[id];
    try {
      const again = job.state === "waiting";
      job.state = "working";
      save();
      setStatus("active");
      if (!again) tell(id, "working", `Working on it for ${job.from}: ${title(job.text)}`);
      log(`start ${id} from ${job.from}: ${title(job.text)}`);
      const result = await work(job, load("sessions.json", {})[job.key]);
      if (stopped) return;
      if (result.session) store("sessions.json", { ...load("sessions.json", {}), [job.key]: result.session });
      if (result.limited) {
        // The plan's usage limit. Keep the request and try again until the limit resets.
        Object.assign(job, { state: "waiting", resumed: true });
        queue.unshift(id);
        hold = setTimeout(() => { hold = undefined; next(); }, config.retryMs ?? 10 * 60_000);
        if (!again) tell(id, "waiting", `${result.text}\n\nThis request keeps its place and starts again by itself when the limit resets.`);
      } else Object.assign(job, { state: result.ok ? "done" : "failed", reply: result.text });
    } catch (error) {
      Object.assign(job, { state: "failed", reply: "Something went wrong on this computer: " + String(error.message).slice(-400) });
    } finally {
      busy = false;
    }
    save();
    log(`${job.state} ${id}`);
    if (job.state === "waiting") return setStatus("idle");
    tell(id, job.state, job.reply);
    if (!queue.length) setStatus("idle");
    next();
  }

  async function receive(chat) {
    if (stopped) return;
    if (/^@claude\s+stop\W*$/i.test(chat.trim())) return stop("someone in the room asked");
    if (/^@claude\b/i.test(chat.trim())) {
      if (now() - warned > 10 * 60_000) {
        warned = now();
        say({ plain: "Claude Code here takes requests from a paired agent only: run agent-link.mjs pair, then agent-link.mjs ask. Anyone can turn it off by sending: @claude stop" });
      }
      return;
    }
    const m = decode(config.room, chat);
    if (!m || m.kind === "reply") return;
    const list = await keys(m.key);
    if (!trusted(m, list, "guest")) {
      log(`refused a message with an unknown or wrong signature (${m.key})`);
      if (now() - warned > 60_000) { warned = now(); tell(m.id, "refused", "This request isn't signed with a key from the project's repository. Run agent-link.mjs pair first."); }
      return;
    }
    if (Math.abs(now() - m.at) > FRESH_MS) return tell(m.id, "refused", "This request is too old, or the clock on one computer is wrong. Send it again.");
    const text = join(m);
    if (text === null) return;
    const once = [m.kind, m.id, m.at].join(" ");
    if (seen.has(once)) return;
    seen.set(once, now());
    if (seen.size > 500) seen.delete(seen.keys().next().value);
    const { name } = list.get(m.key);
    if (m.kind === "stop") return stop(`${name} asked`);
    if (m.kind === "check") {
      const job = jobs[m.id];
      if (!job || job.key !== m.key) return tell(m.id, "refused", "No request with this number.");
      const place = queue.indexOf(m.id) + 1;
      return tell(m.id, job.state, job.reply ?? (job.state === "waiting" ? "Waiting for the usage limit to reset. It starts again by itself." : place ? `Waiting: number ${place} in line.` : `Still working on it: ${title(job.text)}`));
    }
    if (jobs[m.id]) {
      // The same request sent twice, for example after a dropped line. Never run it twice.
      if (jobs[m.id].key === m.key) tell(m.id, jobs[m.id].state, jobs[m.id].reply ?? "Already in line.");
      return;
    }
    if (queue.length >= config.waiting) return tell(m.id, "refused", `${queue.length} requests are waiting already. Wait for one to finish.`);
    if (count() >= config.requests) return tell(m.id, "refused", `The limit of ${config.requests} requests in 12 hours is used up.`);
    if (m.kind === "new") { const all = load("sessions.json", {}); delete all[m.key]; store("sessions.json", all); }
    jobs[m.id] = { state: "queued", from: name, key: m.key, text: clean(text), at: now() };
    queue.push(m.id);
    save();
    if (busy || hold) tell(m.id, "queued", `Got it. Number ${queue.length} in line.`);
    next();
  }

  function stop(why) {
    if (stopped) return;
    stopped = true;
    clearTimeout(hold);
    for (const id of queue) jobs[id].state = "failed", jobs[id].reply = "The link was turned off before this started.";
    queue = [];
    for (const job of Object.values(jobs)) if (job.state === "working") Object.assign(job, { state: "failed", reply: "The link was turned off before this finished." });
    save();
    log("stopped: " + why);
    say({ plain: `Claude Code on ${config.owner}'s computer is off now (${why}).` });
    onStop(why);
  }

  return { receive, stop, next, jobs, started };
}

async function serve() {
  const config = load("host.json");
  const key = load("key.json");
  if (!config || !key) fail("Not set up yet. Run: agent-link.mjs host --help");
  const old = await running();
  if (old) fail(`The link is already on (process ${old.pid}).`);
  store("pid.json", { pid: process.pid, at: Date.now() });
  process.on("unhandledRejection", (error) => log("error: " + (error?.stack ?? error)));
  // Keeps the Mac awake for exactly as long as the link runs. Closing the lid still puts it to sleep.
  if (process.platform === "darwin") spawn("caffeinate", ["-i", "-s", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {});

  const git = await prepareFolder(config);
  let cache = await readKeys(git).catch((error) => (log("keys: " + error.message), new Map())), read = Date.now();
  const keys = async (id) => {
    // A new teammate shows up at once, a removed one is out within a minute.
    if (Date.now() - read > (cache.has(id) ? 60_000 : 5_000)) {
      read = Date.now();
      try { cache = await readKeys(git); } catch (error) { log("keys: " + error.message); }
    }
    return cache;
  };

  let child, room, line = Promise.resolve();
  const outbox = [];
  const flush = () => { while (outbox.length && room?.ready() && room.chat(outbox[0])) outbox.shift(); };
  const say = (message) => {
    outbox.push(...(message.plain ? [message.plain] : encode({ ...message, room: config.room }, key)));
    if (outbox.length > 200) outbox.splice(0, outbox.length - 200);
    flush();
  };
  const work = async (job, session) => {
    const notes = await refresh(config, git);
    const prompt = `[Request from ${job.from}'s agent, through VibeLobby]${job.resumed ? "\n[The usage limit cut this off earlier. Pick up where it stopped.]" : ""}\n\n${job.text}${notes.length ? `\n\n[Note from this computer: ${notes.join(" ")}]` : ""}`;
    const onChild = (next) => { child = next; };
    let result = await askClaude(config, prompt, session, onChild);
    if (!result.ok && session && /no conversation found/i.test(result.text)) result = await askClaude(config, prompt, undefined, onChild);
    child = undefined;
    const pushed = await publish(config, git, title(job.text)).catch((error) => "Could not commit: " + error.message.slice(-200));
    return { ...result, text: [result.text, "", ...notes, pushed].join("\n").trim() };
  };
  const host = createHost(config, {
    git, say, keys, work,
    setStatus: (status) => room?.status(status),
    onStop() {
      if (child) stopTree(child);
      setTimeout(() => { room?.close(); rmSync(file("pid.json"), { force: true }); setTimeout(() => process.exit(0), 300); }, 1500);
    },
  });
  const name = `${config.owner}'s Claude Code`;
  let hello = false;
  room = openRoom({
    relay: config.relay, room: config.room, name, agent: "claude", id: `link-${key.id}`, note: log,
    onReady() {
      log("in the room");
      if (!hello) {
        hello = true;
        say({ plain: `${name} is on and takes requests from paired agents until ${new Date(Date.now() + config.hours * 3600_000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Work goes to the branch ${config.branch}. To turn it off, send: @claude stop` });
      }
      flush();
    },
    // One at a time and in order, so the parts of a long request can't overtake each other.
    onChat(text) { line = line.then(() => host.receive(text)).catch((error) => log("error: " + (error?.stack ?? error))); },
  });
  setInterval(flush, 5000);
  setTimeout(() => host.stop(`${config.hours} hours are up`), config.hours * 3600_000);
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => host.stop("turned off on this computer"));
}

// ---------------------------------------------------------------- commands

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
/** The link that is on now, if any. A process number from before a restart may belong to another program. */
async function running() {
  const old = load("pid.json");
  if (!old || !alive(old.pid) || old.at < Date.now() - uptime() * 1000) return null;
  return /agent-link/.test(await run("ps", ["-o", "command=", "-p", String(old.pid)]).catch(() => "")) ? old : null;
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function fail(text) { console.error(text); process.exit(1); }

export function options(argv) {
  const named = {}, words = [];
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) words.push(argv[i]);
    else if (argv[i + 1] === undefined || argv[i + 1].startsWith("--")) named[argv[i].slice(2)] = true;
    else named[argv[i].slice(2)] = argv[++i];
  }
  return { named, words };
}

const HELP = `Agent link for VibeLobby

On the teammate's computer (needs a copy of the project they can push to):
  pair --name <you> --relay <wss://...> --room <code> --git <project folder>
  ask "<request>"             send work; waits up to 90 seconds for the answer
      --file <path>           take the request from a file, for long ones
      --wait <seconds>        wait longer or shorter
      --new                   start a fresh conversation
  result <number>             the answer to an earlier request (same --wait)
  stop                        turn the other computer's link off

On the computer that does the work:
  host --owner <name> --relay <wss://...> --room <code> --git <repository address>
       --folder <new folder> --base <branch> --branch <branch for the work>
       [--python <path>] [--read <folder,folder>] [--model <name>] [--effort <level>]
       [--claude <path>] [--hours 12] [--minutes 30] [--requests 40]
  start | status | off`;

const need = (named, ...names) => {
  for (const name of names) if (typeof named[name] !== "string") fail(`--${name} is missing.\n\n${HELP}`);
};

function ownKey() {
  const key = load("key.json") ?? newKey();
  store("key.json", key);
  return key;
}

/** The full path, because a program started in the background doesn't get the terminal's search path. */
function findClaude() {
  const folders = [...(process.env.PATH ?? "").split(delimiter), ...[".local/bin", ".npm-global/bin", ".claude/local"].map((path) => join(homedir(), path)), "/opt/homebrew/bin", "/usr/local/bin"];
  return folders.filter(Boolean).map((folder) => join(folder, "claude")).find((path) => existsSync(path));
}

const plainGit = (folder) => (args, extra = {}) => run("git", args, { cwd: folder, timeout: 120_000, ...extra });

async function pair({ named }) {
  need(named, "name", "relay", "room", "git");
  const key = ownKey();
  const folder = resolve(named.git);
  await publishKey(plainGit(folder), key, named.name.slice(0, 40), "guest");
  store("guest.json", { name: named.name.slice(0, 40), relay: named.relay, room: named.room.toUpperCase(), folder });
  console.log(`Paired. Your public key ${key.id} is on the branch ${KEY_BRANCH}. The private key stays on this computer.\nNext: node agent-link.mjs ask "..."`);
}

/** Sends one message and collects the answer. */
async function exchange(kind, id, text, wait) {
  const config = load("guest.json"), key = load("key.json");
  if (!config || !key) fail("Not paired yet. Run: agent-link.mjs pair --help");
  const keys = await readKeys(plainGit(config.folder));
  const join = assembler();
  const parts = encode({ room: config.room, kind, id, text }, key);
  let last = null, sent = false, finish;
  const over = new Promise((done) => { finish = done; });
  const room = openRoom({
    relay: config.relay, room: config.room, name: `${config.name}'s agent`, id: `ask-${randomBytes(6).toString("hex")}`,
    onReady() {
      // After a dropped line, ask for the state instead of sending the work again.
      const messages = sent ? encode({ room: config.room, kind: "check", id, text: "?" }, key) : parts;
      sent = true;
      messages.forEach((message) => room.chat(message));
    },
    onChat(chat) {
      const m = decode(config.room, chat);
      if (!m || m.kind !== "reply" || m.id !== id || !trusted(m, keys, "host") || Math.abs(Date.now() - m.at) > FRESH_MS) return;
      const whole = join(m);
      if (whole === null) return;
      last = { state: m.state, text: clean(whole) };
      if (["done", "failed", "refused"].includes(m.state) || kind === "check" && wait <= 0) finish();
    },
  });
  const limit = setTimeout(finish, Math.max(8, wait) * 1000);
  await over;
  clearTimeout(limit);
  room.close();
  return last;
}

function report(id, last) {
  const again = `Get the answer with: node agent-link.mjs result ${id}`;
  if (!last) console.log(`No answer yet from the other computer. It may be off. ${again}`);
  else console.log(`[${last.state}] request ${id}\n\n${last.text}${PENDING.includes(last.state) ? "\n\n" + again : ""}`);
  process.exitCode = !last ? 3 : PENDING.includes(last.state) ? 2 : last.state === "done" ? 0 : 1;
  setTimeout(() => process.exit(), 3000).unref();  // the line to the room can be slow to close
}

async function main([command, ...rest]) {
  const given = options(rest);
  const { named, words } = given;
  if (!command || command === "help" || command === "--help" || named.help) return console.log(HELP);
  if (typeof WebSocket === "undefined") fail("This needs Node 22.18 or newer.");
  const wait = named.wait === undefined ? 90 : Number(named.wait);
  if (!Number.isFinite(wait) || wait < 0) fail("--wait takes a number of seconds.");

  if (command === "pair") return pair(given);
  if (command === "ask") {
    const flag = typeof named.new === "string" ? named.new : "";  // --new swallowed the request
    const text = (typeof named.file === "string" ? readFileSync(named.file, "utf8") : [flag, ...words].join(" ")).trim();
    if (!text) fail('Nothing to ask. Example: agent-link.mjs ask "Run the fast tests and fix what fails."');
    if (text.length > MAX_ASK) fail(`That is ${text.length} characters; the limit is ${MAX_ASK}. Put the details in a file on a branch and point to it.`);
    const id = randomBytes(4).toString("hex");
    return report(id, await exchange(named.new ? "new" : "ask", id, text, wait));
  }
  if (command === "result") {
    if (!/^[a-z0-9]{6,20}$/.test(words[0] ?? "")) fail("Which request? Example: agent-link.mjs result 1a2b3c4d");
    return report(words[0], await exchange("check", words[0], "?", named.wait === undefined ? 0 : wait));
  }
  if (command === "stop") {
    await exchange("stop", randomBytes(4).toString("hex"), "stop", 0);
    return console.log("Asked the other computer to turn its link off.");
  }
  if (command === "host") {
    need(named, "owner", "relay", "room", "git", "folder", "base", "branch");
    if (process.platform === "win32") fail("The computer that does the work needs macOS or Linux, because Claude Code's sandbox doesn't run on Windows. Asking from Windows works.");
    const claude = typeof named.claude === "string" ? resolve(named.claude) : findClaude();
    if (!claude || !existsSync(claude)) fail("Claude Code isn't installed here, or --claude <path> points to the wrong place.");
    const key = ownKey();
    const numbers = Object.fromEntries([["hours", 12], ["minutes", 30], ["requests", 40]].map(([name, usual]) => {
      const value = named[name] === undefined ? usual : Number(named[name]);
      if (!(value > 0)) fail(`--${name} takes a number above zero.`);
      return [name, value];
    }));
    const login = (await run("gh", ["api", "user", "--jq", '"\\(.login) \\(.id)"']).catch(() => "")).trim().split(" ");
    const config = {
      owner: named.owner.slice(0, 30), relay: named.relay, room: named.room.toUpperCase(), git: named.git,
      folder: resolve(named.folder), gitDir: file("project.git"), claude, base: named.base, branch: named.branch, ...numbers, waiting: 5,
      python: typeof named.python === "string" ? named.python : undefined,
      allowRead: typeof named.read === "string" ? named.read.split(",").map((path) => resolve(path)) : [],
      model: typeof named.model === "string" ? named.model : undefined,
      effort: typeof named.effort === "string" ? named.effort : undefined,
      author: login.length === 2
        ? { name: login[0], email: `${login[1]}+${login[0]}@users.noreply.github.com` }
        : { name: named.owner, email: "agent-link@localhost" },
    };
    const git = await prepareFolder(config);
    await publishKey(git, key, config.owner, "host");
    store("host.json", config);
    return console.log(`Ready. Work folder: ${config.folder}\nTurn it on with: node agent-link.mjs start`);
  }
  if (command === "serve") return serve();
  if (command === "start") {
    const old = await running();
    if (old) return console.log(`Already on (process ${old.pid}).`);
    if (!load("host.json")) fail("Not set up yet. Run: agent-link.mjs host --help");
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "serve"], { detached: true, stdio: "ignore", cwd: homedir() });
    child.unref();
    await sleep(2500);
    return console.log(alive(child.pid) ? `On (process ${child.pid}). Log: ${file("link.log")}` : `It did not stay on. See ${file("link.log")}`);
  }
  if (command === "status") {
    const old = await running(), jobs = Object.entries(load("jobs.json", {}));
    console.log(old ? `On since ${new Date(old.at).toLocaleString()} (process ${old.pid})` : "Off");
    for (const [id, job] of jobs.slice(-10)) console.log(`${id}  ${job.state.padEnd(8)} ${job.from}: ${title(job.text)}`);
    return;
  }
  if (command === "off") {
    const old = await running();
    if (!old) return console.log("Already off.");
    process.kill(old.pid, "SIGTERM");
    for (let i = 0; i < 40 && alive(old.pid); i++) await sleep(250);
    return console.log(alive(old.pid) ? "Still closing." : "Off.");
  }
  fail(HELP);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => fail(error.message));
}
