import { useEffect, useState } from "react";
import {
  ChevronRight,
  File,
  Folder,
  FolderOpen,
  RefreshCw,
} from "lucide-react";
import { listFiles, type FileEntry } from "../lib/tauriApi";
import type { FileLock, Player } from "../types/protocol";

type Owners = { locks: FileLock[]; players: Player[] };
function Entry({ item, locks, players }: Owners & { item: FileEntry }) {
  const [expanded, toggle] = useState(false);
  const owners = locks.filter((l) =>
    item.children ? l.path.startsWith(item.path + "/") : l.path === item.path,
  );
  const names = players.filter((p) => owners.some((o) => o.playerId === p.id));
  const folder = expanded ? <FolderOpen /> : <Folder />;
  const content = (
    <>
      {item.children ? (
        <>
          <ChevronRight className={expanded ? "rotate-90" : ""} />
          {folder}
        </>
      ) : (
        <File className="ml-5" />
      )}
      <span className="truncate">{item.name}</span>
      {names.length > 0 && (
        <span className="flex gap-1 ml-auto">
          {names.map((p) => (
            <i
              key={p.id}
              className="dot"
              title={p.name + " editing"}
              aria-label={p.name + " editing"}
            />
          ))}
        </span>
      )}
    </>
  );
  return (
    <li
      title={
        item.path +
        (names.length ? " · " + names.map((p) => p.name).join(", ") : "")
      }
    >
      {item.children ? (
        <button
          className="tree-line"
          aria-expanded={expanded}
          onClick={() => toggle(!expanded)}
        >
          {content}
        </button>
      ) : (
        <div className="tree-line">{content}</div>
      )}
      {expanded && (
        <ul>
          {item.children?.map((child) => (
            <Entry
              key={child.path}
              item={child}
              locks={locks}
              players={players}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function FileTree({
  root,
  revision,
  ...owners
}: Owners & { root: string; revision: number }) {
  const [files, set] = useState<FileEntry[]>();
  const [error, fail] = useState("");
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    listFiles(root)
      .then((entries) => {
        if (active) {
          set(entries);
          fail("");
        }
      })
      .catch((e) => active && fail(String(e)));
    return () => {
      active = false;
    };
  }, [root, revision, retry]);
  return (
    <section className="flex flex-col min-h-0">
      <div className="bar">
        <Folder />
        Files
        <button
          className="plain ml-auto"
          title="Refresh files"
          onClick={() => refresh(retry + 1)}
        >
          <RefreshCw />
        </button>
      </div>
      <div className="mono px-3 py-2 truncate text-zinc-400" title={root}>
        {root}
      </div>
      <div className="overflow-auto flex-1 px-1 pb-2">
        {error ? (
          <p role="alert">{error}</p>
        ) : !files?.length ? (
          <p className="px-2">{files ? "Empty folder" : "Reading folder…"}</p>
        ) : (
          <ul className="tree mono">
            {files.map((item) => (
              <Entry key={item.path} item={item} {...owners} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
