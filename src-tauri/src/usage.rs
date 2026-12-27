use crate::Reply;
use serde::Serialize;
use serde_json::Value;
use std::{
    env, fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Serialize)]
pub(crate) struct Window {
    pub used: Option<f64>,
    pub resets_at: Option<i64>,
}

#[derive(Serialize)]
pub(crate) struct Account {
    pub account: String,
    pub state: String,
    pub age_minutes: Option<i64>,
    pub note: Option<String>,
    pub five_hour: Option<Window>,
    pub weekly: Option<Window>,
}

#[derive(Serialize)]
pub(crate) struct Usage {
    pub checked_at: u64,
    pub accounts: Vec<Account>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn modified_ms(path: &Path) -> Option<i64> {
    let time = fs::metadata(path).ok()?.modified().ok()?;
    let since = time.duration_since(UNIX_EPOCH).ok()?;
    Some(since.as_millis() as i64)
}

/// Accept several shapes: {"five_hour":{"utilization":12}}, {"five_hour":12}.
fn window_of(value: &Value, names: &[&str]) -> Option<Window> {
    for name in names {
        let Some(found) = value.get(*name) else { continue };
        if let Some(used) = found.as_f64() {
            return Some(Window { used: Some(used), resets_at: None });
        }
        if found.is_object() {
            let used = ["utilization", "used_percent", "percent", "used"]
                .iter()
                .find_map(|key| found.get(*key).and_then(Value::as_f64));
            let resets = ["resets_at", "resetsAt"]
                .iter()
                .find_map(|key| found.get(*key).and_then(Value::as_i64));
            if used.is_some() || resets.is_some() {
                return Some(Window { used, resets_at: resets });
            }
        }
    }
    None
}

fn claude() -> Account {
    let file = env::var("CLAUDE_USAGE_FILE").map(PathBuf::from).unwrap_or_else(|_| {
        PathBuf::from(r"C:\Users\Aaron\Tools\arbh_live\out\claude-usage.json")
    });
    let text = match fs::read_to_string(&file) {
        Ok(text) => text,
        Err(_) => {
            return Account {
                account: "Claude Code".into(),
                state: "missing".into(),
                age_minutes: None,
                note: Some("No usage file on this machine.".into()),
                five_hour: None,
                weekly: None,
            }
        }
    };
    let value: Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(_) => {
            return Account {
                account: "Claude Code".into(),
                state: "unreadable".into(),
                age_minutes: None,
                note: None,
                five_hour: None,
                weekly: None,
            }
        }
    };
    let age = modified_ms(&file).map(|ms| (now_ms() - ms) / 60_000);
    let stale = age.map(|minutes| minutes > 60).unwrap_or(true);
    let five = window_of(&value, &["five_hour", "fiveHour", "five_hour_utilization"]);
    let week = window_of(&value, &["seven_day", "weekly", "seven_day_utilization"]);
    let empty = five.is_none() && week.is_none();
    Account {
        account: "Claude Code".into(),
        state: if stale { "stale".into() } else { "live".into() },
        age_minutes: age,
        note: if empty {
            Some("The file holds no plan numbers.".into())
        } else {
            None
        },
        five_hour: five,
        weekly: week,
    }
}

fn newest_rollout() -> Option<PathBuf> {
    let home = env::var("USERPROFILE").map(PathBuf::from).ok()?;
    let mut best: Option<(i64, PathBuf)> = None;
    for root in [home.join(".codex").join("sessions"), home.join(".codex").join("archived_sessions")] {
        let mut stack = vec![root];
        while let Some(dir) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    if stack.len() < 4000 {
                        stack.push(path);
                    }
                    continue;
                }
                if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                    continue;
                }
                if let Some(ms) = modified_ms(&path) {
                    if best.as_ref().map(|(old, _)| ms > *old).unwrap_or(true) {
                        best = Some((ms, path));
                    }
                }
            }
        }
    }
    best.map(|(_, path)| path)
}

fn codex() -> Account {
    let Some(file) = newest_rollout() else {
        return Account {
            account: "Codex".into(),
            state: "missing".into(),
            age_minutes: None,
            note: Some("No session log on this machine.".into()),
            five_hour: None,
            weekly: None,
        };
    };
    let text = fs::read_to_string(&file).unwrap_or_default();
    let lines: Vec<&str> = text.lines().rev().take(400).collect();
    let mut limits: Option<Value> = None;
    for line in lines {
        if !line.contains("rate_limits") {
            continue;
        }
        let Ok(row) = serde_json::from_str::<Value>(line) else { continue };
        for pointer in ["/payload/rate_limits", "/rate_limits", "/payload/info/rate_limits"] {
            if let Some(found) = row.pointer(pointer) {
                if found.is_object() {
                    limits = Some(found.clone());
                    break;
                }
            }
        }
        if limits.is_some() {
            break;
        }
    }
    let age = modified_ms(&file).map(|ms| (now_ms() - ms) / 60_000);
    let Some(limits) = limits else {
        return Account {
            account: "Codex".into(),
            state: "no numbers".into(),
            age_minutes: age,
            note: Some("This Codex version does not record rate limits.".into()),
            five_hour: None,
            weekly: None,
        };
    };
    Account {
        account: "Codex".into(),
        state: if age.map(|m| m > 60).unwrap_or(true) { "stale".into() } else { "live".into() },
        age_minutes: age,
        note: None,
        five_hour: window_of(&limits, &["primary", "five_hour"]),
        weekly: window_of(&limits, &["secondary", "weekly"]),
    }
}

#[tauri::command]
pub(crate) async fn usage_read() -> Reply<Usage> {
    crate::blocking(move || {
        Ok(Usage {
            checked_at: now_ms() as u64,
            accounts: vec![claude(), codex()],
        })
    })
    .await
}
