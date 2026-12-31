mod files;
mod git;
mod instance;
mod team;
mod usage;
mod watcher;
use serde::Deserialize;

use std::path::PathBuf;

type Reply<T> = Result<T, String>;

#[derive(Deserialize)]
struct OpenRouterResponse {
    model: Option<String>,
    choices: Option<Vec<OpenRouterChoice>>,
}
#[derive(Deserialize)]
struct OpenRouterChoice { message: Option<OpenRouterMessage> }
#[derive(Deserialize)]
struct OpenRouterMessage { content: Option<String> }

#[tauri::command]
async fn openrouter_turn(prompt: String, model: String) -> Reply<serde_json::Value> {
    blocking(move || {
        if prompt.trim().is_empty() || prompt.len() > 32000 { return Err("Invalid prompt".into()); }
        let key = std::env::var("OPENROUTER_API_KEY").map_err(|_| "OPENROUTER_API_KEY is not set".to_string())?;
        if key.trim().is_empty() { return Err("OPENROUTER_API_KEY is empty".into()); }
        let response = reqwest::blocking::Client::new()
            .post("https://openrouter.ai/api/v1/chat/completions")
            .bearer_auth(key)
            .header("HTTP-Referer", "https://arbhlabs.com")
            .header("X-Title", "VibeLobby")
            .json(&serde_json::json!({"model": model, "messages": [{"role": "user", "content": prompt}], "stream": false}))
            .send().map_err(|e| format!("OpenRouter request failed: {e}"))?;
        let status = response.status();
        let body = response.text().map_err(|e| format!("OpenRouter response failed: {e}"))?;
        if !status.is_success() { return Err(format!("OpenRouter HTTP {status}")); }
        let parsed: OpenRouterResponse = serde_json::from_str(&body).map_err(|e| format!("Invalid OpenRouter response: {e}"))?;
        let text = parsed.choices.and_then(|items| items.into_iter().next()).and_then(|item| item.message).and_then(|message| message.content).filter(|text| !text.trim().is_empty()).ok_or_else(|| "OpenRouter returned no text".to_string())?;
        Ok(serde_json::json!({"model": parsed.model.unwrap_or_else(|| "openrouter/free".into()), "text": text}))
    }).await
}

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
                && team::find_cli(name).is_some(),
        )
    })
    .await
}

#[tauri::command]
fn launch_room(root: String) -> Option<(String, String)> {
    let project = std::env::var("VIBELOBBY_PROJECT").ok()?;
    if directory(project).ok()? != directory(root).ok()? {
        return None;
    }
    Some((std::env::var("VIBELOBBY_ROOM").ok()?, std::env::var("VIBELOBBY_RELAY").ok()?))
}

pub fn run() {
    instance::configure_webview_profile();
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_pty::init())
        .setup(|app| {
            // Hidden tests can ask for another window size, e.g. VIBELOBBY_WINDOW=854x1392.
            use tauri::Manager;
            if let Ok(spec) = std::env::var("VIBELOBBY_WINDOW") {
                let parts: Vec<f64> = spec
                    .split(['x', 'X'])
                    .filter_map(|v| v.trim().parse::<f64>().ok())
                    .collect();
                if let ([width, height], Some(window)) = (parts.as_slice(), app.get_webview_window("main")) {
                    let _ = window.set_size(tauri::LogicalSize::new(*width, *height));
                }
            }
            Ok(())
        })
        .manage(watcher::WatchState::default())
        .invoke_handler(tauri::generate_handler![
            launch_room,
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
            ,openrouter_turn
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
