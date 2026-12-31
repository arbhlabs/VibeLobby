use crate::{blocking, directory, Reply};
use serde::Serialize;
use std::{
    fs,
    io::{self, Write},
    path::Path,
};

const BUS: &str = ".agent-bus.md";
const TEMP: &str = ".vibelobby-bus-";

const NOISE_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "dist",
    "build",
    "target",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".next",
    ".idea",
    ".tox",
    ".turbo",
];

const NOISE_EXT: &[&str] = &[".pyc", ".pyo", ".log", ".swp", ".tmp"];

pub(crate) fn ignored(path: &Path) -> bool {
    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        let lower = name.to_ascii_lowercase();
        if lower == ".ds_store" || NOISE_EXT.iter().any(|x| lower.ends_with(x)) {
            return true;
        }
    }
    path.iter().any(|part| {
        let name = part.to_string_lossy();
        NOISE_DIRS.iter().any(|x| name.eq_ignore_ascii_case(x)) || name.starts_with(TEMP)
    })
}

pub(crate) fn relative(path: &Path) -> String {
    path.iter()
        .map(|p| p.to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

#[derive(Serialize)]
pub(crate) struct Entry {
    pub name: String,
    path: String,
    pub children: Option<Vec<Entry>>,
}

fn tree(root: &Path, dir: &Path) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    for item in fs::read_dir(dir)? {
        let item = item?;
        let path = item.path();
        let rel = path.strip_prefix(root).expect("read_dir returns children");
        if ignored(rel) {
            continue;
        }
        let kind = match item.file_type() {
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            result => result?,
        };
        // Do not descend into symlinks, junctions or special files.
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if item.metadata()?.file_attributes() & 0x400 != 0 {
                continue;
            }
        }
        let children = if kind.is_dir() {
            Some(tree(root, &path)?)
        } else if kind.is_file() {
            None
        } else {
            continue;
        };
        entries.push(Entry {
            name: item.file_name().to_string_lossy().into_owned(),
            path: relative(rel),
            children,
        });
    }
    entries.sort_by(|a, b| {
        b.children
            .is_some()
            .cmp(&a.children.is_some())
            .then(a.name.cmp(&b.name))
    });
    Ok(entries)
}

#[tauri::command]
pub(crate) async fn list_files(root: String) -> Reply<Vec<Entry>> {
    blocking(move || {
        let root = directory(root)?;
        tree(&root, &root).map_err(|e| e.to_string())
    })
    .await
}

fn bus_path(root: &Path) -> Reply<std::path::PathBuf> {
    let path = root.join(BUS);
    match fs::symlink_metadata(&path) {
        Ok(meta) if !meta.is_file() => Err("The agent bus must be a regular file".into()),
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(path),
    }
}

#[tauri::command]
pub(crate) async fn read_bus(root: String) -> Reply<String> {
    blocking(move || {
        let path = bus_path(&directory(root)?)?;
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
        }
        #[cfg(target_os = "macos")]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(0x100); // Darwin O_NOFOLLOW
        }
        match options.open(path) {
            Ok(file) => io::read_to_string(file).map_err(|e| e.to_string()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(String::new()),
            Err(e) => Err(e.to_string()),
        }
    })
    .await
}

#[tauri::command]
pub(crate) async fn write_bus(root: String, content: String) -> Reply<()> {
    blocking(move || {
        let root = directory(root)?;
        let path = bus_path(&root)?;
        let mut file = tempfile::Builder::new()
            .prefix(TEMP)
            .tempfile_in(root)
            .map_err(|e| e.to_string())?;
        file.write_all(content.as_bytes())
            .and_then(|_| file.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        file.persist(path).map_err(|e| e.error.to_string())?;
        Ok(())
    })
    .await
}
