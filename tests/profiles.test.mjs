import test from "node:test";
import assert from "node:assert/strict";
import { agents } from "../src/types/protocol.ts";
import {
  agentChoice,
  buildEnvPrefix,
  buildLaunchLine,
  cloneProfile,
  envEntries,
  loadProfiles,
  newProfile,
  nextLabel,
  presetIds,
  presets,
  relayAgent,
  saveProfiles,
  suggestEnv,
  validateProfile,
} from "../src/lib/profiles.ts";

test("presets cover every built-in CLI and hint a config env var", () => {
  for (const id of ["claude", "codex", "opencode", "ollama", "opendevin", "copilot", "antigravity", "freebuff", "custom"]) {
    assert.ok(presetIds.includes(id), id);
    assert.ok(presets.some((preset) => preset.id === id), id);
  }
  const hint = Object.fromEntries(presets.map((preset) => [preset.id, preset.defaultEnvKey]));
  assert.equal(hint.codex, "CODEX_HOME");
  assert.equal(hint.claude, "CLAUDE_CONFIG_DIR");
  assert.equal(hint.copilot, "GH_CONFIG_DIR");
  assert.equal(hint.freebuff, "FREEBUFF_CONFIG_DIR");
  assert.equal(hint.custom, "");
});

test("newProfile inherits the preset command and suggests an isolated folder", () => {
  const first = newProfile("codex", [], "win32");
  assert.equal(first.command, "codex");
  assert.equal(first.agentId, "codex");
  assert.equal(first.label, "Codex — Personal");
  assert.deepEqual(first.env, { CODEX_HOME: "%USERPROFILE%\\.codex" });

  const second = newProfile("codex", [first], "win32");
  assert.equal(second.label, "Codex — Account 2");
  assert.deepEqual(second.env, { CODEX_HOME: "%USERPROFILE%\\.codex-2" });
  assert.notEqual(second.id, first.id);

  const mac = newProfile("codex", [], "posix");
  assert.deepEqual(mac.env, { CODEX_HOME: "~/.codex" });
});

test("cloneProfile turns Codex #1 into Account 2 and Account 3 without collisions", () => {
  const one = newProfile("codex", [], "win32");
  const two = cloneProfile(one, [one]);
  assert.equal(two.label, "Codex — Account 2");
  assert.notEqual(two.id, one.id);
  assert.deepEqual(two.env, one.env);
  assert.notEqual(two.env, one.env, "env is copied, not shared");

  const three = cloneProfile(two, [one, two]);
  assert.equal(three.label, "Codex — Account 3");
  assert.equal(new Set([one.id, two.id, three.id]).size, 3);
});

test("nextLabel skips labels that are already taken", () => {
  assert.equal(nextLabel("Codex — Personal", []), "Codex — Account 2");
  assert.equal(nextLabel("Codex — Personal", ["Codex — Account 2"]), "Codex — Account 3");
  assert.equal(nextLabel("Claude — Main", ["Claude — Account 2", "Claude — Account 3"]), "Claude — Account 4");
});

test("PowerShell launch line sets env for this shell only, then runs the command", () => {
  const line = buildLaunchLine(
    { command: "codex", env: { CODEX_HOME: "C:\\Users\\sam\\.codex-2" } },
    "win32",
  );
  assert.equal(line, "$env:CODEX_HOME='C:\\Users\\sam\\.codex-2'; codex");
});

test("PowerShell expands %USERPROFILE% and escapes single quotes", () => {
  const home = buildLaunchLine(
    { command: "codex", env: { CODEX_HOME: "%USERPROFILE%\\.codex-2" } },
    "win32",
  );
  assert.equal(home, '$env:CODEX_HOME="$env:USERPROFILE\\.codex-2"; codex');

  const quoted = buildLaunchLine(
    { command: "claude", env: { CLAUDE_CONFIG_DIR: "C:\\Users\\O'Brien\\cfg" } },
    "win32",
  );
  assert.equal(quoted, "$env:CLAUDE_CONFIG_DIR='C:\\Users\\O''Brien\\cfg'; claude");
});

test("POSIX launch line uses an inline prefix and expands ~ to $HOME", () => {
  const path = buildLaunchLine(
    { command: "claude", env: { CLAUDE_CONFIG_DIR: "/Users/sam/.claude-2" } },
    "posix",
  );
  assert.equal(path, "CLAUDE_CONFIG_DIR='/Users/sam/.claude-2' claude");

  const home = buildLaunchLine(
    { command: "claude", env: { CLAUDE_CONFIG_DIR: "/tmp/~/x" } },
    "posix",
  );
  assert.equal(home, "CLAUDE_CONFIG_DIR='/tmp/~/x' claude");

  const quote = buildLaunchLine(
    { command: "claude", env: { CLAUDE_CONFIG_DIR: "/Users/o'neil/.claude" } },
    "posix",
  );
  assert.equal(quote, "CLAUDE_CONFIG_DIR='/Users/o'\\''neil/.claude' claude");

  const tilde = buildLaunchLine(
    { command: "codex", env: { CODEX_HOME: "~/.codex-2" } },
    "posix",
  );
  assert.equal(tilde, 'CODEX_HOME="$HOME/.codex-2" codex');
  assert.equal(buildEnvPrefix({ CODEX_HOME: "~/.codex-2" }, "posix"), 'CODEX_HOME="$HOME/.codex-2" ');
});

test("multiple env vars stay ordered and a plain command has no prefix", () => {
  const line = buildLaunchLine(
    { command: "opencode", env: { OPENCODE_CONFIG_DIR: "C:\\cfg", XDG_CONFIG_HOME: "C:\\xdg" } },
    "win32",
  );
  assert.equal(line, "$env:OPENCODE_CONFIG_DIR='C:\\cfg'; $env:XDG_CONFIG_HOME='C:\\xdg'; opencode");
  assert.equal(buildLaunchLine({ command: "codex", env: {} }, "win32"), "codex");
  assert.equal(buildLaunchLine({ command: "  ", env: {} }, "win32"), "");
});

test("secret-looking variables are rejected, never persisted and never launched", () => {
  const codex = newProfile("codex", [], "win32");
  const bad = validateProfile({ ...codex, env: { OPENAI_API_KEY: "sk-test" } });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /never stores/i);
  assert.equal(validateProfile({ ...codex, env: { GITHUB_TOKEN: "x" } }).ok, false);

  const line = buildLaunchLine({ command: "codex", env: { CODEX_HOME: "C:\\cfg", OPENAI_API_KEY: "sk-test" } }, "win32");
  assert.equal(line, "$env:CODEX_HOME='C:\\cfg'; codex");
  assert.deepEqual(envEntries({ CODEX_HOME: "C:\\cfg", OPENAI_API_KEY: "sk-test" }), [["CODEX_HOME", "C:\\cfg"]]);
});

test("validateProfile checks label, command and env key shape", () => {
  const base = newProfile("codex", [], "win32");
  assert.equal(validateProfile(base).ok, true);
  assert.equal(validateProfile({ ...base, label: "   " }).ok, false);
  assert.equal(validateProfile({ ...base, command: "" }).ok, false);
  assert.equal(validateProfile({ ...base, env: { "bad key": "x" } }).ok, false);
  assert.equal(validateProfile({ ...base, env: { CODEX_HOME: "  " } }).ok, false);
  assert.equal(validateProfile({ ...base, agentId: "nope" }).ok, false);
});

test("profiles round-trip through localStorage and stored secrets are dropped on load", () => {
  const memory = new Map();
  globalThis.localStorage = {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
  };
  try {
    const one = newProfile("claude", [], "win32");
    const two = cloneProfile(one, [one]);
    saveProfiles([one, two]);
    const loaded = loadProfiles();
    assert.deepEqual(loaded.map((item) => item.id), [one.id, two.id]);
    assert.equal(loaded[1].label, "Claude Code — Account 2");

    memory.set(
      "vibelobby.profiles",
      JSON.stringify([{ ...one, env: { CLAUDE_CONFIG_DIR: "C:\\cfg", ANTHROPIC_API_KEY: "sk-ant" } }]),
    );
    assert.deepEqual(loadProfiles()[0].env, { CLAUDE_CONFIG_DIR: "C:\\cfg" });

    memory.set("vibelobby.profiles", "not json");
    assert.deepEqual(loadProfiles(), []);
  } finally {
    delete globalThis.localStorage;
  }
});

test("suggestEnv and relayAgent handle the extended presets", () => {
  const copilot = newProfile("copilot", [], "win32");
  assert.deepEqual(suggestEnv("copilot", [copilot], "win32"), {
    key: "GH_CONFIG_DIR",
    value: "%USERPROFILE%\\.config\\gh-2",
  });
  for (const id of presetIds) {
    assert.equal(relayAgent(id), id, id);
    assert.ok(agents.includes(id), `protocol agents must include ${id}`);
  }

  const freebuff = newProfile("freebuff", [], "win32");
  assert.equal(freebuff.command, "freebuff");
  assert.equal(freebuff.label, "Freebuff — Personal");
  assert.deepEqual(freebuff.env, { FREEBUFF_CONFIG_DIR: "%USERPROFILE%\\.config\\manicode" });
});

test("picking Claude Code without an account leaves nothing of the old agent behind", () => {
  const before = { root: "C:\\kiln", agent: "ollama", preset: "ollama", profileId: "", profile: null };
  assert.deepEqual({ ...before, ...agentChoice(null, "claude") }, {
    root: "C:\\kiln", agent: "claude", preset: "claude", profileId: "", profile: null,
  });
});

test("an account decides the agent, whatever preset was asked for", () => {
  const account = newProfile("codex", [], "win32");
  const choice = agentChoice(account, "ollama");
  assert.equal(choice.agent, "codex");
  assert.equal(choice.preset, "codex");
  assert.equal(choice.profileId, account.id);
  assert.equal(choice.profile, account);
});
