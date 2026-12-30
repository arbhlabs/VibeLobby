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
    pub minutes: Option<u64>,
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
            return Some(Window { minutes: None, used: Some(used), resets_at: None });
        }
        if found.is_object() {
            let used = ["utilization", "used_percent", "percent", "used"]
                .iter()
                .find_map(|key| found.get(*key).and_then(Value::as_f64));
            let resets = ["resets_at", "resetsAt"]
                .iter()
                .find_map(|key| found.get(*key).and_then(Value::as_i64));
            if used.is_some() || resets.is_some() {
                return Some(Window { minutes: None, used, resets_at: resets });
            }
        }
    }
    None
}

fn home() -> PathBuf {
    env::var("USERPROFILE").or_else(|_| env::var("HOME")).map(PathBuf::from).unwrap_or_default()
}

/// The main Codex login, then every signed-in `.codex-<name>` folder next to it.
pub(crate) fn codex_homes(home: &Path) -> Vec<(String, PathBuf)> {
    let mut extra: Vec<(String, PathBuf)> = fs::read_dir(home)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().strip_prefix(".codex-")?.to_string();
            let path = entry.path();
            path.join("auth.json").is_file().then(|| (format!("Codex · {name}"), path))
        })
        .collect();
    extra.sort();
    extra.insert(0, ("Codex".into(), home.join(".codex")));
    extra
}

fn claude() -> Account {
    let file = env::var("CLAUDE_USAGE_FILE").map(PathBuf::from).unwrap_or_else(|_| {
        home().join("Tools/arbh_live/out/claude-usage.json")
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

fn codex_binary() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if let Ok(path) = which::which("codex.exe") {
            return Some(path);
        }
        let npm = which::which("codex.cmd").ok()?;
        let root = npm.parent()?.join("node_modules/@openai/codex/node_modules/@openai");
        let path = root.join("codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe");
        path.is_file().then_some(path)
    }
    #[cfg(not(windows))]
    which::which("codex").ok()
}

fn read_limits(home: &Path) -> Option<Value> {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};
    use std::time::Duration;
    if !home.is_dir() {
        return None;
    }
    let mut command = Command::new(codex_binary()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.arg("app-server").env("CODEX_HOME", home)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let (tx, rx) = std::sync::mpsc::channel();
    let input = child.stdin.take();
    let output = child.stdout.take();
    std::thread::spawn(move || {
        let (Some(mut input), Some(output)) = (input, output) else { return };
        let init = concat!(r#"{"id":1,"method":"initialize","params":{"clientInfo":{"name":"vibelobby","version":""#, env!("CARGO_PKG_VERSION"), r#""}}}"#);
        let request = r#"{"id":2,"method":"account/rateLimits/read","params":{}}"#;
        if writeln!(input, "{init}").is_err() { return; }
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            let Ok(row) = serde_json::from_str::<Value>(&line) else { continue };
            match row["id"].as_u64() {
                Some(1) => if writeln!(input, "{request}").is_err() { return; },
                Some(2) => {
                    let _ = tx.send(row["result"]["rateLimits"].clone());
                    return;
                }
                _ => {}
            }
        }
    });
    let result = rx.recv_timeout(Duration::from_secs(8)).ok();
    let _ = child.kill();
    let _ = child.wait();
    result.filter(Value::is_object)
}

fn codex_account(label: &str, home: &Path) -> Account {
    let Some(limits) = read_limits(home) else {
        return provider(label, "unavailable", "No current account response");
    };
    let slot = |key: &str| -> Option<Window> {
        let value = &limits[key];
        Some(Window {
            used: Some(value["usedPercent"].as_f64()?),
            resets_at: value["resetsAt"].as_i64(),
            minutes: Some(value["windowDurationMins"].as_u64()?),
        })
    };
    Account {
        account: label.into(),
        state: "live".into(),
        age_minutes: Some(0),
        note: Some("Usage reported by Codex".into()),
        five_hour: slot("primary"),
        weekly: slot("secondary"),
    }
}

fn provider(account: &str, state: &str, note: &str) -> Account {
    Account {
        account: account.into(),
        state: state.into(),
        age_minutes: None,
        note: Some(note.into()),
        five_hour: None,
        weekly: None,
    }
}

fn provider_accounts() -> Vec<Account> {
    let ollama = reqwest::blocking::Client::new()
        .get("http://127.0.0.1:11434/api/tags")
        .timeout(std::time::Duration::from_secs(2))
        .send()
        .map(|response| response.status().is_success())
        .unwrap_or(false);
    let openrouter = env::var("OPENROUTER_API_KEY")
        .map(|key| !key.trim().is_empty())
        .unwrap_or(false);
    vec![
        provider("Ollama · local", if ollama { "local" } else { "offline" },
            if ollama { "127.0.0.1:11434 is responding; quota is not exposed." } else { "Ollama is not responding on 127.0.0.1:11434." }),
        provider("OpenRouter Free", if openrouter { "key configured" } else { "missing key" },
            if openrouter { "API key is configured in process memory; quota is not exposed." } else { "OPENROUTER_API_KEY is not set in this app process." }),
        provider("Freebuff", if which::which("freebuff").is_ok() { "CLI installed" } else { "unknown" },
            "Local session unverified; Freebuff quota is not exposed by a local source."),
        provider("OpenCode", if which::which("opencode").is_ok() { "CLI installed" } else { "unknown" },
            "Local session unverified; OpenCode quota is not exposed by a local source."),
    ]
}

#[tauri::command]
pub(crate) async fn usage_read() -> Reply<Usage> {
    crate::blocking(move || {
        Ok(Usage {
            checked_at: now_ms() as u64,
            accounts: {
                let mut accounts = vec![claude()];
                accounts.extend(codex_homes(&home()).iter().map(|(label, path)| codex_account(label, path)));
                accounts.extend(provider_accounts());
                accounts
            },
        })
    })
    .await
}
