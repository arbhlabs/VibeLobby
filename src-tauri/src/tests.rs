use crate::{check_cli, files::*, git::*, watcher::WatchState};
use std::{fs, path::Path, process::Command, sync::mpsc, time::Duration};
use tauri::async_runtime::block_on;

#[cfg(windows)]
#[test]
fn windows_cmd_shim_runs_through_comspec() {
    let tmp = tempfile::tempdir().unwrap();
    let shim = tmp.path().join("vibelobby-shim-test.cmd");
    fs::write(&shim, "@echo off\r\necho shim-ok %1\r\n").unwrap();
    let out = crate::team::cli_command(&shim, &["arg1", ""])
        .stdin(std::process::Stdio::null())
        .output()
        .unwrap();
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.contains("shim-ok arg1"), "got: {text}");
}

#[cfg(windows)]
#[test]
fn finds_npm_cli_shims_on_windows() {
    assert!(crate::team::find_cli("codex").is_some());
    assert!(crate::team::find_cli("missing-vibelobby-cli-95274").is_none());
}

#[test]
fn cli_and_workspace() {
    block_on(async {
        assert!(check_cli("git".into()).await.unwrap());
        assert!(!check_cli("missing-vibelobby-cli-95274".into())
            .await
            .unwrap());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().display().to_string();
        for name in [".git", "node_modules", "dist", "target"] {
            fs::create_dir_all(tmp.path().join("src").join(name)).unwrap();
        }
        assert_eq!(read_bus(root.clone()).await.unwrap(), "");
        for text in ["first", "short ✓"] {
            write_bus(root.clone(), text.into()).await.unwrap();
            assert_eq!(read_bus(root.clone()).await.unwrap(), text);
        }
        let tree = list_files(root.clone()).await.unwrap();
        assert_eq!(tree.len(), 2);
        assert!(tree[0].children.as_ref().unwrap().is_empty());
        assert_eq!(tree[1].name, ".agent-bus.md");
        fs::remove_file(tmp.path().join(".agent-bus.md")).unwrap();
        fs::create_dir(tmp.path().join(".agent-bus.md")).unwrap();
        assert!(write_bus(root, "bad".into()).await.is_err());
    })
}

#[test]
fn native_watch_filters_and_stops() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = crate::directory(tmp.path().display().to_string()).unwrap();
    fs::create_dir(dir.join("dist")).unwrap();
    let (tx, rx) = mpsc::channel();
    let state = WatchState::default();
    state
        .start(dir.clone(), move |event| {
            let _ = tx.send(event);
        })
        .unwrap();
    fs::write(dir.join("dist/ignored"), "skip").unwrap();
    fs::write(dir.join("hello.txt"), "test").unwrap();
    let event = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(event.path, "hello.txt");
    assert!(event.timestamp > 0);
    state.stop().unwrap();
    state.stop().unwrap();
    fs::write(dir.join("later.txt"), "test").unwrap();
    while let Ok(event) = rx.recv_timeout(Duration::from_millis(300)) {
        assert_eq!(event.path, "hello.txt");
    }
}

#[test]
fn bus_file_edits_are_emitted() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = crate::directory(tmp.path().display().to_string()).unwrap();
    let (tx, rx) = mpsc::channel();
    let state = WatchState::default();
    state
        .start(dir.clone(), move |event| {
            let _ = tx.send(event);
        })
        .unwrap();
    std::thread::sleep(Duration::from_millis(150));
    fs::write(dir.join(".agent-bus.md"), "- take styles.css").unwrap();
    let event = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(event.path, ".agent-bus.md");
    state.stop().unwrap();
}

#[test]
fn git_metadata_churn_does_not_count_as_edit() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = crate::directory(tmp.path().display().to_string()).unwrap();
    fs::create_dir(dir.join(".git")).unwrap();
    fs::write(dir.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    let (tx, rx) = mpsc::channel();
    let state = WatchState::default();
    state
        .start(dir.clone(), move |event| {
            let _ = tx.send(event);
        })
        .unwrap();
    std::thread::sleep(Duration::from_millis(150));
    fs::write(dir.join(".git/HEAD"), "ref: refs/heads/other\n").unwrap();
    std::thread::sleep(Duration::from_millis(100));
    fs::write(dir.join("index.html"), "rewritten by git checkout").unwrap();
    fs::write(dir.join(".agent-bus.md"), "notes still flow").unwrap();
    let event = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert_eq!(event.path, ".agent-bus.md");
    let mut leaked = Vec::new();
    while let Ok(extra) = rx.recv_timeout(Duration::from_millis(600)) {
        if extra.path != ".agent-bus.md" {
            leaked.push(extra.path);
        }
    }
    assert!(leaked.is_empty(), "git checkout churn leaked: {leaked:?}");
    std::thread::sleep(Duration::from_millis(1200));
    fs::write(dir.join("index.html"), "human edit").unwrap();
    let mut seen = Vec::new();
    while let Ok(event) = rx.recv_timeout(Duration::from_secs(2)) {
        seen.push(event.path);
        if seen.iter().any(|p| p == "index.html") {
            break;
        }
    }
    assert!(seen.iter().any(|p| p == "index.html"), "{seen:?}");
    state.stop().unwrap();
}

fn setup(dir: &Path, args: &[&str]) -> String {
    let result = Command::new("git")
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(result.status.success(), "{:?}", result.stderr);
    String::from_utf8(result.stdout).unwrap().trim().to_owned()
}

#[test]
fn git_local_remote_only() {
    block_on(async {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let root = dir.display().to_string();
        let remote = tempfile::tempdir().unwrap();
        setup(remote.path(), &["init", "--bare"]);
        setup(dir, &["init", "-b", "test-branch"]);
        setup(dir, &["config", "user.name", "Test"]);
        setup(dir, &["config", "user.email", "test@example.invalid"]);
        setup(dir, &["config", "commit.gpgsign", "false"]);
        fs::write(dir.join("a file"), "hello").unwrap();
        let status = git_status_summary(root.clone()).await.unwrap();
        assert_eq!(status.branch, "test-branch");
        assert_eq!(status.changes.len(), 1);
        assert_eq!(
            git_commit_push(root.clone(), "first".into())
                .await
                .unwrap_err(),
            "No remote configured"
        );
        assert!(setup(dir, &["diff", "--cached", "--name-only"]).is_empty());
        setup(
            dir,
            &["remote", "add", "origin", remote.path().to_str().unwrap()],
        );
        let sha = git_commit_push(root.clone(), "first".into()).await.unwrap();
        assert_eq!(
            sha,
            setup(remote.path(), &["rev-parse", "refs/heads/test-branch"])
        );
        assert_eq!(
            git_commit_push(root, "again".into()).await.unwrap_err(),
            "Nothing to commit"
        );
    });
}

#[test]
fn bus_is_excluded_from_git_status() {
    block_on(async {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let root = dir.display().to_string();
        setup(dir, &["init", "-b", "main"]);
        assert!(exclude_bus(root.clone()).await.unwrap());
        write_bus(root.clone(), "- take App.tsx".into())
            .await
            .unwrap();
        assert!(git_status_summary(root.clone())
            .await
            .unwrap()
            .changes
            .is_empty());
        assert!(exclude_bus(root.clone()).await.unwrap());
        let exclude = fs::read_to_string(dir.join(".git/info/exclude")).unwrap();
        assert_eq!(exclude.matches(".agent-bus.md").count(), 1);
        let other = tempfile::tempdir().unwrap();
        assert!(!exclude_bus(other.path().display().to_string())
            .await
            .unwrap());
    });
}

#[test]
fn pty_plugin_spawns_and_exits() {
    use serde_json::json;
    use tauri::ipc::CallbackFn;
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_pty::init())
        .build(tauri::generate_context!())
        .unwrap();
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let call = |cmd: &str, body| {
        tauri::test::get_ipc_response(
            &window,
            tauri::webview::InvokeRequest {
                cmd: format!("plugin:pty|{cmd}"),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: if cfg!(windows) {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: tauri::ipc::InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
        .unwrap()
    };
    let (shell, args) = if cfg!(windows) {
        ("cmd.exe", vec!["/D", "/C", "exit 17"])
    } else {
        ("/bin/sh", vec!["-c", "exit 17"])
    };
    let pid = call(
        "spawn",
        json!({"file":shell,"args":args,"env":{},"cols":80,"rows":24}),
    )
    .deserialize::<u32>()
    .unwrap();
    if cfg!(windows) {
        // ConPTY with INHERIT_CURSOR waits for xterm's cursor position reply.
        let query = call("read", json!({"pid":pid}));
        let tauri::ipc::InvokeResponseBody::Raw(data) = query else {
            panic!("expected PTY bytes")
        };
        assert!(data.windows(4).any(|s| s == b"\x1b[6n"));
        call("write", json!({"pid":pid,"data":"\x1b[1;1R"}));
    }
    let code = call("exitstatus", json!({"pid":pid}))
        .deserialize::<u32>()
        .unwrap();
    assert_eq!(code, 17);
}

#[test]
fn codex_homes_lists_the_main_login_and_signed_in_extras() {
    let tmp = tempfile::tempdir().unwrap();
    for name in [".codex", ".codex-work", ".codex-attachments"] {
        fs::create_dir(tmp.path().join(name)).unwrap();
    }
    fs::write(tmp.path().join(".codex-work/auth.json"), "{}").unwrap();
    let labels: Vec<_> = crate::usage::codex_homes(tmp.path()).into_iter().map(|(label, _)| label).collect();
    assert_eq!(labels, ["Codex", "Codex · work"]);
}
