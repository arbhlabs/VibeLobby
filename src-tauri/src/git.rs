use crate::{blocking, directory, Reply};
use serde::Serialize;
use std::{
    fs,
    path::Path,
    process::{Command, Output},
    sync::Mutex,
};

const BUS: &str = ".agent-bus.md";

static COMMIT: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
pub(crate) struct Summary {
    pub branch: String,
    pub changes: Vec<String>,
}

fn run(root: &Path, args: &[&str]) -> Reply<Output> {
    let mut cmd = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .args(args)
        .output()
        .map_err(|e| format!("Cannot run git: {e}"))
}

fn git(root: &Path, args: &[&str]) -> Reply<String> {
    let result = run(root, args)?;
    if !result.status.success() {
        // Remote URLs and credential helper output can contain secrets.
        if args[0] == "push" {
            return Err("Commit saved locally. Push failed. Check access and remote history before retrying git push.".into());
        }
        let stderr = String::from_utf8_lossy(&result.stderr);
        return Err(stderr
            .lines()
            .next()
            .unwrap_or("Git command failed")
            .to_owned());
    }
    Ok(String::from_utf8_lossy(&result.stdout)
        .trim_end_matches(['\r', '\n'])
        .to_owned())
}

fn summary(root: &Path) -> Reply<Summary> {
    if !git(root, &["rev-parse", "--show-prefix"])?.is_empty() {
        return Err("Select the repository root".into());
    }
    let changes = git(root, &["status", "--short", "--untracked-files=all"])?;
    let branch = git(root, &["branch", "--show-current"])?;
    Ok(Summary {
        branch,
        changes: changes.lines().map(str::to_owned).collect(),
    })
}

/// Add the shared notes file to the repository's local exclude list so the
/// room bus never shows up in `git status` or gets swept into a push.
#[tauri::command]
pub(crate) async fn exclude_bus(root: String) -> Reply<bool> {
    blocking(move || {
        let root = directory(root)?;
        let git = root.join(".git");
        if !git.is_dir() {
            return Ok(false);
        }
        let info = git.join("info");
        fs::create_dir_all(&info).map_err(|e| e.to_string())?;
        let path = info.join("exclude");
        let existing = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
            Err(e) => return Err(e.to_string()),
        };
        if existing.lines().any(|line| line.trim() == BUS) {
            return Ok(true);
        }
        let mut next = existing;
        if !next.is_empty() && !next.ends_with('\n') {
            next.push('\n');
        }
        next.push_str(BUS);
        next.push('\n');
        fs::write(&path, next).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub(crate) async fn git_status_summary(root: String) -> Reply<Summary> {
    blocking(move || summary(&directory(root)?)).await
}

#[tauri::command]
pub(crate) async fn git_commit_push(root: String, message: String) -> Reply<String> {
    blocking(move || {
        let _guard = COMMIT
            .try_lock()
            .map_err(|_| "A commit is already in progress")?;
        let root = directory(root)?;
        if message.trim().is_empty() {
            return Err("Enter a commit message".into());
        }
        let Summary { branch, changes } = summary(&root)?;
        if branch.is_empty() {
            return Err("Detached HEAD. Switch to a branch first.".into());
        }
        if changes.is_empty() {
            return Err("Nothing to commit".into());
        }
        let remotes = git(&root, &["remote"])?;
        let names: Vec<_> = remotes.lines().collect();
        if names.is_empty() {
            return Err("No remote configured".into());
        }
        let configured = git(
            &root,
            &["config", "--get", &format!("branch.{branch}.remote")],
        )
        .unwrap_or_default();
        let remote = if names.contains(&configured.as_str()) {
            &configured
        } else if names.contains(&"origin") {
            "origin"
        } else if names.len() == 1 {
            names[0]
        } else {
            return Err("Set a branch remote before pushing".into());
        };
        git(&root, &["add", "-A", "--", "."])?;
        match run(&root, &["diff", "--cached", "--quiet"])?.status.code() {
            Some(0) => return Err("Nothing to commit".into()),
            Some(1) => (),
            _ => return Err("Cannot inspect staged changes".into()),
        }
        git(&root, &["commit", "-m", &message])?;
        let sha = git(&root, &["rev-parse", "HEAD"])?;
        git(
            &root,
            &["push", "--", remote, &format!("{sha}:refs/heads/{branch}")],
        )?;
        Ok(sha)
    })
    .await
}
