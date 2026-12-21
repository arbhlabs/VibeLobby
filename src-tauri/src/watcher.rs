use crate::{
    blocking, directory,
    files::{ignored, relative},
    Reply,
};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default, Clone)]
pub(crate) struct WatchState(Arc<Mutex<Option<RecommendedWatcher>>>);

#[derive(Clone, Serialize)]
pub(crate) struct Touch {
    pub path: String,
    pub timestamp: u64,
}

impl WatchState {
    pub fn start(&self, root: PathBuf, emit: impl Fn(Touch) + Send + 'static) -> Reply<()> {
        let mut slot = self.0.lock().map_err(|e| e.to_string())?;
        let base = root.clone();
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
            for path in event.paths {
                let Ok(rel) = path.strip_prefix(&base) else {
                    continue;
                };
                if rel.as_os_str().is_empty() || ignored(rel) || path.is_dir() {
                    continue;
                }
                emit(Touch {
                    path: relative(rel),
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
