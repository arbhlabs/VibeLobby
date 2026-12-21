use crate::{
    blocking, directory,
    files::{ignored, relative},
    Reply,
};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

const BUS: &str = ".agent-bus.md";
/// A git command rewrites working files right after it touches `.git`; file
/// events in this window are checkout/pull churn, not edits by a player.
const GIT_QUIET: Duration = Duration::from_millis(1500);

#[derive(Default, Clone)]
pub(crate) struct WatchState(Arc<Mutex<Option<RecommendedWatcher>>>);

#[derive(Clone, Serialize)]
pub(crate) struct Touch {
    pub path: String,
    pub timestamp: u64,
}

fn git_metadata(path: &Path, base: &Path) -> bool {
    path.strip_prefix(base)
        .ok()
        .and_then(|rel| rel.components().next())
        .is_some_and(|part| part.as_os_str().eq_ignore_ascii_case(".git"))
}

impl WatchState {
    pub fn start(&self, root: PathBuf, emit: impl Fn(Touch) + Send + 'static) -> Reply<()> {
        let mut slot = self.0.lock().map_err(|e| e.to_string())?;
        let base = root.clone();
        let git_quiet = Arc::new(Mutex::new(None::<Instant>));
        let quiet = git_quiet.clone();
        let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
            let event = match result {
                Ok(event) => event,
                Err(e) => {
                    eprintln!("File watcher error: {e}");
                    return;
                }
            };
            if matches!(event.kind, EventKind::Access(_)) {
                return;
            }
            let now = Instant::now();
            if event.paths.iter().any(|path| git_metadata(path, &base)) {
                if let Ok(mut until) = quiet.lock() {
                    *until = Some(now + GIT_QUIET);
                }
            }
            let in_git_op = base.join(".git").join("index.lock").exists()
                || quiet
                    .lock()
                    .ok()
                    .and_then(|until| *until)
                    .is_some_and(|end| now < end);
            for path in event.paths {
                let Ok(rel) = path.strip_prefix(&base) else {
                    continue;
                };
                if rel.as_os_str().is_empty() || ignored(rel) || path.is_dir() {
                    continue;
                }
                let name = relative(rel);
                if name != BUS && in_git_op {
                    continue;
                }
                emit(Touch {
                    path: name,
                    timestamp: SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as u64,
                });
            }
        })
        .map_err(|e| e.to_string())?;
        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(|e| e.to_string())?;
        *slot = Some(watcher);
        Ok(())
    }

    pub fn stop(&self) -> Reply<()> {
        self.0.lock().map_err(|e| e.to_string())?.take();
        Ok(())
    }
}

#[tauri::command]
pub(crate) async fn start_watching(app: AppHandle, root: String) -> Reply<()> {
    blocking(move || {
        let state = app.state::<WatchState>().inner().clone();
        state.start(directory(root)?, move |event| {
            let _ = app.emit("file-touched", event);
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn stop_watching(app: AppHandle) -> Reply<()> {
    blocking(move || app.state::<WatchState>().stop()).await
}
