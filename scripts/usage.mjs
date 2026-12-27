#!/usr/bin/env node
// Read the usage numbers that Claude Code and Codex leave on this machine.
// Prints one JSON object. Never invents a number: a source that is missing or
// stale is reported as stale, with its age.
//
//   node scripts/usage.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const STALE_MS = 60 * 60 * 1000;

function age(file) {
  try {
    return Date.now() - statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Accept a few shapes: {five_hour:{utilization}}, {five_hour_utilization}, etc. */
function pickWindow(source, names) {
  if (!source || typeof source !== "object") return null;
  for (const name of names) {
    const value = source[name];
    if (value && typeof value === "object") {
      const used = value.utilization ?? value.used_percent ?? value.percent ?? value.used;
      if (typeof used === "number") {
        return { used, resetsAt: value.resets_at ?? value.resetsAt ?? null };
      }
    }
    if (typeof value === "number") return { used: value, resetsAt: null };
  }
  return null;
}

function claude() {
  const file =
    process.env.CLAUDE_USAGE_FILE ||
    join("C:", "Users", "Aaron", "Tools", "arbh_live", "out", "claude-usage.json");
  const data = readJson(file);
  if (!data) return { account: "Claude Code", source: file, state: "missing" };
  const five = pickWindow(data, ["five_hour", "fiveHour", "five_hour_utilization"]);
  const week = pickWindow(data, ["seven_day", "weekly", "seven_day_utilization"]);
  const ms = age(file);
  const stale = ms === null || ms > STALE_MS;
  return {
    account: "Claude Code",
    source: file,
    state: stale ? "stale" : "live",
    ageMinutes: ms === null ? null : Math.round(ms / 60000),
    fiveHour: five,
    weekly: week,
  };
}

function newestRollout() {
  const roots = [join(homedir(), ".codex", "sessions"), join(homedir(), ".codex", "archived_sessions")];
  let best = null;
  for (const root of roots) {
    let names = [];
    try {
      names = readdirSync(root, { recursive: true }).map(String);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith(".jsonl")) continue;
      const full = join(root, name);
      let ms = 0;
      try {
        ms = statSync(full).mtimeMs;
      } catch {
        continue;
      }
      if (!best || ms > best.ms) best = { file: full, ms };
    }
  }
  return best;
}

function codex() {
  const newest = newestRollout();
  if (!newest) return { account: "Codex", state: "missing" };
  let lines = [];
  try {
    lines = readFileSync(newest.file, "utf8").trim().split("\n").slice(-400);
  } catch {
    return { account: "Codex", state: "unreadable" };
  }
  let limits = null;
  for (const line of lines) {
    if (!line.includes("rate_limits")) continue;
    try {
      const row = JSON.parse(line);
      const found =
        row?.payload?.rate_limits ||
        row?.rate_limits ||
        row?.payload?.info?.rate_limits ||
        null;
      if (found) limits = found;
    } catch {
      /* not every line is JSON we can use */
    }
  }
  if (!limits) {
    return {
      account: "Codex",
      source: newest.file,
      state: "no numbers",
      note: "This Codex version does not print rate limits in the session log.",
    };
  }
  const normalise = (win) => {
    if (!win || typeof win !== "object") return null;
    const used = win.used_percent ?? win.used ?? win.percent;
    return typeof used === "number" ? { used, resetsAt: win.resets_at ?? win.resetsAt ?? null } : null;
  };
  return {
    account: "Codex",
    source: newest.file,
    state: Date.now() - newest.ms > STALE_MS ? "stale" : "live",
    ageMinutes: Math.round((Date.now() - newest.ms) / 60000),
    fiveHour: normalise(limits.primary ?? limits.five_hour),
    weekly: normalise(limits.secondary ?? limits.weekly),
  };
}

console.log(
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      accounts: [claude(), codex()],
      freebuff: { account: "Freebuff", state: "no local source", note: "The CLI shows hours on screen only." },
    },
    null,
    2,
  ),
);
