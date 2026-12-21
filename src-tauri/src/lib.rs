mod files;
mod git;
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
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_pty::init())
        .manage(watcher::WatchState::default())
        .invoke_handler(tauri::generate_handler![
            check_cli,
            files::list_files,
            files::read_bus,
            files::write_bus,
            git::git_status_summary,
            git::git_commit_push,
            watcher::start_watching,
            watcher::stop_watching
        ])
        .run(tauri::generate_context!())
        .expect("failed to run VibeLobby");
}

#[cfg(test)]
mod tests;
