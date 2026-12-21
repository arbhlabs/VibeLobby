use std::path::{Path, PathBuf};

/// WebView2 refuses to start two processes on one user-data folder, so the
/// first instance keeps the default profile (persisted login/preferences) and
/// any later instance gets its own folder under `profiles/instance-<pid>`.
///
/// Returns `None` when this process may use the default profile, or
/// `Some(path)` when it must use a separate one. The lock file is held for the
/// rest of the process lifetime.
#[cfg(windows)]
pub(crate) fn webview_profile(root: &Path) -> Option<PathBuf> {
    use std::os::windows::fs::OpenOptionsExt;
    let lock = root.join("primary.lock");
    let Ok(file) = std::fs::OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&lock)
    else {
        return Some(root.join(format!("instance-{}", std::process::id())));
    };
    std::mem::forget(file);
    None
}

/// Point WebView2 at the right profile folder before Tauri creates the webview.
#[cfg(windows)]
pub(crate) fn configure_webview_profile() {
    if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some() {
        return;
    }
    let Some(local) = std::env::var_os("LOCALAPPDATA") else {
        return;
    };
    let root = PathBuf::from(local).join("VibeLobby").join("profiles");
    if std::fs::create_dir_all(&root).is_err() {
        return;
    }
    if let Some(profile) = webview_profile(&root) {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", profile);
    }
}

#[cfg(not(windows))]
pub(crate) fn configure_webview_profile() {}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn first_instance_keeps_default_second_gets_own_profile() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(webview_profile(tmp.path()), None);
        let second = webview_profile(tmp.path()).expect("second instance needs its own profile");
        assert_eq!(
            second,
            tmp.path().join(format!("instance-{}", std::process::id()))
        );
    }
}
