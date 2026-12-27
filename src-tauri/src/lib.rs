mod files;
mod git;
mod instance;
mod team;
mod usage;
mod watcher;

use std::path::PathBuf;

type Reply<T> = Result<T, String>;

async fn blocking<T: Send + 'static>(job: impl FnOnce() -> Reply<T> + Send + 'static) -> Reply<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
}

fn directory(root: String) -> Reply<PathBuf> {
    if root.trim().is_empty() {
        return Err("Choose a project folder".into());
    }
    let path = dunce::canonicalize(root).map_err(|e| e.to_string())?;
    if !path.is_dir() {
        return Err("Expected a project folder".into());
    }
    Ok(path)
}

#[tauri::command]
async fn check_cli(tool: String) -> Reply<bool> {
    blocking(move || {
        let name = tool.trim();
        Ok(
            !name.is_empty()
                && !name.contains(['/', '\\', ':', '\0'])
                && which::which(name).is_ok(),
        )
    })
    .await
}

pub fn run() {
    instance::configure_webview_profile();
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_pty::init())
        .manage(watcher::WatchState::default())
        .invoke_handler(tauri::generate_handler![
            check_cli,
            team::team_turn,
            files::list_files,
            files::read_bus,
            files::write_bus,
            git::exclude_bus,
            git::git_status_summary,
            git::git_commit_push,
            git::github_clone,
            watcher::start_watching,
            watcher::stop_watching,
            usage::usage_read
        ])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        eprintln!("VibeLobby could not start: {error}");
        eprintln!(
            "If another VibeLobby is using the same WebView2 profile, close it or set WEBVIEW2_USER_DATA_FOLDER to a free folder."
        );
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests;
