import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { Room, route } from "../relay/src/room.ts";
import {
  assembler, childEnv, claudeArgs, clean, createHost, decode, encode, KEY_BRANCH, keyId, newKey, options,
  prepareFolder, publish, publishKey, readKeys, refresh, settings, split, trusted, workGit, tempFolder, sharedTemp,
} from "../scripts/agent-link.mjs";

const SCRIPT = new URL("../scripts/agent-link.mjs", import.meta.url).pathname;
const posix = { skip: process.platform === "win32" && "the working side needs macOS or Linux" };

function folder(t) {
  const path = mkdtempSync(join(tmpdir(), "agent-link-"));
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }));
  return path;
}

function run(command, args, options = {}) {
  return new Promise(done => {
    execFile(command, args, options, (error, stdout, stderr) => done({ code: error ? error.code : 0, out: stdout + stderr }));
  });
}

async function git(cwd, ...args) {
  const { code, out } = await run("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], { cwd });
  assert.equal(code, 0, out);
  return out.trim();
}

async function until(check, what = check) {
  for (let i = 0; i < 400; i++) {
    const value = await check();
    if (value) return value;
    await sleep(25);
  }
  assert.fail("Timed out waiting for " + what);
}

/** A shared repository with one file on `main`, and a teammate's copy of it. */
async function project(root) {
  const origin = join(root, "origin.git"), copy = join(root, "copy");
  await git(root, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  await git(root, "clone", "--quiet", origin, copy);
  writeFileSync(join(copy, "README.md"), "hello\n");
  await git(copy, "checkout", "--quiet", "-B", "main");
  await git(copy, "add", ".");
  await git(copy, "commit", "--quiet", "-m", "Start");
  await git(copy, "push", "--quiet", "origin", "main");
  return { origin, copy };
}

const workConfig = (root, origin) => ({
  owner: "Sam", git: origin, folder: join(root, "work"), gitDir: join(root, "work.git"),
  base: "main", branch: "sam/link", author: { name: "Sam", email: "sam@localhost" }, room: "TEAM", minutes: 1, requests: 40, waiting: 2,
});

test("a message survives the trip, and any change to it breaks the signature", () => {
  const key = newKey(), keys = new Map([[key.id, { role: "guest", publicKey: key.publicKey }]]);
  const text = "Fix the tests 🙂\n[signed nothing]\n" + "x".repeat(8000);
  const messages = encode({ room: "team", kind: "ask", id: "abc123", text }, key);
  assert.ok(messages.length > 1 && messages.every(message => message.length <= 4096));
  const parts = messages.map(message => decode("TEAM", message));
  assert.ok(parts.every(part => trusted(part, keys, "guest")));
  const whole = assembler();
  assert.deepEqual([...parts].reverse().map(whole), [null, null, text]);

  const [part] = parts;
  for (const change of [{ text: "rm" }, { id: "abc124" }, { kind: "stop" }, { state: "done" }, { room: "OTHER" }, { at: part.at + 1 }, { part: 2 }]) {
    assert.equal(trusted({ ...part, ...change }, keys, "guest"), false, JSON.stringify(change));
  }
  assert.equal(trusted(part, keys, "host"), false, "a key only counts for its own role");
  assert.equal(trusted(part, new Map(), "guest"), false);
  const other = newKey();
  assert.equal(trusted(part, new Map([[key.id, { role: "guest", publicKey: other.publicKey }]]), "guest"), false);
  assert.equal(decode("TEAM", "just talking"), null);
});

test("text is split on whole characters and cleaned of hidden ones", () => {
  assert.deepEqual(split("ab🙂c", 3), ["ab", "🙂c"]);
  assert.equal(clean("a\x1b[31mb\x1b[0m\u202ec\u200b\r\nd\te"), "abc\nd\te");
});

test("flags and words are told apart", () => {
  assert.deepEqual(options(["one", "--wait", "5", "--new", "--file", "x"]), { named: { wait: "5", new: true, file: "x" }, words: ["one"] });
});

test("Claude Code starts locked down, without this terminal's secrets", () => {
  const config = { ...workConfig("/w", "x"), allowRead: ["/py"] };
  const { sandbox, permissions } = settings(config);
  assert.equal(sandbox.enabled && sandbox.failIfUnavailable, true);
  assert.equal(sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual([sandbox.network.allowedDomains, sandbox.network.strictAllowlist, sandbox.network.allowLocalBinding], [[], true, false]);
  assert.ok(sandbox.filesystem.denyRead.includes("~/"));
  const temp = tempFolder(config), shared = sharedTemp();
  assert.deepEqual(sandbox.filesystem.allowRead, [config.folder, config.gitDir, temp, "/py"]);
  assert.deepEqual(sandbox.filesystem.allowWrite, [temp]);
  assert.ok(sandbox.filesystem.denyWrite.includes(config.gitDir));
  assert.ok(sandbox.filesystem.denyRead.includes("/private/tmp") && sandbox.filesystem.denyWrite.includes(shared + "/-*"), "the owner's other Claude sessions keep files there");
  assert.ok(!sandbox.filesystem.denyRead.includes("/tmp") && !sandbox.filesystem.denyWrite.includes(shared), "Claude Code's shell has to reach its marker file, or every command fails");
  assert.ok(!sandbox.filesystem.denyWrite.some(path => temp === path || temp.startsWith(path + "/")), "a deny on a parent folder would win");
  assert.equal(permissions.disableBypassPermissionsMode, "disable");
  const args = claudeArgs(config, "s1");
  for (const flag of ["--restricted", "--strict-mcp-config"]) assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf("--permission-prompts") + 1], "none");
  assert.equal(args[args.indexOf("--resume") + 1], "s1");
  assert.ok(!args.some(arg => /dangerously|bypass/i.test(arg) && !arg.startsWith("{")));
  const { PATH, CLAUDE_ENV_FILE, ...env } = childEnv(config, { PATH: "/bin", GITHUB_TOKEN: "t", ANTHROPIC_API_KEY: "k", HOME: "/h", TMPDIR: "/t" });
  assert.ok(PATH.split(delimiter).includes("/bin"));
  assert.ok(sandbox.filesystem.denyWrite.includes(CLAUDE_ENV_FILE), "what runs before every command can't be changed by a request");
  assert.deepEqual(env, {
    HOME: "/h", TMPDIR: temp, CLAUDE_CODE_TMPDIR: temp, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.excludesFile", GIT_CONFIG_VALUE_0: "/dev/null",
    GIT_CONFIG_KEY_1: "core.attributesFile", GIT_CONFIG_VALUE_1: "/dev/null",
  });
});

test("keys live on their own branch, and two people can add theirs", async t => {
  const root = folder(t);
  const { origin, copy } = await project(root);
  const at = cwd => (args, options) => new Promise((done, fail) => {
    const child = execFile("git", ["-c", "user.name=T", "-c", "user.email=t@localhost", ...args], { cwd }, (error, out, err) => error ? fail(new Error(err)) : done(out));
    if (options?.input !== undefined) child.stdin.end(options.input);
  });
  assert.equal((await readKeys(at(copy))).size, 0);
  const second = join(root, "second");
  await git(root, "clone", "--quiet", origin, second);
  const guest = newKey(), host = newKey();
  await publishKey(at(copy), guest, "Alex", "guest");
  await publishKey(at(second), host, "Sam", "host");
  await publishKey(at(second), host, "Sam", "host");
  const keys = await readKeys(at(copy));
  assert.deepEqual([...keys.values()].map(key => [key.name, key.role]).sort(), [["Alex", "guest"], ["Sam", "host"]]);
  assert.ok(keys.has(keyId(guest.publicKey)));
  assert.equal(await git(origin, "rev-list", "--count", KEY_BRANCH), "2");
  assert.equal(await git(origin, "ls-tree", "--name-only", "main"), "README.md", "the project's own branch is untouched");
});

/** The waiting line with a stand-in for the room and for Claude Code. */
function line(t, change = {}) {
  process.env.AGENT_LINK_HOME = folder(t);
  const guest = newKey(), own = newKey(), said = [], ran = [];
  const keys = new Map([[guest.id, { name: "Alex", role: "guest", publicKey: guest.publicKey }], [own.id, { name: "Sam", role: "host", publicKey: own.publicKey }]]);
  let clock = 1_800_000_000_000, stopped;
  const answers = [];
  const host = createHost({ ...workConfig("/w", "x"), retryMs: 30, ...change }, {
    say: message => said.push(message), keys: async () => keys, now: () => clock,
    work: (job, session) => { ran.push({ text: job.text, session, resumed: job.resumed }); return answers.shift()?.() ?? { ok: true, text: "did " + job.text, session: "s1" }; },
    onStop: why => { stopped = why; },
  });
  const ask = async (text, { kind = "ask", id = Math.random().toString(16).slice(2, 10).padEnd(8, "0"), key = guest, at = clock } = {}) => {
    const parts = encode({ room: "TEAM", kind, id, text }, key, at);
    for (const part of parts) await host.receive(part);
    return { id, parts };
  };
  return { host, ask, said, ran, answers, own, keys, guest, tick: ms => { clock += ms; }, stopped: () => stopped, states: id => said.filter(m => m.id === id).map(m => m.state) };
}

test("signed work runs once and is answered; the next request continues the talk", async t => {
  const l = line(t);
  const { id, parts } = await l.ask("one");
  await until(() => l.states(id).includes("done"));
  assert.deepEqual(l.states(id), ["working", "done"]);
  for (const part of parts) await l.host.receive(part);
  assert.equal(l.ran.length, 1, "a repeated message doesn't run again");
  await l.ask("one", { id });
  assert.equal(l.ran.length, 1, "nor does the same number, signed again");
  await l.ask("two");
  await until(() => l.ran.length === 2);
  assert.deepEqual(l.ran.map(job => job.session), [undefined, "s1"]);
  await sleep(10);
  await l.ask("three", { kind: "new" });
  await until(() => l.ran.length === 3);
  assert.equal(l.ran[2].session, undefined);
});

test("unsigned, foreign, old and wrong-role messages never run", async t => {
  const l = line(t);
  await l.host.receive("please run this");
  await l.host.receive("@claude please run this");
  assert.match(l.said.at(-1).plain, /paired agent/);
  await l.ask("stranger", { key: newKey() });
  await l.ask("the host's own key", { key: l.own });
  const late = await l.ask("late", { at: 1_800_000_000_000 - 11 * 60_000 });
  assert.deepEqual(l.states(late.id), ["refused"]);
  l.keys.delete(l.guest.id);
  await l.ask("removed teammate");
  assert.equal(l.ran.length, 0);
});

test("the line has a length, a daily limit, and a stop word for anyone", async t => {
  const l = line(t, { waiting: 2, requests: 4 });
  let finish;
  l.answers.push(() => new Promise(done => { finish = done; }));
  await l.ask("first");
  const second = await l.ask("second");
  await l.ask("third");
  const fourth = await l.ask("fourth");
  assert.deepEqual(l.states(second.id), ["queued"]);
  assert.deepEqual(l.states(fourth.id), ["refused"]);
  await l.ask("?", { kind: "check", id: second.id });
  assert.match(l.said.at(-1).text, /number 1/);
  finish({ ok: false, text: "tests fail" });
  await until(() => l.ran.length === 3);
  await sleep(10);
  await l.ask("fifth");
  const sixth = await l.ask("sixth");
  assert.deepEqual(l.states(sixth.id), ["refused"], "over the limit for 12 hours");
  await l.host.receive("@claude stop");
  assert.match(l.stopped(), /someone/);
  const count = l.ran.length;
  await l.ask("after stop");
  assert.equal(l.ran.length, count);
});

test("at the plan's usage limit a request waits and starts again by itself", async t => {
  const l = line(t);
  const limited = () => ({ ok: false, limited: true, session: "s9", text: "You've hit your session limit · resets 3:45pm" });
  l.answers.push(limited, limited);
  const first = await l.ask("long job");
  const second = await l.ask("next job");
  await until(() => l.states(second.id).includes("done"));
  assert.deepEqual(l.states(first.id), ["working", "waiting", "done"], "said once, not on every try");
  assert.deepEqual(l.ran.map(job => [job.text, job.session, Boolean(job.resumed)]), [
    ["long job", undefined, false], ["long job", "s9", true], ["long job", "s9", true], ["next job", "s1", false],
  ]);
});

test("only the work branch is pushed, and private or unusual files stay behind", async t => {
  const root = folder(t);
  const { origin, copy } = await project(root);
  const config = workConfig(root, origin);
  const work = await prepareFolder(config);
  assert.equal(await publish(config, work, "Nothing"), "No new commit.");
  const put = (path, text) => { mkdirSync(dirname(join(config.folder, path)), { recursive: true }); writeFileSync(join(config.folder, path), text); };
  put("src/new file ü.txt", "new\n");
  put("README.md", "changed\n");
  put(".env", "SECRET=1\n");
  put(".github/workflows/x.yml", "on: push\n");
  put("big.bin", Buffer.alloc(5 * 1024 * 1024 + 1));
  await git(root, "init", "--quiet", join(config.folder, "inner"));
  put("inner/a.txt", "a\n");
  const line = await publish(config, work, "Add a file");
  assert.match(line, /^Pushed to sam\/link: [0-9a-f]{7}\n/);
  for (const name of [".env", ".github/workflows/x.yml", "big.bin", "inner/"]) assert.ok(line.includes(name), name);
  const files = await git(origin, "-c", "core.quotepath=off", "ls-tree", "-r", "--name-only", "sam/link");
  assert.deepEqual(files.split("\n"), ["README.md", "src/new file ü.txt"]);
  assert.equal(await git(origin, "show", "main:README.md"), "hello", "main is untouched");

  // A teammate's push is merged in before the next request; a clash is reported and left alone.
  writeFileSync(join(copy, "other.txt"), "theirs\n");
  await git(copy, "add", ".");
  await git(copy, "commit", "--quiet", "-m", "Theirs");
  await git(copy, "push", "--quiet", "origin", "main");
  assert.deepEqual(await refresh(config, work), []);
  assert.equal(readFileSync(join(config.folder, "other.txt"), "utf8"), "theirs\n");
  writeFileSync(join(copy, "README.md"), "a third way\n");
  await git(copy, "commit", "--quiet", "-am", "Clash");
  await git(copy, "push", "--quiet", "origin", "main");
  assert.match((await refresh(config, work)).join(), /origin\/main has changes that clash/);
  assert.equal(readFileSync(join(config.folder, "README.md"), "utf8"), "changed\n");
  assert.equal(await workGit(config)(["diff", "--name-only", "--diff-filter=U"]), "");
});

/** A real relay on a free port. */
async function relay(t) {
  const rooms = new Map(), server = createServer(), sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, stream, head) => sockets.handleUpgrade(req, stream, head, socket => {
    const code = route(req.url);
    if (!rooms.has(code)) rooms.set(code, new Room());
    socket.on("message", data => rooms.get(code).receive(socket, data.toString()));
    socket.on("close", () => rooms.get(code).disconnect(socket));
  }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { sockets.clients.forEach(socket => socket.terminate()); server.close(); });
  return { url: `ws://127.0.0.1:${server.address().port}`, dropAll: () => sockets.clients.forEach(socket => socket.terminate()) };
}

const FAKE_CLAUDE = `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const here = new URL(".", import.meta.url).pathname;
const prompt = readFileSync(0, "utf8"), args = process.argv.slice(2);
appendFileSync(here + "calls.jsonl", JSON.stringify({ prompt, args, cwd: process.cwd(), secret: process.env.LINK_TEST_SECRET ?? null }) + "\\n");
const say = (result, more = {}) => console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result, session_id: "session-1", ...more }));
if (prompt.includes("hit the limit") && !existsSync(here + "limited")) {
  writeFileSync(here + "limited", "");
  say("You've hit your session limit \\u00b7 resets 3:45pm", { is_error: true });
  process.exit(1);
}
if (prompt.includes("take your time")) await new Promise(done => setTimeout(done, 1500));
if (prompt.includes("crash")) { console.error("boom"); process.exit(3); }
if (prompt.includes("write a file")) writeFileSync("made.txt", "made by the link\\n");
say(prompt.includes("long answer") ? "long ".repeat(1500) + "end" : "All done.");
`;

test("two computers: pair, ask, drop the line, hit the limit, turn off", posix, async t => {
  const root = folder(t);
  const { origin, copy } = await project(root);
  const { url, dropAll } = await relay(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "package.json"), '{"type":"module"}');
  writeFileSync(join(bin, "claude"), FAKE_CLAUDE);
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 1\n");
  for (const name of ["claude", "gh"]) chmodSync(join(bin, name), 0o755);
  const link = home => (...args) => run(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, AGENT_LINK_HOME: join(root, home), PATH: bin + delimiter + process.env.PATH, LINK_TEST_SECRET: "hidden" },
  });
  const host = link("host-home"), guest = link("guest-home");
  const calls = () => readFileSync(join(bin, "calls.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));

  assert.equal((await host("start")).code, 1, "nothing starts before it is set up");
  const work = join(root, "work");
  const set = await host("host", "--owner", "Sam", "--relay", url, "--room", "team", "--git", origin, "--folder", work, "--base", "main", "--branch", "sam/link");
  assert.equal(set.code, 0, set.out);
  const file = join(root, "host-home", "host.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), retryMs: 300 }));
  const paired = await guest("pair", "--name", "Alex", "--relay", url, "--room", "team", "--git", copy);
  assert.equal(paired.code, 0, paired.out);

  t.after(() => host("off"));
  assert.match((await host("start")).out, /^On \(process/);
  assert.match((await host("start")).out, /Already on/);

  const first = await guest("ask", "write a file", "--wait", "20");
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /All done\.\n\nPushed to sam\/link: [0-9a-f]{7}/);
  assert.equal(await git(origin, "show", "sam/link:made.txt"), "made by the link");
  assert.equal(calls()[0].secret, null, "this terminal's variables stay out");
  assert.ok(calls()[0].cwd.endsWith("work"));

  const long = await guest("ask", "long answer", "--wait", "20");
  assert.equal(long.code, 0, long.out.slice(0, 300));
  assert.ok(long.out.includes("long end"), "every part of a long answer arrives");
  assert.ok(calls()[1].args.includes("--resume"));

  // The line drops while Claude Code is working. The answer still arrives, and the work runs once.
  const before = calls().length;
  const slow = guest("ask", "take your time", "--wait", "20");
  await until(() => calls().length === before + 1);
  dropAll();
  const answer = await slow;
  assert.equal(answer.code, 0, answer.out);
  assert.equal(calls().length, before + 1);

  const waited = await guest("ask", "hit the limit", "--wait", "20");
  assert.equal(waited.code, 0, waited.out);
  const crashed = await guest("ask", "crash", "--wait", "20");
  assert.equal(crashed.code, 1);
  assert.match(crashed.out, /ended without a reply \(code 3\)\. boom/);
  const number = /request (\w+)/.exec(first.out)[1];
  assert.match((await guest("result", number)).out, /^\[done\][^]*All done\./);
  assert.match((await host("status")).out, /On since[^]*done +Alex: write a file/);

  await guest("stop");
  await until(async () => /^Off/.test((await host("status")).out), "the link to turn off");
  assert.ok(!existsSync(join(root, "host-home", "pid.json")));
  const off = await guest("ask", "anyone there?", "--wait", "1");
  assert.equal(off.code, 3, off.out);
});
